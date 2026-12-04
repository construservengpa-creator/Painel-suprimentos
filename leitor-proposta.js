/* ============================================================
   LEITOR UNIVERSAL DE PROPOSTAS — Cotação de preços (certame)
   ============================================================
   Quando o fornecedor não preenche o link e manda a própria proposta
   (PDF do ERP dele, PDF escaneado, foto, planilha), o comprador escolhe o
   arquivo na tela "Lançar resposta" e o leitor:
     1. lê o arquivo no próprio navegador, sem custo e sem enviar a
        proposta para fora: PDF com texto pelo pdf.js; PDF escaneado e foto
        por OCR (Tesseract.js, português), depois de apagar as linhas da
        tabela; planilha pelo XLSX;
     2. interpreta as linhas (leitor-proposta-nucleo.js): acha em cada
        linha os três números em que qtd × unitário = total (a conta escolhe
        a leitura certa quando o OCR troca vírgula, ponto ou um dígito),
        usa as colunas do cabeçalho, completa o número ilegível pelos outros
        dois e confere a soma com o total impresso;
     3. mostra o que foi lido: itens, preços, impostos (ICMS, IPI, ST, DIFAL),
        NCM/CFOP, prazos, pagamento, validade, frete, observações e alertas,
        com avisos por linha e o vínculo de cada linha com um item do
        certame, que o comprador pode trocar;
     4. "Aplicar no lançamento" preenche os campos do formulário de resposta.
   Nada é salvo pelo leitor: o comprador confere e clica em "Salvar resposta".
   Veja supabase/LER-PROPOSTA.md.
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

  /* ---------- bibliotecas gratuitas (carregadas só quando usadas) ---------- */
  function script(urls){
    return new Promise((ok, falha) => {
      let i = 0;
      (function prox(){
        if (i >= urls.length) return falha(new Error('Não consegui baixar o leitor (verifique a internet) — tente de novo.'));
        const sc = document.createElement('script');
        sc.src = urls[i++]; sc.onload = ok; sc.onerror = () => { sc.remove(); prox(); };
        document.head.appendChild(sc);
      })();
    });
  }
  let _tess = null;
  async function workerOcr(){
    if (!window.Tesseract) await script(['https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js', 'https://unpkg.com/tesseract.js@5.1.1/dist/tesseract.min.js']);
    if (!_tess) _tess = (async () => {
      const w = await Tesseract.createWorker('por', 1);
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return w;
    })().catch(e => { _tess = null; throw e; });
    return _tess;
  }
  async function garantirPdfJs(){
    if (typeof window.garantirPdf === 'function') await window.garantirPdf();
    if (typeof pdfjsLib === 'undefined') {
      await script(['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js']);
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
  }

  /* ---------- palavras → linhas (x e y de 0 a 1) ---------- */
  function agruparLinhas(palavras, pg, tolY){
    const ord = palavras.slice().sort((a, b) => a.yc - b.yc);
    const linhas = [];
    ord.forEach(p => {
      const l = linhas.find(l => Math.abs(l.yc - p.yc) < Math.max(tolY, Math.min(l.h, p.h) * 0.45));
      if (l) { l.toks.push(p); l.yc = (l.yc * (l.toks.length - 1) + p.yc) / l.toks.length; l.h = Math.max(l.h, p.h); }
      else linhas.push({ pg, yc: p.yc, h: p.h, toks: [p] });
    });
    return linhas.map(l => ({ pg, y: l.yc, toks: l.toks.sort((a, b) => a.x0 - b.x0).map(t => ({ x0: t.x0, x1: t.x1, s: t.s })) }));
  }

  /* ---------- OCR: apaga as linhas da tabela antes de ler (sem isso o OCR confunde grade com letras) ---------- */
  function limparGrade(cv){
    const ctx = cv.getContext('2d'), w = cv.width, hgt = cv.height;
    const img = ctx.getImageData(0, 0, w, hgt), d = img.data;
    const esc = new Uint8Array(w * hgt);
    for (let k = 0, p = 0; k < w * hgt; k++, p += 4) esc[k] = (d[p] * 0.299 + d[p + 1] * 0.587 + d[p + 2] * 0.114) < 150 ? 1 : 0;
    const apagar = new Uint8Array(w * hgt), minH = Math.round(w * 0.04), minV = Math.round(hgt * 0.028);
    for (let y = 0; y < hgt; y++) { let x = 0; while (x < w) { if (!esc[y * w + x]) { x++; continue; } const s0 = x; while (x < w && esc[y * w + x]) x++; if (x - s0 >= minH) for (let k = s0; k < x; k++) apagar[y * w + k] = 1; } }
    for (let x = 0; x < w; x++) { let y = 0; while (y < hgt) { if (!esc[y * w + x]) { y++; continue; } const s0 = y; while (y < hgt && esc[y * w + x]) y++; if (y - s0 >= minV) for (let k = s0; k < y; k++) apagar[k * w + x] = 1; } }
    for (let k = 0, p = 0; k < w * hgt; k++, p += 4) { const v = esc[k] && !apagar[k] ? 0 : 255; d[p] = d[p + 1] = d[p + 2] = v; d[p + 3] = 255; }
    ctx.putImageData(img, 0, 0);
    return cv;
  }
  async function ocrCanvas(cv, pg){
    const w = await workerOcr();
    const { data } = await w.recognize(limparGrade(cv), {}, { blocks: true, text: false });
    const palavras = [];
    const mediana = arr => { const o = arr.slice().sort((a, b) => a - b); return o.length ? o[Math.floor(o.length / 2)] : 0; };
    (data.blocks || []).forEach(b => (b.paragraphs || []).forEach(p => (p.lines || []).forEach(l => {
      const ws = (l.words || []).filter(wd => wd.text && wd.text.trim() && wd.confidence >= 15).map(wd => {
        const bb = wd.bbox;
        return { s: wd.text.trim(), x0: bb.x0 / cv.width, x1: bb.x1 / cv.width, yc: (bb.y0 + bb.y1) / 2 / cv.height, h: (bb.y1 - bb.y0) / cv.height };
      });
      // palavras da mesma linha do OCR ficam juntas: todas com o centro (mediana) da linha
      const yl = mediana(ws.map(w => w.yc));
      ws.forEach(w => { w.yc = yl; palavras.push(w); });
    })));
    if (!palavras.length && data.words) data.words.forEach(wd => { const bb = wd.bbox; palavras.push({ s: wd.text, x0: bb.x0 / cv.width, x1: bb.x1 / cv.width, yc: (bb.y0 + bb.y1) / 2 / cv.height, h: (bb.y1 - bb.y0) / cv.height }); });
    // linhas do OCR muito próximas (uma linha da tabela quebrada em duas) se juntam
    return agruparLinhas(palavras, pg, mediana(palavras.map(w => w.h)) * 0.55);
  }
  // largura boa para o OCR: ~3000 px (≈ 300 dpi numa folha A4 deitada)
  function canvasDe(fonte, larg, alt, alvo){
    const k = Math.min(4, Math.max(1, (alvo || 3000) / Math.max(larg, alt * 0.75)));
    const cv = document.createElement('canvas');
    cv.width = Math.round(larg * k); cv.height = Math.round(alt * k);
    const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(fonte, 0, 0, cv.width, cv.height);
    return cv;
  }

  /* ---------- arquivo → linhas ---------- */
  async function linhasDoArquivo(file, aviso){
    const nome = file.name || 'proposta';
    if (/\.(xlsx|xls|ods|csv)$/i.test(nome)) {
      if (typeof window.garantirXLSX === 'function') await window.garantirXLSX();
      if (typeof XLSX === 'undefined') throw new Error('Leitor de planilhas indisponível. Salve a planilha em PDF e tente de novo.');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const linhas = [];
      wb.SheetNames.forEach((n, pg) => {
        const aoa = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' });
        const nc = Math.max(1, ...aoa.map(r => r.length));
        aoa.forEach((r, y) => {
          const toks = [];
          r.forEach((c, x) => { const s = String(c).replace(/\s+/g, ' ').trim(); if (!s) return;
            const ps = s.split(' '); ps.forEach((p, k) => toks.push({ x0: (x + k / ps.length * 0.9) / nc, x1: (x + (k + 1) / ps.length * 0.9) / nc, s: p })); });
          if (toks.length) linhas.push({ pg: pg + 1, y: y / Math.max(1, aoa.length), toks });
        });
      });
      return linhas;
    }
    if (file.type === 'application/pdf' || /\.pdf$/i.test(nome)) {
      await garantirPdfJs();
      const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const linhas = [];
      for (let pg = 1; pg <= doc.numPages; pg++) {
        const page = await doc.getPage(pg);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const chars = tc.items.reduce((s, it) => s + (it.str || '').trim().length, 0);
        if (chars >= 40) {
          aviso(`Lendo o texto da página ${pg} de ${doc.numPages}…`);
          const palavras = [];
          tc.items.forEach(it => {
            if (!it.str || !it.str.trim()) return;
            const tr = pdfjsLib.Util.transform(vp.transform, it.transform);
            const fs = Math.hypot(tr[2], tr[3]) || 8;
            const x0 = tr[4], larg = it.width || it.str.length * fs * 0.5, n = it.str.length;
            // separa as palavras de cada pedaço de texto, com a posição proporcional
            let pos = 0;
            it.str.split(/(\s+)/).forEach(p => {
              if (p.trim()) palavras.push({ s: p, x0: (x0 + larg * pos / n) / vp.width, x1: (x0 + larg * (pos + p.length) / n) / vp.width, yc: (tr[5] - fs * 0.35) / vp.height, h: fs / vp.height });
              pos += p.length;
            });
          });
          linhas.push(...agruparLinhas(palavras, pg, 0.003));
        } else {
          aviso(`Página ${pg} de ${doc.numPages} é imagem: lendo com OCR (leva alguns segundos por página)…`);
          // renderiza a ~144 dpi e amplia com suavização para ~3000 px: o pdf.js amplia escaneados "pixelados"
          // quando renderiza direto em escala alta, e o OCR erra bem mais
          const v2 = page.getViewport({ scale: Math.min(2, 3000 / vp.width) });
          const cv = document.createElement('canvas'); cv.width = Math.round(v2.width); cv.height = Math.round(v2.height);
          const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
          await page.render({ canvasContext: ctx, viewport: v2 }).promise;
          linhas.push(...await ocrCanvas(canvasDe(cv, cv.width, cv.height), pg));
        }
      }
      return linhas;
    }
    if (/^image\//.test(file.type)) {
      aviso('Lendo a imagem com OCR…');
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => falha(new Error('Não consegui abrir a imagem (formato não suportado pelo navegador).')); i.src = url; });
        return await ocrCanvas(canvasDe(img, img.naturalWidth, img.naturalHeight), 1);
      } finally { URL.revokeObjectURL(url); }
    }
    throw new Error('Formato não suportado. Envie PDF, foto (JPG/PNG) ou planilha (XLSX/CSV).');
  }

  async function lerProposta(file, ctx, aviso){
    if (!window.LEITOR_PROPOSTA_NUCLEO) throw new Error('leitor-proposta-nucleo.js não carregou.');
    const linhas = await linhasDoArquivo(file, aviso);
    aviso('Montando a proposta…');
    const itens = (ctx.itens || []).map((i, k) => ({ id: i.id, ordem: i.ordem != null ? i.ordem : k, insumo: i.insumo, detalhe: i.detalhe || null, unidade: i.unidade || null, quantidade: Number(i.quantidade) }));
    const leitura = window.LEITOR_PROPOSTA_NUCLEO.interpretar(linhas, itens);
    return { leitura, itens_certame: itens, _linhas: linhas };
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
      if (l.alerta_leitura) w.push(l.alerta_leitura);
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
      res.innerHTML = `<div class="lp-carregando">⏳ Lendo “${h(file.name)}”…</div>`;
      const aviso = t => { const el = res.querySelector('.lp-carregando'); if (el) el.textContent = '⏳ ' + t; };
      try {
        const R = await lerProposta(file, ctx, aviso);
        render(box, R, Object.assign({}, ctx, { bd, arquivo: file.name }));
      } catch (e) {
        console.error('leitor-proposta', e);
        res.innerHTML = `<div class="lp-aviso" style="border-color:var(--red)">Não foi possível ler a proposta: ${h(e.message || e)}</div>`;
      }
    });
  }

  window.LEITOR_PROPOSTA = { montar, ler: lerProposta, _conferir: conferir };
})();
