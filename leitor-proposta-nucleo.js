/* ============================================================
   LEITOR DE PROPOSTAS — núcleo de interpretação (sem custo, sem servidor)
   ============================================================
   Recebe as LINHAS de texto do documento, com a posição de cada palavra
   (vindas do pdf.js, do OCR Tesseract ou de uma planilha), e monta a
   proposta: itens, preços, impostos, condições, observações e alertas, e o
   vínculo de cada linha com um item do certame.

   Não depende do layout do fornecedor:
     • uma linha é ITEM quando tem três números em que  qtd × unitário = total
       (a própria conta confirma a leitura — se o OCR errar um dígito, a
       conta não fecha e a linha vira alerta);
     • linhas numeradas sem preço (0006, 0007…) entram como "sem preço" ou
       "não fornece" ("não dispomos", "sem estoque"…);
     • o cabeçalho da tabela (Código, Descrição, Marca, NCM, IPI, ICM,
       Entrega…), quando existe, diz em que coluna está cada campo;
     • condições (pagamento, validade, prazo, frete, totais) por rótulo, na
       mesma linha ou logo abaixo dele.
   Formato de entrada:  linhas = [{ pg, y, toks: [{ x0, x1, s }] }]
   com x e y de 0 a 1 (fração da largura/altura da página).
   ============================================================ */
(function(raiz){
  'use strict';

  /* ---------- números brasileiros ---------- */
  const RX_NUM = /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;
  function limpaNum(s){
    let t = String(s || '').replace(/^[R$|(\[]+|[|)\]%:;]+$/g, '').replace(/^R\$/, '');
    if (/^[\dOoIl.,]+$/.test(t) && /\d/.test(t)) t = t.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
    return t;
  }
  function num(s){
    const t = limpaNum(s);
    if (!RX_NUM.test(t)) return null;
    const n = Number(t.replace(/\./g, '').replace(',', '.'));
    return isFinite(n) ? n : null;
  }
  const temDecimal = s => /,\d+$/.test(limpaNum(s));
  // Leituras possíveis de um número. O OCR troca vírgula por ponto e às vezes some com o separador:
  // "28.000" pode ser 28 (vírgula lida como ponto) ou 28000; "84000" pode ser 8,4000 (D = casas decimais do documento).
  // A conta qtd × unitário = total decide qual leitura vale.
  function leituras(s, D, semSep){
    const t = limpaNum(s);
    const out = [];
    const add = (v, dec, pen) => { if (isFinite(v) && !out.some(o => Math.abs(o.v - v) < 1e-9)) out.push({ v, dec, pen }); };
    if (/^\d+$/.test(t)) {
      add(Number(t), false, 0);
      if (semSep && D >= 2 && t.length > D) add(Number(t) / Math.pow(10, D), true, 2);
      return out;
    }
    const m = t.match(/^(\d{1,3}(?:[.,]\d{3})*|\d+)[.,](\d+)$/);
    if (!m) return out;
    const sep = t[t.length - m[2].length - 1], ult = m[2].length;
    const inteiro = Number(m[1].replace(/[.,]/g, ''));
    const decimal = Number(m[1].replace(/[.,]/g, '') + '.' + m[2]);
    if (sep === ',') { add(decimal, true, 0); if (ult === 3) add(Number(t.replace(/[.,]/g, '')), false, 2); }
    else if (ult === 3 && /^\d{1,3}(\.\d{3})+$/.test(t)) { add(Number(t.replace(/\./g, '')), false, 0); add(decimal, true, 1); }
    else { add(decimal, true, ult === D ? 0.5 : 1); }
    void inteiro;
    return out;
  }
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const iso = (d, m, a) => `${a.length === 2 ? '20' + a : a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const somaDias = (isoData, dias) => { const d = new Date(isoData + 'T12:00:00'); d.setDate(d.getDate() + dias); return d.toISOString().slice(0, 10); };

  /* ---------- preparo das linhas ---------- */
  // junta milhares quebrados pelo OCR ("7 623,0000", "10.692 ,0000") e descarta lixo de borda de tabela
  // última palavra da descrição/marca: a última com letras que ainda tem número (preço) depois dela
  // (sobras do OCR no fim da linha, como "ce", "too", não contam)
  function fimDoTexto(toks){
    // palavras depois de um valor com casas decimais são sobras de outras colunas (CST "ce", "cce"), não descrição
    const primDec = toks.findIndex(t => /^\d{1,3}(\.\d{3})*,\d{2,}$|^\d+,\d{2,}$|^\d+(\.\d{3})*\.\d{2}$/.test(limpaNum(t.s)));
    let ult = -1;
    toks.forEach((t, i) => { if ((primDec < 0 || i < primDec) && /[A-Za-zÀ-ú]{3,}/.test(t.s) && toks.slice(i + 1).some(o => (o.s.match(/\d/g) || []).length >= 3)) ult = i; });
    if (ult < 0) toks.forEach((t, i) => { if (/[A-Za-zÀ-ú]{3,}/.test(t.s) && ult < 0) ult = i; });
    return ult;
  }
  function prepararTokens(toks, D){
    const ord = toks.slice().sort((a, b) => a.x0 - b.x0).map(t => ({ x0: t.x0, x1: t.x1, s: String(t.s || '').trim() }))
      .filter(t => t.s && !/^[|\-—–_=~'"`.,:;!]+$/.test(t.s));
    // zona de preços: depois da última palavra (descrição/marca)
    const ultTexto = fimDoTexto(ord);
    const out = [];
    ord.forEach((t, k) => {
      const ant = out[out.length - 1];
      if (ant && t.x0 - ant.x1 < 0.02) {
        const a = limpaNum(ant.s), b = limpaNum(t.s), perto = t.x0 - ant.x1 < 0.012, zona = k > ultTexto + 1;
        const junta = v => { ant.s = v; ant.x1 = t.x1; };
        // "7 623,0000", "10.692 ,0000"
        if (perto && /^\d{1,3}(\.\d{3})*$/.test(a) && /^\d{3}(\.\d{3})*,\d+$/.test(b)) return junta(a + '.' + b);
        if (perto && /^\d{1,3}(\.\d{3})*$/.test(a) && /^,\d+$/.test(b)) return junta(a + b);
        // na zona de preços o OCR quebra o número em pedaços: "26 082 0000", "12 006. 0000", "77 0000"
        if (zona && /^\d{1,3}(\.\d{3})*$/.test(a) && /^\d{3}\.?$/.test(b)) return junta(a + '.' + b.replace('.', ''));
        // "506 00", "3.000 00" com 2 casas
        if (zona && D === 2 && /^(\d{1,3}(\.\d{3})+|\d{1,6})$/.test(a) && /^00$/.test(b)) return junta(a + ',' + b);
        if (zona && D >= 3 && /^(\d{1,3}(\.\d{3})*|\d+)[.,]?$/.test(a) && new RegExp('^[.,]?\\d{' + D + '}$').test(b)) return junta(a.replace(/[.,]$/, '') + ',' + b.replace(/^[.,]/, ''));
        // "0,84 00" → "0,8400"
        if (zona && t.x0 - ant.x1 < 0.006 && /^\d+(\.\d{3})*,\d{1,3}$/.test(a) && /^\d{1,3}$/.test(b)) return junta(a + b);
      }
      out.push(t);
    });
    return out;
  }
  const textoLinha = l => l.toks.map((t, i) => (i && t.x0 - l.toks[i - 1].x1 > 0.02 ? '   ' : (i ? ' ' : '')) + t.s).join('');

  /* ---------- cabeçalho da tabela ---------- */
  const CAMPOS = [
    ['item',      /^(item|it|seq|n[º°o]?)\.?$/],
    ['qtd',       /^(quant|qtd|qtde|quantidade|qde)\.?/],
    ['un',        /^(un|und|unid|unidade|um)\.?$/],
    ['entrega',   /^(entrega|prazo|disp)/],
    ['codigo',    /^(c[oó]d|codigo|refer|ref\.?$|part)/],
    ['descricao', /^(descri|produto|especifica|material|mercadoria)/],
    ['marca',     /^(marca|fabric|proced)/],
    ['unit',      /^(unit|unit[aá]rio|vl\.?unit|v\.?unit|pre[çc]o\s*unit)/],
    ['total',     /^(total|vl\.?total|v\.?total|subtotal)/],
    ['ncm',       /^(ncm|ncm\/sh|classif)/],
    ['ipi',       /^ipi$/],
    ['icms',      /^(icm|icms)$/],
  ];
  function lerCabecalho(l){
    const achados = {};
    l.toks.forEach((t, i) => {
      const s = t.s.toLowerCase().replace(/[^a-zà-ú0-9./]/g, '');
      for (const [campo, rx] of CAMPOS) {
        if (!rx.test(s)) continue;
        // "Preço Total" de peso não conta; "Peso Total(Kg)" é outra coisa
        if (campo === 'total' && i && /^peso/i.test(l.toks[i - 1].s)) return;
        if (achados[campo]) return;
        const x0 = i && (campo === 'unit' || campo === 'total') && /^(pre[çc]o|valor|vl)\.?$/i.test(l.toks[i - 1].s) ? l.toks[i - 1].x0 : t.x0;
        achados[campo] = { x0, x1: t.x1, c: (x0 + t.x1) / 2 };
        return;
      }
    });
    const n = Object.keys(achados).length;
    return n >= 3 && (achados.descricao || achados.codigo) && (achados.unit || achados.total || achados.qtd) ? achados : null;
  }
  // campo de cada palavra = coluna do cabeçalho mais próxima
  function colunaDe(cab, t){
    if (!cab) return null;
    const c = (t.x0 + t.x1) / 2;
    let melhor = null, d = Infinity;
    for (const k in cab) {
      const col = cab[k];
      const dist = c < col.x0 ? col.x0 - c : c > col.x1 ? c - col.x1 : 0;
      if (dist < d) { d = dist; melhor = k; }
    }
    return d < 0.06 ? melhor : null;
  }

  /* ---------- linha de item ---------- */
  const RX_NAO = /n[aã]o\s*(dispomos|temos|trabalhamos|fornecemos|cotamos|possu[ií]mos)|sem\s*estoque|indispon[ií]vel|n[aã]o\s*cotad|em\s*falta/i;
  const RX_TOTAIS = /total\s*(d[oa]s?\s*)?(produtos|cota|proposta|geral|do\s*ipi|c\/|da\s*st)|valor\s*total|subtotal|tt\s*c\/|desconto|frete/i;
  const ehCodigo = s => /[0-9]/.test(s) && s.replace(/[^A-Za-z0-9]/g, '').length >= 3 && !temDecimal(s) && !/^\d{1,3}$/.test(s);

  // dígitos que o OCR costuma confundir
  const PARECIDOS = { 0: '869', 1: '47', 2: '7', 3: '8', 4: '1', 5: '68', 6: '58', 7: '12', 8: '0365', 9: '08' };
  function variantesOcr(s){
    const t = limpaNum(s), out = new Set();
    if (t.replace(/\D/g, '').length < 3) return [];
    for (let k = 0; k < t.length; k++) {
      if (!/\d/.test(t[k])) continue;
      out.add(t.slice(0, k) + t.slice(k + 1));                       // dígito a mais
      for (const c of PARECIDOS[t[k]] || '') out.add(t.slice(0, k) + c + t.slice(k + 1)); // dígito trocado
    }
    out.delete(t);
    return [...out];
  }
  function trioPreco(toks, D, comVariantes, cab){
    // depois da última palavra (marca), um número sem separador pode ser preço que perdeu a vírgula
    const ultTexto = fimDoTexto(toks);
    const nums = [];
    toks.forEach((t, i) => {
      leituras(t.s, D, i > ultTexto).forEach(o => nums.push({ i, v: o.v, dec: o.dec, pen: o.pen, s: t.s }));
      if (comVariantes && i > ultTexto && /[.,]\d+$/.test(limpaNum(t.s)))
        variantesOcr(t.s).forEach(vs => leituras(vs, D, false).forEach(o => { if (o.dec) nums.push({ i, v: o.v, dec: true, pen: o.pen + 4, s: t.s, variante: vs }); }));
    });
    let melhor = null, segundo = null;
    for (let b = 0; b < nums.length; b++) for (let c = 0; c < nums.length; c++) {
      const u = nums[b], t = nums[c];
      if (t.i <= u.i || !u.dec || !t.dec || t.v <= 0 || u.v <= 0 || (u.variante && t.variante)) continue;
      for (let a = 0; a < nums.length; a++) {
        const q = nums[a];
        if (q.i >= u.i || (q.i === 0 && /^0\d{2,3}$/.test(q.s)) || q.v <= 0 || q.v > 1e6 || q.variante || (!q.dec && String(limpaNum(q.s)).length > 6)) continue;
        if (Math.abs(q.v * u.v - t.v) > Math.max(0.011, t.v * 0.0006)) continue;
        // prefere unitário e total vizinhos, a quantidade perto deles e a leitura "normal" de cada número
        let nota = (t.i - u.i === 1 ? 0 : 10) + (u.i - q.i) + (q.pen + u.pen + t.pen) * 3;
        // com cabeçalho: cada número na sua coluna
        if (cab) {
          if (cab.qtd && colunaDe(cab, toks[q.i]) !== 'qtd') nota += 4;
          if (cab.unit && colunaDe(cab, toks[u.i]) !== 'unit') nota += 4;
          if (cab.total && colunaDe(cab, toks[t.i]) !== 'total') nota += 4;
        }
        const cand = { q, u, t, nota };
        if (!melhor || nota < melhor.nota) { if (melhor && Math.abs(melhor.t.v - t.v) > 0.011) segundo = melhor; melhor = cand; }
        else if (Math.abs(melhor.t.v - t.v) > 0.011 && (!segundo || nota < segundo.nota)) segundo = cand;
      }
    }
    // outra leitura com total diferente (quando houve correção de dígito): o total impresso da proposta decide depois
    if (melhor && segundo && [melhor.q, melhor.u, melhor.t].some(n => n.variante)) melhor.alt = segundo;
    return melhor;
  }
  const fmtBR = v => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });

  // quando o OCR perde um dos três números: usa as colunas do cabeçalho e calcula o que falta
  function doisDeTres(toks, cab, D){
    if (!cab || !(cab.unit || cab.total)) return null;
    const ultTexto = fimDoTexto(toks);
    const pega = (campo, cond) => {
      for (let i = 0; i < toks.length; i++) {
        if (colunaDe(cab, toks[i]) !== campo || !cond(i)) continue;
        const ls = leituras(toks[i].s, D, i > ultTexto);
        if (ls.length) return { i, ls, s: toks[i].s };
      }
      return null;
    };
    const q = pega('qtd', i => i > 0 || !/^\d{4}$/.test(toks[i].s)), u = pega('unit', i => i > ultTexto - 1), t = pega('total', i => i > ultTexto - 1);
    const qv = q && (/^\d{1,4}[.,]000$/.test(limpaNum(q.s)) ? Number(limpaNum(q.s).slice(0, -4)) : q.ls[0].v);
    const uv = u && (u.ls.find(o => o.dec) || {}).v, tv = t && (t.ls.find(o => o.dec) || {}).v;
    const r = v => Math.round(v * 10000) / 10000;
    if (qv > 0 && uv > 0 && tv > 0) {
      // os três existem mas a conta não fecha: confia em qtd × unitário e avisa
      return { q: { i: q.i, v: qv }, u: { i: u.i, v: uv }, t: { i: t.i, v: r(qv * uv) }, aviso: `a conta não fechou na leitura (total lido ${fmtBR(tv)}); usei qtd × unitário — confira no documento` };
    }
    if (qv > 0 && uv > 0) return { q: { i: q.i, v: qv }, u: { i: u.i, v: uv }, t: { i: -1, v: r(qv * uv) }, aviso: 'total da linha ilegível; calculado por qtd × unitário' };
    if (qv > 0 && tv > 0) return { q: { i: q.i, v: qv }, u: { i: -1, v: r(tv / qv) }, t: { i: t.i, v: tv }, aviso: 'preço unitário ilegível; calculado por total ÷ qtd — confira no documento' };
    if (uv > 0 && tv > 0 && Math.abs(tv / uv - Math.round(tv / uv)) < 0.001) return { q: { i: -1, v: Math.round(tv / uv) }, u: { i: u.i, v: uv }, t: { i: t.i, v: tv }, aviso: 'quantidade ilegível; calculada por total ÷ unitário' };
    return null;
  }

  function lerItem(l, cab, D){
    const toks = l.toks;
    const txt = textoLinha(l);
    if (RX_TOTAIS.test(txt) && !/^\s*\d{1,4}\b/.test(txt)) return null;
    let trio = trioPreco(toks, D, false, cab) || trioPreco(toks, D, true, cab);
    let avisoLeitura = null;
    if (trio && [trio.q, trio.u, trio.t].some(n => n.variante)) {
      const v = [trio.q, trio.u, trio.t].find(n => n.variante);
      avisoLeitura = `o OCR leu "${v.s}"; corrigido para ${fmtBR(v.v)} porque é o valor que fecha a conta — confira no documento`;
    }
    if (!trio) { trio = doisDeTres(toks, cab, D); if (trio) avisoLeitura = trio.aviso; }
    const primeiro = toks[0] && /^\d{1,4}$/.test(limpaNum(toks[0].s)) ? Number(limpaNum(toks[0].s)) : null;
    if (!trio && primeiro == null) return null;
    if (!trio && !toks.some((t, i) => i > 0 && /[A-Za-zÀ-ú]{3,}/.test(t.s))) return null;

    const usados = new Set();
    if (trio) [trio.q, trio.u, trio.t].forEach(n => { if (n.i >= 0) usados.add(n.i); });
    const it = {
      linha: primeiro != null ? limpaNum(toks[0].s) : null, codigo: null, descricao: null, marca: null, unidade: null,
      quantidade: trio ? trio.q.v : null, preco_unitario: trio ? trio.u.v : null, preco_total: trio ? trio.t.v : null,
      situacao: trio ? 'cotado' : (RX_NAO.test(txt) ? 'nao_fornece' : 'sem_preco'),
      prazo_entrega: null, ncm: null, cst: null, cfop: null, aliq_icms: null, aliq_ipi: null, valor_ipi: null, valor_st: null,
      aliq_cbs: null, aliq_ibs: null, observacao: null, alerta_leitura: avisoLeitura, _pg: l.pg, _y: l.y,
    };
    if (trio && trio.alt) {
      const a = trio.alt, v = [a.q, a.u, a.t].find(n => n.variante);
      it._alt = { quantidade: a.q.v, preco_unitario: a.u.v, preco_total: a.t.v,
        alerta: v ? `o OCR leu "${v.s}"; corrigido para ${fmtBR(v.v)} porque fecha a conta da linha e o total da proposta — confira no documento`
                  : 'a leitura com correção de dígito não fechava o total da proposta; mantido o valor lido — confira no documento' };
    }
    if (primeiro != null) usados.add(0);
    if (RX_NAO.test(txt)) it.observacao = (txt.match(RX_NAO) || [''])[0].trim();

    // por coluna do cabeçalho
    const col = {};
    toks.forEach((t, i) => {
      if (usados.has(i)) return;
      let k = colunaDe(cab, t);
      // o conteúdo corrige a coluna quando a palavra cai entre dois títulos
      const palavra = /[A-Za-zÀ-ú]{3,}/.test(t.s) && !/\d/.test(t.s), cod = ehCodigo(t.s) && /\d{4,}/.test(t.s);
      if (k === 'entrega' && cod) k = 'codigo';
      else if (k === 'entrega' && palavra && !/^(IMED|IMEDIATO|DIAS?|UTEIS|ÚTEIS|PRONTA|ENTREGA)$/i.test(t.s)) k = cab.descricao ? 'descricao' : null;
      else if ((k === 'codigo' || k === 'item' || k === 'qtd') && palavra && cab.descricao) k = 'descricao';
      else if (!k && palavra && cab && cab.descricao && t.x0 > (cab.codigo || cab.descricao).x0 && t.x1 < (cab.marca || cab.unit || { x0: 1 }).x0) k = 'descricao';
      if (k) (col[k] = col[k] || []).push({ t, i });
    });
    const juntar = arr => arr ? arr.map(o => o.t.s).join(' ').trim() : '';
    const marcar = arr => arr && arr.forEach(o => usados.add(o.i));

    // quantidade sem preço: primeiro número depois do item
    if (it.quantidade == null) {
      const iq = toks.findIndex((t, i) => i > (primeiro != null ? 0 : -1) && num(t.s) != null && (!cab || !cab.qtd || colunaDe(cab, t) === 'qtd' || colunaDe(cab, t) === 'item'));
      if (iq >= 0 && !ehCodigo(toks[iq].s.replace(/,\d+$/, '')) || (iq >= 0 && temDecimal(toks[iq].s))) {
        const sq = limpaNum(toks[iq].s);
        // "28.000" / "28,000" numa coluna de quantidade = 28 (o OCR troca vírgula por ponto)
        it.quantidade = /^\d{1,4}[.,]000$/.test(sq) ? Number(sq.slice(0, -4)) : num(toks[iq].s); usados.add(iq);
      }
    }
    // entrega / prazo
    const ent = txt.match(/\b(IMED(IATO)?|PRONTA\s*ENTREGA|\d{1,3}\s*D(IAS|D|U)\b(\s*[UÚ]TEIS)?)/i);
    if (col.entrega && juntar(col.entrega)) { it.prazo_entrega = juntar(col.entrega); marcar(col.entrega); }
    else if (ent) it.prazo_entrega = ent[0];
    if (it.prazo_entrega) {
      it.prazo_entrega = it.prazo_entrega.replace(/^IMED(IATO)?$/i, 'Imediato').replace(/^(\d+)\s*D(IAS|D)?$/i, '$1 dias').replace(/[0O]/g, (c, k, s) => (/\d/.test(s[k - 1] || '') || /\d/.test(s[k + 1] || '') ? '0' : c));
      toks.forEach((t, i) => { if (it.prazo_entrega && /^(IMED|IMEDIATO|\d+\s*DIAS|\d+DIAS|DIAS)$/i.test(t.s)) usados.add(i); });
    }
    // NCM: 8 dígitos (ou 0000.00.00) depois do total
    toks.forEach((t, i) => {
      const s = t.s.replace(/[|]/g, '');
      if (!it.ncm && /^\d{4}\.?\d{2}\.?\d{2}$/.test(s) && (!trio || i > trio.t.i)) { it.ncm = s.replace(/\./g, ''); usados.add(i); }
    });
    // código
    if (col.codigo) { const c = col.codigo.filter(o => ehCodigo(o.t.s) || /^[A-Z]{1,4}\d/i.test(o.t.s)); if (c.length) { it.codigo = c.map(o => o.t.s).join(' '); marcar(c); } }
    if (!it.codigo) {
      const lim = trio ? trio.u.i : toks.length;
      for (let i = 0; i < lim; i++) if (!usados.has(i) && ehCodigo(toks[i].s) && !/^\d{1,2}([.,]\d+)?$/.test(toks[i].s)) { it.codigo = toks[i].s; usados.add(i); break; }
    }
    if (it.codigo) it.codigo = it.codigo.replace(/^[|]+|[|]+$/g, '');
    // marca
    if (col.marca) { const m = col.marca.filter(o => !usados.has(o.i) && num(o.t.s) == null); if (m.length) { it.marca = m.map(o => o.t.s).join(' '); marcar(m); } }
    // unidade
    if (col.un) { const u = col.un.filter(o => !usados.has(o.i) && /^[A-Za-z]{1,4}\.?$/.test(o.t.s)); if (u.length) { it.unidade = u[0].t.s.toUpperCase(); marcar(u); } }
    // impostos
    const pcts = toks.map((t, i) => ({ i, v: num(t.s), t })).filter(o => o.v != null && !usados.has(o.i) && o.v >= 0 && o.v <= 40 && temDecimal(o.t.s) && (!trio || o.i > trio.t.i));
    pcts.forEach(o => {
      const k = colunaDe(cab, o.t);
      if (k === 'ipi' && it.aliq_ipi == null) { it.aliq_ipi = o.v; usados.add(o.i); }
      else if ((k === 'icms' || (!cab || !cab.ipi)) && it.aliq_icms == null && o.v > 0) { it.aliq_icms = o.v; usados.add(o.i); }
    });
    const cfop = toks.find((t, i) => !usados.has(i) && /^[1-7]\.?\d{3}$/.test(t.s) && (!trio || i > trio.t.i));
    if (cfop) it.cfop = cfop.s.replace('.', '');
    // descrição: palavras na coluna Descrição ou o texto entre o código e o preço
    if (col.descricao) { const d = col.descricao.filter(o => !usados.has(o.i)); if (d.length) { it.descricao = juntar(d); marcar(d); } }
    if (!it.descricao) {
      const lim = trio ? trio.u.i : toks.length;
      const ws = [];
      for (let i = 0; i < lim; i++) if (!usados.has(i) && /[A-Za-zÀ-ú]{2,}/.test(toks[i].s) && !RX_NAO.test(toks[i].s)) ws.push(toks[i]);
      // marca sem cabeçalho: último bloco separado por espaço grande
      let corte = ws.length;
      if (!it.marca && ws.length > 1) for (let k = ws.length - 1; k > 0; k--) if (ws[k].x0 - ws[k - 1].x1 > 0.03) { corte = k; break; }
      it.descricao = ws.slice(0, corte).map(t => t.s).join(' ') || null;
      if (!it.marca && corte < ws.length) it.marca = ws.slice(corte).map(t => t.s).join(' ');
    }
    if (it.descricao) it.descricao = it.descricao.replace(RX_NAO, '').replace(/\s+/g, ' ').trim() || null;
    if (it.marca && /^(CC|SC|ST|CE|CCE)$/i.test(it.marca)) it.marca = null;
    return it;
  }

  /* ---------- condições e cabeçalho da proposta ---------- */
  function valorRotulo(linhas, rx, opts){
    opts = opts || {};
    for (let k = 0; k < linhas.length; k++) {
      const l = linhas[k], txt = l._txt;
      const m = txt.match(rx);
      if (!m) continue;
      let resto = txt.slice(m.index + m[0].length).replace(/^[\s.:\-–]+/, '');
      // corta no próximo rótulo da mesma linha
      resto = resto.split(/\s{3,}|\s(?=(Prazo|Cond|Validade|Frete|Transport|Observ|Pagamento|Entrega|Data|Vendedor|Contato)\b)/i)[0].trim();
      if (resto && (!opts.teste || opts.teste.test(resto))) return resto;
      // valor na linha de baixo, embaixo do rótulo
      const rot = l.toks.find(t => rx.test(t.s) || rx.test(l._txt.slice(0, l._txt.indexOf(t.s) + t.s.length)));
      const prox = linhas[k + 1];
      if (rot && prox && prox.pg === l.pg) {
        const abaixo = prox.toks.filter(t => t.x1 > rot.x0 - 0.03 && t.x0 < rot.x1 + 0.12).map(t => t.s).join(' ').trim();
        if (abaixo && (!opts.teste || opts.teste.test(abaixo))) return abaixo;
      }
    }
    return null;
  }
  function valorMonetario(linhas, rx){
    for (const l of linhas) {
      const m = l._txt.match(rx);
      if (!m) continue;
      const depois = l._txt.slice(m.index + m[0].length).match(/-?\d{1,3}(\.\d{3})*,\d{2,4}|\d+,\d{2,4}/);
      if (depois) return num(depois[0]);
    }
    return null;
  }
  const CNPJ = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g;

  function interpretar(linhasBrutas, itensCertame){
    // casas decimais mais usadas nos preços do documento (2 ou 4, em geral)
    const casas = {};
    // (2 ou 4; 3 casas costuma ser quantidade. Conta vírgula e ponto, porque o OCR troca um pelo outro)
    linhasBrutas.forEach(l => (l.toks || []).forEach(t => { const m = String(t.s).match(/\d[.,](\d{2}|\d{4})$/); if (m) casas[m[1].length] = (casas[m[1].length] || 0) + 1; }));
    const D = Number(Object.keys(casas).sort((a, b) => casas[b] - casas[a])[0] || 2);
    const linhas = linhasBrutas
      .map(l => ({ pg: l.pg, y: l.y, toks: prepararTokens(l.toks || [], D) }))
      .filter(l => l.toks.length)
      .sort((a, b) => a.pg - b.pg || a.y - b.y);
    linhas.forEach(l => { l._txt = textoLinha(l); });
    const texto = linhas.map(l => l._txt).join('\n');

    // itens (o cabeçalho vale para as linhas abaixo dele, na mesma página e nas seguintes)
    let cab = null, cabPg = 0, depoisDoCab = false;
    const itens = [];
    linhas.forEach(l => {
      const c = lerCabecalho(l);
      if (c) {
        // o OCR às vezes perde uma palavra do cabeçalho nesta página: herda a coluna do cabeçalho anterior se não colide com nenhuma
        if (cab) for (const k in cab) if (!c[k] && !Object.values(c).some(o => o.x0 < cab[k].x1 && cab[k].x0 < o.x1)) c[k] = cab[k];
        cab = c; cabPg = l.pg; depoisDoCab = true; return;
      }
      if (l.pg !== cabPg) depoisDoCab = false;
      const it = lerItem(l, cab, D);
      if (!it) return;
      // linha numerada sem preço só conta abaixo de um cabeçalho de tabela
      if (it.situacao !== 'cotado' && !depoisDoCab) return;
      itens.push(it);
    });
    // repetição de cabeçalho em várias páginas pode duplicar linha: tira as idênticas
    const vistos = new Set();
    const unicos = itens.filter(it => { const k = [it.linha, it.codigo, it.quantidade, it.preco_unitario].join('|'); if (it.linha && vistos.has(k)) return false; vistos.add(k); return true; });

    // cabeçalho da proposta
    const cnpjs = [...texto.matchAll(CNPJ)].map(m => m[0]);
    const linhaCliente = linhas.find(l => /cliente|destinat|raz[aã]o\s*social\s*do\s*cliente|sacado/i.test(l._txt));
    const cnpjCliente = (() => {
      if (!linhaCliente) return null;
      const k = linhas.indexOf(linhaCliente);
      for (let j = k; j < Math.min(k + 3, linhas.length); j++) { const m = linhas[j]._txt.match(CNPJ); if (m) return m[0]; }
      return null;
    })();
    const cnpjEmit = cnpjs.find(c => c.replace(/\D/g, '') !== String(cnpjCliente || '').replace(/\D/g, '')) || null;
    const nomeCliente = linhaCliente ? (linhaCliente._txt.match(/cliente\.*:?\s*(?:\d+\s*-\s*)?([A-ZÀ-Ú0-9 .&\/-]{4,}?)(\s{3,}|CNPJ|$)/i) || [])[1] : null;
    const emit = linhas.slice(0, 12).find(l => /(LTDA|S\/?A\b|EIRELI|\bME\b|COM[EÉ]RCIO|COM\.|DISTRIBUI|IND[UÚ]STRIA)/i.test(l._txt) && !/cliente/i.test(l._txt));
    const nomeEmit = emit ? emit._txt.split(/\s{3,}/).find(p => /(LTDA|S\/?A\b|EIRELI|\bME\b|COM[EÉ]RCIO|COM\.|DISTRIBUI|IND[UÚ]STRIA)/i.test(p)) : null;
    const numero = valorRotulo(linhas, /(n[uú]mero\s*(d[oa]\s*)?(or[çc]amento|proposta|cota[çc][aã]o)|(or[çc]amento|proposta|cota[çc][aã]o)\s*(n[º°o.]|:|#))/i, { teste: /^\s*[A-Z]{0,4}[\s-]?\d{2,}/i });
    const dataTxt = valorRotulo(linhas, /\b(data(\s*(de\s*)?emiss[aã]o)?)\s*:?$|\bdata\s*:/i, { teste: /\d{1,2}\/\d{1,2}\/\d{2,4}/ }) || (texto.match(/\b\d{2}\/\d{2}\/\d{4}\b/) || [])[0];
    const dm = String(dataTxt || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    const dataIso = dm ? iso(dm[1], dm[2], dm[3]) : null;

    const pagamento = valorRotulo(linhas, /(cond(i[çc][aã]o|\.)?\s*(de\s*)?pag(amento|to)?\.?|forma\s*de\s*pagamento|pagamento)\s*:/i);
    const prazoEnt = valorRotulo(linhas, /(prazo\s*(de\s*)?entrega)\s*:?/i);
    const validade = valorRotulo(linhas, /validade(\s*d[ao]\s*(proposta|or[çc]amento|cota[çc][aã]o))?\s*:?/i, { teste: /\d|vista|indeterm/i });
    let validadeData = null;
    const vd = String(validade || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    const vdias = String(validade || '').match(/(\d{1,3})\s*(dias|d\b)/i);
    if (vd) validadeData = iso(vd[1], vd[2], vd[3]);
    else if (vdias && dataIso) validadeData = somaDias(dataIso, Number(vdias[1]));
    const freteTipo = /\bFOB\b/i.test(texto) ? 'FOB' : /\bCIF\b/i.test(texto) ? 'CIF' : 'nao_informado';
    const freteValor = valorMonetario(linhas, /valor\s*do\s*frete\.*:?/i);

    const totais = {
      total_produtos: valorMonetario(linhas, /total\s*(d[oa]s?\s*)?(produtos|mercadorias|itens)\.*:?/i),
      total_ipi: valorMonetario(linhas, /total\s*do\s*ipi\.*:?/i),
      total_st: valorMonetario(linhas, /total\s*da\s*st(\/fcp\s*st)?\.*:?/i),
      desconto: valorMonetario(linhas, /desconto[^:]*:/i),
      total_geral: valorMonetario(linhas, /total\s*(da\s*cota[çc][aã]o|da\s*proposta|geral|do\s*or[çc]amento|a\s*pagar)\.*:?/i),
      difal_partilha_icms: valorMonetario(linhas, /(partilha\s*icms|difal)\.*:?/i),
    };

    // soma das linhas ≠ total impresso: se trocar a 2ª leitura de UMA linha corrigida fecha a conta, troca
    const somaLinhas = () => unicos.reduce((a, i) => a + (i.situacao === 'cotado' ? i.preco_total || 0 : 0), 0);
    const alvo = totais.total_produtos || totais.total_geral;
    if (alvo && Math.abs(somaLinhas() - alvo) > 0.011) {
      const dif = somaLinhas() - alvo;
      const troca = unicos.filter(i => i._alt && Math.abs(i.preco_total - i._alt.preco_total - dif) <= 0.011);
      if (troca.length === 1) { const i = troca[0]; Object.assign(i, { quantidade: i._alt.quantidade, preco_unitario: i._alt.preco_unitario, preco_total: i._alt.preco_total, alerta_leitura: i._alt.alerta }); }
    }
    unicos.forEach(i => { delete i._alt; });

    // observações: blocos "Observações", "Mensagens", "Importante" e frases com cláusulas comerciais
    const obs = [];
    const RX_BLOCO = /(observa[çc][oõ]es|obs\.?\s*:|mensagens?\s*fixas|importante|condi[çc][oõ]es\s*gerais)/i;
    const RX_CLAUSULA = /(troca|devolu|reserva(m)?\s*o\s*direito|faturar|faturamento|garantia|frete|retorno|avariad|reajuste|sujeito|estoque|impostos?\s*inclus|icms\s*inclus|n[aã]o\s*inclu)/i;
    linhas.forEach((l, k) => {
      if (itens.some(it => it._pg === l.pg && it._y === l.y)) return;
      if (!RX_BLOCO.test(l._txt) && RX_CLAUSULA.test(l._txt) && !(RX_TOTAIS.test(l._txt) && /\d[.,]\d{2}\b/.test(l._txt))) {
        // linha com outros campos ("Endereço de Entrega:   AS EMPRESAS … RESERVAM O DIREITO …"): fica do trecho da cláusula em diante
        const seg = l._txt.split(/\s{3,}/), k0 = seg.findIndex(x => RX_CLAUSULA.test(x));
        const frase = seg.slice(k0).join(' ').replace(/\s{2,}/g, ' ').trim();
        if (!/^\s*(transportadora|valor\s*do\s*frete)/i.test(frase)) obs.push(frase);
      }
      else if (RX_BLOCO.test(l._txt)) {
        // blocos em colunas ("Observações:" à esquerda, "Mensagens Fixas:" à direita): cada rótulo lê só a sua faixa da página
        const rot = [];
        l.toks.forEach((t, i) => { if (/^(observa[çc][oõ]es|obs\.?|mensage(m|ns)|importante|condi[çc][oõ]es)/i.test(t.s)) rot.push(i); });
        rot.forEach((i, r) => {
          const x0 = l.toks[i].x0 - 0.01, x1 = r + 1 < rot.length ? l.toks[rot[r + 1]].x0 - 0.005 : 1.01;
          const naFaixa = toks => toks.filter(t => t.x0 >= x0 && t.x1 <= x1 + 0.02);
          // o resto da linha do rótulo (depois de "Fixas:" etc.)
          const resto = naFaixa(l.toks).filter(t => t.x0 > l.toks[i].x0).filter((t, k, arr) => !(k === 0 && /:$/.test(t.s) && arr.length === 1)).map(t => t.s).join(' ').replace(/^(fixas|gerais)\s*:?\s*/i, '').trim();
          const partes = resto.length > 3 && !/^[\w\s]{0,12}:$/.test(resto) ? [resto] : [];
          let yAnt = l.y, vazias = 0;
          for (let j = k + 1; j < Math.min(k + 12, linhas.length) && linhas[j].pg === l.pg; j++) {
            if (linhas[j].y - yAnt > 0.04) break;
            const tk = naFaixa(linhas[j].toks);
            if (!tk.length) { if (++vazias >= 2) break; continue; }
            const t = tk.map(o => o.s).join(' ').trim();
            if (RX_BLOCO.test(t) || /^(endere|cliente|item\b|valor do frete|transportadora)/i.test(t)) break;
            vazias = 0; yAnt = linhas[j].y;
            partes.push(t);
          }
          const bloco = partes.join(' ').replace(/\s{2,}/g, ' ').trim();
          if (bloco.length > 8 && !/^[\d\s.,:/-]+$/.test(bloco)) obs.push(bloco);
        });
      }
    });
    const limpaObs = o => o.replace(/\s{2,}/g, ' ').trim();
    const observacoes = [...new Set(obs.map(limpaObs))].filter(o => !/^(transportadora|endere[çc]o)/i.test(o))
      // um trecho que já está dentro de outra observação não se repete
      .filter((o, k, arr) => !arr.some((x, j) => j !== k && x.length > o.length && x.includes(o))).slice(0, 12);
    const fat = observacoes.find(o => /faturar|faturamento|emitir\s*n/i.test(o));
    const outros = cnpjs.filter(c => c !== cnpjEmit && c !== cnpjCliente);
    const faturamento = fat ? fat + (/CNPJ/i.test(fat) || !outros.length ? '' : ' (CNPJs: ' + outros.join(', ') + ')') : null;

    // alertas
    const alertas = [];
    if (/troca/i.test(texto) && /base\s*de\s*troca|troca\s*da\s*pe[çc]a|casco/i.test(texto)) alertas.push('Produtos à base de troca: exige devolução da peça usada (veja prazo e frete de retorno nas observações).');
    if (fat) alertas.push('O fornecedor pode faturar por outro CNPJ: confira a empresa antes de emitir o pedido.');
    if (freteTipo === 'FOB') alertas.push('Frete FOB: o frete é por conta do comprador e não está no preço.');
    if (totais.difal_partilha_icms > 0) alertas.push(`Partilha de ICMS/DIFAL informada: R$ ${totais.difal_partilha_icms.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} (custo para quem compra de outro estado).`);
    if (unicos.some(i => i.aliq_ipi > 0) || totais.total_ipi > 0) alertas.push('Há IPI por fora do preço.');
    if (totais.total_st > 0) alertas.push('Há ICMS-ST por fora do preço.');
    if (!validade) alertas.push('A proposta não informa a validade.');
    else if (vdias && Number(vdias[1]) <= 7) alertas.push(`Validade curta: ${validade}.`);
    const nf = unicos.filter(i => i.situacao === 'nao_fornece').length, sp = unicos.filter(i => i.situacao === 'sem_preco').length;
    if (nf || sp) alertas.push(`${nf ? nf + ' item(ns) que o fornecedor não fornece' : ''}${nf && sp ? ' e ' : ''}${sp ? sp + ' item(ns) listado(s) sem preço' : ''}.`);
    if (!unicos.length) alertas.push('Nenhuma linha de item foi reconhecida. Se a proposta é foto, tente uma imagem mais nítida e reta.');

    const leitura = {
      fornecedor: { nome: nomeEmit || null, cnpj: cnpjEmit, inscricao_estadual: null, uf: null, contato: valorRotulo(linhas, /(atendido\s*por|vendedor|representante)\s*:?/i, { teste: /[A-Za-z]{3}/ }), telefone: null, email: (texto.match(/[\w.+-]+@[\w-]+\.[\w.]+/) || [])[0] || null },
      cliente: { nome: nomeCliente ? nomeCliente.trim() : null, cnpj: cnpjCliente, uf: null },
      proposta: { numero: numero ? numero.match(/[A-Z]{0,4}[\s-]?\d[\d./-]*/i)[0].trim() : null, data: dataIso, paginas_lidas: linhas.length ? linhas[linhas.length - 1].pg : 0 },
      condicoes: {
        condicao_pagamento: pagamento, prazo_entrega: prazoEnt && !/conforme|coluna/i.test(prazoEnt) ? prazoEnt : resumoPrazo(unicos, prazoEnt),
        validade_texto: validade, validade_data: validadeData, frete_tipo: freteTipo, frete_valor: freteValor, transportadora: null, faturamento,
      },
      totais,
      itens: unicos,
      observacoes,
      alertas,
    };
    vincular(leitura.itens, itensCertame || []);
    if (leitura.itens.some(i => i.item_certame_id == null && i.situacao === 'cotado')) alertas.push('Há linha cotada sem item do certame correspondente: confira os vínculos.');
    return leitura;
  }
  function resumoPrazo(itens, txt){
    const p = [...new Set(itens.map(i => i.prazo_entrega).filter(Boolean))];
    if (!p.length) return txt || null;
    if (p.length === 1) return p[0];
    const dias = p.map(x => /imed/i.test(x) ? 0 : Number((x.match(/\d+/) || [NaN])[0])).filter(n => !isNaN(n));
    const max = Math.max(...dias);
    return `Por item: ${dias.includes(0) ? 'imediato' : Math.min(...dias) + ' dias'} a ${max} dias`;
  }

  /* ---------- vínculo com os itens do certame ---------- */
  const PALAVRAS_VAZIAS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'C', 'P', 'COM', 'PARA', 'EM', 'A', 'O', 'UN', 'PC', 'PCS']);
  const palavras = s => norm(s).replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !PALAVRAS_VAZIAS.has(w));
  const codigosDe = s => (norm(s).match(/[A-Z0-9][A-Z0-9.\-\/]{2,}/g) || []).map(c => c.replace(/[.\-\/]/g, '')).filter(c => /\d/.test(c) && c.length >= 3);
  // OCR troca letras parecidas por dígitos
  const ocrNorm = s => s.replace(/\//g, '7').replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/T/g, '7');
  function notaCodigo(cod, alvos){
    if (!cod) return 0;
    const c = ocrNorm(norm(cod).replace(/[^A-Z0-9\/]/g, ''));
    let nota = 0;
    alvos.forEach(a0 => {
      const a = ocrNorm(a0);
      if (a === c) nota = Math.max(nota, 1);
      else if (c.length >= 4 && a.length >= 4 && (a.endsWith(c) || c.endsWith(a))) nota = Math.max(nota, 0.8);
      else if (c.length >= 5 && a.length >= 5 && (a.includes(c) || c.includes(a))) nota = Math.max(nota, 0.6);
    });
    return nota;
  }
  function notaTexto(a, b){
    const A = palavras(a), B = new Set(palavras(b));
    if (!A.length || !B.size) return 0;
    const comuns = A.filter(w => B.has(w) || [...B].some(x => x.length >= 4 && w.length >= 4 && (x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))));
    return comuns.length / Math.max(A.length, Math.min(B.size, 4));
  }
  function vincular(linhas, itens){
    const alvo = itens.map((i, k) => ({ i, k, cods: codigosDe((i.insumo || '') + ' ' + (i.detalhe || '')), txt: (i.insumo || '') + ' ' + (i.detalhe || '') }));
    const pares = [];
    linhas.forEach((l, lk) => alvo.forEach(a => {
      const nc = notaCodigo(l.codigo, a.cods);
      const nt = notaTexto(l.descricao, a.txt);
      const nq = l.quantidade != null && Math.abs(Number(l.quantidade) - Number(a.i.quantidade)) < 1e-6 ? 1 : 0;
      const pos = linhas.length === alvo.length ? (lk === a.k ? 1 : 0) : (Math.abs(lk / Math.max(1, linhas.length - 1) - a.k / Math.max(1, alvo.length - 1)) < 0.08 ? 0.5 : 0);
      const nota = nc * 3 + nt * 2 + nq * 0.7 + pos * 0.6;
      if (nota >= 1.2) pares.push({ lk, id: a.i.id, nota, nc, nt, nq, pos });
    }));
    pares.sort((x, y) => y.nota - x.nota);
    const usadosL = new Set(), usadosI = new Set();
    linhas.forEach(l => { l.item_certame_id = null; l.vinculo_confianca = 'nenhuma'; l.vinculo_motivo = 'nenhum item do certame parecido'; });
    pares.forEach(p => {
      if (usadosL.has(p.lk) || usadosI.has(p.id)) return;
      usadosL.add(p.lk); usadosI.add(p.id);
      const l = linhas[p.lk];
      l.item_certame_id = p.id;
      l.vinculo_confianca = p.nc >= 0.8 && (p.nt > 0 || p.nq) ? 'alta' : (p.nc >= 0.6 || (p.nt >= 0.5 && (p.nq || p.pos))) ? 'media' : 'baixa';
      l.vinculo_motivo = [p.nc >= 1 ? 'código igual' : p.nc ? 'código parecido' : '', p.nt >= 0.5 ? 'descrição parecida' : p.nt ? 'descrição com palavras em comum' : '', p.nq ? 'mesma quantidade' : '', p.pos ? 'mesma posição na lista' : ''].filter(Boolean).join(', ');
    });
  }

  const API = { interpretar, _num: num, _trio: trioPreco, _col: colunaDe, _dois: doisDeTres, _prep: prepararTokens, _cab: lerCabecalho, _vincular: vincular };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else raiz.LEITOR_PROPOSTA_NUCLEO = API;
})(typeof window !== 'undefined' ? window : globalThis);
