/* ============================================================
   LEITOR UNIVERSAL DE PROPOSTAS — Cotação de preços (certame)
   ============================================================
   Quando o fornecedor não preenche o link e manda a própria proposta
   (PDF do ERP dele, PDF escaneado, foto, planilha), o comprador escolhe o
   arquivo na tela "Lançar resposta" e o leitor:
     1. envia o arquivo para a Edge Function ler-proposta (Claude lê o
        documento, inclusive páginas que são imagem);
     2. mostra o que foi lido: itens, preços, impostos (ICMS, IPI, ST, DIFAL),
        NCM/CST/CFOP, prazos, pagamento, validade, frete, observações e
        alertas — com conferência das contas (qtd × unitário, soma × total
        impresso) e o vínculo de cada linha com um item do certame, que o
        comprador pode trocar;
     3. "Aplicar no lançamento" preenche os campos do formulário de resposta.
   Nada é salvo pelo leitor: o comprador confere e clica em "Salvar resposta".
   Banco/função: supabase/functions/ler-proposta (ver supabase/LER-PROPOSTA.md).
   ============================================================ */
(function(){
  'use strict';
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const h = s => (s == null ? '' : String(s)).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = v => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const preco = v => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const num = v => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  const pct = v => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  const dataBR = iso => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || '—'); };
  const soDig = s => String(s || '').replace(/\D/g, '');
  const vazio = v => v == null || v === '';
  const difere = (a, b, tol) => Math.abs(a - b) > Math.max(tol || 0.02, Math.abs(b) * 0.005);

  const CSS = `
  #certModal .modal:has(#mlLeitor){max-width:1060px}
  #certModal .lp-box{border:1px dashed var(--line);border-radius:8px;padding:10px 12px;margin-bottom:12px}
  #certModal .lp-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
  #certModal .lp-top .lp-dica{font-size:12px;color:var(--text-dim);flex:1;min-width:220px}
  #certModal .lp-arq{position:relative;overflow:hidden}
  #certModal .lp-arq input{position:absolute;inset:0;opacity:0;cursor:pointer}
  #certModal .lp-res{margin-top:12px}
  #certModal .lp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:6px 14px;font-size:12.5px;margin-bottom:10px}
  #certModal .lp-grid b{color:var(--text-dim);font-weight:600}
  #certModal .lp-aviso{border:1px solid var(--amber);background:color-mix(in srgb,var(--amber) 10%,transparent);border-radius:8px;padding:8px 12px;font-size:12.5px;margin-bottom:10px}
  #certModal .lp-aviso ul{margin:4px 0 0;padding-left:18px}
  #certModal .lp-ok{border-color:var(--teal);background:color-mix(in srgb,var(--teal) 10%,transparent)}
  #certModal .lp-obs{font-size:12px;color:var(--text-dim);margin-bottom:10px}
  #certModal .lp-obs ul{margin:4px 0 0;padding-left:18px}
  #certModal .lp-tab td{font-size:12px;vertical-align:top}
  #certModal .lp-tab td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
  #certModal .lp-tab tr.alerta td{background:color-mix(in srgb,var(--amber) 8%,transparent)}
  #certModal .lp-tab tr.fora td{color:var(--text-faint)}
  #certModal .lp-tab select{min-width:200px;font-size:12px;padding:5px 6px}
  #certModal .lp-sub{display:block;font-size:11px;color:var(--text-faint);line-height:1.35}
  #certModal .lp-warn{display:block;font-size:11px;color:var(--amber);font-weight:600}
  #certModal .lp-conf{font-size:10.5px;font-weight:700;border-radius:4px;padding:1px 5px;white-space:nowrap}
  #certModal .lp-conf.alta{color:var(--teal);border:1px solid var(--teal)}
  #certModal .lp-conf.media{color:var(--amber);border:1px solid var(--amber)}
  #certModal .lp-conf.baixa,#certModal .lp-conf.nenhuma{color:var(--red);border:1px solid var(--red)}
  #certModal .lp-opc{display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;margin:10px 0}
  #certModal .lp-opc label{display:inline-flex;gap:6px;align-items:center;cursor:pointer}
  #certModal .lp-opc input{width:auto}
  #certModal .lp-carregando{font-size:12.5px;color:var(--text-dim);margin-top:10px}
  #certModal .lp-aplicado input{outline:2px solid color-mix(in srgb,var(--teal) 55%,transparent)}
  `;
  function estilo(){ if (!$('#lpCss')) { const s = document.createElement('style'); s.id = 'lpCss'; s.textContent = CSS; document.head.appendChild(s); } }

  /* ---------- arquivo → corpo da requisição ---------- */
  const lerB64 = blob => new Promise((ok, falha) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.onerror = () => falha(fr.error || new Error('Não consegui ler o arquivo.'));
    fr.readAsDataURL(blob);
  });
  // fotos de celular passam de 5 MB: reduz para no máximo 2400 px (legível e dentro do limite da leitura)
  async function reduzirImagem(file){
    if (file.size < 3.5 * 1024 * 1024) return { tipo: file.type, base64: await lerB64(file) };
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('Imagem inválida.')); i.src = url; });
      const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const blob = await new Promise(ok => cv.toBlob(ok, 'image/jpeg', 0.88));
      return { tipo: 'image/jpeg', base64: await lerB64(blob) };
    } finally { URL.revokeObjectURL(url); }
  }
  async function corpoArquivo(file){
    const nome = file.name || 'proposta';
    if (/\.(xlsx|xls|ods|csv)$/i.test(nome)) {
      if (typeof window.garantirXLSX === 'function') await window.garantirXLSX();
      if (typeof XLSX === 'undefined') throw new Error('Leitor de planilhas indisponível. Salve a planilha em PDF e tente de novo.');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const texto = wb.SheetNames.map(n => {
        const linhas = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' })
          .map(r => r.map(c => String(c).replace(/\s+/g, ' ').trim()).join(' | ').replace(/( \| )+$/, ''))
          .filter(l => l.replace(/[\s|]/g, ''));
        return `### Aba: ${n}\n` + linhas.join('\n');
      }).join('\n\n');
      return { nome, texto };
    }
    if (file.type === 'application/pdf' || /\.pdf$/i.test(nome)) return { nome, tipo: 'application/pdf', base64: await lerB64(file) };
    if (/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return Object.assign({ nome }, await reduzirImagem(file));
    if (/^image\//.test(file.type)) return Object.assign({ nome }, await reduzirImagem(file)); // heic etc.: o navegador converte se souber abrir
    throw new Error('Formato não suportado. Envie PDF, foto (JPG/PNG) ou planilha (XLSX/CSV).');
  }

  async function chamarFuncao(body){
    const SB = window.SB;
    if (!SB || !SB.functions) throw new Error('Sem conexão com o servidor.');
    const { data, error } = await SB.functions.invoke('ler-proposta', { body });
    if (error) {
      let msg = error.message || 'Falha na leitura.';
      try { const j = error.context && await error.context.json(); if (j && j.error) msg = j.error; } catch (_) {}
      if (/Failed to send|not found|404/i.test(msg)) msg = 'A função ler-proposta ainda não foi publicada no Supabase (veja supabase/LER-PROPOSTA.md).';
      throw new Error(msg);
    }
    if (data && data.error) throw new Error(data.error);
    return data;
  }

  /* ---------- conferência ---------- */
  function conferir(R, ctx){
    const L = R.leitura, itens = R.itens_certame, porId = new Map(itens.map(i => [i.id, i]));
    const avisos = [];
    const linhas = (L.itens || []).map((l, k) => {
      const w = [];
      const q = Number(l.quantidade), u = Number(l.preco_unitario), t = Number(l.preco_total);
      if (l.situacao === 'cotado' && !vazio(l.preco_unitario) && !vazio(l.quantidade) && !vazio(l.preco_total) && difere(q * u, t))
        w.push(`qtd × unitário = ${money(q * u)}, mas o total da linha é ${money(t)}`);
      const it = porId.get(l.item_certame_id);
      if (it && !vazio(l.quantidade) && Math.abs(q - Number(it.quantidade)) > 1e-6) w.push(`quantidade ${num(q)} ≠ ${num(it.quantidade)} pedida no certame`);
      if (l.situacao === 'cotado' && vazio(l.preco_unitario)) w.push('marcada como cotada, mas sem preço unitário');
      return Object.assign({}, l, { _k: k, _avisos: w });
    });
    // soma das linhas × total impresso
    const soma = linhas.filter(l => l.situacao === 'cotado').reduce((s, l) => s + (Number(l.preco_total) || Number(l.preco_unitario) * Number(l.quantidade) || 0), 0);
    const tp = L.totais && L.totais.total_produtos;
    if (!vazio(tp) && difere(soma, Number(tp), 0.05)) avisos.push(`A soma das linhas lidas (R$ ${money(soma)}) não bate com o total de produtos impresso (R$ ${money(tp)}). Pode haver linha lida errado ou faltando.`);
    // CNPJ do emitente × cadastro
    const cnpjLido = soDig(L.fornecedor && L.fornecedor.cnpj), cnpjCad = soDig(ctx.fornecedor && ctx.fornecedor.cnpj);
    if (cnpjLido && cnpjCad && cnpjLido !== cnpjCad) avisos.push(`O CNPJ da proposta (${L.fornecedor.cnpj}) é diferente do CNPJ do cadastro de ${ctx.fornecedor.nome} (${ctx.fornecedor.cnpj}). Confira se o arquivo é deste fornecedor.`);
    return { linhas, avisos, soma };
  }

  /* ---------- tela de conferência ---------- */
  function render(box, R, ctx){
    const L = R.leitura, C = L.condicoes || {}, T = L.totais || {}, F = L.fornecedor || {}, P = L.proposta || {}, CL = L.cliente || {};
    const itens = R.itens_certame;
    const conf = conferir(R, ctx);
    box._conf = conf;
    const temImpostoFora = conf.linhas.some(l => Number(l.aliq_ipi) > 0 || Number(l.valor_ipi) > 0 || Number(l.valor_st) > 0);
    const opcoes = l => `<option value="">— não vincular —</option>` + itens.map(i =>
      `<option value="${i.id}" ${l.item_certame_id === i.id ? 'selected' : ''}>${h((i.ordem != null ? (i.ordem + 1) + '. ' : '') + i.insumo)} (${num(i.quantidade)} ${h(i.unidade || '')})</option>`).join('');
    const impostos = l => [
      l.ncm && 'NCM ' + l.ncm, l.cst && 'CST ' + l.cst, l.cfop && 'CFOP ' + l.cfop,
      !vazio(l.aliq_icms) && 'ICMS ' + pct(l.aliq_icms) + '%', !vazio(l.aliq_ipi) && 'IPI ' + pct(l.aliq_ipi) + '%',
      Number(l.valor_st) > 0 && 'ST R$ ' + money(l.valor_st),
      !vazio(l.aliq_cbs) && 'CBS ' + pct(l.aliq_cbs) + '%', !vazio(l.aliq_ibs) && 'IBS ' + pct(l.aliq_ibs) + '%'
    ].filter(Boolean).join(' · ');
    const sit = l => l.situacao === 'nao_fornece' ? '<b style="color:var(--red)">Não fornece</b>' : l.situacao === 'sem_preco' ? '<span style="color:var(--text-faint)">sem preço</span>' : '';
    const alertas = (L.alertas || []).concat(conf.avisos);
    box.querySelector('.lp-res').innerHTML = `
      <div class="lp-grid">
        <div><b>Emitente</b><br>${h(F.nome || '—')}${F.cnpj ? `<span class="lp-sub">CNPJ ${h(F.cnpj)}${F.uf ? ' · ' + h(F.uf) : ''}</span>` : ''}${F.contato ? `<span class="lp-sub">Atendido por ${h(F.contato)}${F.telefone ? ' · ' + h(F.telefone) : ''}</span>` : ''}</div>
        <div><b>Proposta</b><br>nº ${h(P.numero || '—')} · ${dataBR(P.data)}<span class="lp-sub">Para: ${h(CL.nome || '—')}${CL.cnpj ? ' · ' + h(CL.cnpj) : ''}</span></div>
        <div><b>Pagamento / validade</b><br>${h(C.condicao_pagamento || '—')}<span class="lp-sub">Validade: ${h(C.validade_texto || 'não informada')}${C.validade_data ? ' → ' + dataBR(C.validade_data) : ''}</span></div>
        <div><b>Entrega / frete</b><br>${h(C.prazo_entrega || '—')}<span class="lp-sub">Frete: ${C.frete_tipo && C.frete_tipo !== 'nao_informado' ? h(C.frete_tipo) : 'não informado'}${!vazio(C.frete_valor) ? ' · R$ ' + money(C.frete_valor) : ''}${C.transportadora ? ' · ' + h(C.transportadora) : ''}</span></div>
        <div><b>Totais impressos</b><br>Produtos R$ ${vazio(T.total_produtos) ? '—' : money(T.total_produtos)} · Total R$ ${vazio(T.total_geral) ? '—' : money(T.total_geral)}
          <span class="lp-sub">IPI ${vazio(T.total_ipi) ? '—' : money(T.total_ipi)} · ST ${vazio(T.total_st) ? '—' : money(T.total_st)}${Number(T.difal_partilha_icms) > 0 ? ' · Partilha ICMS/DIFAL ' + money(T.difal_partilha_icms) : ''}${Number(T.desconto) > 0 ? ' · Desconto ' + money(T.desconto) : ''}</span>
          <span class="lp-sub">Soma das linhas lidas: R$ ${money(conf.soma)}</span></div>
      </div>
      ${alertas.length ? `<div class="lp-aviso"><b>⚠ Atenção antes de lançar</b><ul>${alertas.map(a => `<li>${h(a)}</li>`).join('')}</ul></div>` : `<div class="lp-aviso lp-ok">Contas conferidas: as linhas batem com o total impresso.</div>`}
      ${(L.observacoes || []).length || C.faturamento ? `<div class="lp-obs"><b>Observações da proposta</b><ul>${(C.faturamento ? [`Faturamento: ${C.faturamento}`] : []).concat(L.observacoes || []).map(o => `<li>${h(o)}</li>`).join('')}</ul></div>` : ''}
      <div class="table-scroll" style="max-height:340px;overflow:auto"><table class="data lp-tab"><thead><tr>
        <th>Linha</th><th>Na proposta</th><th class="num">Qtd.</th><th class="num">Unitário</th><th class="num">Total</th><th>Item do certame</th></tr></thead><tbody>
        ${conf.linhas.map(l => `<tr class="${l._avisos.length || ['baixa', 'nenhuma'].includes(l.vinculo_confianca) ? 'alerta' : ''} ${l.situacao !== 'cotado' ? 'fora' : ''}">
          <td>${h(l.linha || l._k + 1)}</td>
          <td style="min-width:200px">${h(l.descricao || '—')} ${sit(l)}<span class="lp-sub">${[l.codigo && 'Cód. ' + l.codigo, l.marca, l.prazo_entrega && 'Entrega: ' + l.prazo_entrega].filter(Boolean).map(h).join(' · ')}</span>
            ${impostos(l) ? `<span class="lp-sub">${h(impostos(l))}</span>` : ''}${l.observacao ? `<span class="lp-sub">${h(l.observacao)}</span>` : ''}
            ${l._avisos.map(a => `<span class="lp-warn">⚠ ${h(a)}</span>`).join('')}</td>
          <td class="n">${vazio(l.quantidade) ? '—' : num(l.quantidade)}${l.unidade ? ' ' + h(l.unidade) : ''}</td>
          <td class="n">${vazio(l.preco_unitario) ? '—' : preco(l.preco_unitario)}</td>
          <td class="n">${vazio(l.preco_total) ? '—' : money(l.preco_total)}</td>
          <td><select data-lpv="${l._k}">${opcoes(l)}</select><span class="lp-sub"><span class="lp-conf ${h(l.vinculo_confianca)}">${h(l.vinculo_confianca)}</span> ${h(l.vinculo_motivo || '')}</span></td>
        </tr>`).join('')}
      </tbody></table></div>
      <div class="lp-faltam lp-sub" style="margin-top:6px"></div>
      <div class="lp-opc">
        <label title="IPI e ST são pagos por fora do preço: somar dá o custo real de compra para comparar com quem cotou com imposto incluso"><input type="checkbox" class="lp-somar" ${temImpostoFora ? 'checked' : ''}> Somar IPI e ST ao preço unitário</label>
        <label><input type="checkbox" class="lp-subst" checked> Substituir o que já está preenchido</label>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
        <button class="btn small ghost lp-descartar">Descartar leitura</button>
        <button class="btn small primary lp-aplicar">⤓ Aplicar no lançamento</button>
      </div>`;
    const faltam = () => {
      const usados = new Set($$('[data-lpv]', box).map(s => Number(s.value)).filter(Boolean));
      const f = itens.filter(i => !usados.has(i.id));
      const dup = $$('[data-lpv]', box).map(s => s.value).filter(Boolean).filter((v, i, a) => a.indexOf(v) !== i);
      box.querySelector('.lp-faltam').innerHTML =
        (f.length ? `Itens do certame sem linha na proposta (ficam em branco): ${f.map(i => h(i.insumo)).join('; ')}.` : 'Todos os itens do certame têm uma linha da proposta.') +
        (dup.length ? ` <b style="color:var(--red)">Há item do certame vinculado a mais de uma linha — só a primeira será usada.</b>` : '');
    };
    $$('[data-lpv]', box).forEach(s => s.addEventListener('change', faltam));
    faltam();
    box.querySelector('.lp-descartar').addEventListener('click', () => { box.querySelector('.lp-res').innerHTML = ''; });
    box.querySelector('.lp-aplicar').addEventListener('click', () => aplicar(box, R, ctx));
  }

  /* ---------- preencher o formulário de resposta ---------- */
  function aplicar(box, R, ctx){
    const bd = ctx.bd, L = R.leitura, C = L.condicoes || {}, conf = box._conf;
    const somar = box.querySelector('.lp-somar').checked, subst = box.querySelector('.lp-subst').checked;
    const set = (el, v) => { if (!el) return; if (subst || !String(el.value || '').trim()) el.value = v; };
    const usados = new Set();
    let nPreco = 0, nNd = 0;
    conf.linhas.forEach(l => {
      const id = Number(($(`[data-lpv="${l._k}"]`, box) || {}).value);
      if (!id || usados.has(id)) return;
      usados.add(id);
      const v = $(`[data-v="${id}"]`, bd), m = $(`[data-m="${id}"]`, bd), nd = $(`[data-nd="${id}"]`, bd), o = $(`[data-o="${id}"]`, bd);
      const tr = v && v.closest('tr'); if (tr) tr.classList.add('lp-aplicado');
      const obs = [l.codigo && 'Cód. ' + l.codigo, l.prazo_entrega && 'Entrega: ' + l.prazo_entrega,
        l.ncm && 'NCM ' + l.ncm, !vazio(l.aliq_icms) && 'ICMS ' + pct(l.aliq_icms) + '%'].filter(Boolean);
      if (l.situacao === 'nao_fornece') {
        if (nd && (subst || !nd.checked)) { nd.checked = true; nNd++; }
        if (subst && v) v.value = '';
        set(o, ['Não fornece'].concat(l.observacao ? [l.observacao] : []).join(' · '));
        return;
      }
      if (l.situacao !== 'cotado' || vazio(l.preco_unitario)) { if (subst && v) v.value = ''; if (subst && nd) nd.checked = false; return; }
      let unit = Number(l.preco_unitario);
      const q = Number(l.quantidade) || 0;
      if (somar) {
        const ipiU = Number(l.valor_ipi) > 0 && q ? Number(l.valor_ipi) / q : unit * (Number(l.aliq_ipi) || 0) / 100;
        const stU = Number(l.valor_st) > 0 && q ? Number(l.valor_st) / q : 0;
        if (ipiU > 0 || stU > 0) obs.push(`preço ${preco(unit)} + IPI ${preco(ipiU)} + ST ${preco(stU)} por unidade`);
        unit += ipiU + stU;
      } else {
        if (Number(l.aliq_ipi) > 0) obs.push('+ IPI ' + pct(l.aliq_ipi) + '% por fora');
        if (Number(l.valor_st) > 0) obs.push('+ ST R$ ' + money(l.valor_st) + ' por fora');
      }
      if (l.observacao) obs.push(l.observacao);
      l._avisos.forEach(w => obs.push('⚠ ' + w));
      set(v, (Math.round(unit * 10000) / 10000).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }));
      if (nd && subst) nd.checked = false;
      if (l.marca) set(m, l.marca);
      if (!vazio(l.aliq_cbs)) set($(`[data-cbs="${id}"]`, bd), pct(l.aliq_cbs));
      if (!vazio(l.aliq_ibs)) set($(`[data-ibs="${id}"]`, bd), pct(l.aliq_ibs));
      set(o, obs.join(' · '));
      nPreco++;
    });
    if (C.prazo_entrega) set($('#mlPrazo', bd), C.prazo_entrega);
    if (C.condicao_pagamento) set($('#mlPag', bd), C.condicao_pagamento);
    if (C.validade_data) set($('#mlVal', bd), C.validade_data);
    if (!vazio(C.frete_valor)) set($('#mlFrete', bd), money(C.frete_valor));
    const P = L.proposta || {}, T = L.totais || {};
    const resumo = [
      `Proposta ${P.numero ? 'nº ' + P.numero + ' ' : ''}${P.data ? 'de ' + dataBR(P.data) + ' ' : ''}lida do arquivo "${ctx.arquivo}".`,
      C.frete_tipo && C.frete_tipo !== 'nao_informado' ? 'Frete ' + C.frete_tipo + '.' : '',
      C.validade_texto ? 'Validade: ' + C.validade_texto + '.' : 'Validade não informada na proposta.',
      Number(T.difal_partilha_icms) > 0 ? `Partilha ICMS/DIFAL informada: R$ ${money(T.difal_partilha_icms)}.` : '',
      C.faturamento ? 'Faturamento: ' + C.faturamento + '.' : '',
    ].filter(Boolean).join(' ');
    const extras = (L.observacoes || []).concat((L.alertas || []).map(a => '⚠ ' + a));
    const obsGeral = [resumo].concat(extras.map(x => '- ' + x)).join('\n');
    const mlObs = $('#mlObs', bd);
    if (mlObs) mlObs.value = subst || !mlObs.value.trim() ? obsGeral : mlObs.value.trim() + '\n' + obsGeral;
    const aviso = box.querySelector('.lp-aplicou');
    aviso.innerHTML = `<div class="lp-aviso lp-ok">Aplicado: <b>${nPreco}</b> preço(s)${nNd ? ` e <b>${nNd}</b> “não fornece”` : ''}, condições e observações. Confira o regime tributário e os campos abaixo e clique em <b>Salvar resposta</b>.${C.validade_data ? '' : ' <b>A proposta não traz validade: preencha a data.</b>'}</div>`;
    box.querySelector('.lp-res').innerHTML = '';
    const tab = $('table.data:not(.lp-tab)', bd); if (tab) tab.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- montagem dentro do modal "Lançar resposta" ---------- */
  function montar(bd, ctx){
    estilo();
    const box = $('#mlLeitor', bd);
    if (!box) return;
    box.className = 'lp-box';
    box.innerHTML = `<div class="lp-top">
        <label class="btn small primary lp-arq">📄 Ler proposta do fornecedor<input type="file" accept=".pdf,image/*,.xlsx,.xls,.csv,.ods"></label>
        <span class="lp-dica">O fornecedor mandou a própria proposta? Escolha o PDF (mesmo escaneado), a foto ou a planilha: preços, impostos, prazos e condições vêm preenchidos para você conferir.</span>
      </div><div class="lp-aplicou"></div><div class="lp-res"></div>`;
    const inp = box.querySelector('input[type=file]');
    inp.addEventListener('change', async () => {
      const file = inp.files && inp.files[0];
      inp.value = '';
      if (!file) return;
      const res = box.querySelector('.lp-res');
      box.querySelector('.lp-aplicou').innerHTML = '';
      res.innerHTML = `<div class="lp-carregando">⏳ Lendo “${h(file.name)}”… propostas longas ou escaneadas levam até 1–2 minutos.</div>`;
      try {
        const arquivo = await corpoArquivo(file);
        const R = await chamarFuncao({ convite_id: ctx.convite.id, arquivo });
        if (!R || !R.leitura) throw new Error('A leitura voltou vazia.');
        render(box, R, Object.assign({}, ctx, { bd, arquivo: file.name }));
      } catch (e) {
        console.error('ler-proposta', e);
        res.innerHTML = `<div class="lp-aviso" style="border-color:var(--red)">Não foi possível ler a proposta: ${h(e.message || e)}</div>`;
      }
    });
  }

  window.LEITOR_PROPOSTA = { montar, _conferir: conferir };
})();
