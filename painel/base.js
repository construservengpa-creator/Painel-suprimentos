/* ============================================================
   1. HELPERS
   ============================================================ */
function normKey(s){
  return (s==null?'':String(s))
    .normalize('NFD')
    .split('').filter(function(ch){ var c=ch.charCodeAt(0); return c<0x0300||c>0x036f; }).join('')
    .toUpperCase().replace(/[^A-Z0-9]/g,'');
}
function normLabel(s){
  return (s==null?'':String(s)).trim();
}
function parseDateBR(v){
  if(v===null||v===undefined||v==='') return null;
  if(v instanceof Date && !isNaN(v)) return v;
  const s=String(v).trim();
  const m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if(!m) return null;
  let [,d,mo,y]=m;
  y = y.length===2 ? ('20'+y) : y;
  const dt=new Date(Number(y),Number(mo)-1,Number(d));
  return isNaN(dt) ? null : dt;
}
function fmtDate(d){
  if(!d) return '—';
  const dd=String(d.getDate()).padStart(2,'0');
  const mm=String(d.getMonth()+1).padStart(2,'0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}
function parseNumBR(v){
  if(v===null||v===undefined||v==='') return 0;
  if(typeof v==='number') return v;
  let s=String(v).trim();
  if(s==='') return 0;
  // Remove qualquer coisa que não seja dígito, vírgula, ponto ou sinal de
  // menos (ex.: prefixo de moeda "R$", espaço) antes de interpretar —
  // "Valor da Nota" no Sienge vem como "R$ 3.450,00", e sem essa limpeza
  // o parseFloat falhava e o valor virava 0 silenciosamente.
  s = s.replace(/[^\d,.\-]/g,'');
  if(s==='') return 0;
  s=s.replace(/\./g,'').replace(',', '.');
  const n=parseFloat(s);
  return isNaN(n)?0:n;
}
function today0(){const d=new Date();d.setHours(0,0,0,0);return d;}
const TODAY = today0();
function prazoStatus(date){
  if(!date) return 'sem-data';
  const d=new Date(date); d.setHours(0,0,0,0);
  const diff=Math.round((d-TODAY)/86400000);
  if(diff<0) return 'atrasado';
  if(diff===0) return 'hoje';
  return 'dentro';
}
function prazoLabel(status,date){
  if(status==='sem-data') return 'Sem data definida';
  const d=new Date(date); d.setHours(0,0,0,0);
  const diff=Math.round((d-TODAY)/86400000);
  if(status==='atrasado') return `Atrasado há ${Math.abs(diff)} dia(s)`;
  if(status==='hoje') return 'No dia previsto';
  return `Dentro do prazo (${diff} dia(s))`;
}
function badge(status,customLabel){
  const map={dentro:'Dentro do prazo',hoje:'No dia',atrasado:'Fora do prazo','sem-data':'Sem data'};
  return `<span class="badge ${status}">${customLabel||map[status]||status}</span>`;
}
function lamp(status){
  const title={dentro:'Prazo de entrega: dentro do prazo (verde)',hoje:'Prazo de entrega: para hoje (amarelo)',atrasado:'Prazo de entrega: vencido (vermelho)','sem-data':'Sem data de entrega definida'};
  return `<span class="lamp ${status}" title="${title[status]||''}"></span>`;
}
function rowClass(status){
  return (status==='atrasado'||status==='hoje'||status==='dentro') ? ('row-'+status) : '';
}
function esc(s){return (s==null?'':String(s)).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

/* ---- Filtros de múltipla seleção: helpers ----
   Os <select> abaixo são "multiple". Nenhum item marcado = "Todos". */
const MULTI_FILTER_IDS = ['fSolicComprador','fSolicCentro','fSolicPrazo','fSolicMaterial','fPedCentro','fPedComprador','fPedMaterial','fPedPrazo','fNfObra','fNfFornecedor','fNfComprador','fFluxoMes','fFluxoObra','fFluxoComprador'];
function selVals(id){
  const el = document.getElementById(id);
  if(!el) return [];
  return Array.from(el.selectedOptions).map(o=>o.value).filter(v=>v!=='');
}
function matchMaterial(arr, r){
  if(!arr.length) return true;
  return (arr.includes('critico') && !!r.materialCritico) || (!!r.materialCritico && arr.includes(r.materialCritico));
}
function selToggle(id, val){
  const el = document.getElementById(id);
  if(!el) return;
  const o = Array.from(el.options).find(o=>o.value===val);
  if(o) o.selected = !o.selected;
  el.dispatchEvent(new Event('ms-sync'));
}
function snapshotMulti(){ const m={}; MULTI_FILTER_IDS.forEach(id=>{ m[id]=selVals(id); }); return m; }
function restoreMulti(m){
  MULTI_FILTER_IDS.forEach(id=>{
    const el = document.getElementById(id);
    if(!el || !m[id]) return;
    Array.from(el.options).forEach(o=>{ o.selected = o.value!=='' && m[id].includes(o.value); });
    el.dispatchEvent(new Event('ms-sync'));
  });
}

/* ============================================================
   2. COLUMN MAPPING (robust to header text, falls back to position)
   ============================================================ */
const FIELD_ORDER = [
  'numSolicitacao','obra','descricaoInsumo','grupoInsumo','compradorDistribuido','detalhe','marca',
  'qtdSolicitada','unidadeMovimento','dataSolicitacao','solicitante','situacaoSolicitacao',
  'dataChegadaObra','dataAutorizacaoSolicitacao','situacaoAutorizacaoItem','alcadaSolicitacao',
  'numPedido','dataPedido','situacaoPedido','comprador','fornecedor','previsaoEntrega',
  'dataAutorizacaoPedido','situacaoAutorizacaoPedido','alcadaPedido','qtdEntregue','saldo',
  'dataNotaFiscal','numNotaFiscal','valorNota','chaveNFe','anexoNotaFiscal','numParcelas',
  'situacaoPagamento','dataEntregaObra'
];
const HEADER_NORM_TO_FIELD = {
  'NDASOLICITACAO':'numSolicitacao','NUMERODASOLICITACAO':'numSolicitacao','NSOLICITACAO':'numSolicitacao',
  'SOLICITACAO':'numSolicitacao','NUMEROSOLICITACAO':'numSolicitacao',
  'OBRA':'obra','CENTRODECUSTO':'obra','CENTRODOCUSTO':'obra',
  'DESCRICAODOINSUMO':'descricaoInsumo','INSUMO':'descricaoInsumo','DESCRICAOINSUMO':'descricaoInsumo',
  'GRUPODEINSUMO':'grupoInsumo','GRUPODOINSUMO':'grupoInsumo','GRUPOINSUMO':'grupoInsumo',
  'COMPRADORDISTRIBUIDO':'compradorDistribuido','DETALHE':'detalhe','MARCA':'marca',
  'QUANTIDADESOLICITADA':'qtdSolicitada','QTDSOLICITADA':'qtdSolicitada','QUANTIDADEDASOLICITACAO':'qtdSolicitada',
  'UNIDADEDEMOVIMENTO':'unidadeMovimento','UNIDADE':'unidadeMovimento','UNIDADEDEMEDIDA':'unidadeMovimento',
  'DATADASOLICITACAO':'dataSolicitacao','DATASOLICITACAO':'dataSolicitacao','SOLICITANTE':'solicitante',
  'SITUACAODASOLICITACAO':'situacaoSolicitacao','SITUACAOSOLICITACAO':'situacaoSolicitacao','STATUSDASOLICITACAO':'situacaoSolicitacao',
  'DATAPARACHEGADAAOBRA':'dataChegadaObra','DATADECHEGADAAOBRA':'dataChegadaObra','DATAPREVISTAPARACHEGADAAOBRA':'dataChegadaObra',
  'DATAAUTORIZACAODASOLICITACAO':'dataAutorizacaoSolicitacao',
  'SITUACAOAUTORIZACAODOITEM':'situacaoAutorizacaoItem','STATUSDEAUTORIZACAODOITEM':'situacaoAutorizacaoItem',
  'ALCADASOLICITACAO':'alcadaSolicitacao','ALCADADASOLICITACAO':'alcadaSolicitacao',
  'NDOPEDIDO':'numPedido','NUMERODOPEDIDO':'numPedido','NPEDIDO':'numPedido','PEDIDO':'numPedido',
  'NDOPEDIDODECOMPRA':'numPedido','NUMERODOPEDIDODECOMPRA':'numPedido','PEDIDODECOMPRA':'numPedido',
  'NPEDIDODECOMPRA':'numPedido','CODIGODOPEDIDO':'numPedido',
  'DATADOPEDIDO':'dataPedido','DATADEEMISSAODOPEDIDO':'dataPedido','DATAEMISSAODOPEDIDO':'dataPedido',
  'SITUACAODOPEDIDO':'situacaoPedido','SITUACAOPEDIDO':'situacaoPedido','STATUSDOPEDIDO':'situacaoPedido','STATUSPEDIDO':'situacaoPedido',
  'COMPRADOR':'comprador','FORNECEDOR':'fornecedor',
  'PREVISAODEENTREGA':'previsaoEntrega','PREVISAOENTREGA':'previsaoEntrega','DATADEPREVISAODEENTREGA':'previsaoEntrega','DATAPREVISTADEENTREGA':'previsaoEntrega',
  'DATAAUTORIZACAODOPEDIDO':'dataAutorizacaoPedido',
  'SITUACAOAUTORIZACAODOPEDIDO':'situacaoAutorizacaoPedido','ALCADAPEDIDO':'alcadaPedido','ALCADADOPEDIDO':'alcadaPedido',
  'QUANTIDADEENTREGUE':'qtdEntregue','QTDENTREGUE':'qtdEntregue','QUANTIDADEENTREGE':'qtdEntregue',
  'SALDO':'saldo','SALDOAENTREGAR':'saldo','SALDOPENDENTE':'saldo',
  'DATADANOTAFISCAL':'dataNotaFiscal','NDANOTAFISCAL':'numNotaFiscal','NUMERODANOTAFISCAL':'numNotaFiscal',
  'VALORDANOTA':'valorNota','VALORDANOTAFISCAL':'valorNota','CHAVENFE':'chaveNFe','CHAVEDANFE':'chaveNFe',
  'ANEXONOTAFISCAL':'anexoNotaFiscal','NUMERODEPARCELAS':'numParcelas','NDEPARCELAS':'numParcelas',
  'SITUACAOPAGAMENTO':'situacaoPagamento','STATUSDOPAGAMENTO':'situacaoPagamento',
  'DATAENTREGANAOBRA':'dataEntregaObra','DATADEENTREGANAOBRA':'dataEntregaObra',
  // Valor unitário do item do pedido: não faz parte do layout padrão (não está
  // em FIELD_ORDER), só é lido quando o relatório traz a coluna pelo título.
  'VALORUNITARIO':'valorUnitario','PRECOUNITARIO':'valorUnitario','PRUNITARIO':'valorUnitario',
  'VLUNITARIO':'valorUnitario','VLRUNITARIO':'valorUnitario','VALORUNIT':'valorUnitario',
  'PRECOUNIT':'valorUnitario','VALORUNITARIODOITEM':'valorUnitario','PRECOUNITARIODOITEM':'valorUnitario',
  'VALORUNITARIODOPEDIDO':'valorUnitario','PRECOUNITARIODOPEDIDO':'valorUnitario','VALORUNITARIODOINSUMO':'valorUnitario'
};

// Lê uma planilha (array de linhas) e devolve as linhas já com os nomes de
// campo do painel. opts.parcial = true é usado na importação em 2 arquivos:
// o arquivo pode trazer só parte das colunas, então o mapeamento por posição
// só é aceito se ele tiver o layout completo, e linhas sem nº da solicitação
// são mantidas quando trazem o nº do pedido (servem para o cruzamento).
// O export do Sienge pode trazer linhas de título/filtros antes do
// cabeçalho. Procura, nas primeiras linhas, a que tem mais colunas
// reconhecidas e usa ela como cabeçalho (o que vem antes é descartado).
function localizarCabecalho(aoa){
  let melhor = 0, melhorQtd = -1;
  const lim = Math.min(aoa.length, 40);
  for(let i=0;i<lim;i++){
    const linha = aoa[i] || [];
    const qtd = linha.filter(h=>HEADER_NORM_TO_FIELD[normKey(h)]).length;
    if(qtd > melhorQtd){ melhor = i; melhorQtd = qtd; }
  }
  return melhorQtd >= 3 ? melhor : 0;
}

function mapSheetObjects(aoa, opts){
  opts = opts || {};
  if(aoa && aoa.length) aoa = aoa.slice(localizarCabecalho(aoa));
  if(!aoa || aoa.length<2) return { rows:[], fields:[], matched:0, total:0, positional:false };
  const headerRow = aoa[0];
  let mapping = headerRow.map(h=>HEADER_NORM_TO_FIELD[normKey(h)] || null);
  const matched = mapping.filter(Boolean).length;
  // colunas sem título (vazias/mescladas no export) não contam no percentual
  const comTitulo = headerRow.filter(h=>normKey(h)).length;
  let positional = false;
  if(opts.parcial && !mapping.includes('numSolicitacao') && !mapping.includes('numPedido')){
    const naoRec = headerRow.filter(h=>normKey(h) && !HEADER_NORM_TO_FIELD[normKey(h)]).slice(0,12).map(h=>`"${String(h).trim()}"`);
    throw new Error(`"${opts.nome||'arquivo'}": não encontrei a coluna "Nº da solicitação" nem "Nº do pedido" no cabeçalho (${matched} de ${comTitulo} colunas reconhecidas).`
      + (naoRec.length ? ` Colunas não reconhecidas: ${naoRec.join(', ')}.` : ''));
  }
  if(!opts.parcial && matched < comTitulo*0.5){
    // fallback: assume fixed positional layout
    mapping = FIELD_ORDER.slice(0, headerRow.length);
    positional = true;
  } else {
    // most columns were recognized by header text, so the sheet almost certainly follows
    // the standard Sienge column order. For the few columns whose header text wasn't
    // recognized (e.g. slightly different wording), fall back to their position in
    // FIELD_ORDER instead of silently dropping that column's data.
    // (Num arquivo parcial a ordem não é a padrão, então colunas não reconhecidas são ignoradas.)
    const usedFields = new Set(mapping.filter(Boolean));
    mapping = mapping.map((field, idx) => {
      if(field) return field;
      if(opts.parcial) return null;
      const posField = FIELD_ORDER[idx];
      if(posField && !usedFields.has(posField)){
        usedFields.add(posField);
        return posField;
      }
      return null;
    });
  }
  const rows=[];
  for(let i=1;i<aoa.length;i++){
    const raw=aoa[i];
    if(!raw || raw.every(c=>c===null||c===undefined||c==='')) continue;
    const obj={};
    mapping.forEach((field,idx)=>{ if(field) obj[field]=raw[idx]; });
    // ajuste: número da solicitação é a chave de agrupamento das telas de solicitações;
    // sem ele a linha vira um grupo "fantasma" sem identificação. Linhas sem
    // numSolicitacao (mesmo com descricaoInsumo preenchido) são descartadas.
    const temSolic = !!String(obj.numSolicitacao==null?'':obj.numSolicitacao).trim();
    const temPed = !!String(obj.numPedido==null?'':obj.numPedido).trim();
    if(!temSolic && !(opts.parcial && temPed)) continue;
    rows.push(obj);
  }
  return { rows, fields:[...new Set(mapping.filter(Boolean))], matched, total:headerRow.length, positional };
}

function mapSheetRows(aoa){
  const r = mapSheetObjects(aoa);
  if(r.positional) showMappingWarning(r.matched, r.total);
  else hideMappingWarning();
  return dedupeRows(r.rows);
}

/* ============================================================
   2a. IMPORTAÇÃO EM 2 ARQUIVOS
   ============================================================
   O relatório do Sienge às vezes não sai inteiro num único export. O painel
   aceita 2 (ou mais) arquivos e decide sozinho como juntá-los:
   - MESMO LAYOUT (mesmas colunas — ex.: relatório dividido por período,
     por obra ou por limite de linhas): as linhas são somadas. Linhas
     idênticas presentes nos dois arquivos (períodos sobrepostos) entram
     uma vez só, senão a qtd. entregue seria contada em dobro no
     agrupamento por NF.
   - COLUNAS COMPLEMENTARES (ex.: um arquivo com a parte da solicitação e
     outro com pedido/NF): as linhas são cruzadas pelas colunas de
     identificação que existem nos dois (nº da solicitação, nº do pedido,
     insumo, obra, detalhe). Cada linha do 1º arquivo recebe as colunas que
     só existem no 2º; se houver várias correspondências (uma por NF),
     a linha se repete uma vez por correspondência — o mesmo formato do
     relatório completo, que o agrupamento por NF já sabe consolidar. */
const COMBINE_KEY_FIELDS = ['numSolicitacao','numPedido','descricaoInsumo','obra','detalhe'];
function combinarArquivosSienge(arquivos){
  const parsed = arquivos.map(a => Object.assign({ nome:a.nome }, mapSheetObjects(a.aoa, { parcial:true, nome:a.nome })));
  parsed.forEach(p=>{ if(!p.rows.length) throw new Error(`"${p.nome}" não tem linhas de dados reconhecidas.`); });
  // base = arquivo com nº da solicitação e o maior número de colunas
  parsed.sort((a,b)=>(b.fields.includes('numSolicitacao')-a.fields.includes('numSolicitacao')) || (b.fields.length-a.fields.length));
  const resumo = parsed.map(p=>`"${p.nome}": ${p.rows.length} linha(s) lida(s), ${p.fields.length} coluna(s) reconhecida(s)`);
  let rows = parsed[0].rows.slice();
  let fields = new Set(parsed[0].fields);
  for(let k=1;k<parsed.length;k++){
    const f = parsed[k];
    const comuns = f.fields.filter(x=>fields.has(x));
    const novos = f.fields.filter(x=>!fields.has(x));
    const uniao = new Set([...fields, ...f.fields]);
    if(comuns.length >= uniao.size*0.8){
      // mesmo layout: soma as linhas, sem repetir as idênticas
      const assinatura = o => [...uniao].map(c=>normKey(o[c]==null?'':o[c])).join('§');
      const contagem = new Map();
      rows.forEach(o=>{ const s=assinatura(o); contagem.set(s,(contagem.get(s)||0)+1); });
      const vistosNoArquivo = new Map();
      let adicionadas = 0, repetidas = 0;
      f.rows.forEach(o=>{
        const s = assinatura(o);
        const n = (vistosNoArquivo.get(s)||0) + 1;
        vistosNoArquivo.set(s, n);
        // a mesma linha pode aparecer N vezes num arquivo; só entra o que
        // passar da quantidade já presente no(s) outro(s)
        if(n <= (contagem.get(s)||0)){ repetidas++; return; }
        rows.push(o); adicionadas++;
      });
      resumo.push(`"${f.nome}" somado como continuação do relatório: ${adicionadas} linha(s) nova(s)` + (repetidas ? `, ${repetidas} já presente(s) no outro arquivo ignorada(s)` : ''));
    } else {
      const chaves = COMBINE_KEY_FIELDS.filter(c=>comuns.includes(c));
      if(!chaves.includes('numSolicitacao') && !chaves.includes('numPedido')){
        throw new Error(`Não dá para cruzar "${f.nome}" com "${parsed[0].nome}": os dois arquivos precisam ter a coluna "Nº da solicitação" ou "Nº do pedido".`);
      }
      const chave = o => chaves.map(c=>normKey(o[c]==null?'':o[c])).join('§');
      const indice = new Map();
      f.rows.forEach(o=>{ const s=chave(o); if(!indice.has(s)) indice.set(s,[]); indice.get(s).push(o); });
      const usados = new Set();
      const saida = [];
      let semPar = 0, ambiguas = 0;
      const vezesNaBase = new Map();
      rows.forEach(o=>{ const s=chave(o); vezesNaBase.set(s,(vezesNaBase.get(s)||0)+1); });
      rows.forEach(o=>{
        const s = chave(o);
        const pares = indice.get(s);
        if(!pares){ saida.push(o); semPar++; return; }
        usados.add(s);
        if(pares.length>1 && vezesNaBase.get(s)>1) ambiguas++;
        pares.forEach(p=>{
          const m = Object.assign({}, o);
          novos.forEach(c=>{ m[c] = p[c]; });
          saida.push(m);
        });
      });
      // linhas que só existem no 2º arquivo entram como estão
      let soNoSegundo = 0;
      indice.forEach((lst,s)=>{ if(usados.has(s)) return; lst.forEach(o=>{ saida.push(o); soNoSegundo++; }); });
      rows = saida;
      resumo.push(`"${f.nome}" cruzado por ${chaves.length} coluna(s) de identificação (${novos.length} coluna(s) acrescentada(s))`
        + (semPar ? ` · ${semPar} linha(s) sem correspondência no 2º arquivo` : '')
        + (soNoSegundo ? ` · ${soNoSegundo} linha(s) só no 2º arquivo` : '')
        + (ambiguas ? ` · ⚠ ${ambiguas} linha(s) com correspondência ambígua — confira` : ''));
    }
    fields = uniao;
  }
  // mesma regra da importação de 1 arquivo: sem nº da solicitação a linha não entra
  const antes = rows.length;
  rows = rows.filter(o=>String(o.numSolicitacao==null?'':o.numSolicitacao).trim());
  if(rows.length < antes) resumo.push(`${antes-rows.length} linha(s) sem nº da solicitação descartada(s)`);
  hideMappingWarning();
  const posicionais = parsed.filter(p=>p.positional).map(p=>p.nome);
  if(posicionais.length) resumo.push(`⚠ cabeçalho não reconhecido em ${posicionais.map(n=>`"${n}"`).join(', ')} — mapeamento por posição usado`);
  return { rows: dedupeRows(rows), resumo };
}
function showCombineWarning(resumo){
  const el = document.getElementById('combineWarning');
  const txt = document.getElementById('combineWarningText');
  if(!el || !txt) return;
  if(!resumo || !resumo.length){ el.classList.remove('show'); return; }
  txt.textContent = resumo.join(' · ');
  el.classList.add('show');
}

/* ============================================================
   2b. AGRUPAMENTO DE LINHAS DUPLICADAS (NF/parcela)
   ============================================================
   Mapeamento do problema (confirmado nos dados reais): dentro de uma mesma
   solicitação/pedido, o Sienge gera uma linha por nota fiscal — a quantidade
   solicitada aparece REPETIDA em cada linha (é o total do item, não do NF),
   e a quantidade entregue varia de fato por NF (cada nota é uma entrega
   real). Testdo com os dados reais embutidos neste painel (solicitação
   28774 / pedido 52898, fornecedor PRENORTE): 34 linhas se resolvem em
   apenas 2 itens reais (2 comprador/quantidade diferentes dentro da mesma
   solicitação), cada um com 17 notas fiscais distintas somando a entrega
   corretamente — sem multiplicar a quantidade solicitada por 17.

   A estratégia mais segura, validada nesse teste, é agrupar por IDENTIDADE
   COMPLETA do item — todos os campos, exceto os que variam legitimamente
   por nota fiscal/parcela (quantidade entregue, saldo, previsão de entrega,
   e os campos de NF/pagamento em si). Isso garante que só linhas 100%
   equivalentes em tudo que define "qual item, de qual solicitação, para
   qual comprador, em qual quantidade" são combinadas — nunca mistura linhas
   de solicitações, compradores ou quantidades diferentes, mesmo que
   compartilhem o mesmo pedido. Dentro de cada grupo:
     - qtd. entregue é somada (cada linha remanescente é uma NF real).
     - qtd. solicitada é a mesma em todo o grupo (faz parte da chave), então
       usa-se uma vez só — nunca multiplicada pelo número de notas fiscais.
     - saldo é sempre recalculado (qtd. solicitada − qtd. entregue),
       nunca copiado direto do relatório quando há repetição.
     - previsão de entrega usa a data mais próxima entre as repetições que
       ainda não foram entregues (linhas cuja própria NF/parcela já chegou
       não contam mais como referência de prazo do saldo em aberto). */
// Campos que legitimamente variam por nota fiscal/parcela — não entram na
// identidade do item, servem só para detectar a repetição e serão agregados
// (somados) ou substituídos (previsão) à parte.
// ajuste 8: 'situacaoPedido' e 'situacaoSolicitacao' também mudam sozinhas
// conforme a entrega avança (Pendente -> Parcialmente atendida -> Atendida
// integralmente), mesmo sem nenhuma mudança real no item. Se ficassem na
// identidade, uma NF mais recente com o status atualizado para "atendida"
// criaria uma identidade diferente da(s) linha(s) anterior(es) (ainda com o
// status antigo) e as linhas nunca seriam agrupadas — deixando uma linha
// antiga "presa" com saldo em aberto e previsão vencida, mesmo o pedido
// já estando totalmente entregue (confirmado no pedido 52489).
const PER_NF_FIELDS = new Set([
  'qtdEntregue','saldo','previsaoEntrega','situacaoPedido','situacaoSolicitacao',
  'dataNotaFiscal','numNotaFiscal','valorNota','chaveNFe','anexoNotaFiscal',
  'numParcelas','situacaoPagamento','dataEntregaObra'
]);
const IDENTITY_FIELDS = FIELD_ORDER.filter(f=>!PER_NF_FIELDS.has(f));
function identityKey(obj){
  return IDENTITY_FIELDS.map(f=>normKey(obj[f]==null?'':obj[f])).join('§');
}
function earliestPrevisao(items){
  // ajuste: entre as repetições (uma por NF/parcela), só a previsão das
  // parcelas AINDA NÃO entregues (qtd. entregue da própria linha = 0) importa
  // como referência de prazo do saldo em aberto. Uma parcela já entregue
  // carrega a previsão do que já chegou — se essa data for antiga, ela não
  // pode "vencer" e mascarar uma previsão nova ajustada para o saldo restante
  // (ex.: saldo do pedido reagendado para uma data mais distante enquanto uma
  // NF antiga, já recebida, ainda tinha uma previsão anterior registrada).
  const pendentes = items.filter(it => parseNumBR(it.qtdEntregue) <= 0);
  const pool = pendentes.length ? pendentes : items;
  let best = null;
  pool.forEach(it=>{
    const d = parseDateBR(it.previsaoEntrega);
    if(d && (!best || d < best.data)) best = { data:d, raw:it.previsaoEntrega };
  });
  return best ? best.raw : (items[0].previsaoEntrega || '');
}
function sumQty(items, field){
  return items.reduce((acc,it)=>acc + parseNumBR(it[field]), 0);
}
function dedupeRows(rows){
  const groups = new Map();
  rows.forEach(r=>{
    const key = identityKey(r);
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  const kept = [];
  const keptRawItems = [];
  let groupsMerged = 0;
  let rowsMerged = 0;
  const divergentGroups = [];
  groups.forEach(items=>{
    if(items.length===1){ kept.push(items[0]); keptRawItems.push(items); return; }
    // Repetições da mesma linha (mesma identidade completa do item — mesma
    // solicitação, insumo, comprador, quantidade — variando só por NF/parcela):
    // consolida em uma única linha, somando a qtd. entregue de cada NF real,
    // recalculando o saldo a partir dela, e usando a previsão de entrega mais
    // próxima como referência de prazo. A qtd. solicitada é a mesma em todo o
    // grupo (faz parte da chave de identidade) — usa-se uma vez, sem multiplicar
    // pelo número de notas fiscais.
    const first = items[0];
    const totalEntregue = sumQty(items, 'qtdEntregue');
    const qtdSolicitadaNum = parseNumBR(first.qtdSolicitada);
    const merged = Object.assign({}, first);
    merged.qtdEntregue = totalEntregue;
    merged.saldo = Math.max(0, qtdSolicitadaNum - totalEntregue);
    merged.previsaoEntrega = earliestPrevisao(items);
    merged.linhasAgrupadas = items.length;
    // Conformidade do Fluxo: a linha consolidada herda só os campos de NF da
    // 1ª repetição. Guarda aqui a lista compacta das notas DISTINTAS do grupo
    // (nº + emissão + entrega na obra + valor) para a análise
    // Solicitação → Pedido → NF enxergar todas elas, e não só a primeira.
    const nfsVistas = new Set(), nfsGrupo = [];
    items.forEach(it=>{
      const n = normLabel(it.numNotaFiscal);
      if(!n) return;
      const k = normKey(n) + '§' + normLabel(it.dataNotaFiscal);
      if(nfsVistas.has(k)) return;
      nfsVistas.add(k);
      nfsGrupo.push({ n, d: it.dataNotaFiscal, e: it.dataEntregaObra, v: it.valorNota });
    });
    if(nfsGrupo.length > 1) merged.nfsAgrupadas = nfsGrupo;
    // ajuste 8 (cont.): com o texto de situação fora da identidade, o grupo
    // pode conter linhas com "Pendente", "Parcialmente atendida" e "Atendida
    // integralmente" ao mesmo tempo (uma por NF, na ordem em que cada entrega
    // foi registrada). O texto final exibido precisa refletir o saldo já
    // recalculado (fonte da verdade), não a linha que por acaso ficou em
    // primeiro no relatório de origem.
    // ajuste 9 (cont.): mas se QUALQUER nota fiscal do grupo já trouxer o
    // texto explícito do Sienge dizendo que o pedido foi totalmente entregue,
    // esse texto é mais confiável do que a soma calculada (que pode ficar
    // incompleta se alguma NF do pedido não estiver presente/agrupada
    // corretamente no relatório exportado) — confirmado no pedido 52489.
    // Nesse caso ele sempre prevalece, e o saldo do grupo é zerado junto,
    // em vez de arriscar sobrescrever "Totalmente entregue" por
    // "Parcialmente atendida" por causa de um saldo mal somado.
    const algumaLinhaAtendida = items.some(it => PEDIDO_ATENDIDO_SET.has(normKey(it.situacaoPedido)));
    // ajuste 12: mesma lógica dos ajustes 9 e 11, agora para CANCELAMENTO do
    // saldo restante. Se qualquer NF do grupo trouxer uma situação de pedido
    // que indique cancelamento/encerramento (ex.: "Cancelado", "Saldo
    // cancelado"), esse sinal precisa ganhar prioridade sobre a derivação por
    // entrega — senão, quando havia alguma entrega parcial antes do
    // cancelamento (totalEntregue > 0), o ramo "Parcialmente atendida" abaixo
    // sobrescreveria e apagaria justamente o sinal de cancelamento, deixando
    // o saldo (não entregue, mas também não mais esperado) marcado como
    // pendente/atrasado por engano.
    const algumaLinhaCancelada = items.some(it => PEDIDO_ENCERRADO_SET.has(normKey(it.situacaoPedido)));
    // ajuste 11 (cont.): mesma lógica do ajuste 9, mas para o NÚMERO do saldo
    // em vez do texto de situação. Se qualquer NF do grupo já reportar
    // oficialmente saldo = 0, esse valor vale mais do que "qtd. solicitada −
    // qtd. entregue" recalculada — cobre os casos em que a quantidade
    // solicitada foi revisada/reduzida (aditivo, cancelamento do restante)
    // sem que isso apareça de forma consistente em todas as linhas repetidas
    // do relatório exportado. Confirmado no pedido 55648 / insumo 4710: sem
    // saldo a receber no Sienge, mas a soma das linhas antigas ainda dava
    // saldo > 0.
    const algumaLinhaSemSaldo = items.some(it => parseNumBR(it.saldo) <= SALDO_EPSILON);
    if(algumaLinhaAtendida){
      merged.saldo = 0;
      merged.situacaoPedido = 'Totalmente entregue';
      merged.situacaoSolicitacao = 'Atendida integralmente';
    } else if(algumaLinhaCancelada){
      merged.saldo = 0;
      merged.situacaoPedido = totalEntregue > 0 ? 'Atendida parcialmente (saldo cancelado)' : 'Cancelado';
      merged.situacaoSolicitacao = merged.situacaoPedido;
    } else if(merged.saldo > SALDO_EPSILON && algumaLinhaSemSaldo){
      merged.saldo = 0;
      merged.situacaoPedido = totalEntregue > 0 ? 'Atendida (sem saldo)' : (first.situacaoPedido || 'Encerrado sem saldo');
      merged.situacaoSolicitacao = totalEntregue > 0 ? 'Atendida (sem saldo)' : (first.situacaoSolicitacao || 'Encerrado sem saldo');
    } else if(qtdSolicitadaNum > 0 && merged.saldo <= SALDO_EPSILON && totalEntregue > 0){
      merged.situacaoPedido = 'Atendida integralmente';
      merged.situacaoSolicitacao = 'Atendida integralmente';
    } else if(totalEntregue > 0){
      merged.situacaoPedido = 'Parcialmente atendida';
      merged.situacaoSolicitacao = 'Parcialmente atendida';
    } else {
      // nada entregue ainda em nenhuma linha do grupo: usa o texto original
      // (ex.: "Pendente"), já que não há uma entrega mais avançada a refletir.
      merged.situacaoPedido = first.situacaoPedido;
      merged.situacaoSolicitacao = first.situacaoSolicitacao;
    }
    kept.push(merged);
    keptRawItems.push(items);
    groupsMerged += 1;
    rowsMerged += items.length - 1;
  });
  const previsaoReatribuida = reatribuirPrevisaoPorRevisaoCartesiana(kept, keptRawItems);
  const { kept: keptFinal, gruposCorrigidos: nfDuplicadaCorrigida } = redistribuirSaldoPorNFDuplicada(kept, keptRawItems);
  if(typeof state !== 'undefined'){
    state.dedupeReport = { groupsMerged, rowsMerged, divergentGroups, nfDuplicadaCorrigida, previsaoReatribuida };
  }
  showDedupeWarning(groupsMerged, rowsMerged, divergentGroups, nfDuplicadaCorrigida, previsaoReatribuida);
  return keptFinal;
}
// ajuste 16: outro padrão de duplicação por exportação do Sienge, diferente
// do ajuste 15 (NF replicada). Aqui, uma mesma solicitação/pedido/insumo é
// dividida em vários LOTES REAIS (cada um com sua própria "Data para
// chegada à obra" e a mesma quantidade solicitada) — isso está correto e
// não deve ser mexido. O problema é que, para cada lote, o relatório às
// vezes replica TODAS as datas de "Previsão de entrega" já revisadas do
// pedido inteiro, em vez de só a que pertence àquele lote especificamente
// — um produto cartesiano (N lotes × N previsões = N² linhas). O sintoma:
// todos os lotes acabam mostrando a MESMA previsão de entrega (a mais
// antiga do conjunto), quando na origem cada lote tinha a sua própria.
// Confirmado nos pedidos 55813 (solicitação 31315, 3 lotes de 30t = 90t)
// e 55858 (mesma solicitação, 5 lotes de 30t = 150t) — juntos totalizam
// as 240t da solicitação 31315, conforme confirmado com o usuário.
// Correção: quando N lotes do mesmo pedido/insumo têm quantidade solicitada
// idêntica e compartilham exatamente o mesmo conjunto de N datas de
// previsão candidatas, pareia por ordem — o lote de chegada mais cedo
// recebe a previsão mais cedo, e assim sucessivamente.
function reatribuirPrevisaoPorRevisaoCartesiana(kept, keptRawItems){
  let gruposCorrigidos = 0;
  const clusters = new Map();
  kept.forEach((merged, i)=>{
    const numPedido = normLabel(merged.numPedido);
    if(!numPedido) return;
    const insumoKey = normKey(merged.descricaoInsumo);
    const detalheKey = normKey(merged.detalhe);
    const key = numPedido + '§' + insumoKey + '§' + detalheKey;
    if(!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(i);
  });
  const parseD = s => { const m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if(!m) return NaN; return new Date(Number(m[3].length===2?'20'+m[3]:m[3]), Number(m[2])-1, Number(m[1])).getTime(); };
  clusters.forEach(indices=>{
    if(indices.length < 2) return;
    // só se aplica a lotes ainda não entregues (sem entrega registrada) —
    // se algum já tiver recebido material, é outro cenário, não mexe aqui.
    const algumaLinhaComEntrega = indices.some(idx=>
      keptRawItems[idx].some(raw=>parseNumBR(raw.qtdEntregue) > SALDO_EPSILON));
    if(algumaLinhaComEntrega) return;
    // não mexe se já resolvido/cancelado explicitamente na fonte
    const algumaLinhaJaResolvida = indices.some(idx=>
      keptRawItems[idx].some(raw=>{
        const situ = normKey(raw.situacaoPedido);
        return PEDIDO_ATENDIDO_SET.has(situ) || PEDIDO_ENCERRADO_SET.has(situ);
      }));
    if(algumaLinhaJaResolvida) return;
    // todos os lotes precisam ter a MESMA quantidade solicitada — senão são
    // lotes de tamanhos diferentes (outro padrão, não mexe aqui)
    const qtds = indices.map(idx=>parseNumBR(kept[idx].qtdSolicitada));
    if(!qtds.every(q=>Math.abs(q-qtds[0])<=SALDO_EPSILON)) return;
    // cada lote precisa ter sua própria data de chegada distinta (é o que
    // diferencia os lotes)
    const chegadas = indices.map(idx=> normLabel(kept[idx].dataChegadaObra));
    if(new Set(chegadas).size !== indices.length) return;
    if(chegadas.some(c=>isNaN(parseD(c)))) return;
    // monta o conjunto de datas de previsão candidatas do cluster inteiro.
    // Antes isso exigia que CADA lote, individualmente, trouxesse as N
    // datas replicadas — mas em alguns pedidos (ex.: 57834) o relatório só
    // replica um SUBCONJUNTO delas em cada lote, não o conjunto inteiro.
    // Continua seguro exigir apenas que a UNIÃO das datas vistas em todo o
    // cluster tenha exatamente uma data por lote — isso garante um
    // pareamento 1-para-1 sem ambiguidade, sem depender de cada lote
    // repetir todas as N datas individualmente.
    const uniaoPrevisoes = new Set();
    indices.forEach(idx=>{
      keptRawItems[idx].forEach(raw=>{
        const d = normLabel(raw.previsaoEntrega);
        if(d) uniaoPrevisoes.add(d);
      });
    });
    if(uniaoPrevisoes.size !== indices.length) return;
    const base = Array.from(uniaoPrevisoes).sort((a,b)=>parseD(a)-parseD(b));
    if(base.some(d=>isNaN(parseD(d)))) return;
    // pareia por ordem: lote de chegada mais cedo <-> previsão mais cedo
    const ordemGrupos = indices.map((idx,pos)=>pos).sort((a,b)=>parseD(chegadas[a])-parseD(chegadas[b]));
    ordemGrupos.forEach((pos, rank)=>{
      const idx = indices[pos];
      const merged = kept[idx];
      merged.previsaoEntrega = base[rank];
      merged.previsaoReatribuida = true;
      merged.previsaoReatribuidaLinhasNoCluster = indices.length;
    });
    gruposCorrigidos += 1;
  });
  return gruposCorrigidos;
}
// ajuste 15: quando um pedido tem VÁRIAS linhas de solicitação para o MESMO
// insumo (ex.: 3 solicitações de ~30t de CAP asfalto consolidadas num único
// pedido), o relatório do Sienge às vezes replica a MESMA nota fiscal de
// entrega (número, quantidade entregue e valor idênticos) em cada uma dessas
// linhas, em vez de dividir a quantidade entre elas. Se isso não for tratado,
// a mesma entrega é somada uma vez por linha, inflando a quantidade entregue
// total e zerando o saldo de itens que, na realidade (conforme o Sienge ao
// vivo), ainda têm material pendente de entrega. Confirmado no pedido 55648
// / insumo CAP ASFALTO: NFE/50037 (30t) e NFE/50098 (29,46t) apareciam
// replicadas em 3 linhas de solicitação, inflando o total "entregue" para
// ~180t quando na prática pouco menos de 60t haviam sido entregues.
// Esta função: (1) detecta, por pedido+insumo, quando a mesma nota fiscal
// (nº + qtd. entregue + valor) aparece em mais de uma linha; (2) conta essa
// entrega uma única vez para calcular o saldo real do conjunto; (3) distribui
// esse saldo real proporcionalmente entre as linhas afetadas (na proporção
// da qtd. solicitada de cada uma), já que o relatório não informa como a
// entrega real se divide entre elas.
function redistribuirSaldoPorNFDuplicada(kept, keptRawItems){
  let gruposCorrigidos = 0;
  const removedIndices = new Set(); // índices de `kept` a remover (consolidados em outra linha)
  const clusters = new Map(); // chave: pedido§insumo§detalhe -> [índices em kept]
  kept.forEach((merged, i)=>{
    const numPedido = normLabel(merged.numPedido);
    if(!numPedido) return;
    const insumoKey = normKey(merged.descricaoInsumo);
    const detalheKey = normKey(merged.detalhe);
    // ajuste 15 (cont.): inclui o "Detalhe" na chave do agrupamento — sem
    // isso, dois itens genuinamente diferentes que compartilham o mesmo
    // código de insumo (ex.: "13879 - RÉGUA" de 3m vs de 2m) mas vieram na
    // MESMA nota fiscal (comum: uma NF cobre vários itens) podem ter, por
    // coincidência, a mesma quantidade entregue — e seriam erroneamente
    // tratados como a mesma entrega duplicada entre linhas, quando na
    // verdade são duas entregas reais e distintas.
    const key = numPedido + '§' + insumoKey + '§' + detalheKey;
    if(!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(i);
  });
  clusters.forEach(indices=>{
    if(indices.length < 2) return; // só uma linha de solicitação para este pedido+insumo — nada a fazer
    // monta as fingerprints de NF (nº + qtd. entregue + valor) de TODAS as
    // linhas do cluster, para achar quais realmente se repetem entre linhas
    // diferentes (não dentro da mesma linha, que já foi tratado acima).
    const fingerprintFirstSeenAt = new Map(); // fingerprint -> índice (posição em `indices`) onde apareceu primeiro
    let duplicataEncontrada = false;
    indices.forEach((idx, pos)=>{
      const seenInThisRow = new Set();
      keptRawItems[idx].forEach(raw=>{
        const nf = normLabel(raw.numNotaFiscal);
        if(!nf) return; // linhas sem NF (ainda não entregues) não entram na deduplicação
        const fp = nf + '§' + normLabel(raw.qtdEntregue) + '§' + normLabel(raw.valorNota);
        if(seenInThisRow.has(fp)) return; // já contada nesta própria linha (dedupe interno já cuidou disso)
        seenInThisRow.add(fp);
        if(fingerprintFirstSeenAt.has(fp)){
          if(fingerprintFirstSeenAt.get(fp) !== pos) duplicataEncontrada = true;
        } else {
          fingerprintFirstSeenAt.set(fp, pos);
        }
      });
    });
    if(!duplicataEncontrada) return; // caso comum: pedido com vários insumos iguais mas sem NF replicada — não mexe

    // ajuste 15 (cont. — trava de segurança): SEMPRE sinaliza o cluster com
    // ⚠NF dup para revisão manual. Mas só RECALCULA automaticamente os
    // números (qtd. entregue/saldo) no padrão de confiança comprovada
    // (pedido 55648): todas as linhas do cluster pertencem à MESMA
    // solicitação (uma solicitação cujos dados foram exportados de forma
    // fragmentada/duplicada em várias linhas quase idênticas). Quando o
    // cluster mistura solicitações DIFERENTES, não há como saber com
    // certeza se a NF repetida é uma duplicação do relatório ou entregas
    // realmente distintas que coincidem em valor — nesses casos só marca
    // o aviso, sem alterar os números, para revisão humana.
    const mesmaSolicitacaoEmTodoCluster = indices.every(idx =>
      normLabel(kept[idx].numSolicitacao) === normLabel(kept[indices[0]].numSolicitacao));
    // trava adicional: nunca sobrescreve uma linha cujo status já vem
    // EXPLICITAMENTE resolvido na fonte (totalmente entregue/cancelado) —
    // esse texto é mais confiável que qualquer recálculo derivado (mesmo
    // princípio do ajuste 9). Importante: verifica o texto BRUTO de cada
    // linha original do relatório (keptRawItems), não o valor já mesclado
    // em `kept` — este último pode já ter sido derivado (e potencialmente
    // distorcido pela mesma contagem duplicada de NF que estamos
    // corrigindo aqui), então não serve como sinal confiável.
    const algumaLinhaJaResolvidaExplicitamente = indices.some(idx =>
      keptRawItems[idx].some(raw=>{
        const situ = normKey(raw.situacaoPedido);
        return PEDIDO_ATENDIDO_SET.has(situ) || PEDIDO_ENCERRADO_SET.has(situ);
      }));
    const podeRecalcular = mesmaSolicitacaoEmTodoCluster && !algumaLinhaJaResolvidaExplicitamente;

    if(podeRecalcular){
      // ajuste 15 (revisão): cada lote (índice em `indices`) é um item real e
      // distinto — mesma lógica do ajuste 16 ("cada um com sua própria Data
      // para chegada à obra... isso está correto e não deve ser mexido").
      // Consolidar tudo numa única linha escondia justamente essas datas
      // distintas (confirmado no pedido 57834: 170t reais em 5 lotes,
      // aparecendo como se fosse tudo "Atendida integralmente" numa linha
      // só). Em vez de somar tudo numa linha, mantém uma linha por lote e
      // atribui cada entrega real ao lote a que ela pertence de fato: o
      // lote cuja própria "Data para chegada à obra" bate com a "Previsão
      // de entrega" registrada NAQUELA linha da nota fiscal — essas duas
      // datas deveriam coincidir para o lote que realmente recebeu aquela
      // entrega (previsão é um campo por-NF, não fica embaralhado pelo
      // cruzamento cartesiano entre lotes do jeito que dataChegadaObra
      // ficaria se fosse usada como groupby de novo). Quando isso é
      // ambíguo (nenhum ou mais de um lote bate), atribui ao primeiro lote
      // do cluster — mesmo fallback seguro de antes.
      const fingerprintInfo = new Map(); // fp -> {ent, previsao}
      indices.forEach(idx=>{
        keptRawItems[idx].forEach(raw=>{
          const nf = normLabel(raw.numNotaFiscal);
          if(!nf) return;
          const fp = nf + '§' + normLabel(raw.qtdEntregue) + '§' + normLabel(raw.valorNota);
          if(!fingerprintInfo.has(fp)) fingerprintInfo.set(fp, { ent: parseNumBR(raw.qtdEntregue), previsao: normLabel(raw.previsaoEntrega) });
        });
      });
      const entreguePorPos = indices.map(()=>0);
      fingerprintInfo.forEach(info=>{
        const candidatos = indices
          .map((idx,pos)=>({ pos, match: normLabel(kept[idx].dataChegadaObra) === info.previsao }))
          .filter(c=>c.match);
        if(candidatos.length === 1) entreguePorPos[candidatos[0].pos] += info.ent;
        else entreguePorPos[0] += info.ent; // ambíguo: cai no primeiro lote, como antes
      });
      indices.forEach((idx,pos)=>{
        const k = kept[idx];
        const qtdSolic = parseNumBR(k.qtdSolicitada);
        const ent = entreguePorPos[pos];
        const saldoLote = Math.max(0, qtdSolic - ent);
        k.qtdEntregue = ent;
        k.saldo = saldoLote;
        // NUNCA reaproveita k.situacaoPedido daqui pra baixo: esse valor foi
        // calculado na etapa de merge anterior, que somava a entrega
        // duplicada (a mesma NF contada uma vez por lote) — por isso podia
        // dizer "Atendida integralmente" para um lote que na real não
        // recebeu nada ainda. Com ent/saldoLote já corrigidos por lote,
        // deriva a situação do zero a partir deles.
        k.situacaoPedido = saldoLote <= SALDO_EPSILON
          ? 'Atendida integralmente'
          : (ent > 0 ? 'Parcialmente atendida' : 'Pendente');
        k.situacaoSolicitacao = k.situacaoPedido;
        // com saldo em aberto, a previsão confiável do lote é a própria
        // data de chegada (dataChegadaObra nunca se mistura entre lotes,
        // diferente de previsaoEntrega, que veio embaralhada pelo
        // cruzamento cartesiano) — não a previsão calculada em earliestPrevisao,
        // que pode ter herdado uma data de outro lote.
        if(saldoLote > SALDO_EPSILON) k.previsaoEntrega = k.dataChegadaObra;
        k.nfDuplicadaEntreLinhas = true;
        k.nfDuplicadaLinhasNoCluster = indices.length;
        k.nfDuplicadaRecalculada = true;
      });
      // ajuste 15 (cont. — fusão de resíduo): quando um lote já passou da
      // própria data e recebeu ALGUMA entrega mas não o suficiente (saldo
      // residual pequeno, ex.: 2,48t de um lote de 40t), o Sienge não deixa
      // esse restinho pendurado numa linha própria com data vencida — ele
      // funde esse resíduo dentro da PRÓXIMA data que ainda está totalmente
      // em aberto. Confirmado direto na tela "Reprogramação de Pedidos de
      // Compras" do Sienge para o pedido 57834: o resíduo de 2,48t do lote
      // de 11/09 (37,52t de 40t entregues) apareceu somado à data de
      // 14/09 (virou 32,48t), não como uma linha de 11/09 à parte.
      const hoje = new Date(); hoje.setHours(0,0,0,0);
      const residuais = indices.filter(idx=>{
        const k = kept[idx];
        const d = parseDateBR(k.dataChegadaObra);
        return parseNumBR(k.qtdEntregue) > SALDO_EPSILON && k.saldo > SALDO_EPSILON && d && d < hoje;
      });
      residuais.forEach(idxResidual=>{
        const residual = kept[idxResidual];
        const candidatosAbertos = indices
          .filter(idx => idx !== idxResidual && !removedIndices.has(idx) && kept[idx].saldo > SALDO_EPSILON)
          .sort((a,b)=> (parseDateBR(kept[a].dataChegadaObra)||0) - (parseDateBR(kept[b].dataChegadaObra)||0));
        if(!candidatosAbertos.length) return; // não há pra onde fundir — mantém como está
        const alvo = kept[candidatosAbertos[0]];
        alvo.saldo += residual.saldo;
        alvo.qtdSolicitada = parseNumBR(alvo.qtdSolicitada) + residual.saldo;
        residual.saldo = 0;
        residual.situacaoPedido = 'Atendida integralmente';
        residual.situacaoSolicitacao = 'Atendida integralmente';
        removedIndices.add(idxResidual);
      });
      gruposCorrigidos += 1;
    } else {
      indices.forEach(idx=>{
        const merged = kept[idx];
        merged.nfDuplicadaEntreLinhas = true;
        merged.nfDuplicadaLinhasNoCluster = indices.length;
        merged.nfDuplicadaRecalculada = false;
      });
      gruposCorrigidos += 1;
    }
  });
  const keptFinal = kept.filter((_, i)=> !removedIndices.has(i));
  return { kept: keptFinal, gruposCorrigidos };
}
function showDedupeWarning(groupsMerged, rowsMerged, divergentGroups, nfDuplicadaCorrigida, previsaoReatribuida){
  const el = document.getElementById('dedupeWarning');
  const txt = document.getElementById('dedupeWarningText');
  if(!el || !txt) return;
  if(!groupsMerged && !divergentGroups.length && !nfDuplicadaCorrigida && !previsaoReatribuida){ el.classList.remove('show'); return; }
  const parts = [];
  if(groupsMerged) parts.push(`${groupsMerged} item(ns) com linhas repetidas (NF/parcela/programação) consolidados em uma linha só (qtd. inicial, entregue e saldo) — ${rowsMerged} linha(s) a menos`);
  if(divergentGroups.length) parts.push(`${divergentGroups.length} grupo(s) com repetições de dados estruturais divergentes mantidos para revisão (marcados com ⚠dup nas tabelas)`);
  if(nfDuplicadaCorrigida) parts.push(`${nfDuplicadaCorrigida} pedido(s)/insumo(s) com nota fiscal de entrega replicada entre várias linhas de solicitação — quantidade entregue recontada uma única vez e saldo pendente redistribuído entre as linhas (marcados com ⚠NF dup)`);
  if(previsaoReatribuida) parts.push(`${previsaoReatribuida} pedido(s)/insumo(s) com lotes cujas datas de previsão de entrega vinham duplicadas entre lotes — reatribuídas por lote (marcados com ⚠previsão)`);
  txt.textContent = parts.join(' · ');
  el.classList.add('show');
}

function showMappingWarning(matched, total){
  const el = document.getElementById('mappingWarning');
  const txt = document.getElementById('mappingWarningText');
  if(!el || !txt) return;
  txt.textContent = `Cabeçalhos não reconhecidos (${matched}/${total} colunas identificadas por nome) — mapeamento por posição foi usado. Confira se os dados aparecem nos campos certos.`;
  el.classList.add('show');
}
function hideMappingWarning(){
  const el = document.getElementById('mappingWarning');
  if(el) el.classList.remove('show');
}

/* ============================================================
   3. DERIVED FIELDS / CLASSIFICATION RULES
   ============================================================ */
const SOLIC_PENDENTE_SET = new Set(['PENDENTE','PARCIALMENTEATENDIDA']);
// ajuste 13: situações de SOLICITAÇÃO (não do pedido) que indicam que a
// solicitação de origem foi cancelada/rejeitada. Isso NÃO deve, por si só,
// encerrar o acompanhamento do pedido de compra gerado a partir dela: se o
// pedido já existe, tem saldo em aberto e sua PRÓPRIA situação (situacaoPedido)
// não está cancelada, ele continua precisando ser acompanhado pelas datas de
// entrega — o cancelamento da solicitação normalmente reflete só o encerramento
// do fluxo de aprovação, não o cancelamento do pedido já colocado junto ao
// fornecedor. Ver r.pedidoComSolicCancelada em classify().
const SOLIC_CANCELADA_SET = new Set([
  'CANCELADO','CANCELADA','CANCELADOA','CANC','CANCELAMENTO',
  'CANCELADOPARCIAL','CANCELADAPARCIAL','CANCELAMENTOPARCIAL',
  'REJEITADO','REJEITADA'
]);
// ajuste 2: situações de pedido que indicam que ele não está mais "em aberto".
// Cobre variações comuns de grafia/abreviação além de CANCELADO/CANCELADA.
const PEDIDO_ENCERRADO_SET = new Set([
  'CANCELADO','CANCELADA','CANCELADOA','CANC','CANCELAMENTO',
  'CANCELADOPARCIAL','CANCELADAPARCIAL','CANCELAMENTOPARCIAL',
  'SALDOCANCELADO','ITEMCANCELADO','ITENSCANCELADOS','QUANTIDADECANCELADA',
  'ENCERRADO','ENCERRADA','ENCERRAMENTO','ENCERRADOSEMSALDO',
  'SUSPENSO','SUSPENSA','REJEITADO','REJEITADA'
]);
// ajuste 1: situações de autorização do pedido que indicam que ele explicitamente
// NÃO foi aprovado. Um pedido nesse estado não deve contar como "pendente de entrega"
// mesmo que tenha saldo em aberto. Valores em branco ou "AUTORIZADO" continuam sendo
// tratados como aprovados (nem todo export preenche esse campo para pedidos antigos).
const PEDIDO_NAO_AUTORIZADO_SET = new Set([
  'NAOAUTORIZADO','NAOAUTORIZADA','REPROVADO','REPROVADA','REJEITADO','REJEITADA','NEGADO','NEGADA'
]);
// ajuste 9: situações de pedido que indicam entrega 100% concluída — trava de
// segurança independente do saldo numérico. Confirmado no pedido 52489: o
// Sienge mostra "Situação dos Pedidos: Totalmente entregue", mas o saldo
// numérico do relatório exportado pode, por alguma inconsistência na origem
// dos dados (ou por linhas de NF que ainda não se agrupam 100% corretamente),
// continuar diferente de zero. Nesses casos o texto explícito do Sienge é
// mais confiável do que o número, então ele sempre vence: um pedido marcado
// como totalmente entregue NUNCA conta como pendente de entrega, mesmo que
// o saldo calculado diga o contrário.
const PEDIDO_ATENDIDO_SET = new Set([
  'TOTALMENTEENTREGUE','ENTREGATOTAL','ENTREGUETOTAL','ENTREGACOMPLETA','COMPLETAMENTEENTREGUE',
  'ATENDIDAINTEGRALMENTE','ATENDIDOINTEGRALMENTE','TOTALMENTEATENDIDA','TOTALMENTEATENDIDO',
  'PEDIDOENTREGUE','ENTREGUE','FINALIZADO','FINALIZADA'
]);
// ajuste 6: mais variações de "sem pedido vinculado" além das já previstas.
const NUM_PEDIDO_PLACEHOLDERS = new Set(['0','NA','N/A','-','0000','SN','ND','N/D','NULL','NENHUM']);
const SALDO_EPSILON = 0.01;

function classify(raw){
  const r = Object.assign({}, raw);
  r.dChegada = parseDateBR(raw.dataChegadaObra);
  r.dPrevisao = parseDateBR(raw.previsaoEntrega);
  r.dSolicitacao = parseDateBR(raw.dataSolicitacao);
  r.dPedido = parseDateBR(raw.dataPedido);

  r.numPedido = normLabel(raw.numPedido);
  const numPedidoNorm = normKey(r.numPedido);
  r.temPedido = r.numPedido !== '' && !NUM_PEDIDO_PLACEHOLDERS.has(numPedidoNorm) && numPedidoNorm !== '';

  const situAutorizItem = normKey(raw.situacaoAutorizacaoItem);
  const situSolic = normKey(raw.situacaoSolicitacao);
  r.isAprovada = situAutorizItem === 'AUTORIZADO';
  r.solicPendente = r.isAprovada && SOLIC_PENDENTE_SET.has(situSolic) && !r.temPedido;
  r.solicPrazoStatus = r.solicPendente ? prazoStatus(r.dChegada) : null;
  // ajuste 7: sinaliza o caso de solicitação "parcialmente atendida" sem pedido vinculado,
  // para deixar claro na UI que o atendimento provavelmente veio de estoque (sem gerar pedido),
  // e não que a classificação esteja incompleta.
  r.solicAtendidaSemPedido = r.solicPendente && situSolic === 'PARCIALMENTEATENDIDA';

  r.qtdEntregueNum = parseNumBR(raw.qtdEntregue);
  r.saldoNum = parseNumBR(raw.saldo);
  r.qtdSolicitadaNum = parseNumBR(raw.qtdSolicitada);

  // ajuste 14: a coluna "Saldo" do relatório é calculada em cima da
  // quantidade do PEDIDO (que o comprador pode arredondar para cima —
  // carga fechada de caminhão/tanque, embalagem, lote mínimo do
  // fornecedor), não da quantidade que a obra realmente pediu. Quando a
  // quantidade já ENTREGUE alcança (ou ultrapassa) a quantidade
  // SOLICITADA, a necessidade da obra já foi 100% atendida, mesmo que
  // ainda reste um resíduo de saldo referente só ao arredondamento do
  // pedido — esse resíduo não deve ser cobrado/acompanhado como entrega
  // pendente. Confirmado no pedido 55648 / insumo 4710: Sienge mostra
  // "Quantidade pendente: -0,0000" (linha já encerrada por lá), mas o
  // relatório ainda trazia Saldo = 0,4200 (15,00 t pedidas ao fornecedor
  // − 14,58 t entregues, sendo que só 14,58 t tinham sido solicitadas).
  r.atendidoPorQuantidadeSolicitada = r.qtdSolicitadaNum > 0 && r.qtdEntregueNum >= (r.qtdSolicitadaNum - SALDO_EPSILON);

  const situPedNorm = normKey(raw.situacaoPedido);
  r.pedidoCancelado = PEDIDO_ENCERRADO_SET.has(situPedNorm);
  r.pedidoAtendido = PEDIDO_ATENDIDO_SET.has(situPedNorm) || r.atendidoPorQuantidadeSolicitada;

  // ajuste 1 (REVOGADO em 03/08/2026 — a pedido do usuário): a situação de
  // autorização do PEDIDO ("Não autorizado", "Reprovado" etc.) não exclui
  // mais o pedido de compra do status "pendente de entrega". Motivo: casos
  // reais (ex.: pedido 56241) mostram pedidos já colocados junto ao
  // fornecedor — com data do pedido, fornecedor e previsão de entrega
  // preenchidos e situação do pedido "Pendente" — em que o campo de
  // autorização do relatório exportado ainda não reflete a aprovação já
  // dada no Sienge. Bloquear esses casos escondia entregas reais da linha
  // do tempo/kanban. O campo r.pedidoAutorizado continua calculado (não é
  // usado para filtrar), e r.pedidoSemAutorizacao sinaliza esses casos na
  // UI para o usuário confirmar a autorização, em vez de escondê-los.
  const situAutorizPedNorm = normKey(raw.situacaoAutorizacaoPedido);
  r.pedidoAutorizado = !PEDIDO_NAO_AUTORIZADO_SET.has(situAutorizPedNorm);

  // ajuste 9 (cont.): pedidoAtendido funciona como trava — mesmo que o saldo
  // numérico ainda apareça > 0 por alguma inconsistência de origem, um pedido
  // com situação explícita de "totalmente entregue" nunca é tratado como
  // pendente nem aparece como atrasado na linha do tempo/kanban/calendário.
  r.pedidoPendente = r.temPedido && r.saldoNum > 0 && !r.pedidoCancelado && !r.pedidoAtendido;
  r.pedidoPrazoStatus = r.pedidoPendente ? prazoStatus(r.dPrevisao) : null;
  r.pedidoParcial = r.pedidoPendente && r.qtdEntregueNum > 0;
  // status de entrega do pedido, para a aba "Pedidos por Centro de Custo": pedidos
  // cancelados ou sem pedido vinculado ficam de fora (null); os demais são
  // classificados como 'pendente' (saldo em aberto) ou 'entregue' (atendido).
  r.statusEntregaPed = (!r.temPedido || r.pedidoCancelado) ? null : (r.pedidoPendente ? 'pendente' : 'entregue');
  // sinalizador de transparência (não afeta a classificação acima)
  r.pedidoSemAutorizacao = r.pedidoPendente && !r.pedidoAutorizado;

  // ajuste 13 (cont.): sinaliza — só para exibição/transparência na UI, sem
  // efeito na classificação acima — os casos em que a solicitação de origem
  // deste item já foi cancelada/rejeitada, mas o pedido de compra gerado a
  // partir dela segue pendente de entrega (saldo em aberto, situação do
  // PRÓPRIO pedido não cancelada). O acompanhamento pela data de entrega do
  // pedido continua normalmente; este flag só avisa o usuário do porquê a
  // "situação da solicitação" e a "situação do pedido" parecem divergentes.
  r.solicCancelada = SOLIC_CANCELADA_SET.has(situSolic);
  r.pedidoComSolicCancelada = r.pedidoPendente && r.solicCancelada;

  // ajuste 3: confere se o saldo informado bate com qtdSolicitada - qtdEntregue.
  // Não substitui o campo oficial de saldo (que pode refletir revisões/aditivos),
  // só sinaliza divergência para o usuário investigar a fonte dos dados.
  const saldoEsperado = r.qtdSolicitadaNum - r.qtdEntregueNum;
  r.saldoEsperado = saldoEsperado;
  r.saldoDivergente = r.temPedido && Math.abs(saldoEsperado - r.saldoNum) > SALDO_EPSILON;

  // ajuste 15: a classificação de material crítico deixou de ser fixa no
  // código (antes: CAP asfalto/Emulsão/Diesel detectados por regex) e passou
  // a vir da tabela "insumos_criticos" no Supabase, editável por
  // administradores na aba "Preço Insumos Críticos → Configuração". Ver
  // window.classificarMaterialCritico, definido no <head> da página.
  const materialText = (raw.descricaoInsumo||'')+' '+(raw.grupoInsumo||'');
  r.materialCritico = window.classificarMaterialCritico ? window.classificarMaterialCritico(materialText) : null;

  r.obraLabel = normLabel(raw.obra) || '(sem obra)';
  r.compradorDistribuidoLabel = normLabel(raw.compradorDistribuido) || '(não atribuído)';
  r.compradorLabel = normLabel(raw.comprador) || '(não atribuído)';
  return r;
}

/* ============================================================
   4. DEMO DATA (illustrative — mirrors the Sienge export layout)
   ============================================================ */
function buildDemoRows(){
  const rows = [
    ['30514','63 - Frotas RAF - Geral','12347 - SUPORTE EQUIPAMENTOS, MAQUINAS E VEICULOS','05.005 - Peças - Veículos, Equipamentos e Maquinas','Maykon Brayan','6938857014 PLACA','','1,0000','pc','01/07/2026','Adriano Gonçalves Monteiro','Parcialmente atendida','07/07/2026','02/07/2026','Autorizado','','','','','','','','','','','','','','','','','','','','',''],
    ['30531','63 - Frotas RAF - Geral','12705 - ROLAMENTO VEICULOS, MAQUINAS E EQUIPAMENTOS','05.005 - Peças - Veículos, Equipamentos e Maquinas','Maykon Brayan','4W-1204','','1,0000','un','01/07/2026','Paola dos Santos Paiva','Cancelada','03/07/2026','','Não autorizado','','','','','','','','','','','','','','','','','','','','',''],
    ['30580','87 - SCP LBA Amapa','4666 - PNEU','05.003 - Pneus','Nenhum','17.5R25','','4,0000','un','02/07/2026','Antonio Carlos da Silva Camelo - LBA','Pendente','02/07/2026','','Não autorizado','','','','','','','','','','','','','','','','','','','','',''],
    ['30609','63 - Frotas RAF - Geral','15094 - TINTA DE TECIDO','02.032 - Expediente','Waldson Rodrigo Godinho Barbosa','AZUL ROYAL','','2,0000','gl900','03/07/2026','Adriano Gonçalves Monteiro','Pendente','03/07/2026','03/07/2026','Autorizado','','','','','','','','','','','','','','','','','','','','',''],
    ['30663','5 - Equipamentos','12653 - REPARO VEICULOS, MAQUINAS E EQUIPAMENTOS','05.005 - Peças - Veículos, Equipamentos e Maquinas','Waldson Rodrigo Godinho Barbosa','21869820 - ALAVANCA TRAMBUL. CÂMBIO VL VM 310','','1,0000','un','06/07/2026','Paola dos Santos Paiva','Pendente','06/07/2026','06/07/2026','Autorizado','','','','','','','','','','','','','','','','','','','','',''],
    ['30664','203 - Contrato 1 - ES-162 - Lote 1 - Capixaba','4738 - CAP ASFALTO','02.054 - Betuminosos','Gabriel Axel','50/70','','30,0000','t','06/07/2026','Gabriel Axel','Parcialmente atendida','28/07/2026','06/07/2026','Autorizado','','98231','20/07/2026','Parcialmente atendida','Gabriel Axel','Betumat Ligantes','25/07/2026','20/07/2026','Autorizado','','18,0000','12,0000','','','','','','','',''],
    // --- extra illustrative rows: pedidos with critical materials, various SLA states ---
    ['30701','203 - Contrato 1 - ES-162 - Lote 1 - Capixaba','4739 - EMULSAO ASFALTICA RR-2C','02.054 - Betuminosos','Gabriel Axel','RR-2C','','12,0000','t','08/07/2026','Gabriel Axel','Parcialmente atendida','24/07/2026','08/07/2026','Autorizado','','98255','21/07/2026','Pendente','Gabriel Axel','Emulsul Nordeste','22/07/2026','21/07/2026','Autorizado','','0,0000','12,0000','','','','','','','',''],
    ['30702','203 - Contrato 1 - ES-162 - Lote 1 - Capixaba','4740 - DIESEL S10','02.060 - Combustíveis','Gabriel Axel','S10','','5000,0000','l','09/07/2026','Gabriel Axel','Pendente','20/07/2026','09/07/2026','Autorizado','','98260','21/07/2026','Pendente','Gabriel Axel','Petro Rio Distribuidora','19/07/2026','21/07/2026','Autorizado','','0,0000','5000,0000','','','','','','','',''],
    ['30703','88 - Contrato 2 - BR-101 - Lote 2 - Sul','4738 - CAP ASFALTO','02.054 - Betuminosos','Larissa Prado','50/70','','40,0000','t','10/07/2026','Larissa Prado','Pendente','26/07/2026','10/07/2026','Autorizado','','98280','22/07/2026','Pendente','Larissa Prado','Betumat Ligantes','26/07/2026','22/07/2026','Autorizado','','0,0000','40,0000','','','','','','','',''],
    ['30704','88 - Contrato 2 - BR-101 - Lote 2 - Sul','4740 - DIESEL S10','02.060 - Combustíveis','Larissa Prado','S10','','8000,0000','l','11/07/2026','Larissa Prado','Parcialmente atendida','18/07/2026','11/07/2026','Autorizado','','98290','22/07/2026','Parcialmente atendida','Larissa Prado','Petro Rio Distribuidora','23/07/2026','22/07/2026','Autorizado','','3000,0000','5000,0000','','','','','','','',''],
    ['30705','88 - Contrato 2 - BR-101 - Lote 2 - Sul','4739 - EMULSAO ASFALTICA RR-2C','02.054 - Betuminosos','Larissa Prado','RR-2C','','9,0000','t','12/07/2026','Larissa Prado','Pendente','30/07/2026','12/07/2026','Autorizado','','98300','22/07/2026','Pendente','Larissa Prado','Emulsul Nordeste','30/07/2026','22/07/2026','Autorizado','','0,0000','9,0000','','','','','','','',''],
    ['30706','15 - Contrato 3 - MT-320 - Duplicação','4738 - CAP ASFALTO','02.054 - Betuminosos','Maykon Brayan','60/85','','25,0000','t','13/07/2026','Maykon Brayan','Pendente','23/07/2026','13/07/2026','Autorizado','','98310','21/07/2026','Pendente','Maykon Brayan','Betumat Ligantes','23/07/2026','21/07/2026','Autorizado','','0,0000','25,0000','','','','','','','',''],
    ['30707','15 - Contrato 3 - MT-320 - Duplicação','4741 - CIMENTO CP-II','02.010 - Materiais Básicos','Maykon Brayan','CP-II 50KG','','200,0000','sc','14/07/2026','Maykon Brayan','Pendente','21/07/2026','14/07/2026','Autorizado','','98320','21/07/2026','Pendente','Maykon Brayan','Cimentos do Norte','21/07/2026','21/07/2026','Autorizado','','0,0000','200,0000','','','','','','','',''],
    ['30708','15 - Contrato 3 - MT-320 - Duplicação','4740 - DIESEL S10','02.060 - Combustíveis','Waldson Rodrigo Godinho Barbosa','S10','','6000,0000','l','15/07/2026','Waldson Rodrigo Godinho Barbosa','Pendente','30/07/2026','15/07/2026','Autorizado','','98330','22/07/2026','Pendente','Waldson Rodrigo Godinho Barbosa','Petro Rio Distribuidora','01/08/2026','22/07/2026','Autorizado','','0,0000','6000,0000','','','','','','','',''],
    ['30709','203 - Contrato 1 - ES-162 - Lote 1 - Capixaba','12347 - SUPORTE EQUIPAMENTOS, MAQUINAS E VEICULOS','05.005 - Peças - Veículos, Equipamentos e Maquinas','Gabriel Axel','SUPORTE LATERAL','','2,0000','pc','16/07/2026','Gabriel Axel','Pendente','23/07/2026','16/07/2026','Autorizado','','98340','22/07/2026','Pendente','Gabriel Axel','AutoPeças Central','23/07/2026','22/07/2026','Autorizado','','0,0000','2,0000','','','','','','','',''],
    // --- ajuste 13: linhas ilustrativas dos dois cenários abaixo — cobrem
    // exatamente as regras de pendência confirmadas com o usuário: (1) uma
    // solicitação cancelada não encerra o pedido já gerado a partir dela
    // (saldo + pedido continuam ativos e acompanhados pela data de entrega);
    // (2) dentro do mesmo pedido, um item cancelado não afeta o
    // acompanhamento dos demais itens do mesmo pedido que seguem pendentes.
    // Cenário 1 — solicitação CANCELADA, mas pedido/saldo seguem ativos:
    ['30720','203 - Contrato 1 - ES-162 - Lote 1 - Capixaba','4738 - CAP ASFALTO','02.054 - Betuminosos','Larissa Prado','50/70','','20,0000','t','17/07/2026','Larissa Prado','Cancelada','29/07/2026','17/07/2026','Autorizado','','98350','18/07/2026','Pendente','Larissa Prado','Betumat Ligantes','05/08/2026','18/07/2026','Autorizado','','0,0000','20,0000','','','','','','','',''],
    // Cenário 2 — mesmo pedido (98360), um item CANCELADO e outro item ativo:
    ['30721','88 - Contrato 2 - BR-101 - Lote 2 - Sul','4739 - EMULSAO ASFALTICA RR-2C','02.054 - Betuminosos','Larissa Prado','RR-2C','','5,0000','t','18/07/2026','Larissa Prado','Pendente','30/07/2026','18/07/2026','Autorizado','','98360','19/07/2026','Cancelado','Larissa Prado','Emulsul Nordeste','01/08/2026','19/07/2026','Autorizado','','0,0000','5,0000','','','','','','','',''],
    ['30722','88 - Contrato 2 - BR-101 - Lote 2 - Sul','4740 - DIESEL S10','02.060 - Combustíveis','Larissa Prado','S10','','3000,0000','l','18/07/2026','Larissa Prado','Pendente','30/07/2026','18/07/2026','Autorizado','','98360','19/07/2026','Pendente','Larissa Prado','Petro Rio Distribuidora','02/08/2026','19/07/2026','Autorizado','','0,0000','3000,0000','','','','','','','',''],
  ];
  return rows;
}

/* ============================================================
   5. STATE + IMPORT HANDLERS
   ============================================================ */
const state = { rows: [], sourceName: '' };

// Extrai uma mensagem legível de um erro do Supabase/Postgrest (ou de um erro
// genérico do JavaScript), para mostrar na tela em vez de "[object Object]".
function describeSupabaseError(err){
  if(!err) return 'erro desconhecido';
  if(typeof err === 'string') return err;
  const parts = [];
  if(err.message) parts.push(err.message);
  if(err.details) parts.push(err.details);
  if(err.hint) parts.push(`dica: ${err.hint}`);
  if(err.code) parts.push(`código ${err.code}`);
  if(parts.length) return parts.join(' — ');
  try{ return JSON.stringify(err); }catch(e){ return String(err); }
}

function lerArquivoComoAoa(file){
  return new Promise((resolve, reject)=>{
    const reader = new FileReader();
    reader.onload = evt=>{
      try{
        const wb = XLSX.read(new Uint8Array(evt.target.result), {type:'array'});
        const ws = wb.Sheets[wb.SheetNames[0]];
        resolve(XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:''}));
      }catch(err){ reject(new Error(`"${file.name}": ${err.message}`)); }
    };
    reader.onerror = ()=>reject(new Error(`"${file.name}": falha na leitura do arquivo`));
    reader.readAsArrayBuffer(file);
  });
}

document.getElementById('fileInput').addEventListener('change', async function(e){
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if(!files.length) return;
  try{ await garantirXLSX(); }catch(err){ alert(err.message); return; }
  try{
    const aoas = await Promise.all(files.map(lerArquivoComoAoa));
    let rawRows, nome;
    if(files.length === 1){
      rawRows = mapSheetRows(aoas[0]);
      nome = files[0].name;
      showCombineWarning(null);
    } else {
      const r = combinarArquivosSienge(files.map((f,i)=>({ nome:f.name, aoa:aoas[i] })));
      rawRows = r.rows;
      nome = files.map(f=>f.name).join(' + ');
      showCombineWarning([`${files.length} arquivos combinados (${rawRows.length} linha(s) após o agrupamento)`, ...r.resumo]);
    }
    // trava: não substitui a base publicada por uma muito menor sem confirmação
    // (a publicação apaga a versão anterior do servidor)
    const atuais = (state.rows || []).filter(r=>r.origem !== 'estoque').length;   // as compras do Estoque não entram na conta
    if(atuais > 50 && rawRows.length < atuais*0.5){
      const ok = confirm(`Atenção: a base atual tem ${atuais} registro(s) e a importação de "${nome}" resultou em apenas ${rawRows.length}.\n\n`
        + `Isso costuma indicar cabeçalho não reconhecido ou arquivo incompleto. Publicar mesmo assim vai SUBSTITUIR a base atual no servidor.\n\nPublicar mesmo assim?`);
      if(!ok){ showCombineWarning([`Importação cancelada: "${nome}" resultou em ${rawRows.length} registro(s) contra ${atuais} da base atual. Nada foi publicado.`]); return; }
    }
    // as compras do Estoque continuam na tela; só o relatório do Sienge é publicado
    const comEstoque = (rows, rot)=>{ const j = juntarComprasEstoque({ dados: rows, nome_arquivo: nome }, window._comprasEstoque); return [j.dados, j.nome_arquivo + rot]; };
    loadRows(...comEstoque(rawRows, ' (publicando no servidor…)'));
    const publicado = await publicarRelatorio(rawRows, nome);
    if(publicado){
      loadRows(...comEstoque(rawRows, ' (publicado no servidor)'));
    }
  }catch(err){
    alert('Não foi possível ler o(s) arquivo(s). Verifique se é um export válido do Sienge (.xlsx).\n\n'+err.message);
  }
});

document.getElementById('btnDemo').addEventListener('click', function(){
  const rawRows = mapSheetRows([FIELD_ORDER, ...buildDemoRows()]);
  loadRows(rawRows, 'dados de exemplo');
});

document.getElementById('btnPrint').addEventListener('click', function(){ window.print(); });

/* ============================================================
   5b. CARREGAMENTO AUTOMÁTICO DE Base_dados.xlsx (arquivo local, mesma pasta do HTML)
   ============================================================ */
/* @EMBEDDED_DATA_START — bloco gerenciado pela skill "atualizar-painel-suprimentos". Não editar à mão. */
const EMBEDDED_CADASTRO_JSON = {
  "Adriano Gonçalves Monteiro": "",
  "Ana Caroline Ferreira Matos": "",
  "Antonio Carlos da Silva Camelo - LBA": "",
  "Brendo - Consultas": "",
  "Brendo Hericles Fernandes": "",
  "Clebson do Nascimento Teodoro": "",
  "Cleonys Henrique Sousa nascimento": "",
  "Daniel Gustavo therezo da Cunha": "danielgustavo@ametaengenharia.com.br",
  "Danielle Caroline Santos do Nascimento": "",
  "Darcival Lisboa": "",
  "Deeny Hellem Batista Costa - LBA": "",
  "Edson dos Santos Rocha": "",
  "Elias Junior": "",
  "Estela de Sousa Lopes Lima": "",
  "Felipe Ferry da Silva": "",
  "Fernando Oliveira Dos Reis": "",
  "Flavio Fonseca Barros": "",
  "Gabriel Axel": "",
  "Hugo Alex": "",
  "Igor da Silva Campos": "",
  "Jean Carlos da Silva Aragão": "",
  "Josiane de Sousa Borges": "",
  "kaique neres santana": "",
  "Laleska Layane Ferreira de Oliveira": "",
  "Leandro Costa Sousa": "",
  "Luan Henrique Vicente Martins": "",
  "Manoel Felipe Coutinho dos Santos": "",
  "Marcelo Ferreira de Souza Luz Junior - Maguari": "",
  "Maykon Brayan": "",
  "Nenhum": "",
  "Paola dos Santos Paiva": "",
  "Victoria Emanuelle da Silva Barata": "",
  "Waldson Rodrigo Godinho Barbosa": ""
};
/* @EMBEDDED_DATA_END */

const BASE_DADOS_FILENAME = 'Base_dados.xlsx';

async function loadWorkbookRows(data){
  await garantirXLSX();
  const wb = XLSX.read(data, {type:'array'});
  const ws = wb.Sheets[wb.SheetNames[0]];
  const aoa = XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:''});
  return mapSheetRows(aoa);
}

function base64ToUint8Array(b64){
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

/* ============================================================
   5b-2. LEMBRAR ARQUIVOS SELECIONADOS (File System Access API)
   ============================================================
   Permite apontar manualmente para o Base_dados.xlsx e o
   Cadastro_compradores.json uma única vez; o navegador guarda o
   handle do arquivo (IndexedDB) e, nas próximas aberturas, o painel
   tenta ler direto dele — sem precisar que os arquivos estejam na
   mesma pasta do HTML. Disponível apenas em navegadores baseados em
   Chromium (Chrome, Edge); a API não existe no Firefox/Safari, e
   nesse caso o painel simplesmente segue com o comportamento normal
   (pasta local / relatório publicado no servidor / importação manual).
   ============================================================ */
const FS_HANDLES_SUPPORTED = 'showOpenFilePicker' in window;
const HANDLES_DB_NAME = 'PainelSuprimentosHandles';
const HANDLES_STORE = 'handles';
let handlesDbPromise = null;
function openHandlesDB(){
  if(handlesDbPromise) return handlesDbPromise;
  handlesDbPromise = new Promise((resolve, reject)=>{
    if(!('indexedDB' in window)){ reject(new Error('IndexedDB indisponível')); return; }
    const req = indexedDB.open(HANDLES_DB_NAME, 1);
    req.onupgradeneeded = (e)=>{
      const db = e.target.result;
      if(!db.objectStoreNames.contains(HANDLES_STORE)) db.createObjectStore(HANDLES_STORE);
    };
    req.onsuccess = (e)=> resolve(e.target.result);
    req.onerror = ()=> reject(req.error);
  });
  return handlesDbPromise;
}
async function saveFileHandle(key, handle){
  const db = await openHandlesDB();
  return new Promise((resolve, reject)=>{
    const tx = db.transaction(HANDLES_STORE, 'readwrite');
    tx.objectStore(HANDLES_STORE).put(handle, key);
    tx.oncomplete = ()=>resolve(true);
    tx.onerror = ()=>reject(tx.error);
  });
}
async function loadFileHandle(key){
  const db = await openHandlesDB();
  return new Promise((resolve, reject)=>{
    const tx = db.transaction(HANDLES_STORE, 'readonly');
    const req = tx.objectStore(HANDLES_STORE).get(key);
    req.onsuccess = ()=>resolve(req.result || null);
    req.onerror = ()=>reject(req.error);
  });
}
// Tenta ler o arquivo lembrado silenciosamente (sem pedir nada ao usuário).
// Retorna {status:'granted', file} | {status:'needs-permission'} | {status:'none'} | {status:'unsupported'}
async function trySilentHandleLoad(key){
  if(!FS_HANDLES_SUPPORTED) return {status:'unsupported'};
  let handle;
  try{ handle = await loadFileHandle(key); }catch(e){ return {status:'none'}; }
  if(!handle) return {status:'none'};
  try{
    const perm = await handle.queryPermission({mode:'read'});
    if(perm === 'granted'){
      const file = await handle.getFile();
      return {status:'granted', file};
    }
    return {status:'needs-permission'};
  }catch(e){
    return {status:'none'};
  }
}
// Abre o seletor nativo de arquivos, guarda o handle escolhido e entrega o
// arquivo lido para o callback (usado tanto para 1ª seleção quanto para trocar
// o arquivo lembrado depois).
async function pickAndRememberFile(key, pickerOptions, onFile){
  if(!FS_HANDLES_SUPPORTED){
    alert('Este navegador não suporta lembrar o arquivo selecionado (recurso disponível no Chrome/Edge). Use a importação manual normal ao lado.');
    return;
  }
  try{
    const [handle] = await window.showOpenFilePicker(pickerOptions);
    await saveFileHandle(key, handle);
    const file = await handle.getFile();
    await onFile(file);
  }catch(err){
    if(err && err.name === 'AbortError') return; // usuário cancelou o seletor
    alert('Não foi possível ler o arquivo selecionado.\n\n'+err.message);
  }
}
// Repete a permissão de leitura do arquivo já lembrado (exige clique do
// usuário, por isso não pode rodar sozinho ao abrir a página).
async function reconnectRememberedFile(key, onFile){
  const handle = await loadFileHandle(key).catch(()=>null);
  if(!handle){ alert('Nenhum arquivo lembrado encontrado — use "📌 Selecionar e lembrar arquivo" primeiro.'); return; }
  try{
    const perm = await handle.requestPermission({mode:'read'});
    if(perm !== 'granted'){ alert('Permissão de leitura do arquivo não foi concedida.'); return; }
    const file = await handle.getFile();
    await onFile(file);
  }catch(err){
    alert('Não foi possível reconectar ao arquivo lembrado.\n\n'+err.message);
  }
}

/* ============================================================
   Relatório publicado — formato incremental
   Cada linha do relatório do Sienge fica em relatorio_linhas com uma "chave"
   (impressão digital do conteúdo). Publicar grava só as linhas novas ou
   alteradas e marca em relatorio_remocoes as que saíram; cada publicação vira
   uma linha de relatorio_versoes. As três usam o mesmo contador (seq), então
   o navegador, que guarda a cópia da última versão que viu, baixa só o que
   entrou ou saiu depois dela. Sem essas tabelas (supabase/relatorio_incremental.sql
   ainda não rodado), tudo segue no formato antigo (relatorio_importacoes).
   ============================================================ */
const RELATORIO_PURGA_DIAS = 7;   // remoções mais antigas que isso são apagadas de vez
function relatorioIncIndisponivel(err){
  const m = String((err && (err.code + ' ' + err.message)) || '');
  return /PGRST205|42P01|does not exist|schema cache|Could not find/i.test(m);
}
// Chave de uma linha: duas funções de hash (cyrb53) do conteúdo com as chaves
// em ordem fixa, normalizado como o jsonb devolve (ida e volta em JSON).
function relatorioChaveConteudo(row){
  const o = JSON.parse(JSON.stringify(row || {}));
  const txt = JSON.stringify(o, Object.keys(o).sort());
  const h = (seed)=>{ let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for(let i = 0; i < txt.length; i++){ const c = txt.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36); };
  return h(1) + h(7);
}
// Linhas idênticas repetidas no relatório viram chaves diferentes (#0, #1...).
function relatorioChaves(rows){
  const vistas = new Map();
  return rows.map(r=>{ const c = relatorioChaveConteudo(r); const n = vistas.get(c) || 0; vistas.set(c, n + 1); return c + '#' + n; });
}
async function relatorioLerPaginas(mk){
  let all = [];
  for(let de = 0; ; de += 1000){
    const { data, error } = await mk().range(de, de + 999);
    if(error) throw error;
    all = all.concat(data || []);
    if(!data || data.length < 1000) return all;
  }
}
// Linhas com base < seq <= ate, paginadas por id (id > último lido, usa o
// índice da chave primária: cada página custa dezenas de ms, sem OFFSET).
// Numa carga completa o intervalo de ids é dividido em faixas lidas em paralelo.
async function relatorioLerLinhas(base, ate){
  const q = ()=>window.SB.from('relatorio_linhas').select('id,dados').gt('seq', base).lte('seq', ate);
  async function faixa(de, ateId){
    const out = [];
    let ultimo = de;
    for(;;){
      let req = q().gt('id', ultimo);
      if(ateId != null) req = req.lte('id', ateId);
      const { data, error } = await req.order('id', { ascending:true }).limit(1000);
      if(error) throw error;
      if(data && data.length){ for(const r of data) out.push(r); ultimo = data[data.length - 1].id; }
      if(!data || data.length < 1000) return out;
    }
  }
  if(base) return faixa(-1, null);   // incremental: poucas linhas
  const ponta = async (asc)=>{
    const { data, error } = await window.SB.from('relatorio_linhas').select('id').gt('seq', base).lte('seq', ate)
      .order('id', { ascending:asc }).limit(1);
    if(error) throw error;
    return data && data.length ? data[0].id : null;
  };
  const [min, max] = await Promise.all([ponta(true), ponta(false)]);
  if(min == null) return [];
  const N = 4, passo = Math.ceil((max - min + 1) / N);
  const cortes = [];
  for(let i = 0; i < N; i++){
    const de = min - 1 + i * passo;
    if(de >= max) break;
    cortes.push([de, i === N - 1 ? max : Math.min(max, de + passo)]);
  }
  const partes = await Promise.all(cortes.map(([de, a])=>faixa(de, a)));
  return partes.flat();
}
async function relatorioVersaoAtual(){
  const { data, error } = await window.SB.from('relatorio_versoes')
    .select('versao,nome_arquivo,importado_em,seq_purgado,total_linhas')
    .order('versao', { ascending:false }).limit(1).maybeSingle();
  if(error) throw error;
  return data || null;
}
// Atualiza a cópia local até a versão v: baixa só as linhas que entraram e a
// lista das que saíram desde a versão guardada. Devolve Map id -> dados.
async function relatorioSincronizar(v){
  const guardado = await relatorioCacheLer();
  let base = 0, linhas = new Map();
  if(guardado && guardado.modo === 'inc' && Array.isArray(guardado.linhas) && guardado.versao <= v.versao && guardado.versao >= (Number(v.seq_purgado) || 0)){
    base = guardado.versao; linhas = new Map(guardado.linhas);
  }
  if(base !== v.versao){
    // Lê direto de relatorio_linhas (não da visão relatorio_linhas_estado):
    // a visão junta com as remoções e, a cada página, o banco ordenava o
    // relatório inteiro (~5 s por página). Aqui as linhas vêm por faixa de id
    // e as remoções até a versão v são tiradas depois, no navegador — o que
    // também descarta linhas que entraram e saíram entre base e v.
    const [novas, saidas] = await Promise.all([
      relatorioLerLinhas(base, v.versao),
      relatorioLerPaginas(()=>window.SB.from('relatorio_remocoes').select('linha_id')
        .gt('seq', base).lte('seq', v.versao).order('seq', { ascending:true })),
    ]);
    novas.forEach(r=>linhas.set(r.id, r.dados));
    saidas.forEach(r=>linhas.delete(r.linha_id));
    relatorioCacheGravar({ modo:'inc', versao: v.versao, linhas: [...linhas] });
  }
  return linhas;
}

async function fetchLatestRelatorio(){
  const estoque = fetchComprasEstoque();   // em paralelo com o relatório do Sienge
  let snap = null, v = null;
  try{ v = await relatorioVersaoAtual(); }
  catch(err){ if(!relatorioIncIndisponivel(err)) throw err; }
  if(v){
    const linhas = await relatorioSincronizar(v);
    const dados = [...linhas.keys()].sort((a, b)=>a - b).map(id=>linhas.get(id));
    snap = { dados, nome_arquivo: v.nome_arquivo, importado_em: v.importado_em };
  } else snap = await fetchLatestRelatorioAntigo();
  return juntarComprasEstoque(snap, await estoque);
}

/* ============================================================
   Compras do sistema de Estoque (módulo Compras · novo fluxo)
   O Estoque passou a emitir solicitação (SC-nnnnn), cotação e pedido (PC-nnnnn) no lugar do Sienge e grava a
   foto dessas compras em compras_estoque_linhas (função compras-estoque-sync, supabase/compras_estoque.sql),
   nas mesmas chaves do relatório do Sienge. Aqui elas entram junto com o relatório publicado, marcadas com
   origem 'estoque'. Sem a tabela (script ainda não rodado) ou sem compras, nada muda.
   ============================================================ */
async function fetchComprasEstoque(){
  try{
    const [linhas, sync] = await Promise.all([
      relatorioLerPaginas(()=>window.SB.from('compras_estoque_linhas').select('dados').order('id', { ascending:true })),
      window.SB.from('compras_estoque_sync').select('sincronizado_em,total_linhas').eq('id', 1).maybeSingle(),
    ]);
    window._comprasEstoque = { dados: linhas.map(r=>r.dados).filter(Boolean), sincronizado_em: sync && sync.data ? sync.data.sincronizado_em : null };
    return window._comprasEstoque;
  }catch(err){
    if(!relatorioIncIndisponivel(err)) console.warn('Compras do estoque:', describeSupabaseError(err));
    return { dados: [], sincronizado_em: null };
  }
}
function juntarComprasEstoque(snap, est){
  const n = est && est.dados ? est.dados.length : 0;
  if(!n) return snap;
  const quando = est.sincronizado_em ? ' em ' + new Date(est.sincronizado_em).toLocaleString('pt-BR') : '';
  const rotulo = `compras do Estoque (${n} linha${n === 1 ? '' : 's'}, atualizadas${quando})`;
  if(!snap || !snap.dados) return { dados: est.dados.slice(), nome_arquivo: rotulo, importado_em: est.sincronizado_em || new Date().toISOString() };
  return { dados: snap.dados.concat(est.dados), nome_arquivo: `${snap.nome_arquivo || BASE_DADOS_FILENAME} + ${rotulo}`, importado_em: snap.importado_em };
}

async function fetchLatestRelatorioAntigo(){
  // Pega o lote (grupo) da importação mais recente...
  const { data: ultimo, error: err1 } = await window.SB
    .from('relatorio_importacoes')
    .select('lote,nome_arquivo,importado_em')
    .order('importado_em', { ascending:false })
    .limit(1)
    .maybeSingle();
  if(err1) throw err1;
  if(!ultimo) return null;

  // O relatório inteiro (dezenas de milhares de linhas) é o que mais pesa na
  // cota de tráfego do Supabase: se este navegador já baixou este mesmo lote,
  // usa a cópia guardada e não baixa de novo.
  const guardado = await relatorioCacheLer();
  if(guardado && guardado.lote === ultimo.lote && Array.isArray(guardado.dados) && guardado.dados.length){
    return { dados: guardado.dados, nome_arquivo: ultimo.nome_arquivo, importado_em: ultimo.importado_em };
  }

  // ...depois busca TODOS os pedaços desse lote e junta na ordem certa.
  const { data: partes, error: err2 } = await window.SB
    .from('relatorio_importacoes')
    .select('id,dados')
    .eq('lote', ultimo.lote)
    .order('id', { ascending:true });
  if(err2) throw err2;

  const dados = (partes||[]).flatMap(p => Array.isArray(p.dados) ? p.dados : []);
  if(dados.length) relatorioCacheGravar({ lote: ultimo.lote, dados });
  return { dados, nome_arquivo: ultimo.nome_arquivo, importado_em: ultimo.importado_em };
}

// Cópia do último relatório publicado neste navegador (IndexedDB), por lote.
// Melhor esforço: sem IndexedDB (aba anônima, bloqueio), baixa como antes.
const RELATORIO_CACHE_DB = 'PainelSuprimentosRelatorio';
function relatorioCacheDB(){
  return new Promise((resolve, reject)=>{
    if(!('indexedDB' in window)) return reject(new Error('IndexedDB indisponível'));
    const req = indexedDB.open(RELATORIO_CACHE_DB, 1);
    req.onupgradeneeded = (e)=>{ const db = e.target.result; if(!db.objectStoreNames.contains('relatorio')) db.createObjectStore('relatorio'); };
    req.onsuccess = (e)=>resolve(e.target.result);
    req.onerror = ()=>reject(req.error);
  });
}
async function relatorioCacheLer(){
  try{
    const db = await relatorioCacheDB();
    return await new Promise((resolve)=>{
      const req = db.transaction('relatorio', 'readonly').objectStore('relatorio').get('ultimo');
      req.onsuccess = ()=>resolve(req.result || null);
      req.onerror = ()=>resolve(null);
    });
  }catch(e){ return null; }
}
async function relatorioCacheGravar(valor){
  try{
    const db = await relatorioCacheDB();
    db.transaction('relatorio', 'readwrite').objectStore('relatorio').put(valor, 'ultimo');
  }catch(e){ /* sem cópia local: na próxima abertura baixa de novo */ }
}

// Publica um relatório grande em vários pedaços pequenos, em vez de um único
// insert gigante — evita estourar limites de tempo/tamanho do servidor com
// relatórios de dezenas de milhares de linhas.
function setUploadProgress(opts){
  const box = document.getElementById('uploadProgressBox');
  const label = document.getElementById('uploadProgressLabel');
  const pct = document.getElementById('uploadProgressPct');
  const fill = document.getElementById('uploadProgressFill');
  const msg = document.getElementById('uploadProgressMsg');
  if(!box) return;
  box.style.display = opts.hide ? 'none' : 'block';
  if(opts.label !== undefined) label.textContent = opts.label;
  if(opts.percent !== undefined){
    const p = Math.round(opts.percent);
    pct.textContent = `${p}%`;
    fill.style.width = `${p}%`;
    fill.style.background = opts.error ? 'var(--red)' : 'var(--yellow)';
  }
  if(opts.msg !== undefined){
    msg.textContent = opts.msg;
    msg.style.color = opts.error ? 'var(--red)' : 'var(--teal)';
  }
}

async function publicarRelatorio(rawRows, nomeArquivo){
  const { data: { session } } = await window.SB.auth.getSession();
  if(!session){
    alert('Faça login como administrador para publicar um novo relatório.');
    return false;
  }
  let v0;
  try{ v0 = await relatorioVersaoAtual(); }
  catch(err){
    if(relatorioIncIndisponivel(err)) return publicarRelatorioAntigo(rawRows, nomeArquivo, session);
    v0 = undefined;
  }
  if(v0 !== undefined) return publicarRelatorioIncremental(rawRows, nomeArquivo, v0);
  return publicarRelatorioAntigo(rawRows, nomeArquivo, session);
}

// Compara o relatório novo com o publicado e envia só a diferença.
async function publicarRelatorioIncremental(rawRows, nomeArquivo, v0){
  const LOTE_ENVIO = 500;
  setUploadProgress({ label:`Comparando "${nomeArquivo}" com o relatório publicado…`, percent:0, msg:'' });
  try{
    const SB = window.SB;
    const base = v0 ? v0.versao : 0;
    // restos de uma publicação que falhou no meio (gravados depois da última versão)
    await SB.from('relatorio_remocoes').delete().gt('seq', base);
    await SB.from('relatorio_linhas').delete().gt('seq', base);

    const atuais = v0 ? await relatorioSincronizar(v0) : new Map();
    const idsAtuais = [...atuais.keys()].sort((a, b)=>a - b);
    const chavesAtuais = relatorioChaves(idsAtuais.map(id=>atuais.get(id)));
    const porChave = new Map(); idsAtuais.forEach((id, i)=>porChave.set(chavesAtuais[i], id));
    const chavesNovas = relatorioChaves(rawRows);
    const ficam = new Set(chavesNovas);
    const novas = rawRows.map((r, i)=>({ chave: chavesNovas[i], dados: r })).filter(x=>!porChave.has(x.chave));
    const saem = idsAtuais.filter((id, i)=>!ficam.has(chavesAtuais[i]));

    const total = novas.length + saem.length;
    let feitos = 0;
    const passo = (txt)=>setUploadProgress({ label:`Publicando "${nomeArquivo}"… ${txt}`, percent: total ? feitos/total*100 : 100 });
    for(let i = 0; i < novas.length; i += LOTE_ENVIO){
      passo(`${novas.length.toLocaleString('pt-BR')} linha(s) nova(s) ou alterada(s)`);
      const { error } = await SB.from('relatorio_linhas').insert(novas.slice(i, i + LOTE_ENVIO));
      if(error) throw error;
      feitos += Math.min(LOTE_ENVIO, novas.length - i);
    }
    for(let i = 0; i < saem.length; i += LOTE_ENVIO){
      passo(`${saem.length.toLocaleString('pt-BR')} linha(s) que saíram`);
      const { error } = await SB.from('relatorio_remocoes').insert(saem.slice(i, i + LOTE_ENVIO).map(id=>({ linha_id:id })));
      if(error) throw error;
      feitos += Math.min(LOTE_ENVIO, saem.length - i);
    }

    // apaga de vez o que saiu há mais de RELATORIO_PURGA_DIAS dias; quem tiver
    // cópia mais antiga que isso baixa o relatório inteiro de novo
    let seqPurgado = v0 ? (Number(v0.seq_purgado) || 0) : 0;
    try{
      const limite = new Date(Date.now() - RELATORIO_PURGA_DIAS*864e5).toISOString();
      const velhas = await relatorioLerPaginas(()=>SB.from('relatorio_remocoes').select('linha_id,seq').lt('removido_em', limite).order('seq', { ascending:true }));
      for(let i = 0; i < velhas.length; i += LOTE_ENVIO){
        const parte = velhas.slice(i, i + LOTE_ENVIO);
        const { error } = await SB.from('relatorio_linhas').delete().in('id', parte.map(r=>r.linha_id));
        if(error) throw error;
        seqPurgado = Math.max(seqPurgado, ...parte.map(r=>Number(r.seq)));
      }
    }catch(purgaErr){ console.warn('Limpeza de linhas antigas do relatório (não crítico):', describeSupabaseError(purgaErr)); }

    // a versão só vale (para quem lê) depois que tudo acima foi gravado
    const { error: errV } = await SB.from('relatorio_versoes').insert({ nome_arquivo: nomeArquivo, total_linhas: rawRows.length, seq_purgado: seqPurgado });
    if(errV) throw errV;
    try{ await SB.from('relatorio_versoes').delete().lt('importado_em', new Date(Date.now() - 30*864e5).toISOString()).lt('versao', base || 1); }catch(e){}
    try{ await SB.from('relatorio_importacoes').delete().neq('lote', '__nenhum__'); }catch(e){}   // formato antigo, não é mais lido

    const v1 = await relatorioVersaoAtual();
    if(v1) await relatorioSincronizar(v1);   // baixa só o que acabou de enviar (ganha os ids)

    setUploadProgress({
      label: 'Publicação concluída',
      percent: 100,
      msg: `✔ ${rawRows.length.toLocaleString('pt-BR')} linha(s) no relatório: ${novas.length.toLocaleString('pt-BR')} nova(s) ou alterada(s), ${saem.length.toLocaleString('pt-BR')} saíram, o resto já estava publicado.`
    });
    return true;
  }catch(err){
    setUploadProgress({ error: true, msg: `✖ Falha ao publicar: ${describeSupabaseError(err)}` });
    alert('Não foi possível publicar o relatório no servidor (é preciso estar logado como administrador).\n\n'+describeSupabaseError(err));
    return false;
  }
}

// Formato antigo: o relatório inteiro em pedaços, substituindo o anterior.
async function publicarRelatorioAntigo(rawRows, nomeArquivo, session){
  const CHUNK = 2000;
  const lote = (crypto.randomUUID ? crypto.randomUUID() : (Date.now()+'-'+Math.random().toString(36).slice(2)));
  const total = Math.max(1, Math.ceil(rawRows.length / CHUNK));
  let enviados = 0;
  setUploadProgress({ label:`Publicando "${nomeArquivo}"…`, percent:0, msg:'' });
  try{
    for(let i=0;i<rawRows.length;i+=CHUNK){
      const parte = Math.floor(i/CHUNK) + 1;
      const chunk = rawRows.slice(i, i+CHUNK);
      setUploadProgress({
        label:`Publicando "${nomeArquivo}"… parte ${parte} de ${total}`,
        percent: (enviados/rawRows.length)*100
      });
      const { error } = await window.SB.from('relatorio_importacoes').insert({
        nome_arquivo: nomeArquivo,
        dados: chunk,
        lote: lote,
        importado_por: session.user.id
      });
      if(error) throw error;
      enviados += chunk.length;
      setUploadProgress({ percent: (enviados/rawRows.length)*100 });
    }

    relatorioCacheGravar({ lote, dados: rawRows });

    // Publicação concluída — apaga as importações anteriores para não
    // acumular relatórios antigos no banco (o painel só usa o mais recente).
    try{
      await window.SB.from('relatorio_importacoes').delete().neq('lote', lote);
    }catch(cleanupErr){
      console.error('Falha ao limpar importações antigas (não crítico):', describeSupabaseError(cleanupErr));
    }

    setUploadProgress({
      label: 'Publicação concluída',
      percent: 100,
      msg: `✔ ${rawRows.length.toLocaleString('pt-BR')} linha(s) publicada(s) com sucesso, em ${total} parte(s). Relatórios anteriores foram substituídos.`
    });
    return true;
  }catch(err){
    setUploadProgress({
      percent: (enviados/rawRows.length)*100,
      error: true,
      msg: `✖ Falha ao publicar: ${describeSupabaseError(err)}`
    });
    alert('Não foi possível publicar o relatório no servidor (é preciso estar logado como administrador).\n\n'+describeSupabaseError(err));
    return false;
  }
}

async function autoLoadBaseDados(jaBaixando){
  const statusDot = document.getElementById('statusDot');
  const statusText = document.getElementById('statusText');
  statusDot.classList.remove('ok');
  statusText.textContent = 'Buscando relatório publicado no servidor…';

  try{
    const snapshot = await (jaBaixando || fetchLatestRelatorio());
    if(snapshot && snapshot.dados){
      const quando = new Date(snapshot.importado_em).toLocaleString('pt-BR');
      loadRows(snapshot.dados, `${snapshot.nome_arquivo || BASE_DADOS_FILENAME} (publicado em ${quando})`);
      return;
    }
  }catch(err){
    console.error('Falha ao buscar relatório do servidor:', describeSupabaseError(err), err);
    statusDot.classList.remove('ok');
    statusText.textContent = `Falha ao falar com o servidor: ${describeSupabaseError(err)}`;
    return;
  }

  // sem login o servidor não entrega nada (supabase/fechar_leitura_sem_login.sql)
  const { data: { session } } = await window.SB.auth.getSession();
  if(!session){
    statusText.textContent = 'Entre com seu usuário (botão Entrar, no canto superior direito) para ver os dados.';
    return;
  }

  if(window.PERFIL.logado && !window.PERFIL.modulos.length){ statusText.textContent = 'Sua conta ainda não foi liberada pelo administrador.'; return; }
  statusDot.classList.remove('ok');
  statusText.textContent = 'Nenhum relatório disponível: ele ainda não foi publicado ou sua conta ainda não foi liberada pelo administrador.';
}

document.getElementById('btnReloadBase').addEventListener('click', function(){ autoLoadBaseDados(); });

// Rodapé curto do card "Registros importados": só a quantidade de arquivos
// e a situação (os nomes completos ficam no título/tooltip do card).
function resumoOrigem(sourceName){
  if(!sourceName) return 'nenhum arquivo';
  const situ = (String(sourceName).match(/\(([^()]*)\)\s*$/) || [])[1] || '';
  const nArq = (String(sourceName).match(/\.(xlsx|xls|csv)\b/gi) || []).length;
  const base = nArq > 1 ? `${nArq} arquivos do Sienge` : (nArq === 1 ? 'Relatório do Sienge' : String(sourceName).replace(/\s*\([^()]*\)\s*$/, ''));
  return situ ? `${base} · ${situ}` : base;
}

// ajuste 17: lotes com datas de chegada à obra distintas, mas o relatório
// traz UMA única previsão de entrega para todos eles (a do pedido, não a de
// cada lote). Sem correção, os lotes seguintes herdam a previsão do 1º lote
// e aparecem atrasados antes da própria data pedida. Confirmado no pedido
// 59367 / solicitação 34429 (CAP 50/70): lote de 40t com chegada 15/10 e
// lote de 30t com chegada 19/10, ambos com previsão 15/10. Correção: o lote
// de chegada mais cedo mantém a previsão; os demais passam a usar a própria
// data de chegada quando ela for posterior à previsão compartilhada.
// Roda no carregamento (loadRows), e não só na importação, para valer
// também para relatórios já publicados no servidor. Não altera os objetos
// recebidos (eles são os mesmos publicados no servidor): devolve cópias.
function previsaoPelaChegadaDosLotes(rows){
  const parseD = s => { const m = String(s).match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if(!m) return NaN; return new Date(Number(m[3].length===2?'20'+m[3]:m[3]), Number(m[2])-1, Number(m[1])).getTime(); };
  const clusters = new Map();
  rows.forEach((r, i)=>{
    const numPedido = normLabel(r.numPedido);
    if(!numPedido || NUM_PEDIDO_PLACEHOLDERS.has(normKey(numPedido))) return;
    const key = numPedido + '§' + normKey(r.descricaoInsumo) + '§' + normKey(r.detalhe);
    if(!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(i);
  });
  let out = rows;
  clusters.forEach(indices=>{
    if(indices.length < 2) return;
    // só lotes sem entrega registrada e pedido não resolvido/cancelado
    if(indices.some(idx=> parseNumBR(rows[idx].qtdEntregue) > SALDO_EPSILON)) return;
    if(indices.some(idx=>{
      const situ = normKey(rows[idx].situacaoPedido);
      return PEDIDO_ATENDIDO_SET.has(situ) || PEDIDO_ENCERRADO_SET.has(situ);
    })) return;
    const chegadas = indices.map(idx=> normLabel(rows[idx].dataChegadaObra));
    if(new Set(chegadas).size !== indices.length) return;
    if(chegadas.some(c=>isNaN(parseD(c)))) return;
    const previsoes = new Set(indices.map(idx=> normLabel(rows[idx].previsaoEntrega)));
    if(previsoes.size !== 1) return;
    const prevUnica = Array.from(previsoes)[0];
    const tPrev = parseD(prevUnica);
    if(isNaN(tPrev)) return;
    const tPrimeira = Math.min(...chegadas.map(parseD));
    indices.forEach((idx,pos)=>{
      const tCheg = parseD(chegadas[pos]);
      if(tCheg === tPrimeira || tCheg <= tPrev) return;
      if(out === rows) out = rows.slice();
      out[idx] = Object.assign({}, rows[idx], {
        previsaoEntrega: chegadas[pos],
        previsaoPelaChegada: true,
        previsaoOriginalPedido: prevUnica
      });
    });
  });
  return out;
}
function loadRows(rawRows, sourceName){
  state.rows = previsaoPelaChegadaDosLotes(rawRows).map(classify);
  applyPedidoAtendidoOverride(state.rows);
  applyEntregaOutroCentro(state.rows);
  applyAtendimentoEstoque(state.rows);
  state.sourceName = sourceName;
  document.getElementById('statusDot').classList.add('ok');
  document.getElementById('statusText').textContent =
    `${sourceName} · ${state.rows.length} registro(s) importado(s) · atualizado em ${fmtDate(new Date())}`;
  populateFilterOptions();
  renderAll();
  if(typeof reconciliarVinculosComNotasFiscais==='function') reconciliarVinculosComNotasFiscais();
}

// Permite que a aba "Preço Insumos Críticos → Configuração" force a
// reclassificação dos dados já carregados assim que um administrador
// adiciona, edita ou remove uma regra de material crítico — sem precisar
// reimportar o relatório do Sienge.
window.reclassificarMateriaisCriticos = function(){
  if(!state.rows || !state.rows.length) return;
  state.rows.forEach(function(r){
    const materialText = (r.descricaoInsumo||'')+' '+(r.grupoInsumo||'');
    r.materialCritico = window.classificarMaterialCritico ? window.classificarMaterialCritico(materialText) : null;
  });
  populateFilterOptions();
  renderAll();
};

// ajuste 9 (cont.) — segunda camada de proteção: cobre o caso raro em que,
// por causa de algum outro campo do relatório (não a situação do pedido, já
// tratada em dedupeRows), duas linhas do MESMO pedido + MESMO insumo ainda
// assim não se agrupam em uma única linha. Se qualquer uma delas trouxer o
// texto explícito "Totalmente entregue", nenhuma linha desse par pode
// continuar marcada como pendente/atrasada — mesmo que a outra linha (uma
// NF mais antiga, por exemplo) ainda tenha um saldo ou status desatualizado.
function applyPedidoAtendidoOverride(rows){
  const groups = new Map();
  rows.forEach(r=>{
    if(!r.temPedido) return;
    // Só são "a mesma linha" as repetições do MESMO item do pedido: mesma
    // solicitação, mesmo insumo, mesmo detalhe/marca e mesma qtd. solicitada.
    // Antes a chave era só pedido + insumo — itens diferentes com o mesmo código
    // de insumo (ex.: pedido 58965, tampas 036-1865 entregue e 258-4003 pendente;
    // pedido 60010, vários óleos 4679) caíam no mesmo grupo, e bastava UM deles
    // estar entregue para todos os outros, ainda com saldo, saírem das pendências.
    const key = [r.numPedido, r.numSolicitacao, r.descricaoInsumo, r.detalhe, r.marca, parseNumBR(r.qtdSolicitada).toFixed(4)]
      .map(v => normKey(v==null ? '' : v)).join('§');
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  groups.forEach(group=>{
    if(group.length < 2) return; // dedupeRows já cobre o caso de uma única linha
    // ajuste 11 (cont.): mesmo raciocínio do ajuste 9, agora também para o
    // saldo numérico — se qualquer linha-irmã (mesmo pedido + mesmo insumo)
    // já reportar saldo = 0, nenhuma das linhas do grupo pode continuar
    // marcada como pendente/atrasada, mesmo que outra linha (NF mais antiga,
    // por exemplo) ainda tenha um saldo desatualizado.
    // ajuste 12 (cont.): também propaga o cancelamento do saldo entre
    // linhas-irmãs que não se agruparam entre si.
    const algumAtendido = group.some(r=>r.pedidoAtendido || r.pedidoCancelado || (r.saldoNum||0) <= SALDO_EPSILON);
    if(!algumAtendido) return;
    group.forEach(r=>{
      if(r.pedidoPendente){
        r.pedidoPendente = false;
        r.pedidoPrazoStatus = null;
        r.statusEntregaPed = 'entregue';
      }
    });
  });
}

// ---- Entrega em outro centro de custo ----
// O item foi solicitado/comprado por um centro de custo, mas vai ser
// entregue em outro. A escolha fica na tabela "entregas_outro_centro" do
// Supabase e é aplicada às linhas toda vez que o relatório é carregado:
// obraLabel passa a ser o centro de custo da entrega (assim a pendência
// aparece lá em todas as visões) e obraOriginalLabel guarda o de origem.
// A chave é solicitação + insumo, para valer tanto enquanto o item é só
// solicitação quanto depois que vira pedido (linha sem solicitação usa o
// número do pedido).
let entregasOutroCentro = new Map();   // chave -> registro do Supabase
function chaveEntregaCentro(numSolicitacao, numPedido, insumo){
  const sol = normKey(numSolicitacao), ped = normKey(numPedido);
  const base = sol ? 'S:'+sol : (ped ? 'P:'+ped : '');
  return base ? base + '§' + normKey(insumo) : '';
}
function applyEntregaOutroCentro(rows){
  rows.forEach(r=>{
    const origem = r.obraOriginalLabel || r.obraLabel;
    const reg = entregasOutroCentro.get(chaveEntregaCentro(r.numSolicitacao, r.numPedido, r.descricaoInsumo));
    if(reg && reg.obra_destino && reg.obra_destino !== origem){
      r.obraOriginalLabel = origem;
      r.obraLabel = reg.obra_destino;
      r.entregaObservacao = reg.observacao || '';
    } else if(r.obraOriginalLabel){
      r.obraLabel = r.obraOriginalLabel;
      delete r.obraOriginalLabel;
      delete r.entregaObservacao;
    }
  });
}
async function loadEntregasOutroCentro(){
  try{
    const { data, error } = await window.SB.from('entregas_outro_centro').select('*');
    if(error) throw error;
    entregasOutroCentro = new Map((data||[]).map(r=>[r.chave, r]));
  }catch(e){
    console.error('Falha ao carregar entregas em outro centro de custo:', e);
  }
}
// Indicação, ao lado do centro de custo, de que a entrega foi transferida.
function flagEntregaOutroCentro(origem, obs){
  if(!origem) return '';
  return ` <span class="saldo-flag" title="Entrega em outro centro de custo. Origem no Sienge: ${esc(origem)}${obs?' · '+esc(obs):''}">↪ origem: ${esc(origem)}</span>`;
}

// ---- Atendimento de solicitações pelo estoque ----
// O relatório do Sienge (.xlsx) não traz o que o almoxarifado já atendeu por
// reserva/transferência: numa solicitação "Parcialmente atendida" sem pedido,
// todas as linhas vêm iguais (sem quantidade entregue nem saldo) e todas
// contavam como pendentes — ex.: a 34938 aparecia com 30 itens pendentes
// quando só faltavam 8. O PDF "Acompanhamento de Solicitações" do Sienge traz
// a quantidade atendida por insumo; o painel lê esse PDF, guarda na tabela
// "solicitacoes_atendimento_estoque" e, ao carregar o relatório, tira das
// pendências a linha sem pedido cujo insumo o estoque já atendeu por inteiro
// (as atendidas em parte continuam pendentes, mostrando quanto falta).
let atendEstoque = new Map();   // nº da solicitação -> [registros do Supabase]
// "12638 - FILTRO AR MOTOR" -> { codigo:'12638', resto:'FILTRO AR MOTOR' }
function partesInsumo(desc){
  const m = String(desc||'').match(/^\s*(\d+)\s*-\s*(.*)$/);
  return m ? { codigo:m[1], resto:m[2] } : { codigo:'', resto:String(desc||'') };
}
// No PDF o insumo vem como "código - descrição / detalhe / marca"; no .xlsx
// são três colunas. Sem acento, espaço e pontuação os dois ficam iguais.
function chaveAtendEstoque(numSolicitacao, codigo, texto){
  return normKey(numSolicitacao) + '§' + normKey(codigo) + '§' + normKey(texto);
}
function chaveAtendEstoqueLinha(r){
  const p = partesInsumo(r.descricaoInsumo);
  return chaveAtendEstoque(r.numSolicitacao, p.codigo, [p.resto, r.detalhe, r.marca].join(' '));
}
async function loadAtendimentoEstoque(){
  try{
    const todos = [];
    for(let de = 0; ; de += 1000){
      const { data, error } = await window.SB.from('solicitacoes_atendimento_estoque').select('*').range(de, de + 999);
      if(error) throw error;
      todos.push(...(data||[]));
      if(!data || data.length < 1000) break;
    }
    atendEstoque = new Map();
    todos.forEach(reg=>{
      const k = normKey(reg.num_solicitacao);
      if(!atendEstoque.has(k)) atendEstoque.set(k, []);
      atendEstoque.get(k).push(reg);
    });
  }catch(e){
    console.error('Falha ao carregar o atendimento pelo estoque:', e);
  }
}
function applyAtendimentoEstoque(rows){
  rows.forEach(r=>{
    if(r._atendEstoqueOrig){
      Object.assign(r, r._atendEstoqueOrig);
      delete r._atendEstoqueOrig;
    }
    delete r.atendEstoque;
  });
  if(!atendEstoque.size) return;
  // agrupa as linhas sem pedido da mesma solicitação + insumo (mesma chave)
  const grupos = new Map();
  rows.forEach(r=>{
    if(r.temPedido) return;
    const regs = atendEstoque.get(normKey(r.numSolicitacao));
    if(!regs) return;
    const k = chaveAtendEstoqueLinha(r);
    if(!grupos.has(k)) grupos.set(k, { regs, linhas:[] });
    grupos.get(k).linhas.push(r);
  });
  grupos.forEach((g, k)=>{
    let regs = g.regs.filter(x=>x.chave === k);
    if(!regs.length){
      // reserva: mesmo código de insumo e um texto contido no outro (detalhe
      // cortado ou acrescido de um lado só), desde que só um registro sirva
      const r0 = g.linhas[0], p = partesInsumo(r0.descricaoInsumo);
      const txt = k.split('§')[2] || '';
      const cand = g.regs.filter(x=>normKey(x.insumo_codigo) === normKey(p.codigo) && txt && (() => {
        const t = String(x.chave).split('§')[2] || '';
        return t && (t.includes(txt) || txt.includes(t));
      })());
      if(cand.length === 1) regs = cand;
    }
    if(!regs.length) return;
    const atendida = regs.reduce((s,x)=>s + (Number(x.qtd_atendida)||0), 0);
    const reservada = regs.reduce((s,x)=>s + (Number(x.qtd_reservada)||0), 0);
    const solicitada = g.linhas.reduce((s,r)=>s + (r.qtdSolicitadaNum||0), 0);
    const falta = Math.max(0, solicitada - atendida);
    const em = regs.map(x=>x.atualizado_em).sort().pop();
    g.linhas.forEach(r=>{
      r.atendEstoque = { atendida, reservada, solicitada, falta, em, total: falta <= SALDO_EPSILON };
      if(r.atendEstoque.total && r.solicPendente){
        r._atendEstoqueOrig = { solicPendente:r.solicPendente, solicPrazoStatus:r.solicPrazoStatus, solicAtendidaSemPedido:r.solicAtendidaSemPedido };
        r.solicPendente = false;
        r.solicPrazoStatus = null;
        r.solicAtendidaSemPedido = false;
      }
    });
  });
}
function fmtQtdEstoque(n){ return (Number(n)||0).toLocaleString('pt-BR', { maximumFractionDigits:4 }); }
// Indicação, na situação da solicitação, do que o estoque já atendeu.
function flagAtendEstoque(r){
  const a = r.atendEstoque;
  if(!a || a.total) return '';
  const quando = a.em ? ' (PDF importado em ' + fmtDate(new Date(a.em)) + ')' : '';
  if(a.atendida > 0) return ` <span class="badge parcial" title="Acompanhamento de Solicitações do Sienge${esc(quando)}: atendido ${fmtQtdEstoque(a.atendida)} de ${fmtQtdEstoque(a.solicitada)} pelo estoque">Estoque: ${fmtQtdEstoque(a.atendida)} de ${fmtQtdEstoque(a.solicitada)} · falta ${fmtQtdEstoque(a.falta)}</span>`;
  return ` <span class="saldo-flag" title="Acompanhamento de Solicitações do Sienge${esc(quando)}: nada deste insumo foi atendido pelo estoque">estoque: 0 atendido</span>`;
}

// Lê o PDF "Acompanhamento de Solicitações" do Sienge. Cada solicitação tem
// um cabeçalho (Obra, Solicitação, Acompanhamento) e uma tabela de insumos:
//   "12573 - FILTRO COMBUSTIVEL / AT365870 27/10/2026 4,0000 un 0,0000 3,0000 3,0000"
//   "- SEPARADOR"                        <- continuação da descrição
// (insumo, data da última autorização, quantidade, unidade, cotada,
// reservada, atendida). A tabela termina em "Reservas", "Movimentos",
// "Resumo" etc. Cabeçalho/rodapé de página são ignorados.
const RX_AE_ITEM = /^(\d+)\s+-\s+(.*?)\s+(?:(\d{2}\/\d{2}\/\d{4})\s+)?(-?[\d.]+,\d+)\s+(?:([^\s\d][^\s]*)\s+)?(-?[\d.]+,\d+)\s+(-?[\d.]+,\d+)\s+(-?[\d.]+,\d+)$/;
function parseAcompanhamentoSolicitacoes(linhas){
  const sols = [];
  let obra = '', atual = null, emItens = false, item = null;
  const fechaItem = ()=>{ if(item && atual){ atual.itens.push(item); } item = null; };
  linhas.forEach(l=>{
    let m;
    if(/^Acompanhamento de Solicita/i.test(l) || /^Per[ií]odo\s/i.test(l)) return;
    if(/^\d{2}\/\d{2}\/\d{4}\s+-\s+\d{2}:\d{2}.*\d+\s+de\s+\d+$/.test(l)) return;   // rodapé
    if((m = l.match(/^Obra\s+(.+)$/))){ fechaItem(); emItens = false; obra = m[1].trim(); return; }
    if((m = l.match(/^Solicita[çc][ãa]o\s+(\d+)/i))){
      fechaItem(); emItens = false;
      atual = { num:m[1], obra, situacao:'', itens:[] };
      sols.push(atual);
      return;
    }
    if(!atual) return;
    if((m = l.match(/^Acompanhamento\s+-\s+(.*?)(?:\s+Data da solicita.*)?$/i))){ atual.situacao = m[1].trim(); return; }
    if(/^Insumo\s+Data da/i.test(l)){ emItens = true; return; }
    if(!emItens) return;
    if(/^autoriza[çc][ãa]o\s+cotada/i.test(l)) return;
    if(/^[A-ZÀ-Ú][a-zà-ú]+$/.test(l)){ fechaItem(); emItens = false; return; }   // "Reservas", "Movimentos", "Resumo"...
    if((m = l.match(RX_AE_ITEM))){
      fechaItem();
      item = { codigo:m[1], texto:m[2], unidade:m[5]||'', qtdSolicitada:parseNumBR(m[4]), qtdCotada:parseNumBR(m[6]), qtdReservada:parseNumBR(m[7]), qtdAtendida:parseNumBR(m[8]) };
      return;
    }
    if(item) item.texto += ' ' + l;
  });
  fechaItem();
  return sols;
}

async function importarAtendimentoEstoque(files){
  const box = document.getElementById('atendEstoqueMsg'), txt = document.getElementById('atendEstoqueMsgText');
  const mostra = (s)=>{ txt.textContent = s; box.classList.add('show'); };
  mostra('Lendo o PDF…');
  let sols = [];
  try{
    for(const f of files){
      const lidas = parseAcompanhamentoSolicitacoes(await window.linhasTextoPdf(f));
      lidas.forEach(s=>{ s.arquivo = f.name; });
      sols.push(...lidas);
    }
  }catch(err){ mostra('Não foi possível ler o PDF: ' + (err.message||err)); return; }
  sols = sols.filter(s=>s.itens.length);
  if(!sols.length){ mostra('Nenhuma solicitação com insumos encontrada. Use o PDF "Acompanhamento de Solicitações" do Sienge.'); return; }
  // a mesma solicitação em mais de um PDF: vale a última lida
  const porNum = new Map(); sols.forEach(s=>porNum.set(s.num, s));
  const registros = new Map();
  porNum.forEach(s=>{
    s.itens.forEach(it=>{
      const chave = chaveAtendEstoque(s.num, it.codigo, it.texto);
      const ja = registros.get(chave);
      if(ja){   // insumo repetido na mesma solicitação: soma
        ja.qtd_solicitada += it.qtdSolicitada; ja.qtd_reservada += it.qtdReservada; ja.qtd_atendida += it.qtdAtendida;
        return;
      }
      registros.set(chave, { chave, num_solicitacao:s.num, insumo_codigo:it.codigo, insumo:it.codigo + ' - ' + it.texto.replace(/\s+/g,' ').trim(),
        unidade:it.unidade, qtd_solicitada:it.qtdSolicitada, qtd_reservada:it.qtdReservada, qtd_atendida:it.qtdAtendida,
        obra:s.obra, situacao:s.situacao, arquivo:s.arquivo });
    });
  });
  const nums = Array.from(porNum.keys());
  mostra('Gravando no servidor…');
  try{
    const del = await window.SB.from('solicitacoes_atendimento_estoque').delete().in('num_solicitacao', nums);
    if(del.error) throw del.error;
    const lista = Array.from(registros.values());
    for(let i = 0; i < lista.length; i += 500){
      const { error } = await window.SB.from('solicitacoes_atendimento_estoque').insert(lista.slice(i, i + 500));
      if(error) throw error;
    }
  }catch(error){
    mostra(/solicitacoes_atendimento_estoque/.test(error.message||'') && /exist|schema cache/i.test(error.message||'')
      ? 'A tabela solicitacoes_atendimento_estoque ainda não existe. Rode o script supabase/atendimento_estoque.sql no Supabase.'
      : 'Não foi possível gravar o atendimento pelo estoque: ' + (error.message||error));
    return;
  }
  await loadAtendimentoEstoque();
  applyAtendimentoEstoque(state.rows || []);
  renderAll();
  // resumo por solicitação, contando as linhas do relatório carregado
  const partes = nums.map(n=>{
    const linhas = (state.rows||[]).filter(r=>normKey(r.numSolicitacao) === normKey(n) && !r.temPedido);
    if(!linhas.length) return `${n}: ${porNum.get(n).itens.length} insumo(s) no PDF, mas a solicitação não está no relatório carregado`;
    const tot = linhas.filter(r=>r.atendEstoque && r.atendEstoque.total).length;
    const parc = linhas.filter(r=>r.atendEstoque && !r.atendEstoque.total && r.atendEstoque.atendida > 0).length;
    const semCasar = linhas.filter(r=>!r.atendEstoque).length;
    const pend = linhas.filter(r=>r.solicPendente).length;
    return `${n}: ${tot} atendido(s) pelo estoque saíram das pendências, ${parc} parcial(is), ${pend} pendente(s)`
      + (semCasar ? `, ${semCasar} linha(s) sem correspondência no PDF` : '');
  });
  mostra(`Atendimento pelo estoque importado (${nums.length} solicitação(ões)). ` + partes.join(' · '));
}
document.getElementById('fileAtendEstoque').addEventListener('change', async function(e){
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if(!files.length) return;
  await importarAtendimentoEstoque(files);
});

/* ============================================================
   6. FILTER OPTIONS
   ============================================================ */
function uniqueSorted(arr){ return [...new Set(arr)].filter(Boolean).sort((a,b)=>a.localeCompare(b,'pt-BR')); }
// Como uniqueSorted acima descarta valores vazios (usado nos <select> de
// filtro, onde isso é o certo), o filtro por coluna estilo Excel precisa de
// uma variante que preserve string vazia como uma opção própria — senão
// linhas com aquela coluna em branco (ex.: situação, fornecedor) ficariam
// impossíveis de filtrar corretamente.
function uniqueSortedAll(arr){ return [...new Set(arr)].sort((a,b)=>String(a).localeCompare(String(b),'pt-BR')); }

function populateFilterOptions(){
  const __selecoesAnteriores = snapshotMulti();
  const compradoresDistrib = uniqueSorted(state.rows.map(r=>r.compradorDistribuidoLabel));
  const selSolicComprador = document.getElementById('fSolicComprador');
  selSolicComprador.innerHTML = '<option value="">Todos</option>' + compradoresDistrib.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');

  const centros = uniqueSorted(state.rows.map(r=>r.obraLabel));
  const selSolicCentro = document.getElementById('fSolicCentro');
  selSolicCentro.innerHTML = '<option value="">Todos</option>' + centros.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
  const selCentro = document.getElementById('fPedCentro');
  selCentro.innerHTML = '<option value="">Todos</option>' + centros.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');

  const compradores = uniqueSorted(state.rows.map(r=>r.compradorLabel));
  const selPedComprador = document.getElementById('fPedComprador');
  selPedComprador.innerHTML = '<option value="">Todos</option>' + compradores.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');

  // Pedidos sem Nota Fiscal — opções derivadas apenas dos pedidos de compra
  // (linhas com temPedido), já que solicitações sem pedido não se aplicam aqui.
  const pedidoRows = state.rows.filter(r=>r.temPedido);
  const selNfObra = document.getElementById('fNfObra');
  if(selNfObra) selNfObra.innerHTML = '<option value="">Todas</option>' + uniqueSorted(pedidoRows.map(r=>r.obraLabel)).map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
  const selNfFornecedor = document.getElementById('fNfFornecedor');
  if(selNfFornecedor) selNfFornecedor.innerHTML = '<option value="">Todos</option>' + uniqueSorted(pedidoRows.map(r=>normLabel(r.fornecedor))).map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
  const selNfComprador = document.getElementById('fNfComprador');
  if(selNfComprador) selNfComprador.innerHTML = '<option value="">Todos</option>' + uniqueSorted(pedidoRows.map(r=>r.compradorLabel)).map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');

  const criticosRows = state.rows.filter(r=>r.materialCritico);
  const piObras = uniqueSorted(criticosRows.map(r=>r.obraLabel));
  const selPiObra = document.getElementById('fPiObra');
  if(selPiObra) selPiObra.innerHTML = '<option value="">Todas</option>' + piObras.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');

  const piFornecedores = uniqueSorted(criticosRows.map(r=>normLabel(r.fornecedor)));
  const selPiFornecedor = document.getElementById('fPiFornecedor');
  if(selPiFornecedor) selPiFornecedor.innerHTML = '<option value="">Todos</option>' + piFornecedores.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');

  const piCompradores = uniqueSorted(criticosRows.flatMap(r=>[r.compradorLabel, r.compradorDistribuidoLabel]).filter(Boolean));
  const selPiComprador = document.getElementById('fPiComprador');
  if(selPiComprador) selPiComprador.innerHTML = '<option value="">Todos</option>' + piCompradores.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');

  // Opções de material crítico: geradas a partir da classificação atual
  // (window.CRITICOS_RULES), não mais fixas em "CAP asfalto/Emulsão/Diesel" —
  // assim continuam batendo mesmo depois que um administrador editar/renomear
  // os rótulos na aba "Preço Insumos Críticos → Classificação de insumo crítico".
  const materiaisAtuais = getCriticalMaterialLabels();
  const materiaisOptions = materiaisAtuais.map(m=>`<option value="${esc(m)}">${esc(m)}</option>`).join('');
  const selSolicMaterial = document.getElementById('fSolicMaterial');
  if(selSolicMaterial) selSolicMaterial.innerHTML = '<option value="">Todos</option><option value="critico">Somente críticos</option>' + materiaisOptions;
  const selPedMaterial = document.getElementById('fPedMaterial');
  if(selPedMaterial) selPedMaterial.innerHTML = '<option value="">Todos</option><option value="critico">Somente críticos</option>' + materiaisOptions;
  const selPiMaterial = document.getElementById('fPiMaterial');
  if(selPiMaterial) selPiMaterial.innerHTML = '<option value="">Todos os críticos</option>' + materiaisOptions;
  fluxoPopulateFilters();
  restoreMulti(__selecoesAnteriores);
}

/* ============================================================
   7. RENDER: OVERVIEW / KPIs / CHARTS
   ============================================================ */
let charts = {};
function destroyChart(key){ if(charts[key]){ charts[key].destroy(); delete charts[key]; } }

const CHART_COLORS = { dentro:'#0CA30C', hoje:'#FAB219', atrasado:'#D03B3B', 'sem-data':'#5C6570' };
// cores que dependem do tema (o tema Estoque tem cartões claros): lidas das
// variáveis --graf-* da área de conteúdo; ao trocar de tema a página recarrega
function corGraf(nome, padrao){
  const el = document.querySelector('main.tab-content') || document.documentElement;
  return getComputedStyle(el).getPropertyValue(nome).trim() || padrao;
}
const GRID_COLOR = corGraf('--graf-grade', 'rgba(255,255,255,0.07)');
const COR_FORTE = corGraf('--graf-forte', '#EDEFF2');
const COR_FUNDO = corGraf('--graf-fundo', '#161C24');
const TICK_COLOR = '#8D97A3';

// registra o plugin de rótulos de valor nos gráficos, desligado por padrão
// (cada gráfico liga explicitamente via plugins.datalabels na sua config),
// e aplica o tema visual comum a todos os gráficos do painel. É chamado
// antes de criar cada gráfico (e não só no carregamento) porque o Chart.js
// pode chegar depois, pelo CDN reserva.
// botão de tema: alterna entre o padrão (Asfalto) e o Estoque e redesenha os gráficos
(function(){
  const btn = document.getElementById('temaBtn');
  if(!btn) return;
  const NOMES = { estoque:'Estoque', '':'Asfalto' };
  const rotulo = ()=>{ document.getElementById('temaBtnTxt').textContent = 'Tema: ' + NOMES[document.documentElement.getAttribute('data-tema')||'']; };
  rotulo();
  btn.addEventListener('click', ()=>{
    const novo = document.documentElement.getAttribute('data-tema')==='estoque' ? '' : 'estoque';
    if(novo) document.documentElement.setAttribute('data-tema', novo); else document.documentElement.removeAttribute('data-tema');
    try{ localStorage.setItem('painel-tema', novo); }catch(e){}
    rotulo();
    // cores e fontes dos gráficos vêm do tema: recarrega para redesenhar tudo
    location.reload();
  });
})();

function prepararGraficos(){
  if(typeof Chart==='undefined' || prepararGraficos.ok) return;
  prepararGraficos.ok = true;
  if(typeof ChartDataLabels!=='undefined'){
    Chart.register(ChartDataLabels);
    Chart.defaults.set('plugins.datalabels', { display:false });
  }
  const d = Chart.defaults;
  d.font.family = getComputedStyle(document.documentElement).getPropertyValue('--font-body').trim() || "'Inter', sans-serif";
  d.font.size = 11;
  d.color = TICK_COLOR;
  d.borderColor = GRID_COLOR;
  d.animation.duration = 900;
  d.animation.easing = 'easeOutQuart';
  d.layout = Object.assign(d.layout||{}, { padding:{ top:6 } });

  // legenda com marcadores redondos e mais respiro
  Object.assign(d.plugins.legend.labels, { usePointStyle:true, pointStyle:'circle', boxWidth:8, boxHeight:8, padding:14 });
  // a legenda mostra a cor sólida da série, não o degradê da barra
  const geraLegenda = d.plugins.legend.labels.generateLabels;
  d.plugins.legend.labels.generateLabels = function(chart){
    return geraLegenda.call(this, chart).map(it=>{
      const ds = chart.data.datasets[it.datasetIndex];
      if(ds && ds._corBase){ it.fillStyle = ds._corBase; it.strokeStyle = ds._corBase; }
      return it;
    });
  };

  // tooltip escuro, arredondado, com marcador redondo
  d.plugins.tooltip.callbacks.labelColor = function(ctx){
    const ds = ctx.dataset, cor = ds._corBase
      || (Array.isArray(ds.backgroundColor) ? ds.backgroundColor[ctx.dataIndex] : null)
      || (typeof ds.borderColor==='string' ? ds.borderColor : null)
      || (typeof ds.backgroundColor==='string' ? ds.backgroundColor : TICK_COLOR);
    return { borderColor:cor, backgroundColor:cor, borderWidth:0, borderRadius:4 };
  };
  Object.assign(d.plugins.tooltip, {
    backgroundColor:'rgba(14,17,22,.94)', borderColor:'rgba(245,196,51,.35)', borderWidth:1,
    cornerRadius:10, padding:{ x:12, y:10 }, caretSize:6, boxPadding:5,
    usePointStyle:true, titleColor:'#EDEFF2', bodyColor:'#C9CFD6',
    titleFont:{ weight:'700', size:12 }, bodyFont:{ size:11.5 }
  });

  // elementos: barras arredondadas, arcos destacados, linhas suaves
  Object.assign(d.elements.bar, { borderRadius:6, borderSkipped:false, borderWidth:0 });
  Object.assign(d.elements.arc, { borderWidth:3, borderColor:COR_FUNDO, borderRadius:6, hoverOffset:10 });
  Object.assign(d.elements.line, { tension:.38, borderWidth:2, borderCapStyle:'round', borderJoinStyle:'round' });
  Object.assign(d.elements.point, { radius:0, hoverRadius:5, borderWidth:2, hoverBorderWidth:2.5, hoverBorderColor:'#fff' });
  d.datasets.doughnut.cutout = '68%';

  // eixos: sem linha de borda, grade fina e discreta
  Object.assign(d.scale.border, { display:false });
  d.scale.grid.color = GRID_COLOR;
  d.scale.grid.drawTicks = false;
  d.scale.ticks.padding = 8;

  Chart.register(GRAFICO_FX);
}

const GRAFICO_FX = {
  id:'graficoFx',
  // barras ganham degradê (mais escuro na base, mais claro na ponta) e
  // ficam com a cor sólida ao passar o mouse
  beforeUpdate(chart){
    chart.data.datasets.forEach((ds, i)=>{
      const tipo = ds.type || chart.config.type;
      if(tipo!=='bar') return;
      const cor = ds._corBase || ds.backgroundColor;
      if(typeof cor!=='string' || !/^#[0-9a-f]{6}$/i.test(cor)) return;
      ds._corBase = cor;
      if(ds.hoverBackgroundColor===undefined) ds.hoverBackgroundColor = misturarCor(cor, '#ffffff', .22);
      ds.backgroundColor = (ctx)=>degradeBarra(ctx.chart, cor);
    });
  },
  // trilha de fundo (0 a 100%) atrás das barras horizontais (options.plugins.graficoFx.trilha)
  beforeDatasetsDraw(chart, _a, opts){
    if(!opts || !opts.trilha) return;
    const meta = chart.getDatasetMeta(0), area = chart.chartArea, ctx = chart.ctx;
    ctx.save(); ctx.fillStyle = corGraf('--graf-trilha', 'rgba(255,255,255,.045)');
    meta.data.forEach(bar=>{
      const h = bar.height, y = bar.y - h/2;
      ctx.beginPath();
      if(ctx.roundRect) ctx.roundRect(area.left, y, area.right-area.left, h, h/2); else ctx.rect(area.left, y, area.right-area.left, h);
      ctx.fill();
    });
    ctx.restore();
  },
  // total no centro das roscas (options.plugins.graficoFx.centro = 'rótulo')
  afterDatasetsDraw(chart, _a, opts){
    if(!opts || !opts.centro || chart.config.type!=='doughnut') return;
    const meta = chart.getDatasetMeta(0);
    if(!meta.data.length) return;
    const total = chart.data.datasets[0].data.reduce((s,v,i)=> s + (chart.getDataVisibility(i) ? (+v||0) : 0), 0);
    const { x, y, innerRadius } = meta.data[0];
    const ctx = chart.ctx; ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const tam = Math.max(18, Math.min(34, innerRadius*.55));
    const fonteTitulo = getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim() || "'Oswald', sans-serif";
    ctx.font = `${fonteTitulo.includes('Oswald') ? 600 : 700} ${tam}px ${fonteTitulo}`; ctx.fillStyle = COR_FORTE;
    ctx.fillText(total.toLocaleString('pt-BR'), x, y - tam*.18);
    ctx.font = `600 ${Math.max(9, tam*.32)}px ${Chart.defaults.font.family}`; ctx.fillStyle = TICK_COLOR;
    ctx.fillText(String(opts.centro).toUpperCase(), x, y + tam*.5);
    ctx.restore();
  }
};
// eixo de valores no estilo "painel financeiro": rótulos dentro do gráfico,
// apoiados sobre a linha de grade, sem linha de eixo
function eixoValor(extra){
  const e = extra || {};
  return Object.assign({}, e, {
    border:{ display:false },
    grid:Object.assign({ color:GRID_COLOR, drawTicks:false }, e.grid),
    ticks:Object.assign({ mirror:true, labelOffset:-9, padding:2, z:1, color:TICK_COLOR, font:{ size:10.5, weight:'600' } }, e.ticks)
  });
}
// número grande do cabeçalho: prefixo e casas decimais em tamanho menor
function heroNumero(valor, o){
  o = o || {};
  if(valor==null) return '<div class="hero-valor">—</div>';
  const casas = o.casas==null ? 0 : o.casas;
  const txt = Number(valor||0).toLocaleString('pt-BR', { minimumFractionDigits:casas, maximumFractionDigits:casas });
  const i = txt.lastIndexOf(',');
  const inteiro = casas && i>=0 ? txt.slice(0,i) : txt, dec = casas && i>=0 ? txt.slice(i) : '';
  return `<div class="hero-valor">${o.pre?`<span class="hv-pre">${o.pre}</span>`:''}${inteiro}${dec||o.suf?`<span class="hv-dec">${dec}${o.suf||''}</span>`:''}</div>`;
}
function heroPilula(texto, tom, resto){
  return `<span class="hero-pill tom-${tom||'neutro'}">${texto}${resto?` <i>${resto}</i>`:''}</span>`;
}
function setHero(id, html){ const el = document.getElementById(id); if(el) el.innerHTML = html; }
// faixa de indicadores: [{ rotulo, valor, sub, cor }]
function stripHTML(itens){
  return itens.map(it=>`<div class="strip-item" style="--c:${it.cor||'#5C6570'}"><div class="strip-lbl">${it.rotulo}</div><div class="strip-val">${it.valor}</div>${it.sub?`<div class="strip-sub" title="${String(it.sub).replace(/<[^>]+>/g,'').replace(/"/g,'&quot;')}">${it.sub}</div>`:''}</div>`).join('');
}
function misturarCor(hex, alvo, t){
  const a = [1,3,5].map(i=>parseInt(hex.substr(i,2),16)), b = [1,3,5].map(i=>parseInt(alvo.substr(i,2),16));
  return '#' + a.map((v,i)=>Math.round(v+(b[i]-v)*t).toString(16).padStart(2,'0')).join('');
}
function degradeBarra(chart, cor){
  const area = chart.chartArea;
  if(!area) return cor;
  const horiz = chart.options.indexAxis==='y';
  const chave = cor + (horiz?'h':'v') + area.left + ',' + area.top + ',' + area.right + ',' + area.bottom;
  const cache = chart._degradeCache || (chart._degradeCache = {});
  if(cache[chave]) return cache[chave];
  const g = horiz ? chart.ctx.createLinearGradient(area.left, 0, area.right, 0)
                  : chart.ctx.createLinearGradient(0, area.bottom, 0, area.top);
  g.addColorStop(0, misturarCor(cor, '#000000', .28));
  g.addColorStop(1, misturarCor(cor, '#ffffff', .12));
  return (cache[chave] = g);
}
// preenchimento de área (degradê vertical da cor da linha até transparente)
function degradeArea(chart, cor, alfa){
  const area = chart.chartArea;
  if(!area || !/^#[0-9a-f]{6}$/i.test(cor)) return 'transparent';
  const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
  g.addColorStop(0, cor + Math.round((alfa||.28)*255).toString(16).padStart(2,'0'));
  g.addColorStop(1, cor + '00');
  return g;
}

// monta os datasets empilhados (Em dia / Em atraso / Sem data) usados pelos gráficos
// de distribuição por comprador e por centro de custo, com um rótulo de total no
// final da barra (dataset invisível de valor 0, empilhado por último — sua posição
// de início coincide com a soma acumulada dos demais, ou seja, o total da barra).
function stackedStatusDatasets(labels, statsMap){
  return [
    { label:'Em dia', data: labels.map(l=>statsMap[l].emDia), backgroundColor: CHART_COLORS.dentro, stack:'s', borderRadius:6, maxBarThickness:24,
      datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:10.5}, formatter:(v)=>v } },
    { label:'Em atraso', data: labels.map(l=>statsMap[l].atrasado), backgroundColor: CHART_COLORS.atrasado, stack:'s', borderRadius:6, maxBarThickness:24,
      datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:10.5}, formatter:(v)=>v } },
    { label:'Sem data', data: labels.map(l=>statsMap[l].semData), backgroundColor: CHART_COLORS['sem-data'], stack:'s', borderRadius:6, maxBarThickness:24,
      datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:10.5}, formatter:(v)=>v } },
    { label:'Total', data: labels.map(()=>0), backgroundColor:'transparent', stack:'s', maxBarThickness:26,
      datalabels:{ display:true, anchor:'end', align:'end', clamp:true, clip:false, color:TICK_COLOR, font:{weight:'700',size:11.5},
        formatter:(v,ctx)=> statsMap[labels[ctx.dataIndex]].total } }
  ];
}
function stackedStatusOptions(onIrParaDados){
  return { indexAxis:'y', responsive:true, maintainAspectRatio:false,
    layout:{ padding:{ right:34 } },
    onClick:(evt, els, chart)=>{
      // clique numa barra/segmento → abre a lista com os dados correspondentes;
      // clique fora do segmento mas na linha (ou no rótulo de total) → todos os status da linha
      let el = els.find(e=>chart.data.datasets[e.datasetIndex].label!=='Total');
      const status = el ? chart.data.datasets[el.datasetIndex].label : null;
      if(!el){
        const linha = chart.getElementsAtEventForMode(evt, 'index', { intersect:false, axis:'y' }, false);
        if(!linha.length) return;
        el = linha[0];
      }
      onIrParaDados(chart.data.labels[el.index], STATUS_DATASET_PRAZOS[status] || []);
    },
    onHover:cursorClicavel,
    plugins:{
      legend:{ position:'bottom', labels:{ filter:(item)=>item.text!=='Total' } },
      tooltip:{ filter:(item)=>item.dataset.label!=='Total' }
    },
    scales:{ x:{stacked:true,grid:{color:GRID_COLOR},ticks:{color:TICK_COLOR,precision:0},grace:'12%'},
             y:{stacked:true,grid:{display:false},ticks:{color:TICK_COLOR,autoSkip:false}} } };
}

// status do prazo correspondentes a cada série das barras empilhadas
const STATUS_DATASET_PRAZOS = { 'Em dia':['dentro','hoje'], 'Em atraso':['atrasado'], 'Sem data':['sem-data'] };
// status do prazo de cada fatia dos gráficos de rosca / séries dos materiais críticos (mesma ordem)
const PRAZO_FATIAS = ['dentro','hoje','atrasado','sem-data'];
function cursorClicavel(evt, els){
  if(evt.native && evt.native.target) evt.native.target.style.cursor = els.length ? 'pointer' : 'default';
}
// define os valores de um filtro de múltipla seleção (cria a opção se ainda não existir)
function selDefinir(id, vals){
  const el = document.getElementById(id);
  if(!el) return;
  vals.forEach(v=>{
    if(!Array.from(el.options).some(o=>o.value===v)){
      const o = document.createElement('option'); o.value = v; o.textContent = v; el.appendChild(o);
    }
  });
  Array.from(el.options).forEach(o=>{ o.selected = o.value!=='' && vals.includes(o.value); });
  el.dispatchEvent(new Event('ms-sync'));
}
// abre a aba de solicitações / pedidos já filtrada pelo item clicado num gráfico da visão geral,
// limpando os demais filtros da aba para que a lista bata com o número do gráfico
function irParaDados(aba, filtros){
  const cfg = aba==='compradores'
    ? { multi:['fSolicComprador','fSolicCentro','fSolicPrazo','fSolicMaterial'], busca:'fSolicSearch', col:'solic', render:renderCompradores }
    : { multi:['fPedCentro','fPedComprador','fPedMaterial','fPedPrazo'], busca:'fPedSearch', col:'ped', render:renderCentros };
  cfg.multi.forEach(id=>selDefinir(id, filtros[id] || []));
  document.getElementById(cfg.busca).value = '';
  colFiltros[cfg.col] = {};
  if(aba==='centros'){
    document.getElementById('fPedStatusEntrega').value = 'pendente';
    document.getElementById('fPedDataDe').value = '';
    document.getElementById('fPedDataAte').value = '';
  }
  cfg.render();
  const btn = document.querySelector(`.tab-btn[data-tab="${aba}"]`);
  if(btn) btn.click();
  window.scrollTo({ top:0, behavior:'smooth' });
}

function renderOverview(){
  if(typeof Chart === 'undefined'){
    document.querySelectorAll('.chart-wrap').forEach(el=>{
      el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-faint);font-size:12.5px;text-align:center;padding:0 16px;">Carregando biblioteca de gráficos… se esta mensagem persistir, verifique sua conexão com a internet.</div>';
    });
    setTimeout(renderOverview, 800);
    return;
  }
  prepararGraficos();
  const rows = state.rows;
  const solicPend = rows.filter(r=>r.solicPendente);
  const pedPend = rows.filter(r=>r.pedidoPendente);
  const solicAtrasadas = solicPend.filter(r=>r.solicPrazoStatus==='atrasado');
  const pedAtrasados = pedPend.filter(r=>r.pedidoPrazoStatus==='atrasado');
  const criticosPend = pedPend.filter(r=>r.materialCritico);
  const criticosAtrasados = criticosPend.filter(r=>r.pedidoPrazoStatus==='atrasado');

  const solicComDatas = solicPend.filter(r=>r.solicPrazoStatus!=='sem-data');
  const pctSolicNoPrazo = solicComDatas.length ? Math.round(100*solicComDatas.filter(r=>r.solicPrazoStatus!=='atrasado').length/solicComDatas.length) : null;
  const pedComDatas = pedPend.filter(r=>r.pedidoPrazoStatus!=='sem-data');
  const pctPedNoPrazo = pedComDatas.length ? Math.round(100*pedComDatas.filter(r=>r.pedidoPrazoStatus!=='atrasado').length/pedComDatas.length) : null;

  document.getElementById('kpiGrid').innerHTML = `
    <div class="kpi-card c-total">
      <p class="kpi-label">Registros importados</p>
      <div class="kpi-value">${rows.length}</div>
      <p class="kpi-foot" title="${esc(state.sourceName || '')}">${esc(resumoOrigem(state.sourceName))}</p>
    </div>
    <div class="kpi-card c-solic">
      <p class="kpi-label">Solicitações pendentes (aprovadas)</p>
      <div class="kpi-value">${solicPend.length}</div>
      <p class="kpi-foot">${solicAtrasadas.length} fora do prazo</p>
    </div>
    <div class="kpi-card c-late">
      <p class="kpi-label">% solicitações no prazo</p>
      <div class="kpi-value">${pctSolicNoPrazo===null?'—':pctSolicNoPrazo+'<small>%</small>'}</div>
      <p class="kpi-foot">com data de chegada definida</p>
    </div>
    <div class="kpi-card c-ped">
      <p class="kpi-label">Pedidos pendentes de entrega</p>
      <div class="kpi-value">${pedPend.length}</div>
      <p class="kpi-foot">${pedAtrasados.length} fora do prazo</p>
    </div>
    <div class="kpi-card c-late">
      <p class="kpi-label">% pedidos no prazo</p>
      <div class="kpi-value">${pctPedNoPrazo===null?'—':pctPedNoPrazo+'<small>%</small>'}</div>
      <p class="kpi-foot">com previsão de entrega definida</p>
    </div>
    <div class="kpi-card c-crit">
      <p class="kpi-label">Materiais críticos em aberto</p>
      <div class="kpi-value">${criticosPend.length}</div>
      <p class="kpi-foot">${criticosAtrasados.length} fora do prazo (CAP Asfalto/Emulsão/Diesel)</p>
    </div>
    <div class="kpi-card c-late">
      <p class="kpi-label">Pedidos sem Nota Fiscal (+60 dias)</p>
      <div class="kpi-value">${getPedidoGroupsSemNF().filter(g=>!g.temNota && g.dias!==null && g.dias>=60).length}</div>
      <p class="kpi-foot">sem nenhuma NF lançada desde a data do pedido</p>
    </div>
  `;

  // cabeçalhos dos gráficos: número grande + pílula de situação
  const pilulaAtraso = (atrasados, total)=> atrasados
    ? heroPilula(`▲ ${fxNum(atrasados)} fora do prazo`, 'ruim', `${fxDec(total ? atrasados/total*100 : 0)}% do total`)
    : heroPilula('Tudo dentro do prazo', 'bom');
  const pilulaPct = (pct, atrasados)=> pct==null ? heroPilula('Sem datas definidas')
    : heroPilula('no prazo', pct>=80 ? 'bom' : (pct>=60 ? 'alerta' : 'ruim'), `${fxNum(atrasados)} fora do prazo`);
  setHero('heroCompradorSolic', heroNumero(solicPend.length) + pilulaAtraso(solicAtrasadas.length, solicPend.length));
  setHero('heroPrazoSolic', heroNumero(pctSolicNoPrazo,{suf:'%'}) + pilulaPct(pctSolicNoPrazo, solicAtrasadas.length));
  setHero('heroCentroPed', heroNumero(pedPend.length) + pilulaAtraso(pedAtrasados.length, pedPend.length));
  setHero('heroPrazoPed', heroNumero(pctPedNoPrazo,{suf:'%'}) + pilulaPct(pctPedNoPrazo, pedAtrasados.length));
  setHero('heroCriticos', heroNumero(criticosPend.length) + pilulaAtraso(criticosAtrasados.length, criticosPend.length));

  // Chart 1 — pendentes por comprador distribuído (total + em dia + em atraso)
  const compradorStats = {};
  solicPend.forEach(r=>{
    const lbl = r.compradorDistribuidoLabel==='Nenhum' ? 'Aguardando Distribuição' : r.compradorDistribuidoLabel;
    if(!compradorStats[lbl]) compradorStats[lbl] = {total:0, emDia:0, atrasado:0, semData:0};
    const s = compradorStats[lbl];
    s.total++;
    if(r.solicPrazoStatus==='atrasado') s.atrasado++;
    else if(r.solicPrazoStatus==='sem-data') s.semData++;
    else s.emDia++;
  });
  const compradorLabels = Object.keys(compradorStats).sort((a,b)=>compradorStats[b].total-compradorStats[a].total);
  destroyChart('compradorSolic');
  // altura dinâmica do conteúdo interno: garante espaço suficiente entre linhas para exibir todos os nomes;
  // o card externo (.chart-wrap) mantém altura fixa com rolagem interna, para caber na tela ao projetar em TV
  const compradorInner = document.getElementById('chartCompradorSolic').parentElement;
  compradorInner.style.height = Math.max(230, compradorLabels.length*32 + 74) + 'px';
  charts.compradorSolic = new Chart(document.getElementById('chartCompradorSolic'), {
    type:'bar',
    data:{ labels:compradorLabels, datasets: stackedStatusDatasets(compradorLabels, compradorStats) },
    options: stackedStatusOptions((lbl, prazos)=>irParaDados('compradores', {
      fSolicComprador:[lbl==='Aguardando Distribuição' ? 'Nenhum' : lbl], fSolicPrazo:prazos }))
  });

  // Chart 2 — prazo solicitações donut
  const solicPrazoCounts = {dentro:0,hoje:0,atrasado:0,'sem-data':0};
  solicPend.forEach(r=>solicPrazoCounts[r.solicPrazoStatus]++);
  destroyChart('prazoSolic');
  charts.prazoSolic = new Chart(document.getElementById('chartPrazoSolic'), {
    type:'doughnut',
    data:{ labels:['Dentro do prazo','No dia','Fora do prazo','Sem data'],
      datasets:[{ data:[solicPrazoCounts.dentro,solicPrazoCounts.hoje,solicPrazoCounts.atrasado,solicPrazoCounts['sem-data']],
        backgroundColor:[CHART_COLORS.dentro,CHART_COLORS.hoje,CHART_COLORS.atrasado,CHART_COLORS['sem-data']] }]},
    options:{ responsive:true, maintainAspectRatio:false,
      onClick:(evt, els)=>{ if(els.length) irParaDados('compradores', { fSolicPrazo:[PRAZO_FATIAS[els[0].index]] }); },
      onHover:cursorClicavel,
      plugins:{legend:{position:'bottom'}, graficoFx:{ centro:'pendentes' },
        datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:12}, formatter:(v)=>v }} }
  });

  // Chart 3 — pedidos pendentes por centro de custo (total + em dia + em atraso)
  const centroStats = {};
  pedPend.forEach(r=>{
    const lbl = r.obraLabel;
    if(!centroStats[lbl]) centroStats[lbl] = {total:0, emDia:0, atrasado:0, semData:0};
    const s = centroStats[lbl];
    s.total++;
    if(r.pedidoPrazoStatus==='atrasado') s.atrasado++;
    else if(r.pedidoPrazoStatus==='sem-data') s.semData++;
    else s.emDia++;
  });
  const centroLabels = Object.keys(centroStats).sort((a,b)=>centroStats[b].total-centroStats[a].total);
  destroyChart('centroPed');
  // altura dinâmica do conteúdo interno: garante espaço suficiente entre linhas para exibir todos os nomes;
  // o card externo (.chart-wrap) mantém altura fixa com rolagem interna, para caber na tela ao projetar em TV
  const centroInner = document.getElementById('chartCentroPed').parentElement;
  centroInner.style.height = Math.max(230, centroLabels.length*32 + 74) + 'px';
  charts.centroPed = new Chart(document.getElementById('chartCentroPed'), {
    type:'bar',
    data:{ labels:centroLabels, datasets: stackedStatusDatasets(centroLabels, centroStats) },
    options: stackedStatusOptions((lbl, prazos)=>irParaDados('centros', { fPedCentro:[lbl], fPedPrazo:prazos }))
  });

  // Chart 4 — prazo pedidos donut
  const pedPrazoCounts = {dentro:0,hoje:0,atrasado:0,'sem-data':0};
  pedPend.forEach(r=>pedPrazoCounts[r.pedidoPrazoStatus]++);
  destroyChart('prazoPed');
  charts.prazoPed = new Chart(document.getElementById('chartPrazoPed'), {
    type:'doughnut',
    data:{ labels:['Dentro do prazo','No dia','Fora do prazo','Sem data'],
      datasets:[{ data:[pedPrazoCounts.dentro,pedPrazoCounts.hoje,pedPrazoCounts.atrasado,pedPrazoCounts['sem-data']],
        backgroundColor:[CHART_COLORS.dentro,CHART_COLORS.hoje,CHART_COLORS.atrasado,CHART_COLORS['sem-data']] }]},
    options:{ responsive:true, maintainAspectRatio:false,
      onClick:(evt, els)=>{ if(els.length) irParaDados('centros', { fPedPrazo:[PRAZO_FATIAS[els[0].index]] }); },
      onHover:cursorClicavel,
      plugins:{legend:{position:'bottom'}, graficoFx:{ centro:'pendentes' },
        datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:12}, formatter:(v)=>v }} }
  });

  // Chart 5 — materiais criticos stacked por tipo x status
  const materiais = getCriticalMaterialLabels();
  const statusKeys = ['dentro','hoje','atrasado','sem-data'];
  const stackData = {};
  statusKeys.forEach(s=>stackData[s]=materiais.map(m=>criticosPend.filter(r=>r.materialCritico===m && r.pedidoPrazoStatus===s).length));
  destroyChart('criticos');
  charts.criticos = new Chart(document.getElementById('chartCriticos'), {
    type:'bar',
    data:{ labels:materiais, datasets: statusKeys.map(s=>({
        label: s==='sem-data'?'Sem data':(s==='dentro'?'Dentro do prazo':s==='hoje'?'No dia':'Fora do prazo'),
        data: stackData[s], backgroundColor: CHART_COLORS[s], borderRadius:6, maxBarThickness:56
      }))},
    options:{ responsive:true, maintainAspectRatio:false, layout:{ padding:{ top:16 } },
      onClick:(evt, els)=>{ if(els.length) irParaDados('centros', {
        fPedMaterial:[materiais[els[0].index]], fPedPrazo:[statusKeys[els[0].datasetIndex]] }); },
      onHover:cursorClicavel,
      plugins:{legend:{position:'bottom'},
        datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:11}, formatter:(v)=>v }},
      scales:{ x:{stacked:true,grid:{display:false},ticks:{color:TICK_COLOR,font:{size:12}}},
               y:eixoValor({ stacked:true, ticks:{ precision:0 } }) } }
  });
}

/* ============================================================
   8. RENDER: COMPRADORES TAB
   ============================================================ */
let activeCompradorChip = null;
let lastSolicRows = [];
let lastPedRows = [];
const PRAZO_ORDER = {atrasado:0,hoje:1,dentro:2,'sem-data':3};
function worstStatus(items, field){
  let best=null;
  items.forEach(it=>{ if(best===null || PRAZO_ORDER[it[field]]<PRAZO_ORDER[best]) best=it[field]; });
  return best===null?'sem-data':best;
}

/* ============================================================
   COLUMN SORTING (classificação por cabeçalho da lista)
   ============================================================ */
const solicSort = {key:null, dir:1};
const pedSort = {key:null, dir:1};
const nfSort = {key:null, dir:1};
function compareValues(a,b){
  if(a==null && b==null) return 0;
  if(a==null) return 1;
  if(b==null) return -1;
  if(a instanceof Date && b instanceof Date) return a.getTime()-b.getTime();
  if(typeof a==='number' && typeof b==='number') return a-b;
  return String(a).localeCompare(String(b),'pt-BR',{numeric:true,sensitivity:'base'});
}
function sumField(items, field){
  return items.reduce((s,it)=>s+(Number(it[field])||0),0);
}
function solicSortValue(g, key){
  const first = g.items[0];
  switch(key){
    case 'numero': return g.key;
    case 'obra': return first.obraLabel;
    case 'comprador': return first.compradorDistribuidoLabel;
    case 'insumo': return first.descricaoInsumo;
    case 'qtd': return sumField(g.items,'qtdSolicitadaNum');
    case 'dataSolic': return first.dSolicitacao;
    case 'dataChegada': return first.dChegada;
    case 'situacao': return first.situacaoSolicitacao;
    case 'prazo': return PRAZO_ORDER[g.worst];
    case 'material': return g.hasCritico ? 0 : 1;
    case 'pedido': return g.items.some(it=>it.temPedido) ? 0 : 1;
    default: return null;
  }
}
function pedSortValue(g, key){
  const first = g.items[0];
  switch(key){
    case 'centro': return first.obraLabel;
    case 'comprador': return first.compradorLabel;
    case 'pedido': return g.key;
    case 'insumo': return first.descricaoInsumo;
    case 'material': return g.hasCritico ? 0 : 1;
    case 'fornecedor': return first.fornecedor;
    case 'qtd': return sumField(g.items,'qtdSolicitadaNum');
    case 'vunit': { const vs = g.items.map(it=>it.vUnit).filter(v=>v!=null); return vs.length ? Math.max(...vs) : null; }
    case 'entregue': return sumField(g.items,'qtdEntregueNum');
    case 'saldo': return sumField(g.items,'saldoNum');
    case 'previsao': return first.dPrevisao;
    case 'situacao': return first.situacaoPedido;
    case 'prazo': return PRAZO_ORDER[g.worst];
    case 'atendimento': return g.hasParcial ? 0 : 1;
    default: return null;
  }
}
function sortGroupArr(groupArr, sortState, valueFn){
  if(sortState.key){
    groupArr.sort((a,b)=> sortState.dir * compareValues(valueFn(a,sortState.key), valueFn(b,sortState.key))
      || a.key.localeCompare(b.key,'pt-BR',{numeric:true}));
  } else {
    groupArr.sort((a,b)=> PRAZO_ORDER[a.worst]-PRAZO_ORDER[b.worst] || a.key.localeCompare(b.key,'pt-BR'));
  }
}
function updateSortHeaders(tableId, sortState){
  document.querySelectorAll('#'+tableId+' thead th.sortable').forEach(th=>{
    const key = th.getAttribute('data-key');
    const arrow = th.querySelector('.sort-arrow');
    if(sortState.key===key){
      th.classList.add('active');
      arrow.textContent = sortState.dir===1 ? '▲' : '▼';
    } else {
      th.classList.remove('active');
      arrow.textContent = '';
    }
  });
}
function wireSortableHeaders(tableId, sortState, renderFn){
  document.querySelectorAll('#'+tableId+' thead th.sortable').forEach(th=>{
    th.addEventListener('click', ()=>{
      const key = th.getAttribute('data-key');
      if(sortState.key===key){ sortState.dir = -sortState.dir; }
      else { sortState.key = key; sortState.dir = 1; }
      renderFn();
    });
  });
}
function attachGroupToggle(tbodyId){
  const tbody = document.getElementById(tbodyId);
  tbody.querySelectorAll('tr.group-row').forEach(gr=>{
    gr.addEventListener('click', ()=>{
      const collapsed = gr.classList.toggle('collapsed');
      let sib = gr.nextElementSibling;
      while(sib && !sib.classList.contains('group-row')){
        sib.style.display = collapsed ? 'none' : '';
        sib = sib.nextElementSibling;
      }
      const arrow = gr.querySelector('.group-toggle');
      if(arrow) arrow.textContent = collapsed ? '▸' : '▾';
    });
  });
}
function setAllGroups(tbodyId, collapsed){
  const tbody = document.getElementById(tbodyId);
  tbody.querySelectorAll('tr.group-row').forEach(gr=>{
    gr.classList.toggle('collapsed', collapsed);
    const arrow = gr.querySelector('.group-toggle');
    if(arrow) arrow.textContent = collapsed ? '▸' : '▾';
    let sib = gr.nextElementSibling;
    while(sib && !sib.classList.contains('group-row') && !sib.classList.contains('ped-mais')){
      sib.style.display = collapsed ? 'none' : '';
      sib = sib.nextElementSibling;
    }
  });
}
/* ============================================================
   8-B. FILTRO POR CABEÇALHO (estilo Excel) — Solicitações e Pedidos
   Cada coluna ordenável (data-key) ganha um ícone de filtro que abre uma
   lista de valores únicos com checkbox. O valor considerado é o mesmo que
   aparece na linha do item (child-row), não o valor do grupo — assim o
   filtro por coluna se soma aos demais filtros já existentes acima da
   tabela, todos operando ao nível da linha antes do agrupamento.
   ============================================================ */
const colFiltros = { solic:{}, ped:{} };
let ultimaBaseSolic = [];
let ultimaBasePed = [];

function solicColValue(r, key){
  switch(key){
    case 'numero': return String(r.numSolicitacao||'(sem número)');
    case 'obra': return r.obraLabel||'';
    case 'comprador': return r.compradorDistribuidoLabel||'';
    case 'insumo': return r.descricaoInsumo||'';
    case 'qtd': return `${r.qtdSolicitada||''} ${r.unidadeMovimento||''}`.trim();
    case 'dataSolic': return r.dSolicitacao ? fmtDate(r.dSolicitacao) : '—';
    case 'dataChegada': return r.dChegada ? fmtDate(r.dChegada) : '—';
    case 'situacao': return r.situacaoSolicitacao||'';
    case 'prazo': return prazoLabel(r.solicPrazoStatus, r.dChegada);
    case 'material': return r.materialCritico || 'Não crítico';
    case 'pedido': return r.temPedido ? 'Com pedido' : 'Sem pedido';
    default: return '';
  }
}
function pedColValue(r, key){
  switch(key){
    case 'centro': return r.obraLabel||'';
    case 'comprador': return r.compradorLabel||'';
    case 'pedido': return String(r.numPedido||'(sem número)');
    case 'insumo': return r.descricaoInsumo||'';
    case 'material': return r.materialCritico || 'Não crítico';
    case 'fornecedor': return r.fornecedor||'';
    case 'qtd': return `${r.qtdSolicitada||''} ${r.unidadeMovimento||''}`.trim();
    case 'vunit': return vunitTexto(r);
    case 'entregue': return String(r.qtdEntregueNum||0);
    case 'saldo': return String(r.saldoNum||0);
    case 'previsao': return r.dPrevisao ? fmtDate(r.dPrevisao) : '—';
    case 'situacao': return r.situacaoPedido||'';
    case 'prazo': return r.statusEntregaPed==='entregue' ? 'Entregue' : prazoLabel(r.pedidoPrazoStatus, r.dPrevisao);
    case 'atendimento': return r.pedidoParcial ? 'Atendimento parcial' : 'Completo';
    default: return '';
  }
}
function aplicarColFiltros(rows, filtros, valueFn){
  const chaves = Object.keys(filtros);
  if(!chaves.length) return rows;
  return rows.filter(r => chaves.every(k => filtros[k].has(valueFn(r,k))));
}
function updateColFilterIcons(tableId, filtros){
  document.querySelectorAll('#'+tableId+' thead th.sortable').forEach(th=>{
    const key = th.getAttribute('data-key');
    const icon = th.querySelector('.col-filter-btn');
    if(icon) icon.classList.toggle('active', !!filtros[key]);
  });
}

function renderCompradores(){
  const fComprador = selVals('fSolicComprador');
  const fCentro = selVals('fSolicCentro');
  const fPrazo = selVals('fSolicPrazo');
  const fMaterial = selVals('fSolicMaterial');
  const fSearch = document.getElementById('fSolicSearch').value.trim().toUpperCase();

  let rows = state.rows.filter(r=>r.solicPendente);
  document.getElementById('countSolic').textContent = rows.length;

  // pedidos já gerados por nº de solicitação (considerando TODAS as linhas, não só as pendentes),
  // usado para avisar quando uma solicitação parcialmente atendida já tem pedido em outras linhas
  const pedidosPorSolicitacao = new Map();
  state.rows.forEach(r=>{
    const key = String(r.numSolicitacao || '');
    if(!key || !r.temPedido) return;
    if(!pedidosPorSolicitacao.has(key)) pedidosPorSolicitacao.set(key, new Set());
    pedidosPorSolicitacao.get(key).add(r.numPedido);
  });

  // summary chips per comprador (always computed on full pending set, not filtered by comprador itself)
  const byComprador = {};
  rows.forEach(r=>{
    const k=r.compradorDistribuidoLabel;
    byComprador[k]=byComprador[k]||{total:0,atrasado:0,hoje:0,dentro:0};
    byComprador[k].total++;
    byComprador[k][r.solicPrazoStatus]=(byComprador[k][r.solicPrazoStatus]||0)+1;
  });
  const nomesCompradorOrdenados = Object.keys(byComprador).sort((a,b)=>byComprador[b].total-byComprador[a].total);
  const nomesCompradorExibidos = fComprador.length ? nomesCompradorOrdenados.filter(n=>fComprador.includes(n)) : nomesCompradorOrdenados;
  const chipHtml = nomesCompradorExibidos.map(name=>{
    const d=byComprador[name];
    const isActive = fComprador.includes(name);
    return `<div class="summary-chip ${isActive?'active':''}" data-name="${esc(name)}">
      <div class="sc-name">${esc(name)}</div>
      <div class="sc-meta">
        <span>${d.total} pendente(s)</span>
        ${d.atrasado?`<span style="color:var(--red)">${d.atrasado} atrasada(s)</span>`:''}
      </div>
    </div>`;
  }).join('') || '<p style="color:var(--text-dim);font-size:13px;">Nenhuma solicitação pendente aprovada encontrada.</p>';
  document.getElementById('compradorSummary').innerHTML = chipHtml;

  document.querySelectorAll('#compradorSummary .summary-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const name = chip.getAttribute('data-name');
      selToggle('fSolicComprador', name);
      renderCompradores();
    });
  });

  if(fComprador.length) rows = rows.filter(r=>fComprador.includes(r.compradorDistribuidoLabel));
  if(fCentro.length) rows = rows.filter(r=>fCentro.includes(r.obraLabel));
  if(fPrazo.length) rows = rows.filter(r=>fPrazo.includes(r.solicPrazoStatus));
  if(fMaterial.length) rows = rows.filter(r=>matchMaterial(fMaterial, r));
  if(fSearch) rows = rows.filter(r=>
    String(r.numSolicitacao).toUpperCase().includes(fSearch) ||
    (r.descricaoInsumo||'').toUpperCase().includes(fSearch) ||
    (r.obraLabel||'').toUpperCase().includes(fSearch)
  );

  // base para os filtros por coluna: já com os filtros do topo aplicados,
  // assim o dropdown só oferece valores que existem na página filtrada
  ultimaBaseSolic = rows.slice();
  rows = aplicarColFiltros(rows, colFiltros.solic, solicColValue);
  lastSolicRows = rows.slice();

  const tbody = document.getElementById('tbodySolic');
  if(!rows.length){
    tbody.innerHTML = `<tr><td colspan="11"><div class="empty-state"><div class="es-icon">🗂️</div><h3>Nenhuma solicitação pendente</h3><p>Ajuste os filtros ou importe um relatório do Sienge para visualizar as solicitações aprovadas ainda em aberto.</p></div></td></tr>`;
    return;
  }

  // group by Nº da solicitação
  const groups = new Map();
  rows.forEach(r=>{
    const key = String(r.numSolicitacao || '(sem número)');
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  const groupArr = Array.from(groups.entries()).map(([key,items])=>({
    key, items, worst: worstStatus(items,'solicPrazoStatus'), hasCritico: items.some(it=>it.materialCritico)
  }));
  sortGroupArr(groupArr, solicSort, solicSortValue);
  updateSortHeaders('tableSolic', solicSort);
  updateColFilterIcons('tableSolic', colFiltros.solic);

  let html = '';
  groupArr.forEach(g=>{
    const first = g.items[0];
    const pedidosExistentes = pedidosPorSolicitacao.get(g.key);
    html += `<tr class="group-row ${rowClass(g.worst)}" data-group="${esc(g.key)}">
      <td colspan="11">
        ${lamp(g.worst)}<span class="group-toggle">▾</span>
        Solicitação nº ${esc(g.key)}
        <span class="group-meta">${esc(first.obraLabel)} · ${esc(first.compradorDistribuidoLabel)} · ${g.items.length} item(ns) pendente(s)</span>
        ${badge(g.worst, prazoLabel(g.worst, first.dChegada))}
        ${g.hasCritico?'<span class="badge critico">Material crítico</span>':''}
        ${pedidosExistentes && pedidosExistentes.size ? `<span class="badge parcial" title="Estes números de pedido já foram gerados para outras linhas desta mesma solicitação — as linhas abaixo são as que ainda faltam pedido">Pedido(s) já gerado(s) p/ outras linhas: ${Array.from(pedidosExistentes).map(esc).join(', ')}</span>` : ''}
      </td>
    </tr>`;
    g.items.forEach(r=>{
      html += `<tr class="child-row ${rowClass(r.solicPrazoStatus)}">
        <td class="muted">${lamp(r.solicPrazoStatus)}${esc(r.numSolicitacao)}${r.duplicidadeDivergente?' <span class="saldo-flag" title="Havia mais de uma linha para esta solicitação/insumo/pedido com dados de pendência diferentes entre si — revisar na planilha de origem">⚠dup</span>':''}</td>
        <td class="muted">${esc(r.obraLabel)}${flagEntregaOutroCentro(r.obraOriginalLabel, r.entregaObservacao)}</td>
        <td class="muted">${esc(r.compradorDistribuidoLabel)}</td>
        <td class="td-insumo">${esc(r.descricaoInsumo)}${r.detalhe?' <span style="color:var(--text-faint)">— '+esc(r.detalhe)+'</span>':''}</td>
        <td>${esc(r.qtdSolicitada)} ${esc(r.unidadeMovimento)}</td>
        <td>${fmtDate(r.dSolicitacao)}</td>
        <td>${fmtDate(r.dChegada)}</td>
        <td>${esc(r.situacaoSolicitacao)}${r.atendEstoque ? flagAtendEstoque(r) : (r.solicAtendidaSemPedido?` <span class="saldo-flag" title="Situação 'Parcialmente atendida' sem pedido de compra vinculado — provavelmente atendida via estoque. Importe o PDF &quot;Acompanhamento de Solicitações&quot; do Sienge para conferir o que já foi atendido.">ⓘ</span>`:'')}</td>
        <td>${badge(r.solicPrazoStatus, prazoLabel(r.solicPrazoStatus, r.dChegada))}</td>
        <td>${r.materialCritico?`<span class="badge critico">${esc(r.materialCritico)}</span>`:'—'}</td>
        <td>${r.temPedido ? `<span class="badge critico" title="Esta linha já tem pedido de compra vinculado — se ela aparece aqui como pendente, há uma inconsistência a investigar">⚠ Pedido nº ${esc(r.numPedido)} já gerado</span>` : '<span class="muted">Sem pedido</span>'}</td>
      </tr>`;
    });
  });
  tbody.innerHTML = html;
  attachGroupToggle('tbodySolic');
}

/* ============================================================
   9. RENDER: CENTROS DE CUSTO TAB
   ============================================================ */
function pedInputDate(id){
  const el = document.getElementById(id);
  const m = el && el.value && el.value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]),Number(m[2])-1,Number(m[3])) : null;
}
const fmtVUnit = v => v.toLocaleString('pt-BR',{style:'currency',currency:'BRL',minimumFractionDigits:2,maximumFractionDigits:4});
// Valor unitário de cada linha de pedido (r.vUnit / r.vUnitEstimado).
// 1) coluna "Valor/Preço unitário" do relatório, quando vier;
// 2) senão, estimativa pela nota fiscal: soma do valor das NFs ÷ qtd. entregue.
//    O "Valor da nota" do relatório é o TOTAL da nota (confirmado: a mesma NF
//    repete o mesmo valor em todos os insumos dela), então só vale quando
//    todas as notas da linha são exclusivas deste insumo/pedido. Inclui o que
//    estiver na nota além da mercadoria (frete, impostos destacados).
let vUnitCacheBase = null;
function calcValorUnitPed(rows){
  if(vUnitCacheBase === state.rows) return;
  vUnitCacheBase = state.rows;
  const nfKey = (n, forn) => normKey(n) + '§' + normKey(forn);
  const itemKey = r => normKey(r.numPedido) + '§' + normKey(r.descricaoInsumo) + '§' + normKey(r.detalhe);
  const notasDe = r => (r.nfsAgrupadas && r.nfsAgrupadas.length)
    ? r.nfsAgrupadas
    : (normLabel(r.numNotaFiscal) ? [{ n:r.numNotaFiscal, v:r.valorNota }] : []);
  const itensPorNota = new Map();
  state.rows.forEach(r=>{
    notasDe(r).forEach(nf=>{
      const k = nfKey(nf.n, r.fornecedor);
      if(!itensPorNota.has(k)) itensPorNota.set(k, new Set());
      itensPorNota.get(k).add(itemKey(r));
    });
  });
  rows.forEach(r=>{
    r.vUnit = null; r.vUnitEstimado = false;
    const doRel = parseNumBR(r.valorUnitario);
    if(normLabel(r.valorUnitario) && doRel > 0){ r.vUnit = doRel; return; }
    const notas = notasDe(r);
    const qtd = r.qtdEntregueNum || 0;
    if(!notas.length || qtd <= 0) return;
    if(notas.some(nf=>(itensPorNota.get(nfKey(nf.n, r.fornecedor))||new Set()).size !== 1)) return;
    const total = notas.reduce((s,nf)=>s + parseNumBR(nf.v), 0);
    if(total > 0){ r.vUnit = total / qtd; r.vUnitEstimado = true; }
  });
}
function vunitTexto(r){
  if(r.vUnit == null) return '—';
  return (r.vUnitEstimado ? '≈ ' : '') + fmtVUnit(r.vUnit);
}
function vunitCell(r){
  if(r.vUnit == null) return '<span class="muted" title="Sem valor unitário no relatório e sem nota fiscal exclusiva deste insumo para estimar">—</span>';
  if(!r.vUnitEstimado) return esc(fmtVUnit(r.vUnit));
  return `<span title="Estimado pela nota fiscal: valor da NF ÷ qtd. entregue (${esc(String(r.qtdEntregueNum))} ${esc(r.unidadeMovimento||'')}). Pode incluir frete e impostos destacados na nota.">≈ ${esc(fmtVUnit(r.vUnit))}</span>`;
}
// Valor total de cada pedido, para o cabeçalho do grupo e o CSV:
// 1) "Total do pedido" do relatório Pedido x Nota Fiscal do Sienge
//    (creditos_pedidos_totais, importado na aba Créditos);
// 2) senão, soma de valor unitário × qtd. pedida, só quando todos os itens
//    do pedido têm valor unitário (≈ quando algum deles é estimado pela NF).
let pedTotaisCarregando = false, pedTotaisTentado = false;
function garantirTotaisPedido(){
  const c = window.creditoPedidosDados;
  if(pedTotaisTentado || !c || !window.SB) return;
  pedTotaisTentado = true;
  if(c.totais.size) return;
  pedTotaisCarregando = true;
  Promise.resolve(c.carregar()).catch(()=>{}).then(()=>{
    pedTotaisCarregando = false;
    if(c.totais.size) renderCentros();
  });
}
function totalPedidoInfo(numPedido, items){
  const c = window.creditoPedidosDados;
  const doSienge = c && c.totais ? c.totais.get(String(numPedido||'').trim()) : null;
  if(doSienge > 0) return { valor:doSienge, estimado:false, fonte:'Total do pedido no Sienge (relatório Pedido x Nota Fiscal)' };
  if(!items.length || items.some(it=>it.vUnit==null)) return null;
  const valor = items.reduce((s,it)=>s + it.vUnit * (it.qtdSolicitadaNum||0), 0);
  if(!(valor > 0)) return null;
  const estimado = items.some(it=>it.vUnitEstimado);
  return { valor, estimado, fonte: estimado
    ? 'Soma de valor unitário × qtd. pedida dos itens deste pedido na lista; valor unitário estimado pela nota fiscal em algum item'
    : 'Soma de valor unitário × qtd. pedida dos itens deste pedido na lista' };
}
function renderCentros(){
  garantirTotaisPedido();
  const fCentro = selVals('fPedCentro');
  const fComprador = selVals('fPedComprador');
  const fMaterial = selVals('fPedMaterial');
  const fPrazo = selVals('fPedPrazo');
  const fStatusEntrega = document.getElementById('fPedStatusEntrega').value;
  const fSearch = document.getElementById('fPedSearch').value.trim().toUpperCase();
  const fDataTipo = document.getElementById('fPedDataTipo').value;
  const fDataDe = pedInputDate('fPedDataDe');
  const fDataAte = pedInputDate('fPedDataAte');
  const dataOk = r => {
    if(!fDataDe && !fDataAte) return true;
    const d = fDataTipo==='previsao' ? r.dPrevisao : r.dPedido;
    if(!d) return false;
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    return (!fDataDe || t >= fDataDe.getTime()) && (!fDataAte || t <= fDataAte.getTime());
  };

  // Base: todo pedido de compra vinculado e não cancelado — entregue ou pendente.
  // O filtro "Status de entrega" abaixo permite restringir a um dos dois.
  let rows = state.rows.filter(r=>r.statusEntregaPed);
  calcValorUnitPed(rows);
  document.getElementById('countPed').textContent = rows.length;

  // Os cartões de obra refletem os demais filtros ativos (comprador, material,
  // prazo, status de entrega, busca) — só não aplicam o próprio filtro de
  // obra, já que são eles quem controlam essa seleção. Assim, com "Somente
  // pendentes" marcado, só aparecem obras que realmente têm pendência.
  let rowsParaCards = rows;
  if(fComprador.length) rowsParaCards = rowsParaCards.filter(r=>fComprador.includes(r.compradorLabel));
  if(fMaterial.length) rowsParaCards = rowsParaCards.filter(r=>matchMaterial(fMaterial, r));
  if(fPrazo.length) rowsParaCards = rowsParaCards.filter(r=>fPrazo.includes(r.pedidoPrazoStatus));
  if(fStatusEntrega) rowsParaCards = rowsParaCards.filter(r=>r.statusEntregaPed===fStatusEntrega);
  rowsParaCards = rowsParaCards.filter(dataOk);
  if(fSearch) rowsParaCards = rowsParaCards.filter(r=>
    String(r.numPedido||'').toUpperCase().includes(fSearch) ||
    (r.descricaoInsumo||'').toUpperCase().includes(fSearch) ||
    (r.detalhe||'').toUpperCase().includes(fSearch)
  );

  const byCentro = {};
  rowsParaCards.forEach(r=>{
    const k=r.obraLabel;
    byCentro[k]=byCentro[k]||{total:0,atrasado:0,critico:0,pendentes:0,entregues:0};
    byCentro[k].total++;
    if(r.pedidoPrazoStatus==='atrasado') byCentro[k].atrasado++;
    if(r.materialCritico) byCentro[k].critico++;
    if(r.statusEntregaPed==='pendente') byCentro[k].pendentes++;
    else byCentro[k].entregues++;
  });
  const nomesCentroOrdenados = Object.keys(byCentro).sort((a,b)=>byCentro[b].total-byCentro[a].total);
  const nomesCentroExibidos = fCentro.length ? nomesCentroOrdenados.filter(n=>fCentro.includes(n)) : nomesCentroOrdenados;
  const chipHtml = nomesCentroExibidos.map(name=>{
    const d=byCentro[name];
    const isActive = fCentro.includes(name);
    return `<div class="summary-chip ${isActive?'active':''}" data-name="${esc(name)}">
      <div class="sc-name">${esc(name)}</div>
      <div class="sc-meta">
        <span>${d.pendentes} pendente(s)</span>
        <span style="color:var(--teal)">${d.entregues} entregue(s)</span>
        ${d.atrasado?`<span style="color:var(--red)">${d.atrasado} atrasado(s)</span>`:''}
        ${d.critico?`<span style="color:var(--yellow)">${d.critico} crítico(s)</span>`:''}
      </div>
    </div>`;
  }).join('');
  document.getElementById('centroSummary').innerHTML = chipHtml;

  document.querySelectorAll('#centroSummary .summary-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const name = chip.getAttribute('data-name');
      selToggle('fPedCentro', name);
      renderCentros();
    });
  });

  if(fCentro.length) rows = rows.filter(r=>fCentro.includes(r.obraLabel));
  if(fComprador.length) rows = rows.filter(r=>fComprador.includes(r.compradorLabel));
  if(fMaterial.length) rows = rows.filter(r=>matchMaterial(fMaterial, r));
  if(fPrazo.length) rows = rows.filter(r=>fPrazo.includes(r.pedidoPrazoStatus));
  if(fStatusEntrega) rows = rows.filter(r=>r.statusEntregaPed===fStatusEntrega);
  rows = rows.filter(dataOk);
  if(fSearch) rows = rows.filter(r=>
    String(r.numPedido||'').toUpperCase().includes(fSearch) ||
    (r.descricaoInsumo||'').toUpperCase().includes(fSearch) ||
    (r.detalhe||'').toUpperCase().includes(fSearch)
  );

  // base para os filtros por coluna: já com os filtros do topo aplicados
  ultimaBasePed = rows.slice();
  rows = aplicarColFiltros(rows, colFiltros.ped, pedColValue);
  lastPedRows = rows.slice();

  const tbody = document.getElementById('tbodyPed');
  if(!rows.length){
    tbody.innerHTML = `<tr><td colspan="14"><div class="empty-state"><div class="es-icon">🚚</div><h3>Nenhum pedido encontrado</h3><p>Ajuste os filtros ou importe um relatório do Sienge para visualizar os pedidos por centro de custo.</p></div></td></tr>`;
    return;
  }

  // group by Nº do pedido de compra
  const groups = new Map();
  rows.forEach(r=>{
    const key = String(r.numPedido || '(sem número)');
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  const groupArr = Array.from(groups.entries()).map(([key,items])=>{
    const itemsPendentes = items.filter(it=>it.statusEntregaPed==='pendente');
    return {
      key, items,
      allEntregue: itemsPendentes.length===0,
      worst: itemsPendentes.length ? worstStatus(itemsPendentes,'pedidoPrazoStatus') : null,
      hasCritico: items.some(it=>it.materialCritico),
      hasParcial: items.some(it=>it.pedidoParcial),
      total: totalPedidoInfo(key, items)
    };
  });
  sortGroupArr(groupArr, pedSort, pedSortValue);
  updateSortHeaders('tablePed', pedSort);
  updateColFilterIcons('tablePed', colFiltros.ped);

  // Desenha só os primeiros pedidos e o resto sob demanda ("Mostrar mais"):
  // com "Somente entregues"/"Todos" a lista tem milhares de pedidos e montar
  // todas as linhas de uma vez travava a tela a cada filtro. Exportar CSV e o
  // resumo p/ WhatsApp continuam usando a lista completa (lastPedRows).
  pedGruposAtuais = groupArr;
  pedGruposExibidos = 0;
  tbody.innerHTML = '';
  pedMostrarMais();
}
const PED_LOTE_GRUPOS = 100;
let pedGruposAtuais = [];
let pedGruposExibidos = 0;
function pedMostrarMais(){
  const tbody = document.getElementById('tbodyPed');
  const antigo = tbody.querySelector('tr.ped-mais');
  if(antigo) antigo.remove();
  const fatia = pedGruposAtuais.slice(pedGruposExibidos, pedGruposExibidos + PED_LOTE_GRUPOS);
  pedGruposExibidos += fatia.length;
  let html = fatia.map(pedGrupoHtml).join('');
  const restantes = pedGruposAtuais.length - pedGruposExibidos;
  if(restantes > 0){
    html += `<tr class="ped-mais"><td colspan="14" style="text-align:center;padding:12px">
      <span class="muted">Mostrando ${pedGruposExibidos.toLocaleString('pt-BR')} de ${pedGruposAtuais.length.toLocaleString('pt-BR')} pedidos</span>
      <button type="button" class="btn small" data-ped-mais="lote" style="margin-left:10px">Mostrar mais ${Math.min(PED_LOTE_GRUPOS, restantes).toLocaleString('pt-BR')}</button>
      <button type="button" class="btn small" data-ped-mais="todos" style="margin-left:6px" title="Pode demorar com muitos pedidos">Mostrar todos</button>
    </td></tr>`;
  }
  tbody.insertAdjacentHTML('beforeend', html);
}
// Um único ouvinte no tbody (em vez de um por pedido): recolher/expandir o
// grupo e os botões "Mostrar mais/todos".
document.getElementById('tbodyPed').addEventListener('click', e=>{
  const btn = e.target.closest('[data-ped-mais]');
  if(btn){
    if(btn.dataset.pedMais === 'todos'){
      btn.disabled = true; btn.textContent = 'Carregando…';
      setTimeout(()=>{ while(pedGruposExibidos < pedGruposAtuais.length) pedMostrarMais(); }, 0);
    } else pedMostrarMais();
    return;
  }
  const gr = e.target.closest('tr.group-row');
  if(!gr) return;
  const collapsed = gr.classList.toggle('collapsed');
  let sib = gr.nextElementSibling;
  while(sib && !sib.classList.contains('group-row') && !sib.classList.contains('ped-mais')){
    sib.style.display = collapsed ? 'none' : '';
    sib = sib.nextElementSibling;
  }
  const arrow = gr.querySelector('.group-toggle');
  if(arrow) arrow.textContent = collapsed ? '▸' : '▾';
});
function pedGrupoHtml(g){
  let html = '';
  {
    const first = g.items[0];
    const qtdPendentes = g.items.filter(it=>it.statusEntregaPed==='pendente').length;
    const qtdEntregues = g.items.length - qtdPendentes;
    html += `<tr class="group-row ${g.allEntregue?'':rowClass(g.worst)}" data-group="${esc(g.key)}">
      <td colspan="14">
        ${g.allEntregue?lamp('dentro'):lamp(g.worst)}<span class="group-toggle">▾</span>
        Pedido nº ${esc(g.key)}
        <span class="group-meta">${esc(first.obraLabel)} · ${esc(first.compradorLabel)} · ${esc(first.fornecedor)} · ${qtdPendentes} pendente(s) · ${qtdEntregues} entregue(s)</span>
        ${g.total?`<span class="badge" style="background:transparent;border:1px solid var(--line);color:var(--text);font-weight:600" title="${esc(g.total.fonte)}">Total ${g.total.estimado?'≈ ':''}${esc(g.total.valor.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}))}</span>`:''}
        ${g.allEntregue?badge('dentro','Entregue'):badge(g.worst, prazoLabel(g.worst, first.dPrevisao))}
        ${g.hasCritico?'<span class="badge critico">Material crítico</span>':''}
        ${g.hasParcial?'<span class="badge parcial">Atendimento parcial</span>':''}
      </td>
    </tr>`;
    g.items.forEach(r=>{
      const entregue = r.statusEntregaPed==='entregue';
      html += `<tr class="child-row ${entregue?'':rowClass(r.pedidoPrazoStatus)}">
        <td class="muted">${entregue?lamp('dentro'):lamp(r.pedidoPrazoStatus)}${esc(r.obraLabel)}${flagEntregaOutroCentro(r.obraOriginalLabel, r.entregaObservacao)}</td>
        <td class="muted">${esc(r.compradorLabel)}</td>
        <td class="muted">${esc(r.numPedido)}${r.duplicidadeDivergente?' <span class="saldo-flag" title="Havia mais de uma linha para esta solicitação/insumo/pedido com dados de pendência diferentes entre si — revisar na planilha de origem">⚠dup</span>':''}${r.pedidoComSolicCancelada?' <span class="saldo-flag" title="A solicitação de origem deste item foi cancelada/rejeitada, mas o pedido de compra já gerado continua com saldo em aberto e situação própria não cancelada — acompanhe normalmente pela data de entrega.">ⓘ solic. cancelada</span>':''}${r.pedidoSemAutorizacao?' <span class="saldo-flag" title="Situação de autorização do pedido = Não autorizado/Reprovado no relatório exportado, mas o pedido segue com saldo em aberto e situação própria não cancelada — confirme no Sienge se a autorização já foi dada e o relatório está desatualizado.">⚠ sem autorização</span>':''}${r.nfDuplicadaEntreLinhas?(r.nfDuplicadaRecalculada?` <span class="saldo-flag" title="A mesma nota fiscal de entrega aparece repetida em ${r.nfDuplicadaLinhasNoCluster} linhas da mesma solicitação. Quantidade entregue recontada uma única vez e saldo pendente redistribuído proporcionalmente entre as linhas.">⚠NF dup (recalculado)</span>`:` <span class="saldo-flag" title="A mesma nota fiscal aparece em ${r.nfDuplicadaLinhasNoCluster} linhas de solicitações diferentes deste pedido/insumo — pode ser uma entrega duplicada no relatório ou entregas distintas com valores coincidentes. Números NÃO alterados automaticamente — revisar manualmente.">⚠NF dup (revisar)</span>`):''}</td>
        <td class="td-insumo">${esc(r.descricaoInsumo)}${r.detalhe?' <span style="color:var(--text-faint)">— '+esc(r.detalhe)+'</span>':''}</td>
        <td>${r.materialCritico?`<span class="badge critico">${esc(r.materialCritico)}</span>`:'—'}</td>
        <td class="muted">${esc(r.fornecedor)}</td>
        <td>${esc(r.qtdSolicitada)} ${esc(r.unidadeMovimento)}</td>
        <td>${vunitCell(r)}</td>
        <td>${r.qtdEntregueNum || 0}</td>
        <td>${r.saldoNum || 0}${r.saldoDivergente?` <span class="saldo-flag" title="Saldo informado (${r.saldoNum}) diferente do calculado (qtd. solicitada − qtd. entregue = ${r.saldoEsperado}). Confira a origem dos dados.">⚠</span>`:''}${r.linhasAgrupadas>1?` <span class="saldo-flag" title="Qtd. inicial, entregue e saldo consolidados a partir de ${r.linhasAgrupadas} linhas repetidas (NF/parcela/programação) do relatório de origem">Σ${r.linhasAgrupadas}</span>`:''}</td>
        <td>${fmtDate(r.dPrevisao)}${r.previsaoReatribuida?` <span class="saldo-flag" title="Este lote fazia parte de um grupo de ${r.previsaoReatribuidaLinhasNoCluster} lotes do mesmo pedido/insumo cujas datas de previsão vinham duplicadas entre todos eles no relatório. Data reatribuída por ordem (lote com chegada mais cedo = previsão mais cedo). Confirme no Sienge se necessário.">⚠previsão</span>`:''}${r.previsaoPelaChegada?` <span class="saldo-flag" title="O relatório traz uma única previsão de entrega (${esc(r.previsaoOriginalPedido||'')}) para todos os lotes deste pedido/insumo, mas este lote tem data de chegada à obra posterior. Usada a data de chegada do lote como previsão. Confirme no Sienge se necessário.">⚠previsão</span>`:''}</td>
        <td>${esc(r.situacaoPedido)}</td>
        <td>${entregue?badge('dentro','Entregue'):badge(r.pedidoPrazoStatus, prazoLabel(r.pedidoPrazoStatus, r.dPrevisao))}</td>
        <td>${r.pedidoParcial ? '<span class="badge parcial">Atendimento parcial</span>' : '—'}</td>
      </tr>`;
    });
  }
  return html;
}

/* ============================================================
   9-A2. RENDER: PEDIDOS SEM NOTA FISCAL
   Agrupa por Nº do pedido de compra (mesma base de "temPedido" usada em
   "Pedidos por Centro de Custo"), mas o critério aqui é a AUSÊNCIA de nota
   fiscal em qualquer item do pedido, comparando a data do pedido (a mais
   antiga entre os itens, quando houver mais de uma) com hoje. Pedidos
   cancelados ficam de fora — o foco é o que ainda está em aberto no
   fornecedor sem nenhuma movimentação de NF registrada no relatório.
   ============================================================ */
let lastNfGroups = [];
// Além das situações exatas de PEDIDO_ENCERRADO_SET, qualquer texto que
// mencione cancelamento conta como cancelado aqui — ex.: o pedido 57653 está
// "Cancelado" no Sienge, mas o relatório traz "Atendida parcialmente (saldo
// cancelado)", que não casa com o conjunto e mantinha o pedido nesta aba.
function pedidoCanceladoSemNF(r){
  return r.pedidoCancelado || normKey(r.situacaoPedido).includes('CANCEL');
}
function getPedidoGroupsSemNF(){
  const map = new Map();
  state.rows.forEach(r=>{
    if(!r.temPedido || pedidoCanceladoSemNF(r)) return;
    const key = String(r.numPedido);
    if(!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  });
  const groups = [];
  map.forEach((items, key)=>{
    const first = items[0];
    const temNota = items.some(it=>normLabel(it.numNotaFiscal)!=='');
    const datas = items.map(it=>it.dPedido).filter(Boolean);
    const dPedido = datas.length ? new Date(Math.min(...datas.map(d=>d.getTime()))) : null;
    const dias = dPedido ? Math.round((TODAY - dPedido)/86400000) : null;
    groups.push({
      key, items, temNota, dPedido, dias,
      obraLabel: first.obraLabel,
      compradorLabel: first.compradorLabel,
      fornecedor: normLabel(first.fornecedor),
      situacaoPedido: first.situacaoPedido,
      statusEntregaPed: first.statusEntregaPed,
      totalItens: items.length
    });
  });
  return groups;
}
function nfSortValue(g, key){
  switch(key){
    case 'pedido': return g.key;
    case 'dias': return g.dias;
    case 'dataPedido': return g.dPedido;
    case 'obra': return g.obraLabel;
    case 'fornecedor': return g.fornecedor;
    case 'comprador': return g.compradorLabel;
    case 'situacao': return g.situacaoPedido;
    case 'entrega': return g.statusEntregaPed;
    case 'itens': return g.totalItens;
    default: return null;
  }
}
function sortNfGroups(groups, sortState){
  if(sortState.key){
    groups.sort((a,b)=> sortState.dir * compareValues(nfSortValue(a,sortState.key), nfSortValue(b,sortState.key))
      || String(a.key).localeCompare(String(b.key),'pt-BR',{numeric:true}));
  } else {
    groups.sort((a,b)=> (b.dias - a.dias) || String(a.key).localeCompare(String(b.key),'pt-BR',{numeric:true}));
  }
}
function renderSemNF(){
  const minDias = Number(document.getElementById('fNfDias').value) || 60;
  const fObra = selVals('fNfObra');
  const fFornecedor = selVals('fNfFornecedor');
  const fComprador = selVals('fNfComprador');
  const fSearch = document.getElementById('fNfSearch').value.trim().toUpperCase();

  let groups = getPedidoGroupsSemNF().filter(g=> !g.temNota && g.dias!==null && g.dias>=minDias);
  document.getElementById('countSemNF').textContent = groups.length;

  let groupsParaCards = groups;
  if(fFornecedor.length) groupsParaCards = groupsParaCards.filter(g=>fFornecedor.includes(g.fornecedor));
  if(fComprador.length) groupsParaCards = groupsParaCards.filter(g=>fComprador.includes(g.compradorLabel));
  if(fSearch) groupsParaCards = groupsParaCards.filter(g=>
    String(g.key).toUpperCase().includes(fSearch) || g.fornecedor.toUpperCase().includes(fSearch));

  const byObra = {};
  groupsParaCards.forEach(g=>{
    const k = g.obraLabel;
    byObra[k] = byObra[k] || {total:0, maxDias:0};
    byObra[k].total++;
    if(g.dias>byObra[k].maxDias) byObra[k].maxDias = g.dias;
  });
  const nomesOrdenados = Object.keys(byObra).sort((a,b)=>byObra[b].total-byObra[a].total);
  const nomesExibidos = fObra.length ? nomesOrdenados.filter(n=>fObra.includes(n)) : nomesOrdenados;
  const chipHtml = nomesExibidos.map(name=>{
    const d = byObra[name];
    const isActive = fObra.includes(name);
    return `<div class="summary-chip ${isActive?'active':''}" data-name="${esc(name)}">
      <div class="sc-name">${esc(name)}</div>
      <div class="sc-meta">
        <span style="color:var(--red)">${d.total} pedido(s)</span>
        <span>até ${d.maxDias} dia(s) sem NF</span>
      </div>
    </div>`;
  }).join('');
  document.getElementById('nfSummary').innerHTML = chipHtml;

  document.querySelectorAll('#nfSummary .summary-chip').forEach(chip=>{
    chip.addEventListener('click', ()=>{
      const name = chip.getAttribute('data-name');
      selToggle('fNfObra', name);
      renderSemNF();
    });
  });

  if(fObra.length) groups = groups.filter(g=>fObra.includes(g.obraLabel));
  if(fFornecedor.length) groups = groups.filter(g=>fFornecedor.includes(g.fornecedor));
  if(fComprador.length) groups = groups.filter(g=>fComprador.includes(g.compradorLabel));
  if(fSearch) groups = groups.filter(g=>
    String(g.key).toUpperCase().includes(fSearch) || g.fornecedor.toUpperCase().includes(fSearch));

  sortNfGroups(groups, nfSort);
  updateSortHeaders('tableNf', nfSort);
  lastNfGroups = groups.slice();

  const tbody = document.getElementById('tbodyNf');
  if(!groups.length){
    tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><div class="es-icon">🧾</div><h3>Nenhum pedido sem nota fiscal encontrado</h3><p>Ajuste o limite de dias ou os demais filtros.</p></div></td></tr>`;
    return;
  }
  let html = '';
  groups.forEach(g=>{
    html += `<tr class="child-row row-atrasado">
      <td class="muted">${esc(g.key)}</td>
      <td><span class="badge atrasado">${g.dias} dia(s)</span></td>
      <td class="muted">${fmtDate(g.dPedido)}</td>
      <td>${esc(g.obraLabel)}</td>
      <td class="muted">${esc(g.fornecedor)}</td>
      <td class="muted">${esc(g.compradorLabel)}</td>
      <td>${esc(g.situacaoPedido)}</td>
      <td>${g.statusEntregaPed==='entregue' ? badge('dentro','Entregue') : '<span class="badge atrasado">Pendente</span>'}</td>
      <td>${g.totalItens}</td>
    </tr>`;
  });
  tbody.innerHTML = html;
}

/* ============================================================
   9-B. RENDER: PRAZO DE ENTREGA — INSUMOS CRÍTICOS
   (aba dinâmica com várias formas de visualização + modo apresentação)
   ============================================================ */
// Antes, os gráficos de material crítico comparavam com uma lista fixa
// ['CAP asfalto','EMULSÃO','DIESEL']. Como a classificação virou editável
// pelo administrador (window.CRITICOS_RULES, rótulo livre), essa lista podia
// não bater mais com os rótulos reais (ex.: acento/maiúscula diferente, ou
// um rótulo novo/renomeado) e os gráficos ficavam sem dados mesmo com a
// classificação funcionando normalmente no restante do painel. Agora os
// rótulos usados nos gráficos vêm sempre da mesma fonte da classificação.
const MATERIAL_COLOR_PALETTE = ['#F5C433','#4C8DFF','#2FBF9F','#D03B3B','#9B6BFF','#FF8A3D','#3DDC97','#E0507B'];
function getCriticalMaterialLabels(){
  const fromRules = [];
  (window.CRITICOS_RULES||[]).forEach(r=>{ if(r.rotulo && !fromRules.includes(r.rotulo)) fromRules.push(r.rotulo); });
  return fromRules.length ? fromRules : ['CAP asfalto','EMULSÃO','DIESEL'];
}
function materialColor(label){
  const idx = getCriticalMaterialLabels().indexOf(label);
  return MATERIAL_COLOR_PALETTE[idx>=0 ? idx % MATERIAL_COLOR_PALETTE.length : 0];
}
let lastPiItems = [];
let piCalMonth = null; // {y,m} mês exibido no calendário; null = mês atual

function diasAte(d){
  const dd = new Date(d); dd.setHours(0,0,0,0);
  return Math.round((dd-TODAY)/86400000);
}
function addDays(d,n){ const r=new Date(d); r.setDate(r.getDate()+n); return r; }
function statusRank(s){ return ({atrasado:0,hoje:1,dentro:2,'sem-data':3})[s] ?? 4; }

// Consolida, num único conjunto, tanto pedidos de compra pendentes de entrega
// quanto solicitações ainda sem pedido vinculado — para qualquer insumo crítico
// de pavimentação (CAP Asfalto / Emulsão / Diesel). Cada item carrega sua
// própria data de referência (previsão de entrega do pedido, ou data prevista
// para chegada à obra da solicitação) e o status de prazo já calculado.
function getCriticalItems(){
  const items = [];
  state.rows.forEach(r=>{
    if(!r.materialCritico) return;
    if(r.pedidoPendente){
      items.push({
        origem:'pedido', origemLabel:'Pedido de compra',
        obra:r.obraLabel, material:r.materialCritico, insumo:r.descricaoInsumo||'',
        detalhe:r.detalhe||'', fornecedor: normLabel(r.fornecedor) || '—',
        comprador:r.compradorLabel, pedido:r.numPedido||'—',
        solicitacao:r.numSolicitacao||'—',
        chaveEntrega:chaveEntregaCentro(r.numSolicitacao, r.numPedido, r.descricaoInsumo),
        obraOriginal:r.obraOriginalLabel||'', entregaObservacao:r.entregaObservacao||'',
        qtd:r.saldoNum, unidade:r.unidadeMovimento||'',
        data:r.dPrevisao, status:r.pedidoPrazoStatus,
        solicCancelada:r.pedidoComSolicCancelada,
        semAutorizacao:r.pedidoSemAutorizacao,
        previsaoReatribuida:r.previsaoReatribuida,
        previsaoPelaChegada:r.previsaoPelaChegada,
        previsaoOriginalPedido:r.previsaoOriginalPedido
      });
    } else if(r.solicPendente){
      items.push({
        origem:'solicitacao', origemLabel:'Solicitação (sem pedido)',
        obra:r.obraLabel, material:r.materialCritico, insumo:r.descricaoInsumo||'',
        detalhe:r.detalhe||'', fornecedor:'—',
        comprador:r.compradorDistribuidoLabel, pedido:'—',
        solicitacao:r.numSolicitacao||'—',
        chaveEntrega:chaveEntregaCentro(r.numSolicitacao, r.numPedido, r.descricaoInsumo),
        obraOriginal:r.obraOriginalLabel||'', entregaObservacao:r.entregaObservacao||'',
        qtd:r.qtdSolicitadaNum, unidade:r.unidadeMovimento||'',
        data:r.dChegada, status:r.solicPrazoStatus
      });
    }
  });
  return items;
}

function getFilteredPiItems(){
  const fMaterial = document.getElementById('fPiMaterial').value;
  const fObra = document.getElementById('fPiObra').value;
  const fFornecedor = document.getElementById('fPiFornecedor').value;
  const fComprador = document.getElementById('fPiComprador').value;
  const fOrigem = document.getElementById('fPiOrigem').value;
  const fPrazo = document.getElementById('fPiPrazo').value;
  const fSearch = document.getElementById('fPiSearch').value.trim().toUpperCase();

  let items = getCriticalItems();
  if(fMaterial) items = items.filter(it=>it.material===fMaterial);
  if(fObra) items = items.filter(it=>it.obra===fObra);
  if(fFornecedor) items = items.filter(it=>it.fornecedor===fFornecedor);
  if(fComprador) items = items.filter(it=>it.comprador===fComprador);
  if(fOrigem==='pedido') items = items.filter(it=>it.origem==='pedido');
  else if(fOrigem==='solicitacao') items = items.filter(it=>it.origem==='solicitacao');
  if(fPrazo) items = items.filter(it=>it.status===fPrazo);
  if(fSearch) items = items.filter(it=>
    (it.insumo||'').toUpperCase().includes(fSearch) ||
    (it.obra||'').toUpperCase().includes(fSearch) ||
    (it.fornecedor||'').toUpperCase().includes(fSearch) ||
    (it.comprador||'').toUpperCase().includes(fSearch) ||
    String(it.pedido||'').toUpperCase().includes(fSearch)
  );
  items.sort((a,b)=>{
    const da = a.data ? a.data.getTime() : Infinity;
    const db = b.data ? b.data.getTime() : Infinity;
    return da-db;
  });
  return items;
}

function renderPrazoInsumos(){
  document.getElementById('countPrazoInsumos').textContent = getCriticalItems().length;
  const items = getFilteredPiItems();
  lastPiItems = items;

  renderPiKpis(items);
  renderPiTimeline(items, document.getElementById('piViewTimeline'));
  renderPiKanban(items, document.getElementById('piViewKanban'));
  renderPiCalendar(items, document.getElementById('piViewCalendario'));
  renderPiCharts(items);
  renderPiTable(items, document.getElementById('piViewTabela'));
}

function renderPiKpis(items){
  const atrasados = items.filter(i=>i.status==='atrasado');
  const hoje = items.filter(i=>i.status==='hoje');
  const semData = items.filter(i=>i.status==='sem-data');
  const horizonte = parseInt(document.getElementById('piHorizonte').value,10)||30;
  const proximos = items.filter(i=>i.status==='dentro' && diasAte(i.data)<=horizonte);
  const pctNoPrazo = items.length ? Math.round(((items.length-atrasados.length)/items.length)*100) : 0;

  document.getElementById('piKpiGrid').innerHTML = `
    <div class="kpi-card c-total"><p class="kpi-label">Itens críticos pendentes</p><div class="kpi-value">${items.length}</div><p class="kpi-foot">CAP Asfalto · Emulsão · Diesel</p></div>
    <div class="kpi-card c-late"><p class="kpi-label">Fora do prazo</p><div class="kpi-value">${atrasados.length}</div><p class="kpi-foot">${pctNoPrazo}% do total no prazo</p></div>
    <div class="kpi-card c-ped"><p class="kpi-label">Para hoje</p><div class="kpi-value">${hoje.length}</div><p class="kpi-foot">entrega prevista para hoje</p></div>
    <div class="kpi-card c-crit"><p class="kpi-label">Próximos ${horizonte} dias</p><div class="kpi-value">${proximos.length}</div><p class="kpi-foot">dentro do prazo, no horizonte selecionado</p></div>
    <div class="kpi-card"><p class="kpi-label">Sem data definida</p><div class="kpi-value">${semData.length}</div><p class="kpi-foot">previsão de entrega não informada</p></div>
  `;
}

/* ---- visualização 1: linha do tempo (por obra) ---- */
function renderPiTimeline(items, container){
  if(!items.length){
    container.innerHTML = `<div class="empty-state"><div class="es-icon">📈</div><h3>Nenhum item encontrado</h3><p>Ajuste os filtros para visualizar o prazo de entrega dos insumos críticos.</p></div>`;
    return;
  }
  const horizonte = parseInt(document.getElementById('piHorizonte').value,10)||30;
  const winStart = -5, winEnd = horizonte;
  const totalSpan = winEnd - winStart;
  function pct(days){
    const clamped = Math.max(winStart, Math.min(winEnd, days));
    return ((clamped-winStart)/totalSpan*100).toFixed(2);
  }
  const todayPct = pct(0);

  const withDate = items.filter(i=>i.data);
  const semData = items.filter(i=>!i.data);

  const byObra = new Map();
  withDate.forEach(it=>{
    if(!byObra.has(it.obra)) byObra.set(it.obra, []);
    byObra.get(it.obra).push(it);
  });
  const obraKeys = Array.from(byObra.keys()).sort((a,b)=>{
    const wa = Math.min(...byObra.get(a).map(it=>statusRank(it.status)));
    const wb = Math.min(...byObra.get(b).map(it=>statusRank(it.status)));
    return wa-wb;
  });

  let html = `<div class="pi-tl-legend">
    <span><i style="background:var(--red)"></i> Fora do prazo</span>
    <span><i style="background:var(--amber)"></i> Para hoje</span>
    <span><i style="background:var(--teal)"></i> Dentro do prazo</span>
    <span><i style="background:var(--text-faint)"></i> Sem data</span>
  </div>`;
  if(withDate.length){
    html += `<div class="pi-tl-axis">
      <span style="left:0%">${fmtDate(addDays(TODAY,winStart))}</span>
      <span style="left:${todayPct}%">Hoje</span>
      <span style="left:100%">${fmtDate(addDays(TODAY,winEnd))}</span>
    </div>`;
  }
  html += `<div class="pi-timeline">`;

  obraKeys.forEach(obra=>{
    const arr = byObra.get(obra).slice().sort((a,b)=>a.data-b.data);
    html += `<div class="pi-tl-group">
      <div class="pi-tl-group-head"><h4>${esc(obra)}</h4><span>${arr.length} item(ns) pendente(s)</span></div>
      <div class="pi-tl-track">
        <div class="pi-tl-today" style="left:${todayPct}%"></div>
        ${arr.map(it=>{
          const days = diasAte(it.data);
          const left = days<winStart ? 0 : (days>winEnd ? 100 : pct(days));
          return `<div class="pi-tl-dot ${it.status}" style="left:${left}%" title="${esc(it.material)} — ${esc(it.insumo)} · ${it.origem==='pedido' ? 'Pedido nº '+esc(it.pedido)+' · ' : ''}Solicitação nº ${esc(it.solicitacao)} · ${esc(it.fornecedor)} · ${fmtDate(it.data)} (${prazoLabel(it.status,it.data)})${it.solicCancelada ? ' · solicitação de origem cancelada, pedido segue em acompanhamento' : ''}${it.semAutorizacao ? ' · pedido sem autorização registrada no relatório, confirme no Sienge' : ''}${it.previsaoReatribuida ? ' · data reatribuída (lote fazia parte de um grupo com datas de previsão duplicadas no relatório)' : ''}${it.previsaoPelaChegada ? ' · previsão do pedido ('+esc(it.previsaoOriginalPedido||'')+') compartilhada entre lotes; usada a data de chegada deste lote' : ''}"></div>`;
        }).join('')}
      </div>
      <div class="pi-tl-items">
        ${arr.map(it=>`<div class="pi-tl-item-row">${lamp(it.status)}<strong>${esc(it.material)}</strong> — ${esc(it.insumo)} <span style="color:var(--text-faint)">· ${it.origem==='pedido' ? 'Pedido nº <strong>'+esc(it.pedido)+'</strong>' : 'Sem pedido (solicitação)'} · Solicitação nº <strong>${esc(it.solicitacao)}</strong> · <strong>${Number(it.qtd||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})} ${esc(it.unidade)}</strong> · ${esc(it.fornecedor)} · Comprador: <strong>${esc(it.comprador)}</strong> · ${esc(it.origemLabel)}${flagEntregaOutroCentro(it.obraOriginal, it.entregaObservacao)}${it.solicCancelada?' <span class="saldo-flag" title="A solicitação de origem foi cancelada/rejeitada, mas este pedido segue com saldo em aberto — continue acompanhando pela data de entrega.">ⓘ solic. cancelada</span>':''}${it.semAutorizacao?' <span class="saldo-flag" title="Situação de autorização do pedido = Não autorizado/Reprovado no relatório exportado — confirme no Sienge se a autorização já foi dada.">⚠ sem autorização</span>':''}${it.previsaoReatribuida?' <span class="saldo-flag" title="Este lote fazia parte de um grupo do mesmo pedido/insumo com datas de previsão duplicadas no relatório — data reatribuída por ordem. Confirme no Sienge se necessário.">⚠previsão</span>':''}${it.previsaoPelaChegada?' <span class="saldo-flag" title="Previsão do pedido ('+esc(it.previsaoOriginalPedido||'')+') vinha igual para todos os lotes; usada a data de chegada à obra deste lote. Confirme no Sienge se necessário.">⚠previsão</span>':''}</span><span style="margin-left:auto;color:var(--text-dim)">${fmtDate(it.data)} · ${badge(it.status, prazoLabel(it.status,it.data))}${botaoEntregaCentro(it)}</span></div>`).join('')}
      </div>
    </div>`;
  });

  if(semData.length){
    html += `<div class="pi-tl-group">
      <div class="pi-tl-group-head"><h4>Sem data de previsão definida</h4><span>${semData.length} item(ns)</span></div>
      <div class="pi-tl-items">
        ${semData.map(it=>`<div class="pi-tl-item-row">${lamp('sem-data')}<strong>${esc(it.material)}</strong> — ${esc(it.insumo)} <span style="color:var(--text-faint)">· ${it.origem==='pedido' ? 'Pedido nº <strong>'+esc(it.pedido)+'</strong>' : 'Sem pedido (solicitação)'} · Solicitação nº <strong>${esc(it.solicitacao)}</strong> · <strong>${Number(it.qtd||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})} ${esc(it.unidade)}</strong> · ${esc(it.obra)} · ${esc(it.fornecedor)} · Comprador: <strong>${esc(it.comprador)}</strong> · ${esc(it.origemLabel)}</span></div>`).join('')}
      </div>
    </div>`;
  }

  html += `</div>`;
  container.innerHTML = html;
}

/* ---- visualização 2: kanban por faixa de prazo ---- */
function renderPiKanban(items, container){
  if(!items.length){
    container.innerHTML = `<div class="empty-state"><div class="es-icon">🗂️</div><h3>Nenhum item encontrado</h3><p>Ajuste os filtros para visualizar o prazo de entrega dos insumos críticos.</p></div>`;
    return;
  }
  const cols = [
    {cls:'atrasado', title:'Fora do prazo', filter:it=>it.status==='atrasado'},
    {cls:'hoje', title:'Para hoje', filter:it=>it.status==='hoje'},
    {cls:'semana', title:'Próximos 7 dias', filter:it=>it.status==='dentro' && diasAte(it.data)<=7},
    {cls:'futuro', title:'Além de 7 dias', filter:it=>it.status==='dentro' && diasAte(it.data)>7},
    {cls:'semdata', title:'Sem data', filter:it=>it.status==='sem-data'},
  ];
  let html = `<div class="pi-kanban">`;
  cols.forEach(c=>{
    const arr = items.filter(c.filter).sort((a,b)=>(a.data?a.data.getTime():Infinity)-(b.data?b.data.getTime():Infinity));
    html += `<div class="pi-kb-col ${c.cls}">
      <div class="pi-kb-col-head"><h4>${c.title}</h4><span class="pi-kb-count">${arr.length}</span></div>
      ${arr.length ? arr.map(it=>`
        <div class="pi-kb-card">
          <div class="pi-kb-mat">${esc(it.material)}</div>
          <div class="pi-kb-meta">
            ${esc(it.insumo)}<br>
            ${esc(it.obra)}<br>
            ${it.origem==='pedido' ? 'Pedido nº <strong>'+esc(it.pedido)+'</strong>' : 'Sem pedido (solicitação)'}<br>
            Solicitação nº <strong>${esc(it.solicitacao)}</strong><br>
            ${esc(it.fornecedor)} · ${esc(it.qtd)} ${esc(it.unidade)}<br>
            ${it.data?fmtDate(it.data):'sem data'} · <span style="color:var(--text-faint)">${esc(it.origemLabel)}</span>
            ${it.semAutorizacao?'<br><span class="saldo-flag" title="Situação de autorização do pedido = Não autorizado/Reprovado no relatório exportado — confirme no Sienge se a autorização já foi dada.">⚠ sem autorização</span>':''}
          </div>
        </div>`).join('') : '<div class="pi-kb-empty">Vazio</div>'}
    </div>`;
  });
  html += `</div>`;
  container.innerHTML = html;
}

/* ---- visualização 3: calendário mensal ---- */
function renderPiCalendar(items, container){
  if(piCalMonth===null) piCalMonth = {y:TODAY.getFullYear(), m:TODAY.getMonth()};
  const {y,m} = piCalMonth;

  const withDate = items.filter(i=>i.data);
  const byDay = new Map();
  withDate.forEach(it=>{
    const key = it.data.getFullYear()+'-'+it.data.getMonth()+'-'+it.data.getDate();
    if(!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(it);
  });

  const first = new Date(y,m,1);
  const startWeekday = first.getDay();
  const daysInMonth = new Date(y,m+1,0).getDate();
  const monthName = first.toLocaleDateString('pt-BR',{month:'long',year:'numeric'});

  let html = `<div class="pi-cal-head">
    <h4>${monthName}</h4>
    <div class="pi-cal-nav">
      <button type="button" class="btn small ghost" id="piCalPrev">‹ Anterior</button>
      <button type="button" class="btn small ghost" id="piCalToday">Hoje</button>
      <button type="button" class="btn small ghost" id="piCalNext">Próximo ›</button>
    </div>
  </div>`;
  html += `<div class="pi-cal-grid">`;
  ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].forEach(d=>{ html += `<div class="pi-cal-dow">${d}</div>`; });
  for(let i=0;i<startWeekday;i++) html += `<div class="pi-cal-cell empty"></div>`;
  for(let day=1; day<=daysInMonth; day++){
    const key = y+'-'+m+'-'+day;
    const dayItems = (byDay.get(key)||[]).slice().sort((a,b)=>statusRank(a.status)-statusRank(b.status));
    const isToday = (y===TODAY.getFullYear() && m===TODAY.getMonth() && day===TODAY.getDate());
    const shown = dayItems.slice(0,3);
    const extra = dayItems.length - shown.length;
    html += `<div class="pi-cal-cell ${isToday?'today':''}">
      <div class="pi-cal-daynum">${day}</div>
      ${shown.map(it=>`<span class="pi-cal-chip ${it.status}" title="${esc(it.material)} — ${esc(it.insumo)} · ${esc(it.obra)} · ${esc(it.fornecedor)}">${esc(it.material)}</span>`).join('')}
      ${extra>0?`<div class="pi-cal-more">+${extra} outro(s)</div>`:''}
    </div>`;
  }
  html += `</div>`;
  if(!withDate.length) html += `<p class="group-hint">Nenhum item com data de previsão no recorte atual.</p>`;
  container.innerHTML = html;

  document.getElementById('piCalPrev').addEventListener('click', ()=>{
    piCalMonth.m--; if(piCalMonth.m<0){ piCalMonth.m=11; piCalMonth.y--; }
    renderPiCalendar(getFilteredPiItems(), container);
  });
  document.getElementById('piCalNext').addEventListener('click', ()=>{
    piCalMonth.m++; if(piCalMonth.m>11){ piCalMonth.m=0; piCalMonth.y++; }
    renderPiCalendar(getFilteredPiItems(), container);
  });
  document.getElementById('piCalToday').addEventListener('click', ()=>{
    piCalMonth = {y:TODAY.getFullYear(), m:TODAY.getMonth()};
    renderPiCalendar(getFilteredPiItems(), container);
  });
}

/* ---- visualização 4: gráficos (Chart.js) ---- */
function renderPiCharts(items){
  if(typeof Chart==='undefined') return;
  prepararGraficos();
  destroyChart('piObra');
  destroyChart('piStatus');
  const elObra = document.getElementById('chartPiObra');
  const elStatus = document.getElementById('chartPiStatus');
  if(!elObra || !elStatus) return;

  const materiais = getCriticalMaterialLabels();
  const obras = uniqueSorted(items.map(i=>i.obra));
  const dataByMat = {};
  materiais.forEach(m=>{ dataByMat[m] = obras.map(o=>items.filter(i=>i.obra===o && i.material===m).reduce((s,i)=>s+(i.qtd||0),0)); });

  charts.piObra = new Chart(elObra, {
    type:'bar',
    data:{ labels:obras, datasets: materiais.map(m=>({label:m, data:dataByMat[m], backgroundColor:materialColor(m), stack:'s', maxBarThickness:48})) },
    options:{
      responsive:true, maintainAspectRatio:false, layout:{ padding:{ top:16 } },
      scales:{ x:{stacked:true, grid:{display:false}}, y:eixoValor({ stacked:true, ticks:{ precision:0 } }) },
      plugins:{ legend:{position:'bottom'},
        datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:10}, formatter:(v)=>v } }
    }
  });

  const statusKeys = ['dentro','hoje','atrasado','sem-data'];
  const statusCounts = statusKeys.map(s=>items.filter(i=>i.status===s).length);
  charts.piStatus = new Chart(elStatus, {
    type:'doughnut',
    data:{ labels:['Dentro do prazo','No dia','Fora do prazo','Sem data'], datasets:[{data:statusCounts, backgroundColor:statusKeys.map(s=>CHART_COLORS[s])}] },
    options:{ responsive:true, maintainAspectRatio:false, plugins:{legend:{position:'bottom'}, graficoFx:{ centro:'itens' },
      datalabels:{ display:(ctx)=>ctx.dataset.data[ctx.dataIndex]>0, color:'#12151A', font:{weight:'700',size:12}, formatter:(v)=>v } } }
  });
}

/* ---- visualização 5: tabela detalhada ---- */
function renderPiTable(items, container){
  if(!items.length){
    container.innerHTML = `<div class="empty-state"><div class="es-icon">📋</div><h3>Nenhum item encontrado</h3><p>Ajuste os filtros para visualizar o prazo de entrega dos insumos críticos.</p></div>`;
    return;
  }
  let html = `<div class="table-scroll"><table class="data"><thead><tr>
    <th>Origem</th><th>Obra</th><th>Material</th><th>Insumo</th><th>Fornecedor</th><th>Pedido</th><th>Qtd.</th><th>Data prevista</th><th>Status</th><th class="mod-criticos-editar-only"></th>
  </tr></thead><tbody>`;
  items.forEach(it=>{
    html += `<tr class="${rowClass(it.status)}">
      <td class="muted">${esc(it.origemLabel)}</td>
      <td class="muted">${esc(it.obra)}${flagEntregaOutroCentro(it.obraOriginal, it.entregaObservacao)}</td>
      <td><span class="badge critico">${esc(it.material)}</span></td>
      <td class="td-insumo">${esc(it.insumo)}${it.detalhe?' <span style="color:var(--text-faint)">— '+esc(it.detalhe)+'</span>':''}</td>
      <td class="muted">${esc(it.fornecedor)}</td>
      <td class="muted">${esc(it.pedido)}${it.solicCancelada?' <span class="saldo-flag" title="A solicitação de origem foi cancelada/rejeitada, mas este pedido segue com saldo em aberto — continue acompanhando pela data de entrega.">ⓘ</span>':''}${it.semAutorizacao?' <span class="saldo-flag" title="Situação de autorização do pedido = Não autorizado/Reprovado no relatório exportado — confirme no Sienge.">⚠</span>':''}</td>
      <td>${esc(it.qtd)} ${esc(it.unidade)}</td>
      <td>${it.data?fmtDate(it.data):'—'}</td>
      <td>${badge(it.status, prazoLabel(it.status,it.data))}</td>
      <td class="mod-criticos-editar-only">${botaoEntregaCentro(it)}</td>
    </tr>`;
  });
  html += `</tbody></table></div>`;
  container.innerHTML = html;
}

// ---- Entrega em outro centro de custo: botão e janela de edição ----
function botaoEntregaCentro(it){
  if(!it.chaveEntrega) return '';
  const rotulo = it.obraOriginal ? '↪ alterar' : '↪ outro CC';
  return ` <button class="cc-add-btn mod-criticos-editar-only" data-entrega-cc="${esc(it.chaveEntrega)}" title="Registrar que a entrega deste item vai acontecer em outro centro de custo">${rotulo}</button>`;
}
let entregaCentroItem = null;
function abrirEntregaCentro(chave){
  const it = getCriticalItems().find(i=>i.chaveEntrega===chave);
  if(!it) return;
  entregaCentroItem = it;
  const origem = it.obraOriginal || it.obra;
  document.getElementById('ec-item').innerHTML =
    `${esc(it.material)} — ${esc(it.insumo)} · ${it.origem==='pedido' ? 'Pedido nº '+esc(it.pedido)+' · ' : ''}Solicitação nº ${esc(it.solicitacao)}<br>Centro de custo no Sienge: <b>${esc(origem)}</b>`;
  const centros = uniqueSorted((state.rows||[]).flatMap(r=>[r.obraOriginalLabel||r.obraLabel, r.obraLabel])).filter(c=>c!==origem);
  document.getElementById('ec-dlCentros').innerHTML = centros.map(c=>`<option value="${esc(c)}"></option>`).join('');
  document.getElementById('ec-fDestino').value = it.obraOriginal ? it.obra : '';
  document.getElementById('ec-fObs').value = it.entregaObservacao || '';
  document.getElementById('ec-msg').textContent = '';
  document.getElementById('ec-btnRemover').style.display = it.obraOriginal ? '' : 'none';
  document.getElementById('modalEntregaCentro').classList.add('open');
  document.getElementById('ec-fDestino').focus();
}
function fecharEntregaCentro(){
  document.getElementById('modalEntregaCentro').classList.remove('open');
  entregaCentroItem = null;
}
function reaplicarEntregaOutroCentro(){
  applyEntregaOutroCentro(state.rows||[]);
  renderAll();
}
async function salvarEntregaCentro(){
  const it = entregaCentroItem; if(!it) return;
  const msg = document.getElementById('ec-msg');
  const destino = normLabel(document.getElementById('ec-fDestino').value);
  const origem = it.obraOriginal || it.obra;
  if(!destino){ msg.textContent = 'Informe o centro de custo da entrega.'; return; }
  if(destino === origem){ msg.textContent = 'O centro de custo da entrega é o mesmo da origem. Use "Voltar ao centro de origem".'; return; }
  const linha = (state.rows||[]).find(r=>chaveEntregaCentro(r.numSolicitacao, r.numPedido, r.descricaoInsumo)===it.chaveEntrega) || {};
  const registro = {
    chave: it.chaveEntrega, num_solicitacao: linha.numSolicitacao||null, num_pedido: linha.numPedido||null,
    insumo: it.insumo, obra_origem: origem, obra_destino: destino,
    observacao: normLabel(document.getElementById('ec-fObs').value) || null,
    atualizado_em: new Date().toISOString()
  };
  msg.textContent = 'Salvando…';
  const { data, error } = await window.SB.from('entregas_outro_centro').upsert(registro, { onConflict:'chave' }).select().single();
  if(error){
    msg.textContent = /entregas_outro_centro/.test(error.message||'') && /exist|schema cache/i.test(error.message||'')
      ? 'A tabela entregas_outro_centro ainda não existe. Rode o script supabase/entregas_outro_centro.sql no Supabase.'
      : 'Não foi possível salvar: ' + (error.message||error);
    return;
  }
  entregasOutroCentro.set(it.chaveEntrega, data || registro);
  fecharEntregaCentro();
  reaplicarEntregaOutroCentro();
}
async function removerEntregaCentro(){
  const it = entregaCentroItem; if(!it) return;
  const msg = document.getElementById('ec-msg');
  msg.textContent = 'Removendo…';
  const { error } = await window.SB.from('entregas_outro_centro').delete().eq('chave', it.chaveEntrega);
  if(error){ msg.textContent = 'Não foi possível remover: ' + (error.message||error); return; }
  entregasOutroCentro.delete(it.chaveEntrega);
  fecharEntregaCentro();
  reaplicarEntregaOutroCentro();
}
document.addEventListener('click', e=>{
  const b = e.target.closest('[data-entrega-cc]');
  if(b){ e.preventDefault(); abrirEntregaCentro(b.getAttribute('data-entrega-cc')); }
});
document.getElementById('ec-btnSalvar').addEventListener('click', salvarEntregaCentro);
document.getElementById('ec-btnRemover').addEventListener('click', removerEntregaCentro);
document.getElementById('ec-btnCancelar').addEventListener('click', fecharEntregaCentro);
document.getElementById('modalEntregaCentro').addEventListener('click', e=>{ if(e.target.id==='modalEntregaCentro') fecharEntregaCentro(); });

/* ---- modo apresentação (tela cheia, para reunião/projeção) ---- */
// Modo apresentação genérico para as abas de tabela (Solicitações por
// Comprador, Pedidos por Centro de Custo): move o bloco inteiro da aba
// (filtros + resumo + tabela, já com os dados renderizados) pra dentro do
// overlay em tela cheia, e devolve pro lugar de origem ao fechar — mesmo
// truque da barra de filtros no modo apresentação do prazo de insumos,
// só que aplicado ao conteúdo inteiro da aba.
let tablePresentOriginalParent = null;
let tablePresentWrapId = null;
function openTablePresent(wrapId, title){
  const wrap = document.getElementById(wrapId);
  tablePresentOriginalParent = wrap.parentElement;
  tablePresentWrapId = wrapId;
  document.getElementById('tablePresentTitle').textContent = title;
  document.getElementById('tablePresentWhen').textContent = fmtDate(new Date()) + ' ' + new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
  document.getElementById('tablePresentSlot').appendChild(wrap);
  document.getElementById('tablePresentOverlay').classList.add('active');
}
function closeTablePresent(){
  if(tablePresentWrapId && tablePresentOriginalParent){
    tablePresentOriginalParent.appendChild(document.getElementById(tablePresentWrapId));
  }
  tablePresentOriginalParent = null;
  tablePresentWrapId = null;
  document.getElementById('tablePresentOverlay').classList.remove('active');
}
document.getElementById('btnPresentSolic').addEventListener('click', ()=>openTablePresent('compradoresPresentWrap','Solicitações por Comprador'));
document.getElementById('btnPresentPed').addEventListener('click', ()=>openTablePresent('centrosPresentWrap','Pedidos por Centro de Custo'));
document.getElementById('btnTablePresentClose').addEventListener('click', closeTablePresent);
document.addEventListener('keydown', e=>{
  if(e.key==='Escape' && document.getElementById('tablePresentOverlay').classList.contains('active')) closeTablePresent();
});

function refreshPiPresentContent(){
  const items = getFilteredPiItems();
  document.getElementById('piPresentSubtitle').textContent = `${items.length} item(ns) no recorte atual · gerado em ${fmtDate(new Date())}`;
  const atrasados = items.filter(i=>i.status==='atrasado').length;
  const hoje = items.filter(i=>i.status==='hoje').length;
  const horizonte = parseInt(document.getElementById('piHorizonte').value,10)||30;
  const proximos = items.filter(i=>i.status==='dentro' && diasAte(i.data)<=horizonte).length;
  document.getElementById('piPresentKpis').innerHTML = `
    <div class="kpi-card c-total"><p class="kpi-label">Itens críticos pendentes</p><div class="kpi-value">${items.length}</div></div>
    <div class="kpi-card c-late"><p class="kpi-label">Fora do prazo</p><div class="kpi-value">${atrasados}</div></div>
    <div class="kpi-card c-ped"><p class="kpi-label">Para hoje</p><div class="kpi-value">${hoje}</div></div>
    <div class="kpi-card c-crit"><p class="kpi-label">Próximos ${horizonte} dias</p><div class="kpi-value">${proximos}</div></div>
  `;
  renderPiTimeline(items, document.getElementById('piPresentTimeline'));
}

// Roda depois de qualquer mudança de filtro: atualiza a tela normal e,
// se o modo apresentação estiver aberto (a barra de filtros mora dentro
// dele nesse momento), também atualiza o conteúdo da apresentação —
// assim dá pra trocar obra/material/fornecedor sem precisar fechar a
// tela cheia.
function refreshPiViews(){
  renderPrazoInsumos();
  if(document.getElementById('piPresentOverlay').classList.contains('active')) refreshPiPresentContent();
}

function openPiPresent(){
  // a barra de filtros é a MESMA barra da tela normal — só muda de lugar
  // (fica dentro da apresentação enquanto ela está aberta), pra poder
  // filtrar sem sair da tela cheia. Fecha e ela volta pro lugar de origem.
  document.getElementById('piPresentFiltersSlot').appendChild(document.getElementById('piFiltersBar'));
  refreshPiPresentContent();
  document.getElementById('piPresentOverlay').classList.add('active');
}
function closePiPresent(){
  document.getElementById('piKpiGrid').insertAdjacentElement('afterend', document.getElementById('piFiltersBar'));
  document.getElementById('piPresentOverlay').classList.remove('active');
}

['fPiMaterial','fPiObra','fPiFornecedor','fPiComprador','fPiOrigem','fPiSearch','piHorizonte'].forEach(id=>{
  const el = document.getElementById(id);
  el.addEventListener('input', refreshPiViews);
  el.addEventListener('change', refreshPiViews);
});

document.querySelectorAll('#tab-prazoinsumos .view-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('#tab-prazoinsumos .view-btn').forEach(b=>b.classList.remove('active'));
    document.querySelectorAll('#tab-prazoinsumos .view-panel').forEach(p=>p.classList.remove('active'));
    btn.classList.add('active');
    document.querySelector(`#tab-prazoinsumos .view-panel[data-view-panel="${btn.getAttribute('data-view')}"]`).classList.add('active');
    if(btn.getAttribute('data-view')==='grafico') renderPiCharts(getFilteredPiItems());
  });
});

document.getElementById('btnExportPi').addEventListener('click', ()=>{
  if(!lastPiItems.length){ alert('Não há dados para exportar.'); return; }
  const headers = ['Origem','Obra','Material','Insumo','Detalhe','Fornecedor','Comprador','Pedido','Qtd','Unidade','Data prevista','Status do prazo'];
  const rows = lastPiItems.map(it=>[it.origemLabel, it.obra, it.material, it.insumo, it.detalhe, it.fornecedor, it.comprador, it.pedido, it.qtd, it.unidade, it.data?fmtDate(it.data):'', it.status]);
  downloadCSV('prazo_insumos_criticos.csv', toCSV(headers, rows));
});

document.getElementById('btnPiPresent').addEventListener('click', openPiPresent);
document.getElementById('btnPiPresentClose').addEventListener('click', closePiPresent);
document.addEventListener('keydown', e=>{
  if(e.key==='Escape' && document.getElementById('piPresentOverlay').classList.contains('active')) closePiPresent();
});

wireLampFilter('lampFilterPi','fPiPrazo',refreshPiViews);

/* ============================================================
   9-C. CONFORMIDADE DO FLUXO (Solicitação → Pedido → Nota fiscal)
   ============================================================
   Mede quantos processos de compra seguiram a ordem esperada —
   Solicitação → Pedido de compra → Nota fiscal — usando a data de
   EMISSÃO da nota fiscal como balizador.

   Unidade de análise ("processo"): uma combinação única de
   solicitação + pedido + nota fiscal. O relatório do Sienge traz uma
   linha por item; aqui todas as linhas de itens da mesma combinação
   viram um processo só (um pedido com 10 itens na mesma nota conta 1).

   Classificação (a primeira regra que casar vence):
     1. NF antes da solicitação  -> data da SC  > emissão da NF
     2. NF antes do pedido       -> data do PC  > emissão da NF
     3. Pedido antes da SC       -> data do PC  < data da SC
     4. NF antes da aprovação    -> autorização do PC > emissão da NF
        (só quando o critério escolhido é "Autorização do pedido")
     5. Fluxo normal             -> SC <= PC <= NF
   O relatório só tem datas (sem hora), então datas iguais contam como
   ordem correta.

   Linhas consolidadas pelo dedupeRows guardam as demais notas do grupo
   em "nfsAgrupadas" (ver dedupeRows) — sem isso só a 1ª nota de cada
   grupo sobreviveria à consolidação e as outras ficariam fora da conta.
   ============================================================ */
const FLUXO_CLASSES = {
  normal:           { label:'Fluxo normal',                    cor:'#0CA30C' },
  nfAntesSolic:     { label:'NF antes da solicitação',         cor:'#D03B3B' },
  nfAntesPedido:    { label:'NF antes do pedido',              cor:'#FAB219' },
  pedidoAntesSolic: { label:'Pedido antes da solicitação',     cor:'#4C8DFF' },
  nfAntesAprov:     { label:'NF antes da aprovação do pedido', cor:'#9B6BFF' }
};
const FLUXO_DESVIOS = ['nfAntesSolic','nfAntesPedido','pedidoAntesSolic','nfAntesAprov'];
// Etapas medidas entre os marcos do fluxo. "chave" define o que conta como
// um documento só na média (ex.: a aprovação de um pedido com 17 notas
// entra uma vez, não 17).
const FLUXO_ETAPAS = [
  { id:'aprovSC',   nome:'Aprovação da solicitação', a:'ds',  b:'das', unidade:'solicitações', chave:p=>p.sc,
    alerta:n=>`${fxNum(n)} com aprovação anterior à data da SC` },
  { id:'lancPed',   nome:'Lançamento do pedido',     a:'das', b:'dp',  unidade:'pedidos por SC', chave:p=>p.sc+'§'+p.pc,
    alerta:n=>`${fxNum(n)} com pedido emitido antes da aprovação da SC` },
  { id:'aprovPed',  nome:'Aprovação do pedido',      a:'dp',  b:'dap', unidade:'pedidos', chave:p=>p.pc,
    alerta:n=>`${fxNum(n)} com aprovação anterior à data do pedido` },
  { id:'pedNF',     nome:'Pedido aprovado → NF',     a:'dap', b:'dn',  unidade:'notas', chave:p=>p.pc+'§'+p.nfKey,
    alerta:n=>`${fxNum(n)} com NF emitida antes da aprovação` },
  { id:'nfEntrega', nome:'NF → entrega na obra',     a:'dn',  b:'de',  unidade:'notas', chave:p=>p.pc+'§'+p.nfKey,
    alerta:n=>`${fxNum(n)} com entrega anterior à emissão` }
];
const FLUXO_MARCOS = ['Solicitação','SC aprovada','Pedido emitido','Pedido aprovado','NF emitida','Entrega na obra'];
const FX_MESES = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const FLUXO_MAX_LINHAS = 300;

function fxNum(n){ return Number(n||0).toLocaleString('pt-BR'); }
function fxDec(v){ return v==null ? '—' : Number(v).toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1}); }
function fxPct(v){ return v==null ? '—' : fxDec(v)+'%'; }
function fxMesLabel(k){ const m = String(k).match(/^(\d{4})-(\d{2})$/); return m ? `${FX_MESES[Number(m[2])-1]}/${m[1]}` : k; }
function fxDias(a,b){ return Math.round((b.getTime()-a.getTime())/86400000); }
function fxMin(a,b){ if(!a) return b||null; if(!b) return a; return b<a ? b : a; }
function fxMax(a,b){ if(!a) return b||null; if(!b) return a; return b>a ? b : a; }
function fluxoDate(v){
  if(v===null||v===undefined||v==='') return null;
  if(v instanceof Date) return isNaN(v) ? null : new Date(v.getFullYear(),v.getMonth(),v.getDate());
  const s = String(v).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if(iso) return new Date(Number(iso[1]),Number(iso[2])-1,Number(iso[3]));
  return parseDateBR(s);
}
function fxEstat(vals, fora){
  if(!vals.length) return { n:0, media:null, mediana:null, fora:fora||0 };
  const ord = vals.slice().sort((x,y)=>x-y);
  const meio = Math.floor(ord.length/2);
  return {
    n: ord.length,
    media: ord.reduce((s,v)=>s+v,0)/ord.length,
    mediana: ord.length%2 ? ord[meio] : (ord[meio-1]+ord[meio])/2,
    fora: fora||0
  };
}

/* ---- montagem dos processos (com cache por carga de dados) ---- */
let fluxoCache = { ref:null, procs:[], semDataNF:0, inicioBase:null };
function fluxoProcessos(){
  if(fluxoCache.ref === state.rows) return fluxoCache;
  const map = new Map();
  let inicioBase = null, semDataNF = 0;
  state.rows.forEach(r=>{
    if(r.dSolicitacao && (!inicioBase || r.dSolicitacao < inicioBase)) inicioBase = r.dSolicitacao;
    if(!r.temPedido) return;
    const nfs = (Array.isArray(r.nfsAgrupadas) && r.nfsAgrupadas.length)
      ? r.nfsAgrupadas
      : [{ n:r.numNotaFiscal, d:r.dataNotaFiscal, e:r.dataEntregaObra, v:r.valorNota }];
    const sc = normLabel(r.numSolicitacao), pc = r.numPedido;
    const das = fluxoDate(r.dataAutorizacaoSolicitacao), dap = fluxoDate(r.dataAutorizacaoPedido);
    nfs.forEach(nf=>{
      const num = normLabel(nf.n);
      if(!num) return;
      const nfKey = normKey(num);
      const key = sc+'§'+pc+'§'+nfKey;
      let p = map.get(key);
      if(!p){
        p = { key, sc, pc, nf:num, nfKey,
              obra: r.obraLabel,
              comprador: r.compradorLabel==='(não atribuído)' ? r.compradorDistribuidoLabel : r.compradorLabel,
              fornecedor: normLabel(r.fornecedor),
              ds:null, das:null, dp:null, dap:null, dn:null, de:null,
              valor: parseNumBR(nf.v), itens:0 };
        map.set(key, p);
      }
      p.itens++;
      p.ds  = fxMin(p.ds,  r.dSolicitacao);
      p.dp  = fxMin(p.dp,  r.dPedido);
      p.dn  = fxMin(p.dn,  fluxoDate(nf.d));
      p.de  = fxMin(p.de,  fluxoDate(nf.e));
      p.das = fxMax(p.das, das);   // a SC só está liberada quando o último item é aprovado
      p.dap = fxMax(p.dap, dap);
    });
  });
  const procs = [];
  map.forEach(p=>{
    if(!p.dn){ semDataNF++; return; }   // sem data de emissão não há balizador
    p.mes = p.dn.getFullYear()+'-'+String(p.dn.getMonth()+1).padStart(2,'0');
    p.aprovAposNF = !!(p.dap && p.dap > p.dn);
    p.mesmoDia = !!(p.dp && p.dp.getTime() === p.dn.getTime());
    procs.push(p);
  });
  fluxoCache = { ref:state.rows, procs, semDataNF, inicioBase };
  return fluxoCache;
}
function fluxoClassificar(p, criterio){
  if(!p.ds || !p.dp || !p.dn) return 'incompleto';
  if(p.ds > p.dn) return 'nfAntesSolic';
  if(p.dp > p.dn) return 'nfAntesPedido';
  if(p.dp < p.ds) return 'pedidoAntesSolic';
  if(criterio === 'autorizacao' && p.aprovAposNF) return 'nfAntesAprov';
  return 'normal';
}
// Dias de defasagem do desvio (ou da aprovação tardia, no fluxo normal).
function fluxoDefasagem(p){
  switch(p.cls){
    case 'nfAntesSolic':     return { dias: fxDias(p.dn,p.ds),  txt: d=>`SC ${d} dia(s) após a NF` };
    case 'nfAntesPedido':    return { dias: fxDias(p.dn,p.dp),  txt: d=>`pedido ${d} dia(s) após a NF` };
    case 'pedidoAntesSolic': return { dias: fxDias(p.dp,p.ds),  txt: d=>`SC ${d} dia(s) após o pedido` };
    case 'nfAntesAprov':     return { dias: fxDias(p.dn,p.dap), txt: d=>`aprovação ${d} dia(s) após a NF` };
    default: return p.aprovAposNF
      ? { dias: fxDias(p.dn,p.dap), txt: d=>`⚠ aprovação ${d} dia(s) após a NF` }
      : { dias: null, txt: ()=>'—' };
  }
}

/* ---- agregações ---- */
function fluxoResumo(procs){
  const o = { n:procs.length, normal:0, desvio:0, aprovAposNF:0, mesmoDia:0 };
  FLUXO_DESVIOS.forEach(k=>{ o[k] = 0; });
  procs.forEach(p=>{
    if(p.cls === 'normal'){
      o.normal++;
      if(p.aprovAposNF) o.aprovAposNF++;
      if(p.mesmoDia) o.mesmoDia++;
    } else { o.desvio++; o[p.cls]++; }
  });
  o.pctNormal = o.n ? o.normal/o.n*100 : null;
  o.pct = o.n ? o.desvio/o.n*100 : null;
  return o;
}
function fluxoTempos(procs){
  const out = {};
  FLUXO_ETAPAS.forEach(et=>{
    // um par de datas por documento (chave); quando o mesmo documento aparece
    // em mais de um processo com datas diferentes (ex.: itens da mesma SC
    // aprovados em dias diferentes), vale a mais tardia de cada ponta.
    const docs = new Map();
    procs.forEach(p=>{
      const a = p[et.a], b = p[et.b];
      if(!a || !b) return;
      const k = et.chave(p), d = docs.get(k);
      if(!d) docs.set(k, { a, b });
      else { d.a = fxMax(d.a, a); d.b = fxMax(d.b, b); }
    });
    const vals = [];
    let fora = 0;
    docs.forEach(d=>{
      const dias = fxDias(d.a, d.b);
      if(dias < 0) fora++; else vals.push(dias);   // fora de ordem não entra na média — é contado à parte
    });
    out[et.id] = fxEstat(vals, fora);
  });
  const ciclo = [];
  procs.forEach(p=>{ if(p.ds && p.dn && p.ds <= p.dn) ciclo.push(fxDias(p.ds,p.dn)); });
  out.ciclo = fxEstat(ciclo, 0);
  return out;
}
function fluxoAgrupar(procs, campo){
  const map = new Map();
  procs.forEach(p=>{
    const k = p[campo];
    if(!map.has(k)) map.set(k, []);
    map.get(k).push(p);
  });
  const grupos = [];
  map.forEach((lista, k)=>{
    const g = fluxoResumo(lista);
    const t = fluxoTempos(lista);
    g.chave = k;
    g.nome = campo==='mes' ? fxMesLabel(k) : k;
    g.tAprovSC = t.aprovSC.media; g.tLancPed = t.lancPed.media;
    g.tAprovPed = t.aprovPed.media; g.tNfEntrega = t.nfEntrega.media;
    grupos.push(g);
  });
  return grupos;
}

/* ---- filtros ---- */
const FLUXO_VIEW_FILTRO = { mes:'fFluxoMes', obra:'fFluxoObra', comprador:'fFluxoComprador' };
const FLUXO_VIEW_ROTULO = { mes:'Mês da NF', obra:'Centro de custo (obra)', comprador:'Comprador' };
let fluxoView = 'mes';
let fluxoSort = { key:null, dir:1 };
let lastFluxo = { procs:[], grupos:[], cols:[], linhas:[], total:null };

function fxInputDate(id){
  const v = document.getElementById(id).value;
  const m = v && v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]),Number(m[2])-1,Number(m[3])) : null;
}
function fluxoFiltros(){
  return {
    de: fxInputDate('fFluxoDe'), ate: fxInputDate('fFluxoAte'),
    meses: selVals('fFluxoMes'), obras: selVals('fFluxoObra'), compradores: selVals('fFluxoComprador'),
    criterio: document.getElementById('fFluxoCriterio').value,
    minProc: Number(document.getElementById('fFluxoMinProc').value) || 1
  };
}
function fluxoPopulateFilters(){
  const procs = fluxoProcessos().procs;
  const opt = (v,t)=>`<option value="${esc(v)}">${esc(t==null?v:t)}</option>`;
  const meses = [...new Set(procs.map(p=>p.mes))].sort().reverse();
  document.getElementById('fFluxoMes').innerHTML = '<option value="">Todos</option>' + meses.map(m=>opt(m, fxMesLabel(m))).join('');
  document.getElementById('fFluxoObra').innerHTML = '<option value="">Todas</option>' + uniqueSorted(procs.map(p=>p.obra)).map(o=>opt(o)).join('');
  document.getElementById('fFluxoComprador').innerHTML = '<option value="">Todos</option>' + uniqueSorted(procs.map(p=>p.comprador)).map(c=>opt(c)).join('');
}

/* ---- render principal ---- */
function renderFluxo(){
  if(!document.getElementById('tab-fluxo')) return;
  const base = fluxoProcessos();
  const f = fluxoFiltros();
  base.procs.forEach(p=>{ p.cls = fluxoClassificar(p, f.criterio); });
  const validos = base.procs.filter(p=>p.cls !== 'incompleto');
  const incompletos = base.procs.length - validos.length;

  const pill = document.getElementById('countFluxo');
  if(pill){
    const nn = validos.filter(p=>p.cls==='normal').length;
    pill.textContent = validos.length ? Math.round(nn/validos.length*100)+'%' : '0';
    pill.title = '% dos processos em fluxo normal (todo o relatório, critério atual)';
  }

  const procs = validos.filter(p=>
    (!f.de || p.dn >= f.de) && (!f.ate || p.dn <= f.ate) &&
    (!f.meses.length || f.meses.includes(p.mes)) &&
    (!f.obras.length || f.obras.includes(p.obra)) &&
    (!f.compradores.length || f.compradores.includes(p.comprador)));
  lastFluxo.procs = procs;

  const resumo = fluxoResumo(procs);
  const tempos = fluxoTempos(procs);

  document.getElementById('fluxoRegra').textContent = f.criterio === 'autorizacao'
    ? 'Fluxo normal = solicitação → pedido emitido E autorizado → nota fiscal, comparando com a data de emissão da NF. Datas iguais contam como ordem correta (o relatório não traz hora).'
    : 'Fluxo normal = solicitação → pedido emitido → nota fiscal, comparando com a data de emissão da NF. Datas iguais contam como ordem correta (o relatório não traz hora).';

  fluxoRenderKpis(resumo, f);
  fluxoRenderNota(procs, resumo, base, incompletos);
  fluxoRenderTrilha(tempos);
  fluxoRenderCharts(procs, f);
  fluxoRenderTabela(procs, resumo, tempos, f);
}

function fluxoRenderKpis(r, f){
  const parte = n => r.n ? fxPct(n/r.n*100)+' dos processos' : '—';
  const card = (cor, label, valor, foot, cls)=>`
    <div class="kpi-card${cls?' fx-kpi-click':''}" style="--accent:${cor}"${cls?` data-fxcls="${cls}" title="Ver esses processos na tabela"`:''}>
      <p class="kpi-label">${label}</p>
      <div class="kpi-value">${valor}</div>
      <p class="kpi-foot">${foot}</p>
    </div>`;
  const pct = v => v==null ? '—' : fxDec(v)+'<small>%</small>';
  let html =
    card('var(--blue)', 'Processos analisados', fxNum(r.n), 'solicitação + pedido + nota fiscal') +
    card(FLUXO_CLASSES.normal.cor, 'Fluxo normal', pct(r.pctNormal), fxNum(r.normal)+' processo(s)', 'normal') +
    card('var(--red)', 'Com desvio', pct(r.pct), fxNum(r.desvio)+' processo(s)', 'desvio') +
    card(FLUXO_CLASSES.nfAntesSolic.cor, 'NF antes da solicitação', fxNum(r.nfAntesSolic), parte(r.nfAntesSolic), 'nfAntesSolic') +
    card(FLUXO_CLASSES.nfAntesPedido.cor, 'NF antes do pedido', fxNum(r.nfAntesPedido), parte(r.nfAntesPedido), 'nfAntesPedido') +
    card(FLUXO_CLASSES.pedidoAntesSolic.cor, 'Pedido antes da solicitação', fxNum(r.pedidoAntesSolic), parte(r.pedidoAntesSolic), 'pedidoAntesSolic');
  html += f.criterio === 'autorizacao'
    ? card(FLUXO_CLASSES.nfAntesAprov.cor, 'NF antes da aprovação do pedido', fxNum(r.nfAntesAprov), parte(r.nfAntesAprov), 'nfAntesAprov')
    : card(FLUXO_CLASSES.nfAntesAprov.cor, 'Pedido aprovado após a NF', fxNum(r.aprovAposNF), 'atenção: contam como fluxo normal neste critério', 'aprovAposNF');
  const grid = document.getElementById('fluxoKpiGrid');
  grid.innerHTML = html;
  grid.querySelectorAll('.fx-kpi-click').forEach(el=>{
    el.addEventListener('click', ()=>{
      fluxoSetView('processos');
      document.getElementById('fFluxoClasse').value = el.getAttribute('data-fxcls');
      renderFluxo();
      document.getElementById('tableFluxo').scrollIntoView({ behavior:'smooth', block:'start' });
    });
  });
}

function fluxoRenderNota(procs, r, base, incompletos){
  const notas = [];
  if(base.inicioBase){
    const antes = procs.filter(p=>p.dn < base.inicioBase).length;
    if(antes) notas.push(`${fxNum(antes)} processo(s) têm NF emitida antes de ${fmtDate(base.inicioBase)}, data da solicitação mais antiga do relatório. Nesse trecho só aparecem compras regularizadas depois, então o desvio ali é 100% por construção — para comparar meses, comece o período em ${fmtDate(base.inicioBase)}.`);
  }
  if(r.mesmoDia) notas.push(`${fxNum(r.mesmoDia)} processo(s) em fluxo normal tiveram o pedido emitido no mesmo dia da NF — sem hora no relatório, não dá para saber qual veio primeiro.`);
  if(incompletos) notas.push(`${fxNum(incompletos)} processo(s) sem data de solicitação ou de pedido ficaram fora da análise.`);
  if(base.semDataNF) notas.push(`${fxNum(base.semDataNF)} nota(s) sem data de emissão ficaram fora da análise.`);
  document.getElementById('fluxoNota').innerHTML = notas.map(esc).join('<br>');
}

function fluxoRenderTrilha(t){
  let html = '';
  FLUXO_MARCOS.forEach((marco, i)=>{
    html += `<div class="fx-no${marco==='NF emitida'?' fx-no-nf':''}"><i></i><span>${esc(marco)}</span></div>`;
    const et = FLUXO_ETAPAS[i];
    if(!et) return;
    const s = t[et.id];
    html += `<div class="fx-seg">
      <p class="fx-seg-nome">${esc(et.nome)}</p>
      <div class="fx-seg-valor">${fxDec(s.media)}<small>${s.media==null?'':'dia(s)'}</small></div>
      <div class="fx-seg-meta">${s.n ? `mediana ${fxDec(s.mediana)} · ${fxNum(s.n)} ${et.unidade}` : 'sem dados no recorte'}</div>
      ${s.fora ? `<div class="fx-seg-alerta">${esc(et.alerta(s.fora))}</div>` : ''}
    </div>`;
  });
  document.getElementById('fluxoTrilha').innerHTML = html;
  const c = t.ciclo;
  document.getElementById('fluxoCiclo').innerHTML = c.n
    ? `Ciclo completo (solicitação → emissão da NF): <b>${fxDec(c.media)} dia(s)</b> em média · mediana ${fxDec(c.mediana)} · ${fxNum(c.n)} processo(s) em que a solicitação veio antes da nota`
    : '';
}

/* ---- gráficos ---- */
function fluxoRenderCharts(procs, f){
  if(typeof Chart === 'undefined'){
    if(!fluxoRenderCharts._espera){ fluxoRenderCharts._espera = true; setTimeout(()=>{ fluxoRenderCharts._espera = false; renderFluxo(); }, 900); }
    return;
  }
  prepararGraficos();
  const classes = ['normal'].concat(FLUXO_DESVIOS.filter(k=> k!=='nfAntesAprov' || f.criterio==='autorizacao'));

  // 1) evolução mensal
  const porMes = fluxoAgrupar(procs, 'mes').sort((a,b)=>a.chave.localeCompare(b.chave));
  destroyChart('fluxoMes');
  charts.fluxoMes = new Chart(document.getElementById('chartFluxoMes'), {
    data:{
      labels: porMes.map(g=>g.nome),
      datasets: classes.map(k=>({
        type:'bar', label: FLUXO_CLASSES[k].label, data: porMes.map(g=>g[k]), backgroundColor: FLUXO_CLASSES[k].cor,
        stack:'s', yAxisID:'y', order:2, borderRadius:5, maxBarThickness:50,
        datalabels:{ display:(ctx)=>{ const g = porMes[ctx.dataIndex]; return g.n>0 && ctx.dataset.data[ctx.dataIndex]/g.n >= 0.09; },
          color:'#12151A', font:{weight:'700',size:10.5}, formatter:(v)=>v }
      })).concat([{
        type:'line', label:'% em fluxo normal', data: porMes.map(g=>g.pctNormal), yAxisID:'y1', order:1,
        borderColor:COR_FORTE, backgroundColor:COR_FORTE, borderWidth:3, pointRadius:4, pointHoverRadius:7,
        pointBackgroundColor:COR_FUNDO, pointBorderColor:COR_FORTE, pointBorderWidth:2.5, tension:.38,
        datalabels:{ display:true, align:'top', anchor:'end', offset:4, color:COR_FUNDO, backgroundColor:COR_FORTE,
          borderRadius:6, padding:{ top:2, bottom:1, left:5, right:5 }, font:{weight:'700',size:10.5},
          formatter:(v)=> v==null ? '' : Math.round(v)+'%' }
      }])
    },
    options:{ responsive:true, maintainAspectRatio:false, layout:{ padding:{ top:18 } },
      interaction:{ mode:'index', intersect:false },
      plugins:{
        legend:{ position:'bottom' },
        tooltip:{ callbacks:{ label:(ctx)=> ctx.dataset.type==='line'
          ? ` ${ctx.dataset.label}: ${fxPct(ctx.parsed.y)}`
          : ` ${ctx.dataset.label}: ${fxNum(ctx.parsed.y)}` } }
      },
      scales:{
        x:{ stacked:true, grid:{display:false}, ticks:{color:TICK_COLOR} },
        y: eixoValor({ stacked:true, ticks:{ precision:0 } }),
        y1:{ position:'right', min:0, max:100, grid:{display:false}, border:{display:false}, ticks:{color:TICK_COLOR,font:{size:10.5,weight:'600'},callback:(v)=>v+'%'} }
      } }
  });

  // cabeçalho (% em fluxo normal no recorte e variação do 1º ao último mês) e faixa de totais
  const tot = fluxoResumo(procs);
  let pilFluxo = heroPilula('em fluxo normal');
  const mesesValidos = porMes.filter(g=>g.pctNormal!=null);
  if(mesesValidos.length >= 2){
    const g0 = mesesValidos[0], g1 = mesesValidos[mesesValidos.length-1], dif = g1.pctNormal - g0.pctNormal;
    pilFluxo = heroPilula(`${dif>0?'▲':(dif<0?'▼':'■')} ${fxDec(Math.abs(dif))} p.p.`, dif>0 ? 'bom' : (dif<0 ? 'ruim' : 'neutro'),
      `${esc(g0.nome)} → ${esc(g1.nome)}`);
  }
  setHero('heroFluxoMes', heroNumero(tot.pctNormal,{casas:1,suf:'%'}) + pilFluxo);
  document.getElementById('stripFluxoMes').innerHTML = stripHTML(
    [{ rotulo:'Processos', valor:fxNum(tot.n), sub:`${fxNum(porMes.length)} mês(es)`, cor:'#8E96A3' }].concat(
    classes.map(k=>({ rotulo:esc(FLUXO_CLASSES[k].label), valor:fxNum(tot[k]), sub:`${fxPct(tot.n ? tot[k]/tot.n*100 : null)} dos processos`, cor:FLUXO_CLASSES[k].cor }))));

  // 2) e 3) rankings de índice de desvio
  fluxoRankChart('fluxoComprador', 'chartFluxoComprador', 'fluxoRankCompSub', 'comprador', procs, f.minProc);
  fluxoRankChart('fluxoObra', 'chartFluxoObra', 'fluxoRankObraSub', 'obra', procs, f.minProc);
}
function fluxoRankChart(chartKey, canvasId, subId, campo, procs, minProc){
  const todos = fluxoAgrupar(procs, campo);
  const grupos = todos.filter(g=>g.n >= minProc).sort((a,b)=> b.pct-a.pct || b.n-a.n);
  const ocultos = todos.length - grupos.length;
  const quem = campo==='comprador' ? 'do comprador' : 'da obra';
  document.getElementById(subId).textContent =
    `% dos processos ${quem} fora do fluxo normal · mínimo de ${minProc} processo(s)` + (ocultos ? ` · ${ocultos} abaixo do mínimo não exibido(s)` : '');
  const canvas = document.getElementById(canvasId);
  canvas.parentElement.style.height = Math.max(250, grupos.length*28 + 46) + 'px';
  destroyChart(chartKey);
  charts[chartKey] = new Chart(canvas, {
    type:'bar',
    data:{ labels: grupos.map(g=>g.nome),
      datasets:[{ label:'% com desvio', data: grupos.map(g=>g.pct), backgroundColor:'#D03B3B', borderRadius:20, maxBarThickness:16,
        datalabels:{ display:true, anchor:'end', align:'end', clamp:true, clip:false, color:TICK_COLOR, font:{weight:'700',size:10.5},
          formatter:(v,ctx)=>{ const g = grupos[ctx.dataIndex]; return `${Math.round(v)}% · ${fxNum(g.desvio)}/${fxNum(g.n)}`; } } }] },
    options:{ indexAxis:'y', responsive:true, maintainAspectRatio:false, layout:{ padding:{ right:92 } },
      onClick:(evt, els)=>{ if(!els.length) return; selToggle(FLUXO_VIEW_FILTRO[campo], grupos[els[0].index].chave); renderFluxo(); },
      onHover:(evt, els)=>{ if(evt.native && evt.native.target) evt.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
      plugins:{ legend:{display:false}, graficoFx:{ trilha:true },
        tooltip:{ callbacks:{ label:(ctx)=>{ const g = grupos[ctx.dataIndex]; return ` ${fxPct(g.pct)} — ${fxNum(g.desvio)} desvio(s) em ${fxNum(g.n)} processo(s)`; } } } },
      scales:{ x:{ min:0, max:100, grid:{color:GRID_COLOR}, ticks:{color:TICK_COLOR,callback:(v)=>v+'%'} },
               y:{ grid:{display:false}, ticks:{color:TICK_COLOR,autoSkip:false,font:{size:11}} } } }
  });
}

/* ---- tabela (por mês / obra / comprador / processos) ---- */
function fluxoSetView(v){
  if(fluxoView !== v){ fluxoView = v; fluxoSort = { key:null, dir:1 }; }
  document.querySelectorAll('#tab-fluxo .fluxo-view-btn').forEach(b=>b.classList.toggle('active', b.getAttribute('data-fview')===v));
  document.getElementById('fluxoDetFiltros').classList.toggle('show', v==='processos');
}
function fluxoColsAgg(f){
  const n = k => ({ key:k, num:true, val:g=>g[k], txt:g=>fxNum(g[k]) });
  const t = k => ({ key:k, num:true, val:g=>g[k], txt:g=>fxDec(g[k]) });
  return [
    { key:'nome', label:FLUXO_VIEW_ROTULO[fluxoView], val:g=>g.chave, txt:g=>esc(g.nome), csv:g=>g.nome },
    Object.assign(n('n'), { label:'Processos' }),
    Object.assign(n('normal'), { label:'Fluxo normal' }),
    Object.assign(n('desvio'), { label:'Desvios' }),
    { key:'pct', label:'% desvio', val:g=>g.pct,
      txt:g=>`<div class="fx-pct"><i><u style="width:${(g.pct||0).toFixed(1)}%"></u></i><span>${fxPct(g.pct)}</span></div>`, csv:g=>fxDec(g.pct) },
    Object.assign(n('nfAntesSolic'), { label:'NF antes da SC' }),
    Object.assign(n('nfAntesPedido'), { label:'NF antes do pedido' }),
    Object.assign(n('pedidoAntesSolic'), { label:'Pedido antes da SC' }),
    f.criterio === 'autorizacao'
      ? Object.assign(n('nfAntesAprov'), { label:'NF antes da aprov.' })
      : Object.assign(n('aprovAposNF'), { label:'Aprov. após NF ⚠' }),
    Object.assign(t('tAprovSC'), { label:'Aprov. SC (dias)' }),
    Object.assign(t('tLancPed'), { label:'Lanç. pedido (dias)' }),
    Object.assign(t('tAprovPed'), { label:'Aprov. pedido (dias)' }),
    Object.assign(t('tNfEntrega'), { label:'NF → entrega (dias)' })
  ];
}
function fluxoColsDet(){
  const tag = p => `<span class="fluxo-tag" style="--fx-cor:${FLUXO_CLASSES[p.cls].cor}">${esc(FLUXO_CLASSES[p.cls].label)}</span>`;
  const d = k => ({ key:k, val:p=>p[k], txt:p=>fmtDate(p[k]), csv:p=>p[k]?fmtDate(p[k]):'' });
  const s = k => ({ key:k, val:p=>p[k], txt:p=>esc(p[k]), csv:p=>p[k] });
  return [
    { key:'cls', label:'Classificação', val:p=>FLUXO_CLASSES[p.cls].label, txt:tag, csv:p=>FLUXO_CLASSES[p.cls].label },
    Object.assign(s('nf'), { label:'Nota fiscal' }),
    Object.assign(d('dn'), { label:'Emissão NF' }),
    Object.assign(s('pc'), { label:'Pedido' }),
    Object.assign(d('dp'), { label:'Data pedido' }),
    Object.assign(d('dap'), { label:'Aprov. pedido' }),
    Object.assign(s('sc'), { label:'Solicitação' }),
    Object.assign(d('ds'), { label:'Data SC' }),
    Object.assign(d('das'), { label:'Aprov. SC' }),
    Object.assign(d('de'), { label:'Entrega obra' }),
    { key:'defasagem', label:'Defasagem', val:p=>p.defDias, txt:p=>esc(p.defTxt), csv:p=>p.defTxt==='—'?'':p.defTxt },
    Object.assign(s('obra'), { label:'Centro de custo' }),
    Object.assign(s('comprador'), { label:'Comprador' }),
    Object.assign(s('fornecedor'), { label:'Fornecedor' }),
    { key:'valor', label:'Valor da NF', num:true, val:p=>p.valor,
      txt:p=>p.valor ? p.valor.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}) : '—',
      csv:p=>p.valor ? p.valor.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}) : '' }
  ];
}
function fluxoRenderTabela(procs, resumo, tempos, f){
  fluxoSetView(fluxoView);
  const thead = document.getElementById('theadFluxo');
  const tbody = document.getElementById('tbodyFluxo');
  const tfoot = document.getElementById('tfootFluxo');
  const nota = document.getElementById('fluxoTabelaNota');
  const detalhe = fluxoView === 'processos';
  const cols = detalhe ? fluxoColsDet() : fluxoColsAgg(f);
  let linhas;

  if(detalhe){
    const fClasse = document.getElementById('fFluxoClasse').value;
    const fSearch = document.getElementById('fFluxoSearch').value.trim().toUpperCase();
    linhas = procs.filter(p=>{
      if(fClasse === 'desvio'){ if(p.cls === 'normal') return false; }
      else if(fClasse === 'aprovAposNF'){ if(!(p.cls === 'normal' && p.aprovAposNF)) return false; }
      else if(fClasse && p.cls !== fClasse) return false;
      if(fSearch && !(p.nf.toUpperCase().includes(fSearch) || String(p.pc).toUpperCase().includes(fSearch) ||
        String(p.sc).toUpperCase().includes(fSearch) || p.fornecedor.toUpperCase().includes(fSearch))) return false;
      return true;
    });
    linhas.forEach(p=>{ const df = fluxoDefasagem(p); p.defDias = df.dias; p.defTxt = df.txt(df.dias); });
  } else {
    linhas = fluxoAgrupar(procs, fluxoView);
  }

  const col = cols.find(c=>c.key === fluxoSort.key);
  if(col){
    linhas.sort((a,b)=> fluxoSort.dir * compareValues(col.val(a), col.val(b)));
  } else if(detalhe){
    linhas.sort((a,b)=> b.dn - a.dn || String(a.pc).localeCompare(String(b.pc),'pt-BR',{numeric:true}));
  } else if(fluxoView === 'mes'){
    linhas.sort((a,b)=> a.chave.localeCompare(b.chave));
  } else {
    // maior índice primeiro; quem tem menos processos que o mínimo vai para o fim
    linhas.sort((a,b)=> (a.n>=f.minProc?0:1)-(b.n>=f.minProc?0:1) || b.pct-a.pct || b.n-a.n);
  }
  lastFluxo.cols = cols; lastFluxo.linhas = linhas;

  thead.innerHTML = '<tr>' + cols.map(c=>{
    const ativo = fluxoSort.key === c.key;
    return `<th class="sortable${c.num?' num':''}${ativo?' active':''}" data-key="${c.key}">${esc(c.label)}<span class="sort-arrow">${ativo ? (fluxoSort.dir===1?'▲':'▼') : ''}</span></th>`;
  }).join('') + '</tr>';

  if(!linhas.length){
    tbody.innerHTML = `<tr><td colspan="${cols.length}"><div class="empty-state"><div class="es-icon">🧭</div><h3>Nenhum processo encontrado</h3><p>${state.rows.length ? 'Ajuste o período ou os demais filtros.' : 'Importe um relatório do Sienge para ver a análise.'}</p></div></td></tr>`;
    tfoot.innerHTML = ''; nota.textContent = '';
    return;
  }
  const td = (c, x)=>`<td${c.num?' class="num"':''}>${c.txt(x)}</td>`;
  if(detalhe){
    tbody.innerHTML = linhas.slice(0, FLUXO_MAX_LINHAS).map(p=>'<tr>'+cols.map(c=>td(c,p)).join('')+'</tr>').join('');
    tfoot.innerHTML = '';
    nota.textContent = linhas.length > FLUXO_MAX_LINHAS
      ? `Mostrando ${FLUXO_MAX_LINHAS} de ${fxNum(linhas.length)} processo(s) — use "Exportar CSV" para a lista completa.`
      : `${fxNum(linhas.length)} processo(s).`;
  } else {
    const selecionados = selVals(FLUXO_VIEW_FILTRO[fluxoView]);
    tbody.innerHTML = linhas.map(g=>{
      const cls = ['fx-click'];
      if(selecionados.includes(g.chave)) cls.push('fx-sel');
      if(fluxoView !== 'mes' && g.n < f.minProc) cls.push('fx-baixo');
      return `<tr class="${cls.join(' ')}" data-chave="${esc(g.chave)}">`+cols.map(c=>td(c,g)).join('')+'</tr>';
    }).join('');
    const total = Object.assign({}, resumo, { chave:'', nome:'Total do recorte',
      tAprovSC:tempos.aprovSC.media, tLancPed:tempos.lancPed.media, tAprovPed:tempos.aprovPed.media, tNfEntrega:tempos.nfEntrega.media });
    lastFluxo.total = total;
    tfoot.innerHTML = '<tr>'+cols.map(c=>td(c,total)).join('')+'</tr>';
    nota.textContent = 'Clique em uma linha para filtrar o painel por ela (clique de novo para desfazer).' +
      (fluxoView !== 'mes' ? ` Linhas esmaecidas têm menos de ${f.minProc} processo(s) — índice pouco representativo.` : '');
  }
}

/* ---- eventos ---- */
['fFluxoDe','fFluxoAte','fFluxoMes','fFluxoObra','fFluxoComprador','fFluxoCriterio','fFluxoMinProc','fFluxoClasse'].forEach(id=>{
  document.getElementById(id).addEventListener('change', renderFluxo);
});
document.getElementById('fFluxoSearch').addEventListener('input', renderFluxo);
document.getElementById('fFluxoClasse').insertAdjacentHTML('beforeend',
  ['normal'].concat(FLUXO_DESVIOS).map(k=>`<option value="${k}">${FLUXO_CLASSES[k].label}</option>`).join('') +
  '<option value="aprovAposNF">Fluxo normal com aprovação após a NF</option>');
document.getElementById('btnFluxoLimpar').addEventListener('click', ()=>{
  document.getElementById('fFluxoDe').value = '';
  document.getElementById('fFluxoAte').value = '';
  ['fFluxoMes','fFluxoObra','fFluxoComprador'].forEach(id=>{
    const el = document.getElementById(id);
    Array.from(el.options).forEach(o=>{ o.selected = false; });
    el.dispatchEvent(new Event('ms-sync'));
  });
  renderFluxo();
});
document.querySelectorAll('#tab-fluxo .fluxo-view-btn').forEach(btn=>{
  btn.addEventListener('click', ()=>{ fluxoSetView(btn.getAttribute('data-fview')); renderFluxo(); });
});
document.getElementById('theadFluxo').addEventListener('click', (ev)=>{
  const th = ev.target.closest('th.sortable');
  if(!th) return;
  const key = th.getAttribute('data-key');
  if(fluxoSort.key === key) fluxoSort.dir = -fluxoSort.dir;
  else fluxoSort = { key, dir: 1 };
  renderFluxo();
});
document.getElementById('tbodyFluxo').addEventListener('click', (ev)=>{
  const tr = ev.target.closest('tr.fx-click');
  if(!tr || fluxoView === 'processos') return;
  selToggle(FLUXO_VIEW_FILTRO[fluxoView], tr.getAttribute('data-chave'));
  renderFluxo();
});
document.getElementById('btnExportFluxo').addEventListener('click', ()=>{
  if(!lastFluxo.linhas.length){ alert('Não há dados para exportar.'); return; }
  const cols = lastFluxo.cols;
  const cel = (c, x)=>{ if(c.csv) return c.csv(x); const v = c.val(x); return v==null ? '' : (typeof v==='number' && !Number.isInteger(v) ? fxDec(v) : v); };
  const rows = lastFluxo.linhas.map(x=>cols.map(c=>cel(c,x)));
  if(fluxoView !== 'processos' && lastFluxo.total) rows.push(cols.map(c=>cel(c,lastFluxo.total)));
  downloadCSV(`conformidade_fluxo_${fluxoView}.csv`, toCSV(cols.map(c=>c.label), rows));
});

// Telas que dependem do relatório do Sienge: a aba aberta é desenhada na
// hora e as demais ficam pendentes — são desenhadas quando o navegador está
// ocioso (uma por vez, para não travar a tela) ou, se antes disso, quando a
// aba é aberta. Antes o renderAll desenhava todas juntas, inclusive as que
// ninguém estava vendo, e a tela só respondia depois de todas.
const RENDER_POR_ABA = { overview: renderOverview, compradores: renderCompradores, centros: renderCentros,
  semnf: renderSemNF, fluxo: renderFluxo, prazoinsumos: renderPrazoInsumos };
const abasPendentes = new Set();
let abasPendentesAgendado = false;
function abaAtivaId(){
  const a = document.querySelector('section.tab-panel.active');
  return a ? a.id.replace(/^tab-/, '') : '';
}
function renderAbaSePendente(aba){
  if(!abasPendentes.has(aba)) return false;
  abasPendentes.delete(aba);
  RENDER_POR_ABA[aba]();
  return true;
}
function agendarAbasPendentes(){
  if(abasPendentesAgendado || !abasPendentes.size) return;
  abasPendentesAgendado = true;
  const proxima = ()=>{
    abasPendentesAgendado = false;
    const aba = abasPendentes.values().next().value;
    if(aba){
      try{ renderAbaSePendente(aba); }
      catch(e){ console.error('Falha ao desenhar a aba ' + aba, e); }
    }
    agendarAbasPendentes();
  };
  if(window.requestIdleCallback) requestIdleCallback(proxima, { timeout: 1500 });
  else setTimeout(proxima, 30);
}
function renderAll(){ Object.keys(RENDER_POR_ABA).forEach(a=>abasPendentes.add(a)); renderAbaSePendente(abaAtivaId()); agendarAbasPendentes(); if(typeof renderCreditos==='function') renderCreditos(); if(window.PXR) window.PXR.refresh(); if(window.CPA) window.CPA.refresh(); }

/* ============================================================
   10. TABS + FILTER BINDINGS
   ============================================================ */
var navTabGroupMap = {
  overview:'suprimentos', compradores:'suprimentos', certames:'suprimentos', centros:'suprimentos', semnf:'suprimentos', fluxo:'suprimentos',
  prazoinsumos:'suprimentos', cotacoes:'suprimentos', 'creditos-dashboard':'suprimentos', creditos:'suprimentos',
  'creditos-cap':'suprimentos',
  'contratos-geral':'contratos', 'contratos-lista':'contratos', 'contratos-agenda':'contratos', 'contratos-aditivos':'contratos', 'contratos-medicoes':'contratos', 'contratos-importar':'contratos',
  pxr:'financeiro', cpg:'financeiro',
  frotas:'frotas', consumo:'frotas'
};

/* ---- segredo: clicar na capivara do cabeçalho abre o jogo (jogo.html), sem pista visual ---- */
(function(){
  var logo = document.getElementById('logoCapivara');
  if(logo) logo.addEventListener('click', function(){ location.href = 'jogo.html'; });
})();

/* ---- menu principal: recolher/expandir a barra lateral ---- */
(function(){
  var shell = document.querySelector('.shell');
  var toggleBtn = document.getElementById('sidebarToggle');
  if(!shell || !toggleBtn) return;
  var STORAGE_KEY = 'painelSuprimentosSidebarCollapsed';
  function applyState(collapsed){
    shell.classList.toggle('collapsed', collapsed);
    toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggleBtn.title = collapsed ? 'Expandir menu' : 'Recolher menu';
    toggleBtn.textContent = collapsed ? '»' : '☰';
  }
  var saved = null;
  try { saved = localStorage.getItem(STORAGE_KEY); } catch(e){ /* ignora se bloqueado */ }
  applyState(saved === '1');
  toggleBtn.addEventListener('click', function(){
    var collapsed = !shell.classList.contains('collapsed');
    applyState(collapsed);
    try { localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0'); } catch(e){ /* ignora se bloqueado */ }
    // Chart.js só recalcula o tamanho do canvas quando a JANELA é
    // redimensionada — expandir/recolher o menu muda a largura do
    // conteúdo sem disparar isso, então os gráficos ficavam com o
    // tamanho antigo e estouravam a tela. Dispara um resize manualmente
    // depois que a transição do menu (180ms) termina.
    setTimeout(function(){ window.dispatchEvent(new Event('resize')); }, 200);
  });
})();

document.querySelectorAll('.tab-btn').forEach(btn=>{
  btn.addEventListener('click', (ev)=>{
    document.querySelectorAll('.tab-btn').forEach(b=>b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p=>p.classList.remove('active'));
    btn.classList.add('active');
    var targetTab = btn.getAttribute('data-tab');
    // cabeçalho de grupo cuja aba própria o perfil não alcança (ex.: Suprimentos
    // sem o módulo de solicitações): abre a primeira aba liberada do grupo
    if(window.abaLiberada && !window.abaLiberada(targetTab) && btn.closest('.nav-group')){
      var alt = window.primeiraAbaLiberada(btn.closest('.nav-group'));
      if(alt){ targetTab = alt.getAttribute('data-tab'); alt.classList.add('active'); }
    }
    document.getElementById('tab-'+targetTab).classList.add('active');
    var desenhouAgora = typeof renderAbaSePendente === 'function' && renderAbaSePendente(targetTab);
    if(targetTab === 'creditos-dashboard' && typeof renderCreditosDashboard === 'function') renderCreditosDashboard();
    if(targetTab === 'fluxo' && !desenhouAgora) renderFluxo();
    if(targetTab.indexOf('contratos-') === 0 && window.CTR) window.CTR.show(targetTab);
    if(targetTab === 'pxr' && window.PXR) window.PXR.show();
    if(targetTab === 'cpg' && window.PXR) window.PXR.showCpg();
    if(targetTab === 'consumo' && window.CPA) window.CPA.show();
    if(targetTab === 'certames' && window.CERT) window.CERT.show();
    if(targetTab === 'frotas' && window.CPA) window.CPA.dash();

    // tela fora da tabela (ex.: item novo no menu): vale o grupo em que o botão está,
    // senão o submenu fechava ao selecioná-la
    var grupoDoBotao = btn.closest('.nav-group');
    var groupName = (grupoDoBotao && grupoDoBotao.getAttribute('data-group')) || navTabGroupMap[targetTab];
    document.querySelectorAll('.nav-group').forEach(function(g){
      g.classList.toggle('group-active', g.getAttribute('data-group') === groupName);
    });

    if(btn.classList.contains('nav-group-btn')){
      var parentGroup = btn.closest('.nav-group');
      var wasOpen = parentGroup.classList.contains('open');
      document.querySelectorAll('.nav-group').forEach(function(g){ g.classList.remove('open'); });
      if(!wasOpen){ parentGroup.classList.add('open'); ev.stopPropagation(); }
    } else {
      document.querySelectorAll('.nav-group').forEach(function(g){ g.classList.remove('open'); });
    }
  });
});
document.addEventListener('click', function(e){
  if(!e.target.closest('.nav-group')){
    document.querySelectorAll('.nav-group').forEach(function(g){ g.classList.remove('open'); });
  }
});
['fSolicComprador','fSolicCentro','fSolicPrazo','fSolicMaterial','fSolicSearch'].forEach(id=>{
  document.getElementById(id).addEventListener('input', renderCompradores);
  document.getElementById(id).addEventListener('change', renderCompradores);
});
['fPedCentro','fPedComprador','fPedMaterial','fPedPrazo','fPedStatusEntrega','fPedDataTipo','fPedDataDe','fPedDataAte'].forEach(id=>{
  document.getElementById(id).addEventListener('change', renderCentros);
});
// Busca: espera a pessoa parar de digitar (250 ms) antes de refazer a lista,
// em vez de recalcular tudo a cada tecla.
let pedBuscaTimer = null;
document.getElementById('fPedSearch').addEventListener('input', ()=>{
  clearTimeout(pedBuscaTimer);
  pedBuscaTimer = setTimeout(renderCentros, 250);
});
document.getElementById('fPedSearch').addEventListener('change', ()=>{ clearTimeout(pedBuscaTimer); renderCentros(); });
['fNfDias','fNfObra','fNfFornecedor','fNfComprador'].forEach(id=>{
  document.getElementById(id).addEventListener('change', renderSemNF);
});
document.getElementById('fNfSearch').addEventListener('input', renderSemNF);
document.getElementById('fNfSearch').addEventListener('change', renderSemNF);


/* ---- Filtros de múltipla seleção: componente visual ----
   O <select multiple> original fica oculto (continua sendo a fonte da
   verdade, lido via selVals). No lugar dele aparece um botão que abre uma
   lista com caixas de seleção, busca e "Selecionar todos / Limpar".
   Cada clique já aplica o filtro (dispara 'change' no select). */
(function(){
  const pop = document.getElementById('msPop');
  const list = document.getElementById('msList');
  const busca = document.getElementById('msSearch');
  let atual = null;   // {sel, btn}

  function itens(sel){ return Array.from(sel.options).filter(o=>o.value!==''); }
  function textoTodos(sel){ const o = Array.from(sel.options).find(o=>o.value===''); return o ? o.text : 'Todos'; }

  function refreshBtn(sel, btn){
    const marcados = itens(sel).filter(o=>o.selected);
    btn.textContent = !marcados.length ? textoTodos(sel)
      : marcados.length===1 ? marcados[0].text
      : `${marcados.length} selecionados`;
    btn.title = marcados.length ? marcados.map(o=>o.text).join('\n') : '';
    btn.classList.toggle('ms-on', marcados.length>0);
  }

  function renderList(){
    if(!atual) return;
    const t = busca.value.trim().toLowerCase();
    const ops = itens(atual.sel).filter(o=>!t || o.text.toLowerCase().includes(t));
    list.innerHTML = '';
    if(!ops.length){ list.innerHTML = '<div class="ms-empty">Nenhuma opção encontrada.</div>'; return; }
    ops.forEach(o=>{
      const row = document.createElement('label');
      row.className = 'ms-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = o.selected;
      cb.addEventListener('change', ()=>{
        o.selected = cb.checked;
        atual.sel.dispatchEvent(new Event('change'));
      });
      row.appendChild(cb);
      const m = atual.sel.dataset.msCode ? /^(\S+)\s+-\s+(.+)$/.exec(o.text) : null;
      if(m){ const c = document.createElement('span'); c.className = 'ms-code'; c.textContent = m[1]; row.appendChild(c); }
      const sp = document.createElement('span'); sp.textContent = m ? m[2] : o.text;
      row.appendChild(sp);
      list.appendChild(row);
    });
  }

  function abrir(sel, btn){
    atual = {sel, btn};
    busca.value = '';
    renderList();
    const r = btn.getBoundingClientRect();
    pop.style.width = Math.max(290, Math.min(r.width, 520)) + 'px';
    pop.classList.add('open');
    const w = pop.offsetWidth, h = pop.offsetHeight;
    let top = r.bottom + 4;
    if(top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    pop.style.top = top + 'px';
    if(window.matchMedia('(pointer:fine)').matches) busca.focus();
  }
  function fechar(){ pop.classList.remove('open'); atual = null; }

  function montar(sel){
    if(!sel || !sel.multiple || sel._msBtn) return;
    sel.style.display = 'none';
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'ms-btn';
    sel.insertAdjacentElement('afterend', btn);
    const refresh = ()=>{ refreshBtn(sel, btn); if(atual && atual.sel===sel) renderList(); };
    sel.addEventListener('change', refresh);
    sel.addEventListener('ms-sync', refresh);
    btn.addEventListener('click', e=>{
      e.stopPropagation();
      if(atual && atual.sel===sel){ fechar(); return; }
      abrir(sel, btn);
    });
    sel._msBtn = btn;
    refreshBtn(sel, btn);
  }
  MULTI_FILTER_IDS.forEach(id=>montar(document.getElementById(id)));
  // outras telas montam seus próprios filtros de múltipla seleção
  window.msMontar = montar;

  busca.addEventListener('input', renderList);
  function marcarVisiveis(valor){
    if(!atual) return;
    const t = busca.value.trim().toLowerCase();
    itens(atual.sel).forEach(o=>{ if(!t || o.text.toLowerCase().includes(t)) o.selected = valor; });
    atual.sel.dispatchEvent(new Event('change'));
  }
  document.getElementById('msAll').addEventListener('click', ()=>marcarVisiveis(true));
  document.getElementById('msNone').addEventListener('click', ()=>marcarVisiveis(false));
  pop.addEventListener('click', e=>e.stopPropagation());
  document.addEventListener('click', ()=>{ if(atual) fechar(); });
  document.addEventListener('keydown', e=>{ if(e.key==='Escape' && atual) fechar(); });
  window.addEventListener('resize', ()=>{ if(atual) fechar(); });
  window.addEventListener('scroll', e=>{ if(atual && !pop.contains(e.target)) fechar(); }, true);
})();

/* ---- lamp-color filter buttons ---- */
function wireLampFilter(containerId, selectId, renderFn){
  const container = document.getElementById(containerId);
  const select = document.getElementById(selectId);
  // Em <select multiple> cada lâmpada liga/desliga independentemente
  // (ex.: vermelho + amarelo juntos); nos demais continua exclusiva.
  const ativos = () => select.multiple ? Array.from(select.selectedOptions).map(o=>o.value) : [select.value];
  function syncActive(){
    const vals = ativos();
    container.querySelectorAll('.lamp-btn').forEach(btn=>{
      btn.classList.toggle('active', vals.includes(btn.getAttribute('data-status')));
    });
  }
  container.querySelectorAll('.lamp-btn').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const status = btn.getAttribute('data-status');
      if(select.multiple){
        const o = Array.from(select.options).find(o=>o.value===status);
        if(o) o.selected = !o.selected;
        select.dispatchEvent(new Event('ms-sync'));
      } else {
        select.value = (select.value===status) ? '' : status;
      }
      syncActive();
      renderFn();
    });
  });
  select.addEventListener('change', syncActive);
  select.addEventListener('ms-sync', syncActive);
  syncActive();
}
wireLampFilter('lampFilterSolic','fSolicPrazo',renderCompradores);
wireLampFilter('lampFilterPed','fPedPrazo',renderCentros);
wireSortableHeaders('tableSolic', solicSort, renderCompradores);
wireSortableHeaders('tablePed', pedSort, renderCentros);
wireSortableHeaders('tableNf', nfSort, renderSemNF);

/* ---- Dropdown de filtro por coluna (estilo Excel), compartilhado entre
   as tabelas de Solicitações e Pedidos ---- */
let colFilterCtx = null; // { tabela: 'solic'|'ped', key, valueFn, baseRows, renderFn }

// Linhas que sobram aplicando os filtros das OUTRAS colunas (não o da própria
// coluna), para que a lista mostre só valores presentes nos dados já filtrados.
function baseColFilter(tabela, key, valueFn, baseRows){
  const outros = {};
  Object.keys(colFiltros[tabela]).forEach(k=>{ if(k!==key) outros[k] = colFiltros[tabela][k]; });
  return aplicarColFiltros(baseRows, outros, valueFn);
}

function abrirColFilterDropdown(iconEl, tabela, key, valueFn, baseRowsTodas, renderFn){
  const dropdown = document.getElementById('colFilterDropdown');
  const baseRows = baseColFilter(tabela, key, valueFn, baseRowsTodas);
  const valoresUnicos = uniqueSortedAll(baseRows.map(r=>valueFn(r,key)));
  const filtroAtual = colFiltros[tabela][key]; // Set ou undefined (undefined = tudo marcado)
  colFilterCtx = { tabela, key, valueFn, baseRows, renderFn };

  renderColFilterList(valoresUnicos, filtroAtual);
  document.getElementById('colFilterSearch').value = '';

  const rect = iconEl.getBoundingClientRect();
  dropdown.classList.add('open');
  const dropRect = dropdown.getBoundingClientRect();
  let left = rect.left;
  if(left + dropRect.width > window.innerWidth - 8) left = window.innerWidth - dropRect.width - 8;
  dropdown.style.top = (rect.bottom + 4) + 'px';
  dropdown.style.left = Math.max(8,left) + 'px';
}

function renderColFilterList(valores, filtroAtual){
  const listEl = document.getElementById('colFilterList');
  const termo = document.getElementById('colFilterSearch').value.trim().toUpperCase();
  const visiveis = termo ? valores.filter(v=>String(v).toUpperCase().includes(termo)) : valores;
  if(!visiveis.length){
    listEl.innerHTML = `<div style="font-size:11.5px;color:var(--text-faint);padding:6px 2px;">Nenhum valor encontrado.</div>`;
    return;
  }
  listEl.innerHTML = visiveis.map(v=>{
    const marcado = !filtroAtual || filtroAtual.has(v);
    return `<label class="col-filter-item"><input type="checkbox" value="${esc(v)}" ${marcado?'checked':''}> ${esc(v)||'(vazio)'}</label>`;
  }).join('');
}

function fecharColFilterDropdown(){
  document.getElementById('colFilterDropdown').classList.remove('open');
  colFilterCtx = null;
}

document.querySelectorAll('.col-filter-btn').forEach(btn=>{
  btn.addEventListener('click', (ev)=>{
    ev.stopPropagation();
    const key = btn.getAttribute('data-key');
    const tableEl = btn.closest('table');
    if(tableEl.id === 'tableSolic'){
      abrirColFilterDropdown(btn, 'solic', key, solicColValue, ultimaBaseSolic, renderCompradores);
    } else if(tableEl.id === 'tablePed'){
      abrirColFilterDropdown(btn, 'ped', key, pedColValue, ultimaBasePed, renderCentros);
    }
  });
});

document.getElementById('colFilterSearch').addEventListener('input', ()=>{
  if(!colFilterCtx) return;
  const valoresUnicos = uniqueSortedAll(colFilterCtx.baseRows.map(r=>colFilterCtx.valueFn(r,colFilterCtx.key)));
  renderColFilterList(valoresUnicos, colFiltros[colFilterCtx.tabela][colFilterCtx.key]);
});
document.getElementById('colFilterSelAll').addEventListener('click', ()=>{
  document.querySelectorAll('#colFilterList input[type=checkbox]').forEach(cb=>{ cb.checked = true; });
});
document.getElementById('colFilterSelNone').addEventListener('click', ()=>{
  document.querySelectorAll('#colFilterList input[type=checkbox]').forEach(cb=>{ cb.checked = false; });
});
document.getElementById('colFilterCancel').addEventListener('click', fecharColFilterDropdown);
document.getElementById('colFilterApply').addEventListener('click', ()=>{
  if(!colFilterCtx) return;
  const { tabela, key, valueFn, baseRows, renderFn } = colFilterCtx;
  const termo = document.getElementById('colFilterSearch').value.trim();
  const todosValores = uniqueSortedAll(baseRows.map(r=>valueFn(r,key)));
  const marcadosVisiveis = new Set(
    Array.from(document.querySelectorAll('#colFilterList input[type=checkbox]:checked')).map(cb=>cb.value)
  );
  // Se houve busca, os valores fora da busca mantêm o estado anterior
  // (marcados, a menos que já estivessem filtrados fora antes).
  const filtroAnterior = colFiltros[tabela][key];
  const marcadosFinal = new Set(todosValores.filter(v=>{
    const apareceuNaLista = !termo || String(v).toUpperCase().includes(termo.toUpperCase());
    if(apareceuNaLista) return marcadosVisiveis.has(v);
    return !filtroAnterior || filtroAnterior.has(v);
  }));
  if(marcadosFinal.size >= todosValores.length){
    delete colFiltros[tabela][key];
  } else {
    colFiltros[tabela][key] = marcadosFinal;
  }
  fecharColFilterDropdown();
  renderFn();
});
document.addEventListener('click', (ev)=>{
  if(colFilterCtx && !ev.target.closest('#colFilterDropdown') && !ev.target.closest('.col-filter-btn')){
    fecharColFilterDropdown();
  }
});

/* ============================================================
   11. CSV EXPORT
   ============================================================ */
function toCSV(headers, rows){
  const esc2 = v => `"${String(v==null?'':v).replace(/"/g,'""')}"`;
  return [headers.map(esc2).join(';'), ...rows.map(r=>r.map(esc2).join(';'))].join('\r\n');
}
function downloadCSV(filename, csv){
  const blob = new Blob(['﻿'+csv], {type:'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
document.getElementById('btnExportSolic').addEventListener('click', ()=>{
  if(!lastSolicRows.length){ alert('Não há dados para exportar.'); return; }
  const headers = ['Solicitação','Obra','Comprador distribuído','Insumo','Detalhe','Qtd','Unidade','Data solicitação','Data p/ chegada à obra','Situação','Status do prazo','Material crítico','Pedido de compra','Atendida sem pedido (possível estoque)','Atendido pelo estoque (PDF)','Falta (após estoque)','Duplicidade divergente (revisar)'];
  const rows = lastSolicRows.map(r=>[
    r.numSolicitacao, r.obraLabel, r.compradorDistribuidoLabel, r.descricaoInsumo, r.detalhe,
    r.qtdSolicitada, r.unidadeMovimento, fmtDate(r.dSolicitacao), fmtDate(r.dChegada),
    r.situacaoSolicitacao, prazoLabel(r.solicPrazoStatus, r.dChegada),
    r.materialCritico || '',
    r.temPedido ? `Pedido nº ${r.numPedido} já gerado` : 'Sem pedido',
    r.solicAtendidaSemPedido ? 'Sim' : 'Não',
    r.atendEstoque ? fmtQtdEstoque(r.atendEstoque.atendida) : '',
    r.atendEstoque ? fmtQtdEstoque(r.atendEstoque.falta) : '',
    r.duplicidadeDivergente ? 'Sim' : 'Não'
  ]);
  downloadCSV('solicitacoes_pendentes_por_comprador.csv', toCSV(headers, rows));
});
document.getElementById('btnExportPed').addEventListener('click', ()=>{
  if(!lastPedRows.length){ alert('Não há dados para exportar.'); return; }
  const headers = ['Centro de custo','Comprador','Pedido','Insumo','Detalhe','Material crítico','Fornecedor','Qtd pedida','Unidade','Valor unitário (R$)','Valor unitário estimado pela NF','Valor total do pedido (R$)','Data do pedido','Entregue','Saldo','Saldo divergente (qtd-entregue ≠ saldo)','Linhas agrupadas (NF/parcela)','Previsão entrega','Situação pedido','Status de entrega','Status do prazo','Atendimento parcial','Duplicidade divergente (revisar)'];
  const totPorPedido = new Map();
  lastPedRows.forEach(r=>{ const k=String(r.numPedido||''); if(!totPorPedido.has(k)) totPorPedido.set(k, []); totPorPedido.get(k).push(r); });
  const rows = lastPedRows.map(r=>[
    r.obraLabel, r.compradorLabel, r.numPedido, r.descricaoInsumo, r.detalhe||'', r.materialCritico||'',
    r.fornecedor, r.qtdSolicitada, r.unidadeMovimento,
    r.vUnit==null ? '' : r.vUnit.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:4}),
    r.vUnit==null ? '' : (r.vUnitEstimado ? 'Sim' : 'Não'),
    (()=>{ const t = totalPedidoInfo(r.numPedido, totPorPedido.get(String(r.numPedido||'')) || []); return t ? (t.estimado?'≈ ':'') + t.valor.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2}) : ''; })(),
    fmtDate(r.dPedido), r.qtdEntregueNum||0, r.saldoNum||0,
    r.saldoDivergente ? `Sim (esperado ${r.saldoEsperado})` : 'Não',
    r.linhasAgrupadas>1 ? r.linhasAgrupadas : 1,
    fmtDate(r.dPrevisao), r.situacaoPedido,
    r.statusEntregaPed==='entregue' ? 'Entregue' : 'Pendente',
    r.statusEntregaPed==='entregue' ? '—' : prazoLabel(r.pedidoPrazoStatus, r.dPrevisao),
    r.pedidoParcial ? 'Sim' : 'Não',
    r.duplicidadeDivergente ? 'Sim' : 'Não'
  ]);
  downloadCSV('pedidos_entregues_e_pendentes_por_centro_de_custo.csv', toCSV(headers, rows));
});

/* ============================================================
   RESUMO INTERATIVO P/ WHATSAPP — Pedidos por Centro de Custo
   Gera um HTML autossuficiente (sem bibliotecas, sem internet) com os
   pedidos atualmente filtrados. Pensado para celular: cartões em vez de
   tabela larga, grupos com <details> (abrem/fecham mesmo sem JavaScript)
   e, quando o navegador permite JS, filtros por prazo + busca.
   No celular usa o compartilhamento nativo (escolher WhatsApp direto);
   no computador baixa o arquivo para anexar no WhatsApp Web/Desktop.
   ============================================================ */
function gerarResumoPedidosHTML(rows){
  const agora = new Date();
  const hh = String(agora.getHours()).padStart(2,'0')+':'+String(agora.getMinutes()).padStart(2,'0');
  const selTxt = id => { const el=document.getElementById(id); if(!el) return ''; if(el.multiple) return Array.from(el.selectedOptions).filter(o=>o.value!=='').map(o=>o.text).join(', '); if(!el.value) return ''; const o=el.options?el.options[el.selectedIndex]:null; return o?o.text:el.value; };
  const filtros = [
    ['Centro de custo', selTxt('fPedCentro')], ['Comprador', selTxt('fPedComprador')],
    ['Material', selTxt('fPedMaterial')], ['Prazo', selTxt('fPedPrazo')],
    ['Status de entrega', selTxt('fPedStatusEntrega')],
    ['Período', (()=>{ const de=document.getElementById('fPedDataDe').value, ate=document.getElementById('fPedDataAte').value; if(!de&&!ate) return ''; const br=v=>v?v.split('-').reverse().join('/'):'…'; return `${selTxt('fPedDataTipo')} de ${br(de)} até ${br(ate)}`; })()],
    ['Busca', (document.getElementById('fPedSearch')||{}).value||'']
  ].filter(f=>f[1]).map(f=>`${f[0]}: ${f[1]}`);

  const stOf = r => r.statusEntregaPed==='entregue' ? 'entregue' : (r.pedidoPrazoStatus||'sem-data');
  const ORD = {atrasado:0,hoje:1,dentro:2,'sem-data':3,entregue:4};
  const LBL = {atrasado:'Atrasado',hoje:'Hoje',dentro:'No prazo','sem-data':'Sem data',entregue:'Entregue'};

  // agrupa: centro de custo -> pedido -> itens
  const centros = new Map();
  rows.forEach(r=>{
    const c = r.obraLabel || '(sem centro de custo)';
    if(!centros.has(c)) centros.set(c, new Map());
    const peds = centros.get(c);
    const k = String(r.numPedido||'(sem número)');
    if(!peds.has(k)) peds.set(k, []);
    peds.get(k).push(r);
  });

  const cont = {pedidos:0, atrasado:0, hoje:0, dentro:0, 'sem-data':0, entregue:0, itensPend:0};
  let corpo = '';
  const centrosArr = Array.from(centros.entries()).map(([nome,peds])=>{
    const pedArr = Array.from(peds.entries()).map(([num,itens])=>{
      const pend = itens.filter(i=>i.statusEntregaPed!=='entregue');
      const st = pend.length ? pend.map(stOf).sort((a,b)=>ORD[a]-ORD[b])[0] : 'entregue';
      const prevs = pend.map(i=>i.dPrevisao).filter(Boolean).sort((a,b)=>a-b);
      return {num, itens, pend, st, prev: prevs[0]||null};
    }).sort((a,b)=> ORD[a.st]-ORD[b.st] || ((a.prev||Infinity)-(b.prev||Infinity)));
    const pior = pedArr.length ? pedArr[0].st : 'entregue';
    return {nome, pedArr, pior};
  }).sort((a,b)=> ORD[a.pior]-ORD[b.pior] || b.pedArr.length-a.pedArr.length);

  centrosArr.forEach(c=>{
    const nAtr = c.pedArr.filter(p=>p.st==='atrasado').length;
    let pedHtml = '';
    c.pedArr.forEach(p=>{
      cont.pedidos++; cont[p.st]++; cont.itensPend += p.pend.length;
      const f = p.itens[0];
      const prazoTxt = p.st==='entregue' ? 'Entregue' : prazoLabel(p.st, p.prev);
      const busca = [p.num, f.fornecedor, f.compradorLabel, c.nome, ...p.itens.map(i=>(i.descricaoInsumo||'')+' '+(i.detalhe||''))].join(' ').toLowerCase();
      const itensHtml = p.itens.map(i=>{
        const ist = stOf(i);
        return `<li class="it">
          <div class="it-nome">${esc(i.descricaoInsumo)}${i.detalhe?` <span class="fx">— ${esc(i.detalhe)}</span>`:''}</div>
          <div class="it-num">
            <span>Pedido <b>${esc(i.qtdSolicitada)} ${esc(i.unidadeMovimento)}</b></span>
            <span>Entregue <b>${i.qtdEntregueNum||0}</b></span>
            <span>Saldo <b>${i.saldoNum||0}</b></span>
            <span>Previsão <b>${fmtDate(i.dPrevisao)}</b></span>
          </div>
          ${ist!==p.st?`<span class="tag ${ist}">${LBL[ist]}</span>`:''}${i.materialCritico?`<span class="tag crit">${esc(i.materialCritico)}</span>`:''}
        </li>`;
      }).join('');
      pedHtml += `<details class="ped st-${p.st}" data-st="${p.st}" data-busca="${esc(busca)}">
        <summary>
          <span class="dot ${p.st}"></span>
          <span class="ped-main"><b>Pedido ${esc(p.num)}</b><span class="fx">${esc(f.fornecedor)}</span></span>
          <span class="ped-st ${p.st}">${esc(prazoTxt)}</span>
        </summary>
        <div class="ped-body">
          <div class="meta">Comprador: ${esc(f.compradorLabel)} · ${p.pend.length} pendente(s), ${p.itens.length-p.pend.length} entregue(s)${f.situacaoPedido?' · '+esc(f.situacaoPedido):''}</div>
          <ul>${itensHtml}</ul>
        </div>
      </details>`;
    });
    corpo += `<details class="cc" open>
      <summary><span class="cc-nome">${esc(c.nome)}</span><span class="cc-n">${c.pedArr.length} pedido(s)${nAtr?` · <em>${nAtr} atrasado(s)</em>`:''}</span></summary>
      ${pedHtml}
    </details>`;
  });

  const kpi = (k,l)=>`<button type="button" class="kpi ${k}" data-f="${k}"><b>${cont[k]}</b><span>${l}</span></button>`;
  const titulo = `Resumo de pedidos — ${fmtDate(agora)}`;

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
<style>
:root{--bg:#12151A;--c1:#1A1E24;--c2:#20252C;--c3:#262C34;--line:#333A44;--tx:#EDEFF2;--dim:#8D97A3;--faint:#5C6570;--y:#F5C433;--g:#0CA30C;--a:#FAB219;--r:#D03B3B;--b:#4C8DFF}
*{box-sizing:border-box}html,body{margin:0}
body{background:var(--bg);color:var(--tx);font:14px/1.45 -apple-system,"Segoe UI",Roboto,Inter,sans-serif;padding:14px 12px 40px;max-width:760px;margin:0 auto}
h1{font-size:18px;margin:0 0 2px;color:var(--y)}
.sub{color:var(--dim);font-size:12px;margin:0 0 4px}
.filt{color:var(--faint);font-size:11.5px;margin:0 0 12px}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:6px;margin-bottom:10px}
.kpi{background:var(--c2);border:1px solid var(--line);border-radius:8px;padding:8px 4px;text-align:center;color:var(--tx);font:inherit;cursor:pointer}
.kpi b{display:block;font-size:19px;line-height:1.1}.kpi span{font-size:10.5px;color:var(--dim)}
.kpi.atrasado b{color:var(--r)}.kpi.hoje b{color:var(--a)}.kpi.dentro b{color:var(--g)}.kpi.entregue b{color:var(--b)}
.kpi.on{border-color:var(--y);background:var(--c3)}
.busca{width:100%;background:var(--c1);border:1px solid var(--line);color:var(--tx);border-radius:8px;padding:10px 12px;font:inherit;margin-bottom:12px}
details.cc{margin-bottom:12px}
details.cc>summary{list-style:none;cursor:pointer;display:flex;justify-content:space-between;gap:8px;align-items:baseline;padding:8px 2px;border-bottom:1px solid var(--line);margin-bottom:8px}
details.cc>summary::-webkit-details-marker,details.ped>summary::-webkit-details-marker{display:none}
.cc-nome{font-weight:700}.cc-n{color:var(--dim);font-size:12px;white-space:nowrap}.cc-n em{color:var(--r);font-style:normal}
details.ped{background:var(--c1);border:1px solid var(--line);border-left:3px solid var(--faint);border-radius:8px;margin-bottom:6px}
details.ped.st-atrasado{border-left-color:var(--r)}details.ped.st-hoje{border-left-color:var(--a)}details.ped.st-dentro{border-left-color:var(--g)}details.ped.st-entregue{border-left-color:var(--b)}
details.ped>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;padding:10px 12px}
.dot{width:9px;height:9px;border-radius:50%;flex:none;background:var(--faint)}
.dot.atrasado{background:var(--r)}.dot.hoje{background:var(--a)}.dot.dentro{background:var(--g)}.dot.entregue{background:var(--b)}
.ped-main{flex:1;min-width:0;display:flex;flex-direction:column}
.ped-main .fx{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fx{color:var(--dim);font-size:12px}
.ped-st{font-size:11.5px;font-weight:600;text-align:right;flex:none;max-width:40%}
.ped-st.atrasado{color:var(--r)}.ped-st.hoje{color:var(--a)}.ped-st.dentro{color:var(--g)}.ped-st.entregue{color:var(--b)}.ped-st.sem-data{color:var(--dim)}
.ped-body{padding:0 12px 10px;border-top:1px solid var(--line)}
.meta{color:var(--dim);font-size:12px;padding:8px 0 4px}
ul{list-style:none;margin:0;padding:0}
.it{padding:8px 0;border-top:1px dashed var(--line)}.it:first-child{border-top:0}
.it-nome{font-weight:600;font-size:13px}
.it-num{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:var(--dim);margin-top:3px}.it-num b{color:var(--tx);font-weight:600}
.tag{display:inline-block;font-size:10.5px;border-radius:4px;padding:1px 6px;margin:4px 4px 0 0;background:var(--c3);color:var(--dim)}
.tag.atrasado{color:var(--r)}.tag.hoje{color:var(--a)}.tag.dentro{color:var(--g)}.tag.entregue{color:var(--b)}.tag.crit{color:var(--y)}
.vazio{color:var(--dim);text-align:center;padding:24px 0;display:none}
.rod{color:var(--faint);font-size:11px;text-align:center;margin-top:18px}
.oculto{display:none!important}
@media (max-width:420px){.kpis{gap:4px}.kpi{padding:7px 2px}.kpi b{font-size:17px}.kpi span{font-size:9.5px}}
</style></head><body>
<h1>${esc(titulo)}</h1>
<p class="sub">RAF Engenharia · Painel de Suprimentos · gerado às ${hh}</p>
<p class="filt">${filtros.length?'Filtros: '+esc(filtros.join(' · ')):'Sem filtros aplicados'} · ${cont.pedidos} pedido(s), ${cont.itensPend} item(ns) pendente(s)</p>
<div class="kpis">${kpi('atrasado','Atrasados')}${kpi('hoje','Hoje')}${kpi('dentro','No prazo')}${kpi('sem-data','Sem data')}${kpi('entregue','Entregues')}</div>
<input class="busca oculto" id="q" type="search" placeholder="Buscar pedido, insumo, fornecedor…">
<main id="lista">${corpo}</main>
<p class="vazio" id="vazio">Nenhum pedido com esse filtro.</p>
<p class="rod">Toque em um pedido para ver os itens. Dados do Sienge na data de geração.</p>
<script>
(function(){
  var q=document.getElementById('q');q.classList.remove('oculto');
  var fAtivo='';
  function aplicar(){
    var t=q.value.trim().toLowerCase(),vis=0;
    document.querySelectorAll('details.ped').forEach(function(d){
      var ok=(!fAtivo||d.getAttribute('data-st')===fAtivo)&&(!t||d.getAttribute('data-busca').indexOf(t)>-1);
      d.classList.toggle('oculto',!ok);if(ok)vis++;
      if(t&&ok)d.open=true;
    });
    document.querySelectorAll('details.cc').forEach(function(c){
      c.classList.toggle('oculto',!c.querySelector('details.ped:not(.oculto)'));
    });
    document.getElementById('vazio').style.display=vis?'none':'block';
  }
  document.querySelectorAll('.kpi').forEach(function(b){
    b.addEventListener('click',function(){
      fAtivo=fAtivo===b.getAttribute('data-f')?'':b.getAttribute('data-f');
      document.querySelectorAll('.kpi').forEach(function(x){x.classList.toggle('on',x.getAttribute('data-f')===fAtivo);});
      aplicar();
    });
  });
  q.addEventListener('input',aplicar);
})();
<\/script>
</body></html>`;
}

document.getElementById('btnWhatsPed').addEventListener('click', async ()=>{
  if(!lastPedRows.length){ alert('Não há pedidos na lista atual para gerar o resumo.'); return; }
  const html = gerarResumoPedidosHTML(lastPedRows);
  const d = new Date();
  const nome = `resumo_pedidos_${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.html`;
  const blob = new Blob([html], {type:'text/html'});

  // Celular: compartilhamento nativo (abre a lista de apps → WhatsApp)
  try{
    const file = new File([blob], nome, {type:'text/html'});
    if(navigator.canShare && navigator.canShare({files:[file]})){
      await navigator.share({files:[file], title:'Resumo de pedidos', text:'Resumo de pedidos — abra o arquivo no navegador'});
      return;
    }
  }catch(e){
    if(e && e.name==='AbortError') return;   // usuário cancelou
    /* segue para o download */
  }
  // Computador: baixa o arquivo para anexar no WhatsApp Web/Desktop
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 4000);
});
document.getElementById('btnExportNf').addEventListener('click', ()=>{
  if(!lastNfGroups.length){ alert('Não há dados para exportar.'); return; }
  const headers = ['Pedido','Dias sem NF','Data pedido','Centro de custo','Fornecedor','Comprador','Situação pedido','Status de entrega','Itens'];
  const rows = lastNfGroups.map(g=>[
    g.key, g.dias, fmtDate(g.dPedido), g.obraLabel, g.fornecedor, g.compradorLabel,
    g.situacaoPedido, g.statusEntregaPed==='entregue' ? 'Entregue' : 'Pendente', g.totalItens
  ]);
  downloadCSV('pedidos_sem_nota_fiscal.csv', toCSV(headers, rows));
});
document.getElementById('btnExpandSolic').addEventListener('click', ()=>setAllGroups('tbodySolic', false));
document.getElementById('btnCollapseSolic').addEventListener('click', ()=>setAllGroups('tbodySolic', true));
document.getElementById('btnExpandPed').addEventListener('click', ()=>setAllGroups('tbodyPed', false));
document.getElementById('btnCollapsePed').addEventListener('click', ()=>setAllGroups('tbodyPed', true));

/* ============================================================
   OCULTAR COLUNAS (Solicitações, Pedidos por CC, Pedidos sem NF)
   A ocultação é feita por CSS (nth-child) gerado dinamicamente, então
   sobrevive a qualquer re-render do tbody sem precisar mexer nas funções
   de render. Linhas de grupo (td com colspan) nunca são afetadas.
   A escolha fica salva no navegador (localStorage), por tabela.
   A exportação CSV continua trazendo todas as colunas.
   ============================================================ */
(function(){
  const TABLES = ['tableSolic','tablePed','tableNf'];
  const KEY = id => 'painel_colunas_ocultas_' + id;
  const lsGet = k => { try{ return localStorage.getItem(k); }catch(e){ return null; } };
  const lsSet = (k,v) => { try{ localStorage.setItem(k,v); }catch(e){ /* sem storage: vale só nesta sessão */ } };

  const hidden = {};           // tableId -> Set de índices (1-based)
  const styleEl = document.createElement('style');
  styleEl.id = 'colVisStyles';
  document.head.appendChild(styleEl);

  function headers(tableId){
    const t = document.getElementById(tableId);
    return t ? Array.from(t.querySelectorAll('thead tr:first-child > th')) : [];
  }
  function label(th){
    const c = th.cloneNode(true);
    c.querySelectorAll('.sort-arrow,.col-filter-btn').forEach(e=>e.remove());
    return c.textContent.trim() || '(sem título)';
  }

  function load(){
    TABLES.forEach(id=>{
      let arr = [];
      try{ arr = JSON.parse(lsGet(KEY(id)) || '[]'); }catch(e){ arr = []; }
      // A coluna "Valor unit." entrou na 8ª posição de tablePed: as colunas
      // ocultas salvas antes dela andam uma casa (migração feita uma vez só).
      if(id==='tablePed' && Array.isArray(arr) && !lsGet(KEY(id)+'_v2')){
        arr = arr.map(n=>n>=8 ? n+1 : n);
        lsSet(KEY(id), JSON.stringify(arr));
        lsSet(KEY(id)+'_v2', '1');
      }
      const total = headers(id).length;
      const set = new Set(arr.filter(n=>Number.isInteger(n) && n>=1 && n<=total));
      if(total && set.size >= total) set.clear();   // nunca deixa a tabela sem colunas
      hidden[id] = set;
    });
  }

  function applyStyles(){
    let css = '';
    TABLES.forEach(id=>{
      (hidden[id]||new Set()).forEach(n=>{
        css += `#${id} > thead > tr > th:nth-child(${n}),`+
               `#${id} > tbody > tr > td:not([colspan]):nth-child(${n}){display:none;}\n`;
      });
    });
    styleEl.textContent = css;
    document.querySelectorAll('.col-vis-btn').forEach(b=>{
      const n = (hidden[b.dataset.table]||new Set()).size;
      b.classList.toggle('col-vis-active', n>0);
      b.textContent = n ? `▦ Colunas (${n} oculta${n>1?'s':''})` : '▦ Colunas';
    });
  }

  function save(id){ lsSet(KEY(id), JSON.stringify(Array.from(hidden[id]))); }

  const dd = document.getElementById('colVisDropdown');
  const list = document.getElementById('colVisList');
  let currentTable = null;

  function renderList(){
    const ths = headers(currentTable);
    const set = hidden[currentTable];
    const visiveis = ths.length - set.size;
    list.innerHTML = '';
    ths.forEach((th,i)=>{
      const n = i+1;
      const isVisible = !set.has(n);
      const locked = isVisible && visiveis<=1;   // última coluna visível não pode sair
      const row = document.createElement('label');
      row.className = 'col-vis-item' + (locked?' locked':'');
      if(locked) row.title = 'Pelo menos uma coluna precisa ficar visível';
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = isVisible; cb.disabled = locked;
      cb.addEventListener('change', ()=>{
        if(cb.checked) set.delete(n); else set.add(n);
        save(currentTable); applyStyles(); renderList();
      });
      const span = document.createElement('span');
      span.textContent = label(th);
      row.appendChild(cb); row.appendChild(span);
      list.appendChild(row);
    });
  }

  function openFor(btn){
    currentTable = btn.dataset.table;
    renderList();
    dd.classList.add('open');
    const r = btn.getBoundingClientRect();
    const w = dd.offsetWidth, h = dd.offsetHeight;
    let left = Math.min(r.left, window.innerWidth - w - 8);
    let top = r.bottom + 6;
    if(top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
    dd.style.left = Math.max(8,left) + 'px';
    dd.style.top = top + 'px';
  }
  function close(){ dd.classList.remove('open'); currentTable = null; }

  document.querySelectorAll('.col-vis-btn').forEach(btn=>{
    btn.addEventListener('click', e=>{
      e.stopPropagation();
      if(dd.classList.contains('open') && currentTable===btn.dataset.table){ close(); return; }
      openFor(btn);
    });
  });
  document.getElementById('colVisShowAll').addEventListener('click', ()=>{
    if(!currentTable) return;
    hidden[currentTable].clear(); save(currentTable); applyStyles(); renderList();
  });
  document.getElementById('colVisClose').addEventListener('click', close);
  dd.addEventListener('click', e=>e.stopPropagation());
  document.addEventListener('click', ()=>{ if(dd.classList.contains('open')) close(); });
  document.addEventListener('keydown', e=>{ if(e.key==='Escape' && dd.classList.contains('open')) close(); });
  window.addEventListener('resize', close);
  window.addEventListener('scroll', e=>{ if(dd.classList.contains('open') && !dd.contains(e.target)) close(); }, true);

  load();
  applyStyles();
})();

/* ============================================================
   12. INIT
   ============================================================ */
document.getElementById('footToday').textContent = 'Referência de datas: hoje = ' + fmtDate(new Date());
renderAll();
// O relatório (a parte mais pesada) começa a baixar junto com as demais
// tabelas; só é aplicado depois que elas chegam.
function carregarDadosPainel(){
  window.criticosRulesPromise = window.loadCriticosRules();
  const relatorioPromise = fetchLatestRelatorio();
  relatorioPromise.catch(()=>{});   // o erro é tratado em autoLoadBaseDados
  return Promise.all([window.criticosRulesPromise, loadEntregasOutroCentro(), loadAtendimentoEstoque()])
    .then(()=>autoLoadBaseDados(relatorioPromise));
}
carregarDadosPainel();
// Quem entra com a página já aberta: a leitura feita antes do login voltou
// vazia, então tudo é lido de novo (chamada por refreshAuthUI, em login.js).
window.recarregarDadosAposLogin = async function(){
  await Promise.all([
    carregarDadosPainel(),
    window.criticosRulesPromise.then(()=>window.recarregarCotacoesAposLogin && window.recarregarCotacoesAposLogin()),
  ]);
};
