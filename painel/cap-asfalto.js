(function () {
/* ============ FORMATTERS ============ */
const fmtT = n => (Number(n)||0).toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' t';
const fmtNum = n => (Number(n)||0).toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
const fmtR = n => (Number(n)||0).toLocaleString('pt-BR', {style:'currency', currency:'BRL'});
const fmtDate = iso => { if(!iso) return '—'; const [y,m,d]=iso.split('-'); return `${d}/${m}/${y}`; };
const todayIso = () => new Date().toISOString().slice(0,10);

/* ============ PERSISTÊNCIA (Supabase) ============
   As três tabelas (cap_pedidos, cap_entregas, cap_devolucoes) seguem o mesmo
   padrão de creditos_obra/creditos_vinculos deste painel: leitura liberada
   para qualquer usuário logado, escrita (insert/update/delete) restrita a
   admin ou supervisor via private.is_gestor_credito. Os dados ficam
   compartilhados entre todos que acessam o Painel de Suprimentos — não é
   mais um cache local por sessão de navegador. */
let state = { pedidos: [], entregas: [], devolucoes: [] };

function capPedidoFromDb(row) {
  return {
    id: row.id,
    numero: row.numero,
    fornecedor: row.fornecedor || '',
    qtdContratada: Number(row.qtd_contratada) || 0,
    precoTon: Number(row.preco_ton) || 0,
    // Forma de controle: true = quantidade e valor (padrão, pedidos antigos);
    // false = apenas quantidade (sem R$ no saldo, entregas e devoluções).
    controleValor: row.controle_valor !== false,
    dataRecebimento: row.data_recebimento,
    anexoNome: row.anexo_nome || null,
    // Devolução do saldo pelo fornecedor (abate qtd. e valor e zera o saldo do pedido)
    saldoDev: row.saldo_dev_qtd != null ? {
      qtd: Number(row.saldo_dev_qtd) || 0,
      valor: Number(row.saldo_dev_valor) || 0,
      data: row.saldo_dev_data || null,
      obs: row.saldo_dev_obs || ''
    } : null
  };
}
function capEntregaFromDb(row) {
  return {
    id: row.id,
    data: row.data,
    nf: row.nf || '',
    pedidoId: row.pedido_id,
    qtd: Number(row.qtd) || 0,
    valor: Number(row.valor) || 0,
    local: row.local || '',
    dataEntrega: row.data_entrega,
    anexoNome: row.anexo_nome || null
  };
}
function capDevolucaoFromDb(row) {
  return {
    id: row.id,
    data: row.data,
    nf: row.nf || '',
    pedidoId: row.pedido_id,
    entregaId: row.entrega_id,
    qtd: Number(row.qtd) || 0,
    valor: Number(row.valor) || 0,
    local: row.local || '',
    dataDevolucao: row.data_devolucao,
    motivo: row.motivo || '',
    anexoNome: row.anexo_nome || null
  };
}

async function loadCapPedidos() {
  try {
    const { data, error } = await window.SB.from('cap_pedidos').select('*').order('criado_em', { ascending: true });
    if (error) throw error;
    state.pedidos = (data || []).map(capPedidoFromDb);
  } catch (e) {
    console.error('Falha ao carregar pedidos de compra do CAP:', e);
    state.pedidos = [];
  }
}
async function loadCapEntregas() {
  try {
    const { data, error } = await window.SB.from('cap_entregas').select('*').order('data', { ascending: true });
    if (error) throw error;
    state.entregas = (data || []).map(capEntregaFromDb);
  } catch (e) {
    console.error('Falha ao carregar entregas do CAP:', e);
    state.entregas = [];
  }
}
async function loadCapDevolucoes() {
  try {
    const { data, error } = await window.SB.from('cap_devolucoes').select('*').order('data', { ascending: true });
    if (error) throw error;
    state.devolucoes = (data || []).map(capDevolucaoFromDb);
  } catch (e) {
    console.error('Falha ao carregar devoluções do CAP:', e);
    state.devolucoes = [];
  }
}
async function reloadCapData() {
  await loadCapPedidos();
  await loadCapEntregas();
  await loadCapDevolucoes();
}

// Traduz os erros mais comuns do banco ao salvar pedido de CAP e sempre
// anexa o detalhe técnico, para não esconder a causa real atrás de
// "verifique se está logado".
function mensagemErroCapPedido(e, prefixo) {
  const msg = String((e && (e.message || e.details)) || e || '');
  if (/preco_ton_check/.test(msg)) return prefixo + '\n\nO banco ainda exige preço por tonelada maior que zero, então pedidos "Apenas quantidade" não podem ser salvos. Rode o script cap_preco_ton_check.sql no Supabase.';
  if (/controle_valor/.test(msg)) return prefixo + '\n\nA coluna controle_valor ainda não existe em cap_pedidos. Rode o script cap_controle_valor.sql no Supabase.';
  if (/row-level security|permission denied/i.test(msg)) return prefixo + '\n\nSeu usuário não tem permissão para esta ação (é preciso ser administrador ou supervisor).';
  return prefixo + (msg ? '\n\nDetalhe: ' + msg : '');
}
async function insertCapPedido(p) {
  try {
    const { error } = await window.SB.from('cap_pedidos').insert({
      numero: p.numero, fornecedor: p.fornecedor || null, qtd_contratada: p.qtdContratada,
      preco_ton: p.precoTon, controle_valor: p.controleValor !== false, data_recebimento: p.dataRecebimento || null, anexo_nome: p.anexoNome || null
    });
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao cadastrar pedido:', e);
    alert(mensagemErroCapPedido(e, 'Não foi possível salvar o pedido.'));
    return false;
  }
}
async function updateCapPedido(id, p) {
  try {
    const { error } = await window.SB.from('cap_pedidos').update({
      numero: p.numero, fornecedor: p.fornecedor || null, qtd_contratada: p.qtdContratada,
      preco_ton: p.precoTon, controle_valor: p.controleValor !== false, data_recebimento: p.dataRecebimento || null, anexo_nome: p.anexoNome || null
    }).eq('id', id);
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao atualizar pedido:', e);
    alert(mensagemErroCapPedido(e, 'Não foi possível salvar as alterações.'));
    return false;
  }
}
// Grava (ou remove, com sd = null) a devolução do saldo pelo fornecedor
async function updateCapPedidoSaldoDev(id, sd) {
  try {
    const { error } = await window.SB.from('cap_pedidos').update({
      saldo_dev_qtd: sd ? sd.qtd : null, saldo_dev_valor: sd ? sd.valor : null,
      saldo_dev_data: sd ? (sd.data || null) : null, saldo_dev_obs: sd ? (sd.obs || null) : null
    }).eq('id', id);
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao gravar devolução de saldo:', e);
    const msg = String((e && (e.message || e.details)) || e || '');
    alert(/saldo_dev/.test(msg)
      ? 'Não foi possível salvar.\n\nAs colunas de devolução de saldo ainda não existem em cap_pedidos. Rode o script cap_saldo_devolvido.sql no Supabase.'
      : mensagemErroCapPedido(e, 'Não foi possível salvar a devolução de saldo.'));
    return false;
  }
}
async function deleteCapPedidoDb(id) {
  try {
    const { error } = await window.SB.from('cap_pedidos').delete().eq('id', id);
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao excluir pedido:', e);
    alert('Não foi possível excluir. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}

async function insertCapEntrega(en) {
  try {
    const { error } = await window.SB.from('cap_entregas').insert({
      data: en.data, nf: en.nf || null, pedido_id: en.pedidoId || null, qtd: en.qtd, valor: en.valor || 0,
      local: en.local || null, data_entrega: en.dataEntrega || null, anexo_nome: en.anexoNome || null
    });
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao cadastrar entrega:', e);
    alert('Não foi possível salvar a entrega. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function updateCapEntrega(id, en) {
  try {
    const { error } = await window.SB.from('cap_entregas').update({
      data: en.data, nf: en.nf || null, pedido_id: en.pedidoId || null, qtd: en.qtd, valor: en.valor || 0,
      local: en.local || null, data_entrega: en.dataEntrega || null, anexo_nome: en.anexoNome || null
    }).eq('id', id);
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao atualizar entrega:', e);
    alert('Não foi possível salvar as alterações. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function deleteCapEntregaDb(id) {
  try {
    const { error } = await window.SB.from('cap_entregas').delete().eq('id', id);
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao excluir entrega:', e);
    alert('Não foi possível excluir. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}

async function insertCapDevolucao(d) {
  try {
    const { error } = await window.SB.from('cap_devolucoes').insert({
      data: d.data, nf: d.nf || null, pedido_id: d.pedidoId || null, entrega_id: d.entregaId || null,
      qtd: d.qtd, valor: d.valor || 0, local: d.local || null, data_devolucao: d.dataDevolucao || null,
      motivo: d.motivo || null, anexo_nome: d.anexoNome || null
    });
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao cadastrar devolução:', e);
    alert('Não foi possível salvar a devolução. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function updateCapDevolucao(id, d) {
  try {
    const { error } = await window.SB.from('cap_devolucoes').update({
      data: d.data, nf: d.nf || null, pedido_id: d.pedidoId || null, entrega_id: d.entregaId || null,
      qtd: d.qtd, valor: d.valor || 0, local: d.local || null, data_devolucao: d.dataDevolucao || null,
      motivo: d.motivo || null, anexo_nome: d.anexoNome || null
    }).eq('id', id);
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao atualizar devolução:', e);
    alert('Não foi possível salvar as alterações. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function deleteCapDevolucaoDb(id) {
  try {
    const { error } = await window.SB.from('cap_devolucoes').delete().eq('id', id);
    if (error) throw error;
    return true;
  } catch (e) {
    console.error('Falha ao excluir devolução:', e);
    alert('Não foi possível excluir. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}

/* ============ DERIVED CALCS ============ */
function pedidoById(id) { return state.pedidos.find(p => String(p.id) === String(id)); }

function entregasDoPedido(pedidoId) {
  return state.entregas.filter(e => String(e.pedidoId) === String(pedidoId));
}

function devolucoesDoPedido(pedidoId) {
  return (state.devolucoes||[]).filter(d => String(d.pedidoId) === String(pedidoId));
}

function devolvidoQtdDaEntrega(entregaId, ignorarDevolucaoId) {
  return (state.devolucoes||[])
    .filter(d => String(d.entregaId) === String(entregaId) && String(d.id) !== String(ignorarDevolucaoId))
    .reduce((s,d) => s + Number(d.qtd||0), 0);
}

// Pedidos "apenas quantidade" não entram em nenhum valor em R$: preço,
// entregas e devoluções vinculadas a eles contam como R$ 0.
function soQuantidade(p) { return !!p && p.controleValor === false; }
function precoEfetivo(p) { return soQuantidade(p) ? 0 : Number(p && p.precoTon || 0); }
function valorEfetivo(mov) { return soQuantidade(pedidoById(mov.pedidoId)) ? 0 : Number(mov.valor || 0); }
function fmtRPedido(p, v) { return soQuantidade(p) ? '<span class="hint">—</span>' : fmtR(v); }

function pedidoStats(p) {
  const ents = entregasDoPedido(p.id);
  const devs = devolucoesDoPedido(p.id);
  const entregueQtdBruto = ents.reduce((s,e) => s + Number(e.qtd||0), 0);
  const entregueValorBruto = ents.reduce((s,e) => s + valorEfetivo(e), 0);
  const devolvidoQtd = devs.reduce((s,d) => s + Number(d.qtd||0), 0);
  const devolvidoValor = devs.reduce((s,d) => s + valorEfetivo(d), 0);
  const entregueQtd = entregueQtdBruto - devolvidoQtd;
  const entregueValor = entregueValorBruto - devolvidoValor;
  const valorTotal = p.qtdContratada * precoEfetivo(p);
  // Saldo devolvido pelo fornecedor: sai do contratado (qtd. e valor), sem passar pelo estoque
  const saldoDevQtd = p.saldoDev ? Number(p.saldoDev.qtd || 0) : 0;
  const saldoDevValor = p.saldoDev && !soQuantidade(p) ? Number(p.saldoDev.valor || 0) : 0;
  const qtdEfetiva = p.qtdContratada - saldoDevQtd;
  const saldoQtd = qtdEfetiva - entregueQtd;
  const saldoValor = valorTotal - saldoDevValor - entregueValor;
  const pct = qtdEfetiva > 0 ? Math.min(100, (entregueQtd / qtdEfetiva) * 100) : 0;
  const concluido = saldoQtd <= 0.005;
  return { entregueQtdBruto, entregueValorBruto, devolvidoQtd, devolvidoValor, entregueQtd, entregueValor, valorTotal, saldoQtd, saldoValor, pct, soQtd: soQuantidade(p), saldoDevQtd, saldoDevValor, qtdEfetiva, concluido };
}
function pedidoQtdEfetiva(p) { return p.qtdContratada - (p.saldoDev ? Number(p.saldoDev.qtd || 0) : 0); }

function estoqueLedger() {
  // Combine receipts (pedidos with dataRecebimento) and deliveries into one chronological ledger.
  // Pedidos without a dataRecebimento are treated as already in stock (opening balance).
  const opening = state.pedidos
    .filter(p => !p.dataRecebimento)
    .reduce((s,p) => s + pedidoQtdEfetiva(p), 0);

  const events = [];
  state.pedidos.filter(p => p.dataRecebimento).forEach(p => {
    events.push({ data: p.dataRecebimento, tipo: 'Recebimento', desc: `Recebimento Pedido ${p.numero}`, mov: pedidoQtdEfetiva(p), order: 0 });
  });
  state.entregas.forEach(e => {
    const p = pedidoById(e.pedidoId);
    events.push({ data: e.data, tipo: 'Entrega', desc: `NF ${e.nf} · ${e.local}${p ? ' · Pedido '+p.numero : ''}`, mov: -Number(e.qtd||0), order: 1 });
  });
  (state.devolucoes||[]).forEach(d => {
    const p = pedidoById(d.pedidoId);
    const entOrig = d.entregaId ? state.entregas.find(e => String(e.id) === String(d.entregaId)) : null;
    events.push({
      data: d.data, tipo: 'Devolução',
      desc: `Devolução NF ${d.nf || '—'}${entOrig ? ' · estorno da NF '+entOrig.nf : ''} · ${d.local || 'sem local'}${p ? ' · Pedido '+p.numero : ''}`,
      mov: Number(d.qtd||0), order: 2
    });
  });
  events.sort((a,b) => {
    if (a.data === b.data) return a.order - b.order;
    return (a.data || '') < (b.data || '') ? -1 : 1;
  });

  let saldo = opening;
  let saldoValor = state.pedidos.filter(p=>!p.dataRecebimento).reduce((s,p)=>s+pedidoQtdEfetiva(p)*precoEfetivo(p),0);
  // approximate R$ value per ton using weighted avg price of stock currently "in": simplistic FIFO not tracked, so
  // we show R$ saldo per event using the price of the pedido tied to that movement.
  const rows = [];
  if (opening > 0) {
    rows.push({ data: null, tipo: 'Saldo inicial', desc: 'Estoque já disponível antes do período', mov: opening, saldo, saldoValor });
  }
  events.forEach(ev => {
    saldo += ev.mov;
    // find price context: if entrega, subtract at that pedido's price; if recebimento, add at pedido's price
    let priceMov = 0;
    if (ev.tipo === 'Recebimento') {
      const p = state.pedidos.find(pp => ev.desc.includes(pp.numero) && pp.dataRecebimento === ev.data);
      priceMov = p ? ev.mov * precoEfetivo(p) : 0;
    } else if (ev.tipo === 'Devolução') {
      const match = (state.devolucoes||[]).find(d => ev.desc.startsWith('Devolução NF ' + (d.nf || '—')));
      const p = match ? pedidoById(match.pedidoId) : null;
      priceMov = soQuantidade(p) ? 0 : (match && match.valor) ? Number(match.valor) : (p ? ev.mov * p.precoTon : ev.mov * 6200);
    } else {
      const match = state.entregas.find(e => ev.desc.startsWith('NF ' + e.nf));
      const p = match ? pedidoById(match.pedidoId) : null;
      priceMov = soQuantidade(p) ? 0 : (p ? ev.mov * p.precoTon : ev.mov * 6200);
    }
    saldoValor += priceMov;
    rows.push({ data: ev.data, tipo: ev.tipo, desc: ev.desc, mov: ev.mov, saldo, saldoValor });
  });
  return rows;
}

function resumoPorObra() {
  const map = new Map();
  state.entregas.forEach(e => {
    const key = e.local || '(sem local)';
    if (!map.has(key)) map.set(key, { local: key, qtd: 0, valor: 0, count: 0, devolvidoQtd: 0, devolvidoValor: 0 });
    const o = map.get(key);
    o.qtd += Number(e.qtd||0);
    o.valor += valorEfetivo(e);
    o.count += 1;
  });
  (state.devolucoes||[]).forEach(d => {
    const key = d.local || '(sem local)';
    if (!map.has(key)) map.set(key, { local: key, qtd: 0, valor: 0, count: 0, devolvidoQtd: 0, devolvidoValor: 0 });
    const o = map.get(key);
    o.devolvidoQtd += Number(d.qtd||0);
    o.devolvidoValor += valorEfetivo(d);
    o.qtd -= Number(d.qtd||0);
    o.valor -= valorEfetivo(d);
  });
  return Array.from(map.values()).sort((a,b) => b.qtd - a.qtd);
}

/* ============ RECORTE POR FORNECEDOR ============
   Executa fn com "state" reduzido aos pedidos do fornecedor escolhido (e às
   entregas/devoluções desses pedidos). Assim o Dashboard e o relatório
   reaproveitam exatamente os mesmos cálculos da visão geral. */
function comFornecedor(fornecedor, fn) {
  return comRecorte({ fornecedor }, fn);
}
// Recorte geral: fornecedor, um pedido específico e/ou só pedidos com saldo em aberto
function comRecorte(f, fn) {
  f = f || {};
  if (!f.fornecedor && !f.pedidoId && !f.soAbertos) return fn();
  const original = state;
  const ids = new Set(original.pedidos
    .filter(p => !f.fornecedor || fornNome(p) === f.fornecedor)
    .filter(p => !f.pedidoId || String(p.id) === String(f.pedidoId))
    .filter(p => !f.soAbertos || !pedidoStats(p).concluido)
    .map(p => String(p.id)));
  state = {
    ...original,
    pedidos: original.pedidos.filter(p => ids.has(String(p.id))),
    entregas: original.entregas.filter(e => ids.has(String(e.pedidoId))),
    devolucoes: (original.devolucoes||[]).filter(d => ids.has(String(d.pedidoId)))
  };
  try { return fn(); } finally { state = original; }
}
function listaFornecedoresCap() {
  return Array.from(new Set(state.pedidos.map(fornNome))).sort((a,b) => a.localeCompare(b, 'pt-BR'));
}
// Caixa "Exibir pedidos concluídos" (Dashboard e Pedidos de Compra, sincronizadas)
function exibirConcluidos() {
  const cb = document.querySelector('.capExibirConcluidos');
  return !!(cb && cb.checked);
}
function fillPedidoSelect(sel, fornecedor) {
  const cur = sel.value;
  const peds = state.pedidos
    .filter(p => !fornecedor || fornNome(p) === fornecedor)
    .slice().sort((a,b) => String(a.numero).localeCompare(String(b.numero), 'pt-BR', { numeric:true }));
  sel.innerHTML = '<option value="">Todos os pedidos</option>' + peds.map(p => {
    const st = pedidoStats(p);
    return `<option value="${p.id}">${escapeHtml(p.numero)} · ${escapeHtml(fornNome(p))}${st.concluido ? ' (concluído)' : ''}</option>`;
  }).join('');
  sel.value = peds.some(p => String(p.id) === cur) ? cur : '';
}
function fillFornecedorSelect(sel) {
  const cur = sel.value;
  const forns = listaFornecedoresCap();
  sel.innerHTML = '<option value="">Todos os fornecedores</option>' + forns.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  sel.value = forns.includes(cur) ? cur : '';
}

/* ============ RENDER: DASHBOARD ============ */
function renderDashboard() {
  const sel = document.getElementById('dashFiltroFornecedor');
  fillFornecedorSelect(sel);
  const selP = document.getElementById('dashFiltroPedido');
  fillPedidoSelect(selP, sel.value);
  comRecorte({ fornecedor: sel.value, pedidoId: selP.value, soAbertos: !selP.value && !exibirConcluidos() }, () => renderDashboardConteudo(sel.value, selP.value));
}
function renderDashboardConteudo(fornecedorFiltro, pedidoFiltro) {
  const totalContratado = state.pedidos.reduce((s,p) => s + p.qtdContratada, 0);
  const totalEntregue = state.entregas.reduce((s,e) => s + Number(e.qtd||0), 0);
  const totalDevolvido = (state.devolucoes||[]).reduce((s,d) => s + Number(d.qtd||0), 0);
  const totalSaldoQtd = state.pedidos.reduce((s,p) => s + pedidoStats(p).saldoQtd, 0);
  const totalSaldoValor = state.pedidos.reduce((s,p) => s + pedidoStats(p).saldoValor, 0);
  const ledger = estoqueLedger();
  const estoqueAtual = ledger.length ? ledger[ledger.length-1].saldo : 0;

  const kpis = [
    { cls: 'c-total', label: 'Qtd. contratada', value: fmtT(totalContratado), sub: state.pedidos.length + ' pedido(s)' },
    { cls: 'c-crit', label: 'Entregue (líquido)', value: fmtT(totalEntregue - totalDevolvido), sub: fmtT(totalEntregue) + ' brutas · ' + state.entregas.length + ' entrega(s)' },
    { cls: 'c-ped', label: 'Devolvido', value: fmtT(totalDevolvido), sub: (state.devolucoes||[]).length + ' devolução(ões)/estorno(s)' },
    { cls: 'c-solic', label: 'Saldo a entregar', value: fmtT(totalSaldoQtd), sub: fmtR(totalSaldoValor) + (state.pedidos.some(soQuantidade) ? ' · R$ só de pedidos com valor' : '') },
    { cls: '', label: 'Estoque físico atual', value: fmtT(estoqueAtual), sub: pedidoFiltro ? 'saldo em tanque deste pedido' : fornecedorFiltro ? 'saldo em tanque deste fornecedor' : 'saldo combinado em tanque' },
  ];
  document.getElementById('dashKpis').innerHTML = kpis.map(k => `
    <div class="kpi-card ${k.cls}">
      <p class="kpi-label">${k.label}</p>
      <div class="kpi-value tabular">${k.value}</div>
      <p class="kpi-foot">${k.sub}</p>
    </div>`).join('');

  const voltar = document.getElementById('dashPoVoltar');
  if (voltar) voltar.hidden = !pedidoFiltro;
  document.getElementById('dashPoGrid').innerHTML = state.pedidos.map(p => renderPoCard(p, !pedidoFiltro)).join('') ||
    `<div class="hint">${fornecedorFiltro || pedidoFiltro ? 'Nenhum pedido para este filtro.' : 'Nenhum pedido cadastrado.'}</div>`;

  renderBarChart('dashObraChart', resumoPorObra().map(o => ({ label: o.local, value: o.qtd })));
}

function renderPoCard(p, clicavel) {
  const s = pedidoStats(p);
  const low = s.pct >= 85;
  const contr = p.qtdContratada;
  const pctDe = q => contr > 0 ? (q / contr * 100) : 0;
  const pctTxt = q => pctDe(q).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
  const pe = Math.max(0, Math.min(100, s.pct));
  const pd = Math.max(0, Math.min(100 - pe, pctDe(s.devolvidoQtd)));
  const saldoCls = s.saldoQtd <= 0.005 ? 'zero' : (low ? 'low' : 'pos');
  return `
  <div class="po-card${clicavel ? ' clicavel' : ''}" data-pedido="${escapeHtml(String(p.id))}"${clicavel ? ' title="Clique para ver só este pedido"' : ''}>
    <div class="po-head">
      <span class="num">Pedido ${escapeHtml(p.numero)}</span>
      ${s.soQtd ? '<span class="badge qtd">Apenas quantidade</span>' : `<span class="po-valor" title="Valor total do crédito: ${fmtT(contr)} × ${fmtR(p.precoTon)}/t"><b class="tabular">${fmtR(s.valorTotal)}</b><span class="price">${fmtR(p.precoTon)}/t</span></span>`}
    </div>
    <div class="po-forn">${p.fornecedor ? escapeHtml(p.fornecedor) : 'Fornecedor não informado'} · contratado <b class="tabular">${fmtT(contr)}</b></div>
    <div class="cap-bar" title="Entregue ${pctTxt(s.entregueQtd)} · Devolvido ${pctTxt(s.devolvidoQtd)} · Saldo ${pctTxt(Math.max(0, s.saldoQtd))}"><i class="ent" style="width:${pe.toFixed(1)}%"></i><i class="dev" style="width:${pd.toFixed(1)}%"></i></div>
    <div class="cap-num"><span class="cap-dot ent"></span><span class="lbl">Entregue</span> ${fmtT(s.entregueQtd)} <span class="pct">(${pctTxt(s.entregueQtd)})</span></div>
    ${s.devolvidoQtd > 0 ? `<div class="cap-num"><span class="cap-dot dev"></span><span class="lbl">Devolvido</span> ${fmtT(s.devolvidoQtd)} <span class="pct">(${pctTxt(s.devolvidoQtd)})</span></div>` : ''}
    ${s.saldoDevQtd > 0 ? `<div class="cap-num" title="${escapeHtml(p.saldoDev.obs || '')}"><span class="cap-dot"></span><span class="lbl">Saldo devolvido pelo fornecedor</span> ${fmtT(s.saldoDevQtd)}${s.soQtd ? '' : ' · ' + fmtR(s.saldoDevValor)}${p.saldoDev.data ? ' <span class="pct">em ' + fmtDate(p.saldoDev.data) + '</span>' : ''}</div>` : ''}
    <div class="po-foot">
      <div>
        <span class="lbl">Saldo a entregar</span>
        <span class="saldo-pill ${saldoCls}">${fmtT(s.saldoQtd)}</span>
        <span class="sub">${s.concluido ? 'pedido concluído' : pctTxt(Math.max(0, s.saldoQtd)) + ' do contratado' + (low ? ' · saldo baixo' : '')}</span>
      </div>
      ${s.soQtd ? '' : `<div style="text-align:right;"><span class="lbl">Saldo (R$)</span><b class="tabular" style="font-size:13.5px;">${fmtR(s.saldoValor)}</b></div>`}
    </div>
    ${renderPoNotas(p, s)}
  </div>`;
}

// Pedidos com a lista de notas aberta no dashboard (mantém o estado entre re-renderizações).
const poNotasAbertas = new Set();

// Entregas e devoluções do pedido em ordem de data, com o saldo do pedido após cada uma.
function renderPoNotas(p, s) {
  const e = escapeHtml;
  const movs = [
    ...entregasDoPedido(p.id).map(x => ({ ...x, tipo: 'ent', sinal: -1 })),
    ...devolucoesDoPedido(p.id).map(x => ({ ...x, tipo: 'dev', sinal: 1 }))
  ].sort((a, b) => (a.data || '').localeCompare(b.data || '') || (a.tipo === 'ent' ? -1 : 1));
  const nEnt = movs.filter(m => m.tipo === 'ent').length;
  const nDev = movs.length - nEnt;
  const resumo = `${nEnt} entrega${nEnt === 1 ? '' : 's'}` + (nDev ? ` · ${nDev} devoluç${nDev === 1 ? 'ão' : 'ões'}` : '');
  const aberto = poNotasAbertas.has(String(p.id));
  let saldo = p.qtdContratada;
  const linhas = movs.map(m => {
    saldo += m.sinal * Number(m.qtd || 0);
    const entOrig = m.tipo === 'dev' && m.entregaId ? state.entregas.find(x => String(x.id) === String(m.entregaId)) : null;
    const obs = m.tipo === 'dev'
      ? [entOrig ? 'Estorno da NF ' + e(entOrig.nf) : '', m.motivo ? e(m.motivo) : ''].filter(Boolean).join(' · ')
      : (m.dataEntrega ? 'Entregue na obra em ' + fmtDate(m.dataEntrega) : '');
    return `<tr class="${m.tipo}">
      <td>${fmtDate(m.data)}</td>
      <td><b>${e(m.nf || '—')}</b></td>
      <td>${m.tipo === 'ent' ? 'Entrega' : 'Devolução'}</td>
      <td>${e(m.local || '—')}${obs ? `<div class="mut">${obs}</div>` : ''}</td>
      <td class="n">${m.tipo === 'dev' ? '+' : ''}${fmtT(m.qtd)}</td>
      ${s.soQtd ? '' : `<td class="n">${fmtR(valorEfetivo(m))}</td>`}
      <td class="n">${fmtT(saldo)}</td></tr>`;
  }).join('');
  const corpo = movs.length
    ? `<div class="notas-wrap"><table>
        <thead><tr><th>Data</th><th>NF</th><th>Movimento</th><th>Local / observação</th><th class="n">Qtd.</th>${s.soQtd ? '' : '<th class="n">Valor</th>'}<th class="n">Saldo do pedido</th></tr></thead>
        <tbody>${linhas}</tbody>
        <tfoot><tr><td colspan="4">Entregue líquido · saldo final</td><td class="n">${fmtT(s.entregueQtd)}</td>${s.soQtd ? '' : `<td class="n">${fmtR(s.entregueValor)}</td>`}<td class="n">${fmtT(s.saldoQtd)}</td></tr></tfoot>
      </table></div>`
    : '<div class="vazio">Nenhuma nota vinculada a este pedido.</div>';
  return `<details class="po-notas" data-pedido="${e(String(p.id))}"${aberto ? ' open' : ''}>
    <summary><span class="caret">▸</span>Notas vinculadas <span style="font-weight:400;color:var(--text-faint)">(${resumo})</span><span class="acao"></span></summary>
    ${corpo}
  </details>`;
}

(function initPoNotas() {
  const grid = document.getElementById('dashPoGrid');
  if (!grid) return;
  // "toggle" não sobe na árvore; captura no grid para lembrar quais pedidos ficaram abertos.
  grid.addEventListener('toggle', ev => {
    const d = ev.target;
    if (!d.classList || !d.classList.contains('po-notas')) return;
    if (d.open) poNotasAbertas.add(d.dataset.pedido); else poNotasAbertas.delete(d.dataset.pedido);
  }, true);
  // Clicar no card filtra o dashboard só por aquele pedido (mesmo filtro do seletor "Pedido de compra").
  grid.addEventListener('click', ev => {
    const card = ev.target.closest('.po-card.clicavel');
    if (!card || ev.target.closest('.po-notas')) return;
    const selP = document.getElementById('dashFiltroPedido');
    poNotasAbertas.add(card.dataset.pedido);
    selP.value = card.dataset.pedido;
    renderDashboard();
    if (selP.value !== card.dataset.pedido) return;
    grid.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  const voltar = document.getElementById('dashPoVoltar');
  if (voltar) voltar.addEventListener('click', () => {
    // Ao voltar para todos os cards, o demonstrativo de notas volta recolhido.
    poNotasAbertas.clear();
    document.getElementById('dashFiltroPedido').value = '';
    renderDashboard();
  });
  const acoes = document.getElementById('dashPoNotasAcoes');
  if (acoes) acoes.addEventListener('click', ev => {
    const b = ev.target.closest('button[data-notas]');
    if (!b) return;
    const abrir = b.dataset.notas === 'abrir';
    grid.querySelectorAll('details.po-notas').forEach(d => { d.open = abrir; });
  });
})();

function renderBarChart(containerId, items) {
  const el = document.getElementById(containerId);
  if (!items.length) { el.innerHTML = `<div class="hint">Sem dados ainda.</div>`; return; }
  const max = Math.max(...items.map(i => i.value), 0.0001);
  el.innerHTML = items.map(i => `
    <div class="bc-row">
      <div class="bc-label">${escapeHtml(i.label)}</div>
      <div class="bc-track"><div class="bc-fill" style="width:${(i.value/max*100).toFixed(1)}%"></div></div>
      <div class="bc-value tabular">${fmtT(i.value)}</div>
    </div>`).join('');
}

/* ============ RENDER: PEDIDOS ============ */
function renderPedidos() {
  const tbody = document.getElementById('pedidosTbody');
  if (!state.pedidos.length) {
    document.getElementById('pedidosOcultosInfo').textContent = '';
    tbody.innerHTML = `<tr class="empty-row"><td colspan="10">Nenhum pedido de compra cadastrado. Clique em “+ Novo Pedido de Compra”.</td></tr>`;
    return;
  }
  const lista = exibirConcluidos() ? state.pedidos : state.pedidos.filter(p => !pedidoStats(p).concluido);
  const ocultos = state.pedidos.length - lista.length;
  document.getElementById('pedidosOcultosInfo').textContent = ocultos ? `· ${ocultos} concluído(s) oculto(s)` : '';
  if (!lista.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="10">Nenhum pedido com saldo em aberto. Marque “Exibir pedidos concluídos” para ver os demais.</td></tr>`;
    return;
  }
  tbody.innerHTML = lista.map(p => {
    const s = pedidoStats(p);
    return `<tr>
      <td><b>${escapeHtml(p.numero)}</b>${p.anexoNome ? ` <span title="${escapeHtml(p.anexoNome)}" style="color:var(--text-faint);">📎</span>` : ''}${s.soQtd ? ' <span class="badge qtd" title="Controle apenas por quantidade">só qtd.</span>' : ''}</td>
      <td>${p.fornecedor ? escapeHtml(p.fornecedor) : '<span class="hint">—</span>'}</td>
      <td class="tabular">${fmtRPedido(p, p.precoTon)}</td>
      <td class="num tabular">${fmtT(p.qtdContratada)}</td>
      <td class="num tabular">${fmtRPedido(p, s.valorTotal)}</td>
      <td class="num tabular">${fmtT(s.entregueQtd)}</td>
      <td class="num tabular">${s.devolvidoQtd > 0 ? fmtT(s.devolvidoQtd) : '<span class="hint">—</span>'}</td>
      <td class="num tabular">${fmtT(s.saldoQtd)}${s.concluido ? '<div><span class="badge ok">concluído</span></div>' : ''}</td>
      <td class="num tabular">${fmtRPedido(p, s.saldoValor)}${s.saldoDevQtd > 0 ? `<div class="hint" title="${escapeHtml(p.saldoDev.obs || '')}">devolvido pelo forn.: ${fmtT(s.saldoDevQtd)}${s.soQtd ? '' : ' · ' + fmtR(s.saldoDevValor)}</div>` : ''}</td>
      <td class="row-actions">
        <button title="Editar" class="gestor-credito-only" onclick="openPedidoModal('${p.id}')">✎</button>
        <button title="Devolução do saldo pelo fornecedor (zera o saldo do pedido)" class="gestor-credito-only" onclick="openSaldoDevModal('${p.id}')">⇤</button>
        <button title="Excluir" class="danger gestor-credito-only" onclick="deletePedido('${p.id}')">🗑</button>
      </td>
    </tr>`;
  }).join('');
}

/* ============ RENDER: ENTREGAS ============ */
function getFilteredEntregas() {
  const pedidoF = document.getElementById('filtroPedido').value;
  const obraF = document.getElementById('filtroObra').value;
  const buscaF = document.getElementById('filtroBusca').value.trim().toLowerCase();
  return state.entregas
    .filter(e => !pedidoF || String(e.pedidoId) === String(pedidoF))
    .filter(e => !obraF || e.local === obraF)
    .filter(e => !buscaF || (e.nf||'').toLowerCase().includes(buscaF))
    .sort((a,b) => (b.data||'').localeCompare(a.data||''));
}

function renderEntregas() {
  populateFilterSelects();
  const tbody = document.getElementById('entregasTbody');
  const list = getFilteredEntregas();
  if (!list.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="8">Nenhuma entrega encontrada.</td></tr>`;
    return;
  }
  tbody.innerHTML = list.map(e => {
    const p = pedidoById(e.pedidoId);
    return `<tr>
      <td>${fmtDate(e.data)}</td>
      <td>${escapeHtml(e.nf||'—')}${e.anexoNome ? ` <span title="${escapeHtml(e.anexoNome)}" style="color:var(--text-faint);">📎</span>` : ''}</td>
      <td>${p ? escapeHtml(p.numero) : '<span class="hint">—</span>'}</td>
      <td class="num tabular">${fmtT(e.qtd)}</td>
      <td>${escapeHtml(e.local||'—')}</td>
      <td>${fmtDate(e.dataEntrega)}</td>
      <td class="num tabular">${fmtRPedido(p, e.valor)}</td>
      <td class="row-actions">
        <button title="Editar" class="gestor-credito-only" onclick="openEntregaModal('${e.id}')">✎</button>
        <button title="Registrar devolução / estornar" class="pode-lancar-cap-only" onclick="estornarEntrega('${e.id}')">↩</button>
        <button title="Excluir" class="danger gestor-credito-only" onclick="deleteEntrega('${e.id}')">🗑</button>
      </td>
    </tr>`;
  }).join('');
}

function populateFilterSelects() {
  const pedidoSel = document.getElementById('filtroPedido');
  const curPedido = pedidoSel.value;
  pedidoSel.innerHTML = '<option value="">Todos os pedidos</option>' +
    state.pedidos.map(p => `<option value="${p.id}">${escapeHtml(p.numero)}</option>`).join('');
  pedidoSel.value = curPedido;

  const obraSel = document.getElementById('filtroObra');
  const curObra = obraSel.value;
  const obras = Array.from(new Set(state.entregas.map(e => e.local).filter(Boolean))).sort();
  obraSel.innerHTML = '<option value="">Todas as obras</option>' +
    obras.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('');
  obraSel.value = curObra;

  document.getElementById('obraList').innerHTML = obras.map(o => `<option value="${escapeHtml(o)}">`).join('');
}

/* ============ RENDER: ESTOQUE ============ */
function renderEstoque() {
  const rows = estoqueLedger();
  const tbody = document.getElementById('estoqueTbody');
  if (!rows.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="5">Sem movimentações.</td></tr>`;
  } else {
    tbody.innerHTML = rows.slice().reverse().map(r => `
      <tr>
        <td>${r.data ? fmtDate(r.data) : '—'}</td>
        <td>${escapeHtml(r.desc)}</td>
        <td class="num tabular" style="color:${r.mov < 0 ? 'var(--red)' : 'var(--teal)'}">${r.mov >= 0 ? '+' : ''}${fmtNum(r.mov)}</td>
        <td class="num tabular"><b>${fmtT(r.saldo)}</b></td>
        <td class="num tabular">${fmtR(r.saldoValor)}</td>
      </tr>`).join('');
  }
  renderSparkline('estoqueSpark', rows);
}

function renderSparkline(svgId, rows) {
  const svg = document.getElementById(svgId);
  const w = Math.max(560, rows.length * 46);
  const h = 160;
  const padL = 46, padR = 16, padT = 14, padB = 26;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('width', w);
  svg.setAttribute('height', h);
  svg.innerHTML = '';
  if (!rows.length) return;

  const vals = rows.map(r => r.saldo);
  const maxV = Math.max(...vals, 1);
  const minV = Math.min(0, ...vals);
  const innerW = w - padL - padR, innerH = h - padT - padB;
  const x = i => padL + (rows.length === 1 ? innerW/2 : (i/(rows.length-1)) * innerW);
  const y = v => padT + innerH - ((v - minV) / (maxV - minV || 1)) * innerH;

  const ns = 'http://www.w3.org/2000/svg';
  // gridlines
  for (let g = 0; g <= 4; g++) {
    const gv = minV + (maxV - minV) * (g/4);
    const gy = y(gv);
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', padL); line.setAttribute('x2', w - padR);
    line.setAttribute('y1', gy); line.setAttribute('y2', gy);
    line.setAttribute('class', g === 0 ? 'baseline' : 'gridline');
    svg.appendChild(line);
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', 4); t.setAttribute('y', gy + 3); t.setAttribute('class', 'axis-text');
    t.textContent = Math.round(gv);
    svg.appendChild(t);
  }

  const pts = rows.map((r,i) => [x(i), y(r.saldo)]);
  const areaPath = `M${pts[0][0]},${y(minV)} ` + pts.map(p => `L${p[0]},${p[1]}`).join(' ') + ` L${pts[pts.length-1][0]},${y(minV)} Z`;
  const area = document.createElementNS(ns, 'path');
  area.setAttribute('d', areaPath); area.setAttribute('class', 'area');
  svg.appendChild(area);

  const linePath = 'M' + pts.map(p => p.join(',')).join(' L');
  const line = document.createElementNS(ns, 'path');
  line.setAttribute('d', linePath); line.setAttribute('class', 'line');
  svg.appendChild(line);

  const tooltip = document.getElementById('tooltipBox');
  pts.forEach((p,i) => {
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]); dot.setAttribute('r', 4);
    dot.setAttribute('class', 'dot');
    dot.style.cursor = 'pointer';
    dot.addEventListener('mousemove', (ev) => {
      tooltip.innerHTML = `${rows[i].data ? fmtDate(rows[i].data) : 'Inicial'} · ${escapeHtml(rows[i].desc)}<br><b>${fmtT(rows[i].saldo)}</b>`;
      tooltip.style.left = ev.pageX + 12 + 'px';
      tooltip.style.top = ev.pageY - 12 + 'px';
      tooltip.classList.add('show');
    });
    dot.addEventListener('mouseleave', () => tooltip.classList.remove('show'));
    svg.appendChild(dot);

    if (i === 0 || i === pts.length - 1 || rows.length <= 8) {
      const t = document.createElementNS(ns, 'text');
      t.setAttribute('x', p[0]); t.setAttribute('y', h - 6); t.setAttribute('class', 'axis-text');
      t.setAttribute('text-anchor', 'middle');
      t.textContent = rows[i].data ? fmtDate(rows[i].data) : 'início';
      svg.appendChild(t);
    }
  });
}

/* ============ RENDER: RESUMO POR OBRA ============ */
function renderResumo() {
  const obras = resumoPorObra();
  const totalQtd = obras.reduce((s,o) => s + o.qtd, 0);
  const totalValor = obras.reduce((s,o) => s + o.valor, 0);

  document.getElementById('resumoKpis').innerHTML = `
    <div class="kpi"><div class="label">Obras atendidas</div><div class="value tabular">${obras.length}</div></div>
    <div class="kpi"><div class="label">Qtd. total entregue</div><div class="value tabular">${fmtT(totalQtd)}</div></div>
    <div class="kpi"><div class="label">Valor total entregue</div><div class="value tabular">${fmtR(totalValor)}</div></div>
  `;

  renderBarChart('resumoChartQtd', obras.map(o => ({ label: o.local, value: o.qtd })));

  const tbody = document.getElementById('resumoTbody');
  if (!obras.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6">Nenhuma entrega registrada ainda.</td></tr>`;
  } else {
    tbody.innerHTML = obras.map(o => `
      <tr>
        <td>${escapeHtml(o.local)}</td>
        <td class="num tabular">${o.count}</td>
        <td class="num tabular">${fmtT(o.qtd)}</td>
        <td class="num tabular">${o.devolvidoQtd > 0 ? fmtT(o.devolvidoQtd) : '<span class="hint">—</span>'}</td>
        <td class="num tabular">${fmtR(o.valor)}</td>
        <td class="num tabular">${totalQtd ? (o.qtd/totalQtd*100).toFixed(1) : '0.0'}%</td>
      </tr>`).join('');
  }
}

/* ============ RENDER: RESUMO POR FORNECEDOR ============
   Contratado e saldo são sempre do pedido inteiro (é o que ainda falta o
   fornecedor entregar). Os filtros de obra e período recortam só as
   movimentações (entregas e devoluções) — e, quando usados, mostram apenas
   pedidos que tiveram movimento naquele recorte. */
const fornAbertos = new Set();
const FORN_SEM_NOME = '(fornecedor não informado)';
function fornNome(p) { return (p.fornecedor || '').trim() || FORN_SEM_NOME; }

function getFornFiltros() {
  return {
    fornecedor: document.getElementById('fornFiltroFornecedor').value,
    obra: document.getElementById('fornFiltroObra').value,
    situacao: document.getElementById('fornFiltroSituacao').value,
    de: document.getElementById('fornFiltroDe').value,
    ate: document.getElementById('fornFiltroAte').value
  };
}

function populateFornFiltros() {
  const selF = document.getElementById('fornFiltroFornecedor');
  const curF = selF.value;
  const forns = Array.from(new Set(state.pedidos.map(fornNome))).sort((a,b) => a.localeCompare(b, 'pt-BR'));
  selF.innerHTML = '<option value="">Todos os fornecedores</option>' + forns.map(f => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  if (forns.includes(curF)) selF.value = curF;

  const selO = document.getElementById('fornFiltroObra');
  const curO = selO.value;
  const obras = Array.from(new Set([...state.entregas.map(e => e.local), ...(state.devolucoes||[]).map(d => d.local)].filter(Boolean))).sort((a,b) => a.localeCompare(b, 'pt-BR'));
  selO.innerHTML = '<option value="">Todas as obras</option>' + obras.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('');
  if (obras.includes(curO)) selO.value = curO;
}

function resumoPorFornecedor(f) {
  f = f || { fornecedor:'', obra:'', situacao:'', de:'', ate:'' };
  const recorte = !!(f.obra || f.de || f.ate);
  const movOk = (local, data) =>
    (!f.obra || local === f.obra) && (!f.de || (data || '') >= f.de) && (!f.ate || (data || '') <= f.ate);

  const map = new Map();
  state.pedidos.forEach(p => {
    const nome = fornNome(p);
    if (f.fornecedor && nome !== f.fornecedor) return;
    const s = pedidoStats(p);
    const aberto = s.saldoQtd > 0.005;
    if (f.situacao === 'aberto' && !aberto) return;
    if (f.situacao === 'encerrado' && aberto) return;

    const ents = entregasDoPedido(p.id).filter(e => movOk(e.local, e.data));
    const devs = devolucoesDoPedido(p.id).filter(d => movOk(d.local, d.data));
    if (recorte && !ents.length && !devs.length) return;

    const brutoQtd = ents.reduce((a,e) => a + Number(e.qtd||0), 0);
    const brutoValor = ents.reduce((a,e) => a + valorEfetivo(e), 0);
    const devQtd = devs.reduce((a,d) => a + Number(d.qtd||0), 0);
    const devValor = devs.reduce((a,d) => a + valorEfetivo(d), 0);
    const ped = {
      p, s, aberto,
      numEntregas: ents.length,
      entregueQtd: brutoQtd - devQtd, entregueValor: brutoValor - devValor, devolvidoQtd: devQtd
    };
    if (!map.has(nome)) map.set(nome, { nome, pedidos: [] });
    map.get(nome).pedidos.push(ped);
  });

  return Array.from(map.values()).map(g => {
    const sum = fn => g.pedidos.reduce((a,x) => a + fn(x), 0);
    const contratado = sum(x => x.p.qtdContratada);
    const valorContratado = sum(x => x.s.valorTotal);
    const entregueTotal = sum(x => x.s.entregueQtd);
    const contratadoEfetivo = sum(x => x.s.qtdEfetiva);
    const contratadoComValor = sum(x => x.s.soQtd ? 0 : x.p.qtdContratada);
    return {
      nome: g.nome,
      pedidos: g.pedidos.sort((a,b) => String(a.p.numero).localeCompare(String(b.p.numero), 'pt-BR', { numeric:true })),
      contratado, valorContratado, entregueTotal,
      entregueQtd: sum(x => x.entregueQtd),
      entregueValor: sum(x => x.entregueValor),
      devolvidoQtd: sum(x => x.devolvidoQtd),
      numEntregas: sum(x => x.numEntregas),
      saldoQtd: sum(x => x.s.saldoQtd),
      saldoValor: sum(x => x.s.saldoValor),
      precoMedio: contratadoComValor > 0 ? valorContratado / contratadoComValor : 0,
      soQtd: contratadoComValor === 0,
      contratadoEfetivo,
      pct: contratadoEfetivo > 0 ? Math.min(100, entregueTotal / contratadoEfetivo * 100) : 0
    };
  }).sort((a,b) => b.contratado - a.contratado);
}

function fornExecCell(pct) {
  const low = pct >= 85;
  return `<div class="forn-exec"><div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${low ? 'var(--red)' : 'var(--yellow)'};"></div></div><span>${pct.toFixed(0)}%</span></div>`;
}

function renderResumoFornecedor() {
  populateFornFiltros();
  const f = getFornFiltros();
  const recorte = !!(f.obra || f.de || f.ate);
  const lista = resumoPorFornecedor(f);

  const partes = [];
  if (f.obra) partes.push(`obra <b>${escapeHtml(f.obra)}</b>`);
  if (f.de || f.ate) partes.push(`período <b>${f.de ? fmtDate(f.de) : 'início'} a ${f.ate ? fmtDate(f.ate) : 'hoje'}</b>`);
  document.getElementById('fornNote').innerHTML = recorte
    ? `Entregas e devoluções filtradas por ${partes.join(' e ')}. Contratado, saldo e execução continuam sendo do pedido inteiro, e só aparecem pedidos com movimento nesse recorte.`
    : '';

  const tot = k => lista.reduce((a,x) => a + x[k], 0);
  const nPedidos = lista.reduce((a,x) => a + x.pedidos.length, 0);
  document.getElementById('fornKpis').innerHTML = `
    <div class="kpi"><div class="label">Fornecedores</div><div class="value tabular">${lista.length}</div><div class="sub">${nPedidos} pedido(s)</div></div>
    <div class="kpi"><div class="label">Qtd. contratada</div><div class="value tabular">${fmtT(tot('contratado'))}</div><div class="sub">${fmtR(tot('valorContratado'))}</div></div>
    <div class="kpi"><div class="label">Entregue líquido${recorte ? ' (recorte)' : ''}</div><div class="value tabular">${fmtT(tot('entregueQtd'))}</div><div class="sub">${tot('numEntregas')} entrega(s) · ${fmtR(tot('entregueValor'))}</div></div>
    <div class="kpi"><div class="label">Saldo a entregar</div><div class="value tabular">${fmtT(tot('saldoQtd'))}</div><div class="sub">${fmtR(tot('saldoValor'))}</div></div>
  `;

  const chart = document.getElementById('fornChart');
  if (!lista.length) {
    chart.innerHTML = '<div class="hint">Nenhum fornecedor para os filtros escolhidos.</div>';
  } else {
    const max = Math.max(...lista.map(x => Math.max(x.contratado, x.entregueTotal)), 0.0001);
    chart.innerHTML = lista.map(x => {
      const ent = Math.max(0, x.entregueTotal), sal = Math.max(0, x.saldoQtd);
      return `<div class="forn-chart-row">
        <div class="lbl" title="${escapeHtml(x.nome)}">${escapeHtml(x.nome)}</div>
        <div class="forn-stack" title="Entregue ${fmtT(ent)} · Saldo ${fmtT(sal)}">
          <div class="ent" style="width:${(ent/max*100).toFixed(2)}%"></div>
          <div class="sal" style="width:${(sal/max*100).toFixed(2)}%"></div>
        </div>
        <div class="val">${fmtNum(ent)} / ${fmtT(x.contratado)}</div>
      </div>`;
    }).join('') + `<div class="forn-legend"><span><i style="background:var(--yellow)"></i>Entregue líquido</span><span><i style="background:rgba(245,196,51,.28)"></i>Saldo a entregar</span></div>`;
  }

  const tbody = document.getElementById('fornTbody');
  const tfoot = document.getElementById('fornTfoot');
  if (!lista.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="11">Nenhum pedido de compra para os filtros escolhidos.</td></tr>`;
    tfoot.innerHTML = '';
    return;
  }
  const dash = '<span class="hint">—</span>';
  tbody.innerHTML = lista.map(x => {
    const aberto = fornAbertos.has(x.nome);
    const linha = `<tr class="forn-row${aberto ? ' open' : ''}" data-forn="${escapeHtml(x.nome)}" title="Clique para ver os pedidos">
      <td><span class="forn-caret">▸</span>${escapeHtml(x.nome)}</td>
      <td class="num tabular">${x.pedidos.length}</td>
      <td class="num tabular">${fmtT(x.contratado)}</td>
      <td class="num tabular">${fmtR(x.valorContratado)}</td>
      <td class="num tabular">${fmtT(x.entregueQtd)}</td>
      <td class="num tabular">${x.devolvidoQtd > 0 ? fmtT(x.devolvidoQtd) : dash}</td>
      <td class="num tabular">${fmtR(x.entregueValor)}</td>
      <td class="num tabular">${fmtT(x.saldoQtd)}</td>
      <td class="num tabular">${fmtR(x.saldoValor)}</td>
      <td class="num tabular">${x.soQtd ? '<span class="hint">só qtd.</span>' : fmtR(x.precoMedio)}</td>
      <td>${fornExecCell(x.pct)}</td>
    </tr>`;
    const subs = aberto ? x.pedidos.map(d => `<tr class="forn-sub">
      <td>Pedido ${escapeHtml(d.p.numero)}${d.s.soQtd ? ' <span class="badge qtd">só qtd.</span>' : ''}${d.aberto ? '' : ' <span class="badge ok">encerrado</span>'}</td>
      <td class="num tabular">${d.numEntregas} entr.</td>
      <td class="num tabular">${fmtT(d.p.qtdContratada)}</td>
      <td class="num tabular">${fmtR(d.s.valorTotal)}</td>
      <td class="num tabular">${fmtT(d.entregueQtd)}</td>
      <td class="num tabular">${d.devolvidoQtd > 0 ? fmtT(d.devolvidoQtd) : dash}</td>
      <td class="num tabular">${fmtR(d.entregueValor)}</td>
      <td class="num tabular">${fmtT(d.s.saldoQtd)}</td>
      <td class="num tabular">${fmtR(d.s.saldoValor)}</td>
      <td class="num tabular">${fmtRPedido(d.p, d.p.precoTon)}</td>
      <td>${fornExecCell(d.s.pct)}</td>
    </tr>`).join('') : '';
    return linha + subs;
  }).join('');

  const tContr = tot('contratadoEfetivo'), tValor = tot('valorContratado'), tEntTotal = tot('entregueTotal');
  tfoot.innerHTML = `<tr>
    <td>Total</td>
    <td class="num tabular">${nPedidos}</td>
    <td class="num tabular">${fmtT(tot('contratado'))}</td>
    <td class="num tabular">${fmtR(tValor)}</td>
    <td class="num tabular">${fmtT(tot('entregueQtd'))}</td>
    <td class="num tabular">${fmtT(tot('devolvidoQtd'))}</td>
    <td class="num tabular">${fmtR(tot('entregueValor'))}</td>
    <td class="num tabular">${fmtT(tot('saldoQtd'))}</td>
    <td class="num tabular">${fmtR(tot('saldoValor'))}</td>
    <td class="num tabular">${(() => { const q = lista.reduce((a,x) => a + x.pedidos.reduce((b,d) => b + (d.s.soQtd ? 0 : d.p.qtdContratada), 0), 0); return q > 0 ? fmtR(tValor / q) : '<span class="hint">—</span>'; })()}</td>
    <td>${fornExecCell(tContr > 0 ? Math.min(100, tEntTotal / tContr * 100) : 0)}</td>
  </tr>`;
}

/* ============ RENDER: DEVOLUÇÕES / ESTORNO ============ */
function renderDevolucoes() {
  const devs = (state.devolucoes||[]).slice().sort((a,b) => (b.data||'').localeCompare(a.data||''));
  const totalQtd = devs.reduce((s,d) => s + Number(d.qtd||0), 0);
  const totalValor = devs.reduce((s,d) => s + valorEfetivo(d), 0);
  const comEntrega = devs.filter(d => d.entregaId).length;

  document.getElementById('devolucoesKpis').innerHTML = `
    <div class="kpi"><div class="label">Devoluções/estornos</div><div class="value tabular">${devs.length}</div></div>
    <div class="kpi"><div class="label">Qtd. total devolvida</div><div class="value tabular">${fmtT(totalQtd)}</div></div>
    <div class="kpi"><div class="label">Valor total devolvido</div><div class="value tabular">${fmtR(totalValor)}</div></div>
    <div class="kpi"><div class="label">Vinculadas a uma entrega</div><div class="value tabular">${comEntrega}</div><div class="sub">estorno direto</div></div>
  `;

  const tbody = document.getElementById('devolucoesTbody');
  if (!devs.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="9">Nenhuma devolução ou estorno registrado.</td></tr>`;
    return;
  }
  tbody.innerHTML = devs.map(d => {
    const p = pedidoById(d.pedidoId);
    const entOrig = d.entregaId ? state.entregas.find(e => String(e.id) === String(d.entregaId)) : null;
    return `<tr>
      <td>${fmtDate(d.data)}</td>
      <td>${escapeHtml(d.nf||'—')}${d.anexoNome ? ` <span title="${escapeHtml(d.anexoNome)}" style="color:var(--text-faint);">📎</span>` : ''}</td>
      <td>${p ? escapeHtml(p.numero) : '<span class="hint">—</span>'}</td>
      <td>${entOrig ? 'NF ' + escapeHtml(entOrig.nf) : '<span class="hint">—</span>'}</td>
      <td class="num tabular" style="color:var(--amber);">${fmtT(d.qtd)}</td>
      <td class="num tabular">${fmtRPedido(p, d.valor)}</td>
      <td>${escapeHtml(d.local||'—')}</td>
      <td>${d.motivo ? escapeHtml(d.motivo) : '<span class="hint">—</span>'}</td>
      <td class="row-actions">
        <button title="Editar" class="gestor-credito-only" onclick="openDevolucaoModal('${d.id}')">✎</button>
        <button title="Excluir" class="danger gestor-credito-only" onclick="deleteDevolucao('${d.id}')">🗑</button>
      </td>
    </tr>`;
  }).join('');
}

/* ============ RENDER: DADOS ============ */
function renderDados() {
  const obras = resumoPorObra().length;
  document.getElementById('dadosResumo').innerHTML = `
    ${state.pedidos.length} pedido(s) de compra cadastrado(s)<br>
    ${state.entregas.length} entrega(s) registrada(s)<br>
    ${(state.devolucoes||[]).length} devolução(ões)/estorno(s) registrado(s)<br>
    ${obras} obra(s) distinta(s) atendida(s)
  `;
}

/* ============ RENDER ALL ============ */
function renderAll() {
  renderDashboard();
  renderPedidos();
  renderEntregas();
  renderDevolucoes();
  renderEstoque();
  renderResumo();
  renderResumoFornecedor();
  renderDados();
  if (typeof window.renderCreditosDashboard === 'function') window.renderCreditosDashboard();
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

/* ============ TABS ============ */
document.querySelectorAll('#tab-creditos-cap .cap-subtabs button').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#tab-creditos-cap .cap-subtabs button').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById('view-' + btn.dataset.view).classList.add('active');
  });
});

/* ============ TOAST ============ */
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._tm);
  toast._tm = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ============ MODAL HELPERS ============ */
function openModal(id) { document.getElementById(id).classList.add('open'); }
function closeModal(id) { document.getElementById(id).classList.remove('open'); }
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.close)));
document.querySelectorAll('.modal-backdrop').forEach(bd => bd.addEventListener('click', (e) => { if (e.target === bd && !document.querySelector('.ms-pop.open')) bd.classList.remove('open'); }));

/* ============ PEDIDOS: CRUD ============ */
document.getElementById('btnNovoPedido').addEventListener('click', () => openPedidoModal(null));

/* ============ DEVOLUÇÃO DO SALDO PELO FORNECEDOR ============
   O fornecedor não vai entregar o restante e devolve o valor: a quantidade e
   o valor abatidos saem do contratado e o saldo do pedido vai a zero. */
function openSaldoDevModal(id) {
  const p = pedidoById(id);
  if (!p) return;
  const s = pedidoStats(p);
  // saldo antes de qualquer devolução já registrada (para editar a existente)
  const saldoQtdAntes = s.saldoQtd + s.saldoDevQtd;
  const saldoValorAntes = s.saldoValor + s.saldoDevValor;
  document.getElementById('saldoDevPedidoId').value = p.id;
  document.getElementById('saldoDevTitle').textContent = `Devolução do saldo pelo fornecedor · Pedido ${p.numero}`;
  document.getElementById('saldoDevInfo').innerHTML =
    `${escapeHtml(fornNome(p))} · contratado ${fmtT(p.qtdContratada)}${s.soQtd ? '' : ' (' + fmtR(s.valorTotal) + ')'} · entregue líq. ${fmtT(s.entregueQtd)}.<br>` +
    `Saldo a abater: <b>${fmtT(saldoQtdAntes)}</b>${s.soQtd ? '' : ' · <b>' + fmtR(saldoValorAntes) + '</b>'}`;
  document.getElementById('saldoDevValorField').style.display = s.soQtd ? 'none' : '';
  const sd = p.saldoDev;
  document.getElementById('saldoDevData').value = sd && sd.data ? sd.data : todayIso();
  document.getElementById('saldoDevQtd').value = sd ? sd.qtd : Math.max(0, Math.round(saldoQtdAntes * 10000) / 10000);
  document.getElementById('saldoDevValor').value = sd ? sd.valor : Math.max(0, Math.round(saldoValorAntes * 100) / 100);
  document.getElementById('saldoDevObs').value = sd ? sd.obs : '';
  document.getElementById('btnRemoverSaldoDev').style.display = sd ? '' : 'none';
  updateSaldoDevPreview();
  openModal('modalSaldoDev');
}
function updateSaldoDevPreview() {
  const p = pedidoById(document.getElementById('saldoDevPedidoId').value);
  if (!p) return;
  const s = pedidoStats(p);
  const q = Number(document.getElementById('saldoDevQtd').value || 0);
  const v = Number(document.getElementById('saldoDevValor').value || 0);
  const restaQtd = s.saldoQtd + s.saldoDevQtd - q;
  const restaValor = s.saldoValor + s.saldoDevValor - v;
  document.getElementById('saldoDevPreview').textContent =
    `Saldo do pedido após a devolução: ${fmtT(restaQtd)}${s.soQtd ? '' : ' · ' + fmtR(restaValor)}` +
    (Math.abs(restaQtd) <= 0.005 ? ' — pedido concluído (sai do relatório).' : '');
}
['saldoDevQtd','saldoDevValor'].forEach(id => document.getElementById(id).addEventListener('input', updateSaldoDevPreview));
document.getElementById('btnSalvarSaldoDev').addEventListener('click', async () => {
  const id = document.getElementById('saldoDevPedidoId').value;
  const p = pedidoById(id);
  if (!p) return;
  const s = pedidoStats(p);
  const qtd = Number(document.getElementById('saldoDevQtd').value);
  const valor = s.soQtd ? 0 : Number(document.getElementById('saldoDevValor').value || 0);
  const data = document.getElementById('saldoDevData').value;
  if (!data) { toast('Informe a data da devolução'); return; }
  if (!(qtd > 0)) { toast('Informe a quantidade abatida'); return; }
  const saldoQtdAntes = s.saldoQtd + s.saldoDevQtd;
  if (qtd > saldoQtdAntes + 0.0001 && !confirm(`A quantidade abatida (${fmtT(qtd)}) é maior que o saldo do pedido (${fmtT(saldoQtdAntes)}). Salvar mesmo assim?`)) return;
  const btn = document.getElementById('btnSalvarSaldoDev');
  btn.disabled = true;
  const ok = await updateCapPedidoSaldoDev(id, { qtd, valor, data, obs: document.getElementById('saldoDevObs').value.trim() });
  btn.disabled = false;
  if (!ok) return;
  toast(`Devolução de saldo registrada no pedido ${p.numero}`);
  closeModal('modalSaldoDev');
  await reloadCapData();
  renderAll();
});
document.getElementById('btnRemoverSaldoDev').addEventListener('click', async () => {
  const id = document.getElementById('saldoDevPedidoId').value;
  const p = pedidoById(id);
  if (!p || !confirm(`Remover a devolução de saldo do pedido ${p.numero}? O saldo volta a ficar em aberto.`)) return;
  const ok = await updateCapPedidoSaldoDev(id, null);
  if (!ok) return;
  toast('Devolução de saldo removida');
  closeModal('modalSaldoDev');
  await reloadCapData();
  renderAll();
});

let pedidoAnexoNomeAtual = null;

function openPedidoModal(id) {
  document.getElementById('pedidoEditId').value = id || '';
  const isEdit = !!id;
  document.getElementById('modalPedidoTitle').textContent = isEdit ? 'Editar Pedido de Compra' : 'Novo Pedido de Compra';
  document.getElementById('pedidoAnexo').value = '';
  document.getElementById('pedidoAnexoReport').classList.remove('show');
  document.getElementById('pedidoAnexoReport').innerHTML = '';
  const fornecedores = Array.from(new Set(state.pedidos.map(p => p.fornecedor).filter(Boolean))).sort();
  document.getElementById('fornecedorList').innerHTML = fornecedores.map(f => `<option value="${escapeHtml(f)}">`).join('');
  if (isEdit) {
    const p = pedidoById(id);
    document.getElementById('pedidoNumero').value = p.numero;
    document.getElementById('pedidoFornecedor').value = p.fornecedor || '';
    document.getElementById('pedidoPreco').value = p.precoTon || '';
    setPedidoControle(p.controleValor === false ? 'qtd' : 'qtd_valor');
    document.getElementById('pedidoQtd').value = p.qtdContratada;
    document.getElementById('pedidoDataRecebimento').value = p.dataRecebimento || '';
    pedidoAnexoNomeAtual = p.anexoNome || null;
    document.getElementById('pedidoAnexoStatus').textContent = pedidoAnexoNomeAtual ? `📄 Anexo atual: ${pedidoAnexoNomeAtual}` : '';
    document.getElementById('pedidoAnexoStatus').className = 'attach-status';
  } else {
    document.getElementById('pedidoNumero').value = '';
    document.getElementById('pedidoFornecedor').value = '';
    document.getElementById('pedidoPreco').value = '';
    setPedidoControle('qtd_valor');
    document.getElementById('pedidoQtd').value = '';
    document.getElementById('pedidoDataRecebimento').value = '';
    pedidoAnexoNomeAtual = null;
    document.getElementById('pedidoAnexoStatus').textContent = '';
    document.getElementById('pedidoAnexoStatus').className = 'attach-status';
  }
  updatePedidoPreview();
  openModal('modalPedido');
}
function getPedidoControle() {
  const r = document.querySelector('input[name="pedidoControle"]:checked');
  return r ? r.value : 'qtd_valor';
}
function setPedidoControle(v) {
  document.querySelectorAll('input[name="pedidoControle"]').forEach(r => { r.checked = r.value === v; });
  applyPedidoControle();
}
function applyPedidoControle() {
  const soQtd = getPedidoControle() === 'qtd';
  document.getElementById('pedidoPrecoField').style.display = soQtd ? 'none' : '';
  updatePedidoPreview();
}
function updatePedidoPreview() {
  const q = Number(document.getElementById('pedidoQtd').value || 0);
  const pr = Number(document.getElementById('pedidoPreco').value || 0);
  document.getElementById('pedidoValorPreview').textContent = getPedidoControle() === 'qtd'
    ? `Controle apenas por quantidade: saldo acompanhado só em toneladas (${fmtT(q)} contratadas). Entregas e devoluções deste pedido não terão valor em R$.`
    : `Valor total do pedido: ${fmtR(q*pr)}`;
}
document.querySelectorAll('input[name="pedidoControle"]').forEach(r => r.addEventListener('change', applyPedidoControle));
['pedidoQtd','pedidoPreco'].forEach(id => document.getElementById(id).addEventListener('input', updatePedidoPreview));

document.getElementById('btnSalvarPedido').addEventListener('click', async () => {
  const id = document.getElementById('pedidoEditId').value;
  const numero = document.getElementById('pedidoNumero').value.trim();
  const fornecedor = document.getElementById('pedidoFornecedor').value.trim();
  const controleValor = getPedidoControle() !== 'qtd';
  const preco = controleValor ? Number(document.getElementById('pedidoPreco').value) : 0;
  const qtd = Number(document.getElementById('pedidoQtd').value);
  const dataRecebimento = document.getElementById('pedidoDataRecebimento').value || null;

  if (!numero) { toast('Informe o número do pedido'); return; }
  if (!(qtd > 0)) { toast('Informe a quantidade contratada'); return; }
  if (controleValor && !(preco > 0)) { toast('Informe o preço por tonelada'); return; }

  const payload = { numero, fornecedor, precoTon: preco, controleValor, qtdContratada: qtd, dataRecebimento, anexoNome: pedidoAnexoNomeAtual };
  const btn = document.getElementById('btnSalvarPedido');
  btn.disabled = true;
  const ok = id ? await updateCapPedido(id, payload) : await insertCapPedido(payload);
  btn.disabled = false;
  if (!ok) return;

  toast(id ? 'Pedido atualizado' : 'Pedido cadastrado');
  closeModal('modalPedido');
  await reloadCapData();
  renderAll();
});

async function deletePedido(id) {
  const vinculadas = entregasDoPedido(id).length;
  const msg = vinculadas
    ? `Este pedido tem ${vinculadas} entrega(s) vinculada(s). Excluir mesmo assim? As entregas ficarão sem pedido vinculado.`
    : 'Excluir este pedido de compra?';
  if (!confirm(msg)) return;
  const ok = await deleteCapPedidoDb(id);
  if (!ok) return;
  await reloadCapData();
  renderAll();
  toast('Pedido excluído');
}

/* ============ ENTREGAS: CRUD ============ */
document.getElementById('btnNovaEntrega').addEventListener('click', () => openEntregaModal(null));

function refreshEntregaPedidoOptions(selectedId) {
  const sel = document.getElementById('entregaPedido');
  sel.innerHTML = '<option value="">— nenhum —</option>' + state.pedidos.map(p => {
    const s = pedidoStats(p);
    return `<option value="${p.id}">${escapeHtml(p.numero)}${p.fornecedor ? ' · ' + escapeHtml(p.fornecedor) : ''} — saldo ${fmtT(s.saldoQtd)}</option>`;
  }).join('');
  if (selectedId) sel.value = selectedId;
}

let entregaAnexoNomeAtual = null;

function openEntregaModal(id) {
  refreshEntregaPedidoOptions();
  document.getElementById('entregaEditId').value = id || '';
  const isEdit = !!id;
  document.getElementById('modalEntregaTitle').textContent = isEdit ? 'Editar Entrega' : 'Nova Entrega';
  document.getElementById('entregaAnexo').value = '';
  document.getElementById('entregaAnexoReport').classList.remove('show');
  document.getElementById('entregaAnexoReport').innerHTML = '';
  if (isEdit) {
    const e = state.entregas.find(x => String(x.id) === String(id));
    document.getElementById('entregaData').value = e.data || '';
    document.getElementById('entregaNf').value = e.nf || '';
    document.getElementById('entregaPedido').value = e.pedidoId || '';
    document.getElementById('entregaQtd').value = e.qtd;
    document.getElementById('entregaValor').value = e.valor;
    document.getElementById('entregaLocal').value = e.local || '';
    document.getElementById('entregaDataEntrega').value = e.dataEntrega || '';
    entregaAnexoNomeAtual = e.anexoNome || null;
    document.getElementById('entregaAnexoStatus').textContent = entregaAnexoNomeAtual ? `📄 Anexo atual: ${entregaAnexoNomeAtual}` : '';
    document.getElementById('entregaAnexoStatus').className = 'attach-status';
  } else {
    document.getElementById('entregaData').value = todayIso();
    document.getElementById('entregaNf').value = '';
    document.getElementById('entregaPedido').value = '';
    document.getElementById('entregaQtd').value = '';
    document.getElementById('entregaValor').value = '';
    document.getElementById('entregaLocal').value = '';
    document.getElementById('entregaDataEntrega').value = '';
    entregaAnexoNomeAtual = null;
    document.getElementById('entregaAnexoStatus').textContent = '';
    document.getElementById('entregaAnexoStatus').className = 'attach-status';
  }
  updateEntregaPreview();
  openModal('modalEntrega');
}

// Esconde o campo Valor (R$) de entregas/devoluções quando o pedido
// vinculado é controlado apenas por quantidade — o valor fica zerado.
function syncValorPorControle(valorId, pedidoId) {
  const input = document.getElementById(valorId);
  const field = input.closest('.field');
  const p = pedidoId ? pedidoById(pedidoId) : null;
  const soQtd = soQuantidade(p);
  field.style.display = soQtd ? 'none' : '';
  if (soQtd) input.value = '0';
  else if (input.value === '0') input.value = '';
  let hint = field.parentElement.nextElementSibling;
  if (!hint || !hint.classList || !hint.classList.contains('so-qtd-hint')) {
    hint = document.createElement('div');
    hint.className = 'so-qtd-hint';
    field.parentElement.after(hint);
  }
  hint.textContent = soQtd ? `Pedido ${p.numero} é controlado apenas por quantidade — sem valor em R$.` : '';
  hint.style.display = soQtd ? '' : 'none';
}
function updateEntregaPreview() {
  syncValorPorControle('entregaValor', document.getElementById('entregaPedido').value);
  const pedidoId = document.getElementById('entregaPedido').value;
  const qtd = Number(document.getElementById('entregaQtd').value || 0);
  const p = pedidoId ? pedidoById(pedidoId) : null;
  const previewEl = document.getElementById('entregaSaldoPreview');
  if (!p) { previewEl.textContent = ''; return; }
  const s = pedidoStats(p);
  const editId = document.getElementById('entregaEditId').value;
  const already = editId ? Number(state.entregas.find(x=>String(x.id)===String(editId))?.qtd || 0) : 0;
  const saldoDepois = s.saldoQtd + already - qtd;
  previewEl.innerHTML = `Saldo do pedido ${escapeHtml(p.numero)} após esta entrega: <b class="tabular" style="color:${saldoDepois < 0 ? 'var(--red)' : 'var(--text)'}">${fmtT(saldoDepois)}</b>`;
}
document.getElementById('entregaPedido').addEventListener('change', () => {
  const pedidoId = document.getElementById('entregaPedido').value;
  const qtdField = document.getElementById('entregaQtd');
  const valorField = document.getElementById('entregaValor');
  const p = pedidoId ? pedidoById(pedidoId) : null;
  if (p && !soQuantidade(p) && qtdField.value && !valorField.value) {
    valorField.value = (Number(qtdField.value) * p.precoTon).toFixed(2);
  }
  updateEntregaPreview();
});
document.getElementById('entregaQtd').addEventListener('input', () => {
  const pedidoId = document.getElementById('entregaPedido').value;
  const p = pedidoId ? pedidoById(pedidoId) : null;
  const qtd = Number(document.getElementById('entregaQtd').value || 0);
  if (p && !soQuantidade(p)) document.getElementById('entregaValor').value = (qtd * p.precoTon).toFixed(2);
  updateEntregaPreview();
});

// Entrega já cadastrada com a mesma NF no mesmo pedido (ignora zeros à esquerda e a própria entrega em edição)
function entregaDuplicada(nf, pedidoId, ignorarId) {
  const nfNorm = String(nf || '').trim().replace(/^0+/, '');
  if (!nfNorm) return null;
  return state.entregas.find(e =>
    String(e.id) !== String(ignorarId || '') &&
    String(e.nf || '').trim().replace(/^0+/, '') === nfNorm &&
    String(e.pedidoId || '') === String(pedidoId || '')
  ) || null;
}

document.getElementById('btnSalvarEntrega').addEventListener('click', async () => {
  const id = document.getElementById('entregaEditId').value;
  const data = document.getElementById('entregaData').value;
  const nf = document.getElementById('entregaNf').value.trim();
  const pedidoId = document.getElementById('entregaPedido').value || null;
  const qtd = Number(document.getElementById('entregaQtd').value);
  const valor = Number(document.getElementById('entregaValor').value);
  const local = document.getElementById('entregaLocal').value.trim();
  const dataEntrega = document.getElementById('entregaDataEntrega').value;

  if (!data) { toast('Informe a data do registro'); return; }
  if (!(qtd > 0)) { toast('Informe a quantidade entregue'); return; }
  if (!local) { toast('Informe o local de entrega'); return; }

  const dup = entregaDuplicada(nf, pedidoId, id);
  if (dup) {
    const p = pedidoId ? pedidoById(pedidoId) : null;
    toast(`A NF ${dup.nf} já está cadastrada${p ? ' no pedido ' + p.numero : ''} (registro de ${fmtDate(dup.data)}). Entrega não salva.`);
    return;
  }

  if (pedidoId) {
    const p = pedidoById(pedidoId);
    const s = pedidoStats(p);
    const already = id ? Number(state.entregas.find(x=>String(x.id)===String(id))?.qtd || 0) : 0;
    const saldoDepois = s.saldoQtd + already - qtd;
    if (saldoDepois < -0.0001) {
      if (!confirm(`Esta entrega excede o saldo do pedido ${p.numero} em ${fmtT(Math.abs(saldoDepois))}. Salvar mesmo assim?`)) return;
    }
  }

  const payload = { data, nf, pedidoId, qtd, valor, local, dataEntrega, anexoNome: entregaAnexoNomeAtual };
  const btn = document.getElementById('btnSalvarEntrega');
  btn.disabled = true;
  const ok = id ? await updateCapEntrega(id, payload) : await insertCapEntrega(payload);
  btn.disabled = false;
  if (!ok) return;

  toast(id ? 'Entrega atualizada' : 'Entrega cadastrada');
  closeModal('modalEntrega');
  await reloadCapData();
  renderAll();
});

async function deleteEntrega(id) {
  if (!confirm('Excluir esta entrega?')) return;
  const ok = await deleteCapEntregaDb(id);
  if (!ok) return;
  await reloadCapData();
  renderAll();
  toast('Entrega excluída');
}

/* ============ DEVOLUÇÕES / ESTORNO: CRUD ============ */
if (!Array.isArray(state.devolucoes)) state.devolucoes = [];

document.getElementById('btnNovaDevolucao').addEventListener('click', () => openDevolucaoModal(null));

function estornarEntrega(entregaId) {
  openDevolucaoModal(null, entregaId);
}

let devolucaoAnexoNomeAtual = null;

function refreshDevolucaoPedidoOptions(selectedId) {
  const sel = document.getElementById('devolucaoPedido');
  sel.innerHTML = '<option value="">— nenhum —</option>' + state.pedidos.map(p => {
    const s = pedidoStats(p);
    return `<option value="${p.id}">${escapeHtml(p.numero)}${p.fornecedor ? ' · ' + escapeHtml(p.fornecedor) : ''} — entregue líq. ${fmtT(s.entregueQtd)}</option>`;
  }).join('');
  if (selectedId) sel.value = selectedId;
}

function refreshDevolucaoEntregaOptions(pedidoId, selectedId) {
  const sel = document.getElementById('devolucaoEntrega');
  const editId = document.getElementById('devolucaoEditId').value;
  const candidatas = state.entregas
    .filter(e => !pedidoId || String(e.pedidoId) === String(pedidoId))
    .filter(e => {
      const jaDevolvido = devolvidoQtdDaEntrega(e.id, editId || null);
      return jaDevolvido < Number(e.qtd||0) - 0.0001;
    });
  sel.innerHTML = '<option value="">— não vinculada a uma entrega específica —</option>' + candidatas.map(e => {
    const disponivel = Number(e.qtd||0) - devolvidoQtdDaEntrega(e.id, editId || null);
    return `<option value="${e.id}">NF ${escapeHtml(e.nf||'—')} · ${fmtDate(e.data)} · ${escapeHtml(e.local||'—')} — disponível p/ devolução ${fmtT(disponivel)}</option>`;
  }).join('');
  if (selectedId) sel.value = selectedId;
}

function openDevolucaoModal(id, fromEntregaId) {
  document.getElementById('devolucaoEditId').value = id || '';
  const isEdit = !!id;
  document.getElementById('modalDevolucaoTitle').textContent = isEdit ? 'Editar Devolução / Estorno' : 'Nova Devolução / Estorno';
  document.getElementById('devolucaoAnexo').value = '';
  document.getElementById('devolucaoAnexoReport').classList.remove('show');
  document.getElementById('devolucaoAnexoReport').innerHTML = '';

  if (isEdit) {
    const d = state.devolucoes.find(x => String(x.id) === String(id));
    refreshDevolucaoPedidoOptions(d.pedidoId);
    refreshDevolucaoEntregaOptions(d.pedidoId, d.entregaId);
    document.getElementById('devolucaoData').value = d.data || '';
    document.getElementById('devolucaoNf').value = d.nf || '';
    document.getElementById('devolucaoQtd').value = d.qtd;
    document.getElementById('devolucaoValor').value = d.valor;
    document.getElementById('devolucaoLocal').value = d.local || '';
    document.getElementById('devolucaoDataDevolucao').value = d.dataDevolucao || '';
    document.getElementById('devolucaoMotivo').value = d.motivo || '';
    devolucaoAnexoNomeAtual = d.anexoNome || null;
    document.getElementById('devolucaoAnexoStatus').textContent = devolucaoAnexoNomeAtual ? `📄 Anexo atual: ${devolucaoAnexoNomeAtual}` : '';
    document.getElementById('devolucaoAnexoStatus').className = 'attach-status';
  } else if (fromEntregaId) {
    const e = state.entregas.find(x => String(x.id) === String(fromEntregaId));
    const disponivel = e ? Number(e.qtd||0) - devolvidoQtdDaEntrega(e.id) : 0;
    refreshDevolucaoPedidoOptions(e ? e.pedidoId : '');
    refreshDevolucaoEntregaOptions(e ? e.pedidoId : '', fromEntregaId);
    document.getElementById('devolucaoData').value = todayIso();
    document.getElementById('devolucaoNf').value = '';
    document.getElementById('devolucaoQtd').value = disponivel > 0 ? disponivel.toFixed(2) : '';
    const p = e ? pedidoById(e.pedidoId) : null;
    document.getElementById('devolucaoValor').value = (p && !soQuantidade(p) && disponivel > 0) ? (disponivel * p.precoTon).toFixed(2) : '';
    document.getElementById('devolucaoLocal').value = e ? (e.local || '') : '';
    document.getElementById('devolucaoDataDevolucao').value = todayIso();
    document.getElementById('devolucaoMotivo').value = 'Estorno da entrega NF ' + (e ? e.nf : '');
    devolucaoAnexoNomeAtual = null;
    document.getElementById('devolucaoAnexoStatus').textContent = '';
    document.getElementById('devolucaoAnexoStatus').className = 'attach-status';
  } else {
    refreshDevolucaoPedidoOptions('');
    refreshDevolucaoEntregaOptions('', '');
    document.getElementById('devolucaoData').value = todayIso();
    document.getElementById('devolucaoNf').value = '';
    document.getElementById('devolucaoQtd').value = '';
    document.getElementById('devolucaoValor').value = '';
    document.getElementById('devolucaoLocal').value = '';
    document.getElementById('devolucaoDataDevolucao').value = '';
    document.getElementById('devolucaoMotivo').value = '';
    devolucaoAnexoNomeAtual = null;
    document.getElementById('devolucaoAnexoStatus').textContent = '';
    document.getElementById('devolucaoAnexoStatus').className = 'attach-status';
  }
  updateDevolucaoPreview();
  openModal('modalDevolucao');
}

document.getElementById('devolucaoPedido').addEventListener('change', () => {
  const pedidoId = document.getElementById('devolucaoPedido').value;
  refreshDevolucaoEntregaOptions(pedidoId, '');
  updateDevolucaoPreview();
});
document.getElementById('devolucaoEntrega').addEventListener('change', () => {
  const entregaId = document.getElementById('devolucaoEntrega').value;
  const e = entregaId ? state.entregas.find(x => String(x.id) === String(entregaId)) : null;
  if (e) {
    const editId = document.getElementById('devolucaoEditId').value;
    const disponivel = Number(e.qtd||0) - devolvidoQtdDaEntrega(e.id, editId || null);
    const qtdField = document.getElementById('devolucaoQtd');
    if (!qtdField.value) qtdField.value = disponivel > 0 ? disponivel.toFixed(2) : '';
    const p = pedidoById(e.pedidoId);
    const valorField = document.getElementById('devolucaoValor');
    if (!valorField.value && p && !soQuantidade(p)) valorField.value = (Number(qtdField.value||0) * p.precoTon).toFixed(2);
    if (!document.getElementById('devolucaoLocal').value) document.getElementById('devolucaoLocal').value = e.local || '';
  }
  updateDevolucaoPreview();
});
document.getElementById('devolucaoQtd').addEventListener('input', updateDevolucaoPreview);

function updateDevolucaoPreview() {
  syncValorPorControle('devolucaoValor', document.getElementById('devolucaoPedido').value);
  const pedidoId = document.getElementById('devolucaoPedido').value;
  const entregaId = document.getElementById('devolucaoEntrega').value;
  const qtd = Number(document.getElementById('devolucaoQtd').value || 0);
  const previewEl = document.getElementById('devolucaoSaldoPreview');
  const editId = document.getElementById('devolucaoEditId').value;

  if (entregaId) {
    const e = state.entregas.find(x => String(x.id) === String(entregaId));
    const disponivel = e ? Number(e.qtd||0) - devolvidoQtdDaEntrega(entregaId, editId || null) : 0;
    const excede = qtd > disponivel + 0.0001;
    previewEl.innerHTML = `Disponível para devolução nesta entrega: <b class="tabular" style="color:${excede ? 'var(--red)' : 'var(--text)'}">${fmtT(disponivel)}</b>${excede ? ' — quantidade informada excede o disponível' : ''}`;
    return;
  }
  if (pedidoId) {
    const p = pedidoById(pedidoId);
    const s = p ? pedidoStats(p) : null;
    if (s) {
      previewEl.innerHTML = `Saldo do pedido ${escapeHtml(p.numero)} após esta devolução: <b class="tabular">${fmtT(s.saldoQtd + qtd)}</b>`;
      return;
    }
  }
  previewEl.textContent = '';
}

document.getElementById('btnSalvarDevolucao').addEventListener('click', async () => {
  const id = document.getElementById('devolucaoEditId').value;
  const data = document.getElementById('devolucaoData').value;
  const nf = document.getElementById('devolucaoNf').value.trim();
  const pedidoId = document.getElementById('devolucaoPedido').value || null;
  const entregaId = document.getElementById('devolucaoEntrega').value || null;
  const qtd = Number(document.getElementById('devolucaoQtd').value);
  const valor = Number(document.getElementById('devolucaoValor').value);
  const local = document.getElementById('devolucaoLocal').value.trim();
  const dataDevolucao = document.getElementById('devolucaoDataDevolucao').value;
  const motivo = document.getElementById('devolucaoMotivo').value.trim();

  if (!data) { toast('Informe a data do registro'); return; }
  if (!(qtd > 0)) { toast('Informe a quantidade devolvida'); return; }

  if (entregaId) {
    const e = state.entregas.find(x => String(x.id) === String(entregaId));
    const disponivel = e ? Number(e.qtd||0) - devolvidoQtdDaEntrega(entregaId, id || null) : 0;
    if (qtd > disponivel + 0.0001) {
      if (!confirm(`Esta devolução excede a quantidade disponível da entrega NF ${e ? e.nf : ''} em ${fmtT(qtd - disponivel)}. Salvar mesmo assim?`)) return;
    }
  }

  const payload = { data, nf, pedidoId, entregaId, qtd, valor, local, dataDevolucao, motivo, anexoNome: devolucaoAnexoNomeAtual };
  const btn = document.getElementById('btnSalvarDevolucao');
  btn.disabled = true;
  const ok = id ? await updateCapDevolucao(id, payload) : await insertCapDevolucao(payload);
  btn.disabled = false;
  if (!ok) return;

  toast(id ? 'Devolução atualizada' : 'Devolução/estorno registrado');
  closeModal('modalDevolucao');
  await reloadCapData();
  renderAll();
});

async function deleteDevolucao(id) {
  if (!confirm('Excluir esta devolução/estorno? O saldo do pedido e o estoque voltarão a considerar a entrega original integralmente.')) return;
  const ok = await deleteCapDevolucaoDb(id);
  if (!ok) return;
  await reloadCapData();
  renderAll();
  toast('Devolução excluída');
}

/* ============ FILTERS ============ */
['filtroPedido','filtroObra','filtroBusca'].forEach(id => {
  document.getElementById(id).addEventListener('input', renderEntregas);
  document.getElementById(id).addEventListener('change', renderEntregas);
});

document.getElementById('dashFiltroFornecedor').addEventListener('change', renderDashboard);
document.getElementById('dashFiltroPedido').addEventListener('change', renderDashboard);
document.querySelectorAll('.capExibirConcluidos').forEach(cb => cb.addEventListener('change', () => {
  document.querySelectorAll('.capExibirConcluidos').forEach(o => { o.checked = cb.checked; });
  document.getElementById('relIncluirConcluidos').checked = cb.checked;
  renderDashboard();
  renderPedidos();
}));
['fornFiltroFornecedor','fornFiltroObra','fornFiltroSituacao','fornFiltroDe','fornFiltroAte'].forEach(id => {
  document.getElementById(id).addEventListener('change', renderResumoFornecedor);
});
document.getElementById('fornBtnLimpar').addEventListener('click', () => {
  ['fornFiltroFornecedor','fornFiltroObra','fornFiltroSituacao','fornFiltroDe','fornFiltroAte'].forEach(id => { document.getElementById(id).value = ''; });
  renderResumoFornecedor();
});
document.getElementById('fornTbody').addEventListener('click', ev => {
  const tr = ev.target.closest('.forn-row');
  if (!tr) return;
  const nome = tr.dataset.forn;
  if (fornAbertos.has(nome)) fornAbertos.delete(nome); else fornAbertos.add(nome);
  renderResumoFornecedor();
});

/* ============ EXCEL EXPORT ============ */
function exportXlsx() {
  const wb = XLSX.utils.book_new();

  const pedidosRows = state.pedidos.map(p => {
    const s = pedidoStats(p);
    return {
      'Pedido': p.numero, 'Fornecedor': p.fornecedor || '', 'Controle': s.soQtd ? 'Apenas quantidade' : 'Quantidade e valor',
      'Preço/t (R$)': s.soQtd ? '' : p.precoTon, 'Qtd. contratada (t)': p.qtdContratada,
      'Valor total (R$)': s.valorTotal, 'Entregue bruto (t)': s.entregueQtdBruto, 'Devolvido (t)': s.devolvidoQtd,
      'Entregue líquido (t)': s.entregueQtd, 'Entregue líquido (R$)': s.entregueValor,
      'Saldo devolvido pelo fornecedor (t)': s.saldoDevQtd || '', 'Saldo devolvido pelo fornecedor (R$)': s.saldoDevValor || '',
      'Data devolução do saldo': p.saldoDev ? (p.saldoDev.data || '') : '',
      'Saldo (t)': s.saldoQtd, 'Saldo (R$)': s.saldoValor, 'Situação': s.concluido ? 'Concluído' : 'Em aberto',
      'Data recebimento': p.dataRecebimento || ''
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pedidosRows), 'Pedidos de Compra');

  const entregasRows = getAllEntregasSorted().map(e => {
    const p = pedidoById(e.pedidoId);
    return {
      'Data': e.data, 'Nº NF': e.nf, 'Pedido': p ? p.numero : '', 'Qtd (t)': e.qtd,
      'Local de entrega': e.local, 'Data de entrega': e.dataEntrega, 'Valor (R$)': e.valor,
      'Devolvido desta entrega (t)': devolvidoQtdDaEntrega(e.id)
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(entregasRows), 'Entregas');

  const devolucoesRows = (state.devolucoes||[]).slice().sort((a,b) => (a.data||'').localeCompare(b.data||'')).map(d => {
    const p = pedidoById(d.pedidoId);
    const entOrig = d.entregaId ? state.entregas.find(e => String(e.id) === String(d.entregaId)) : null;
    return {
      'Data': d.data, 'Nº NF devolução': d.nf || '', 'Pedido': p ? p.numero : '',
      'Entrega estornada (NF)': entOrig ? entOrig.nf : '', 'Qtd. devolvida (t)': d.qtd,
      'Valor (R$)': d.valor, 'Local': d.local || '', 'Data devolução': d.dataDevolucao || '', 'Motivo': d.motivo || ''
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(devolucoesRows), 'Devoluções');

  const estoqueRows = estoqueLedger().map(r => ({
    'Data': r.data || '', 'Evento': r.desc, 'Movimento (t)': r.mov, 'Saldo (t)': r.saldo, 'Saldo (R$)': r.saldoValor
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(estoqueRows), 'Estoque');

  const resumoRows = resumoPorObra().map(o => ({
    'Obra': o.local, 'Nº entregas': o.count, 'Qtd líquida (t)': o.qtd, 'Devolvido (t)': o.devolvidoQtd, 'Valor líquido (R$)': o.valor
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumoRows), 'Resumo por Obra');

  const fornRows = resumoPorFornecedor().map(x => ({
    'Fornecedor': x.nome, 'Pedidos': x.pedidos.map(d => d.p.numero).join(', '), 'Qtd. contratada (t)': x.contratado,
    'Valor contratado (R$)': x.valorContratado, 'Entregue líquido (t)': x.entregueQtd, 'Devolvido (t)': x.devolvidoQtd,
    'Valor entregue (R$)': x.entregueValor, 'Saldo (t)': x.saldoQtd, 'Saldo (R$)': x.saldoValor,
    'Preço médio/t (R$)': x.precoMedio, 'Execução (%)': Number(x.pct.toFixed(1))
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(fornRows), 'Resumo por Fornecedor');

  const stamp = todayIso();
  XLSX.writeFile(wb, `saldo_cap_${stamp}.xlsx`);
  toast('Excel exportado');
}
function getAllEntregasSorted() {
  return state.entregas.slice().sort((a,b) => (a.data||'').localeCompare(b.data||''));
}
document.getElementById('btnExportXlsx').addEventListener('click', () => {
  comXLSX(exportXlsx);
});
document.getElementById('btnExportXlsx2').addEventListener('click', () => {
  comXLSX(exportXlsx);
});

/* ============ RELATÓRIO EM A4 (mesmo formato do Controle de Crédito entre Obras) ============ */
// Por padrão o relatório traz só pedidos com saldo em aberto; um pedido escolhido no filtro sai sempre.
function relRecorte(fornecedor, pedidoId, incluirConcluidos) {
  return { fornecedor: fornecedor || '', pedidoId: pedidoId || '', soAbertos: !pedidoId && !incluirConcluidos };
}
function buildReportHtml(fornecedor, pedidoId, incluirConcluidos) {
  const f = relRecorte(fornecedor, pedidoId, incluirConcluidos);
  const concluidosFora = f.soAbertos
    ? comRecorte({ fornecedor: f.fornecedor }, () => state.pedidos.filter(p => pedidoStats(p).concluido).length) : 0;
  return comRecorte(f, () => buildReportHtmlConteudo(f.fornecedor, f.pedidoId, concluidosFora));
}
function buildReportHtmlConteudo(fornecedorFiltro, pedidoFiltro, concluidosFora) {
  const e = escapeHtml;
  const pc = (v,t) => t>0 ? (v/t*100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%' : '0%';
  const rs = (p, v) => soQuantidade(p) ? '—' : fmtR(v);

  let gQ=0,gV=0,gE=0,gEV=0,gD=0,gS=0,gSV=0;
  const blocos = state.pedidos.slice()
    .sort((a,b)=>String(a.numero).localeCompare(String(b.numero),'pt-BR',{numeric:true}))
    .map(p=>{
      const s = pedidoStats(p);
      gQ += p.qtdContratada; gV += s.valorTotal; gE += s.entregueQtd; gEV += s.entregueValor;
      gD += s.devolvidoQtd; gS += s.saldoQtd; gSV += s.saldoValor;
      const pe = p.qtdContratada>0 ? Math.min(100, Math.max(0, s.entregueQtd/p.qtdContratada*100)) : 0;
      // Entregas e devoluções do pedido em ordem de data, com o saldo do pedido após cada uma.
      const movs = [
        ...entregasDoPedido(p.id).map(x=>({ ...x, tipo:'ent', sinal:-1 })),
        ...devolucoesDoPedido(p.id).map(x=>({ ...x, tipo:'dev', sinal:1 }))
      ].sort((a,b)=>(a.data||'').localeCompare(b.data||'') || (a.tipo==='ent'?-1:1));
      if (p.saldoDev) movs.push({ tipo:'sdev', sinal:-1, data: p.saldoDev.data, nf: '', qtd: s.saldoDevQtd, valor: s.saldoDevValor, motivo: p.saldoDev.obs, pedidoId: p.id });
      let saldo = p.qtdContratada;
      const linhas = movs.map(m=>{
        if (m.tipo==='sdev') {
          saldo -= Number(m.qtd||0);
          return `<tr>
          <td>${fmtDate(m.data)}</td>
          <td><b>—</b></td>
          <td><span class="st res">Saldo devolvido</span></td>
          <td>Devolução do saldo pelo fornecedor${m.motivo?`<div class="mut">${e(m.motivo)}</div>`:''}</td>
          <td class="n">−${fmtT(m.qtd)}</td>
          <td class="n">${rs(p, m.valor)}</td>
          <td class="n"><b>${fmtT(saldo)}</b></td></tr>`;
        }
        saldo += m.sinal * Number(m.qtd||0);
        const entOrig = m.tipo==='dev' && m.entregaId ? state.entregas.find(x=>String(x.id)===String(m.entregaId)) : null;
        const obs = m.tipo==='dev'
          ? [entOrig ? 'Estorno da NF '+e(entOrig.nf) : '', m.motivo ? e(m.motivo) : ''].filter(Boolean).join(' · ')
          : (m.dataEntrega ? 'Entregue na obra em '+fmtDate(m.dataEntrega) : '');
        return `<tr>
          <td>${fmtDate(m.data)}</td>
          <td><b>${e(m.nf||'—')}</b></td>
          <td><span class="st ${m.tipo==='ent'?'ok':'res'}">${m.tipo==='ent'?'Entrega':'Devolução'}</span></td>
          <td>${e(m.local||'—')}${obs?`<div class="mut">${obs}</div>`:''}</td>
          <td class="n">${m.tipo==='dev'?'+':''}${fmtT(m.qtd)}</td>
          <td class="n">${rs(p, valorEfetivo(m))}</td>
          <td class="n"><b>${fmtT(saldo)}</b></td></tr>`;
      }).join('');
      return `<section class="cred">
        <div class="ch">
          <div><div class="who">Pedido ${e(p.numero)} <span class="mut">·</span> ${e(fornNome(p))}</div>
            <div class="mut">${s.soQtd ? 'Apenas quantidade (sem valores em R$)' : fmtR(p.precoTon)+'/t'} · recebido ${p.dataRecebimento ? 'em '+fmtDate(p.dataRecebimento) : 'antes do período'}</div></div>
          <div class="cv">${fmtT(p.qtdContratada)}${s.soQtd ? '' : `<div class="mut">${fmtR(s.valorTotal)}</div>`}</div>
        </div>
        <div class="bar"><i class="f" style="width:${pe}%"></i></div>
        <div class="eq"><span><i class="d f"></i>Entregue (líquido) <b>${fmtT(s.entregueQtd)}</b>${s.soQtd?'':` · ${fmtR(s.entregueValor)}`} (${pc(s.entregueQtd,p.qtdContratada)})</span>${s.devolvidoQtd>0?`<span><i class="d r"></i>Devolvido <b>${fmtT(s.devolvidoQtd)}</b></span>`:''}${s.saldoDevQtd>0?`<span><i class="d r"></i>Saldo devolvido pelo fornecedor <b>${fmtT(s.saldoDevQtd)}</b>${s.soQtd?'':` · ${fmtR(s.saldoDevValor)}`}</span>`:''}<span><i class="d l"></i>Saldo a entregar <b>${fmtT(s.saldoQtd)}</b>${s.soQtd?'':` · ${fmtR(s.saldoValor)}`} (${pc(Math.max(0,s.saldoQtd),p.qtdContratada)})</span></div>
        ${movs.length ? `<table><colgroup><col style="width:10%"><col style="width:12%"><col style="width:11%"><col style="width:27%"><col style="width:12%"><col style="width:15%"><col style="width:13%"></colgroup>
          <thead><tr><th>Data</th><th>NF</th><th>Movimento</th><th>Local / observação</th><th class="n">Qtd.</th><th class="n">Valor</th><th class="n">Saldo do pedido</th></tr></thead>
          <tbody>${linhas}</tbody>
          <tfoot><tr><td colspan="4">Entregue líquido · saldo final</td><td class="n">${fmtT(s.entregueQtd)}</td><td class="n">${rs(p, s.entregueValor)}</td><td class="n">${fmtT(s.saldoQtd)}</td></tr></tfoot></table>`
        : '<div class="mut" style="padding:6px 0">Nenhuma entrega registrada neste pedido.</div>'}
      </section>`;
    }).join('');

  const fornResumo = fornecedorFiltro ? [] : resumoPorFornecedor();
  const fornHtml = fornResumo.length > 1 ? `<h2>Resumo por fornecedor</h2>
    <table class="sm"><thead><tr><th>Fornecedor</th><th class="n">Pedidos</th><th class="n">Contratado</th><th class="n">Entregue líq.</th><th class="n">Devolvido</th><th class="n">Saldo</th><th class="n">Saldo (R$)</th><th class="n">Execução</th></tr></thead>
    <tbody>${fornResumo.map(x=>`<tr><td>${e(x.nome)}</td><td class="n">${x.pedidos.length}</td><td class="n">${fmtT(x.contratado)}</td><td class="n">${fmtT(x.entregueQtd)}</td><td class="n">${x.devolvidoQtd>0?fmtT(x.devolvidoQtd):'—'}</td><td class="n">${fmtT(x.saldoQtd)}</td><td class="n">${fmtR(x.saldoValor)}</td><td class="n">${x.pct.toFixed(1).replace('.',',')}%</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Total</td><td class="n">${fornResumo.reduce((a,x)=>a+x.pedidos.length,0)}</td><td class="n">${fmtT(gQ)}</td><td class="n">${fmtT(gE)}</td><td class="n">${gD>0?fmtT(gD):'—'}</td><td class="n">${fmtT(gS)}</td><td class="n">${fmtR(gSV)}</td><td></td></tr></tfoot></table>` : '';

  const obras = resumoPorObra();
  const tQO = obras.reduce((s,o)=>s+o.qtd,0);
  const obrasHtml = obras.length ? `<h2>Fornecimento por obra</h2>
    <table class="sm"><thead><tr><th>Obra / local de entrega</th><th class="n">Entregas</th><th class="n">Qtd. líquida</th><th class="n">Devolvido</th><th class="n">Valor líquido</th><th class="n">% do total</th></tr></thead>
    <tbody>${obras.map(o=>`<tr><td>${e(o.local)}</td><td class="n">${o.count}</td><td class="n">${fmtT(o.qtd)}</td><td class="n">${o.devolvidoQtd>0?fmtT(o.devolvidoQtd):'—'}</td><td class="n">${fmtR(o.valor)}</td><td class="n">${pc(o.qtd,tQO)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td>Total</td><td class="n">${state.entregas.length}</td><td class="n">${fmtT(tQO)}</td><td class="n">${fmtT(obras.reduce((s,o)=>s+o.devolvidoQtd,0))}</td><td class="n">${fmtR(obras.reduce((s,o)=>s+o.valor,0))}</td><td class="n">100%</td></tr></tfoot></table>` : '';

  const ledger = estoqueLedger();
  const estoque = ledger.length ? ledger[ledger.length-1].saldo : 0;
  const agora = new Date();
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Controle de Saldo CAP${fornecedorFiltro ? ' · '+e(fornecedorFiltro) : ''} · ${e(todayIso())}</title><style>
    @page{size:A4 portrait;margin:11mm 10mm 12mm;}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
    body{font-family:Inter,"Segoe UI",Arial,sans-serif;font-size:8.6pt;color:#1d2228;margin:0;}
    h1{font-size:14pt;margin:0;font-weight:700;letter-spacing:.2px;}
    h2{font-size:10pt;margin:12px 0 4px;break-after:avoid;}
    .top{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1d2228;padding-bottom:5px;margin-bottom:8px;}
    .top .mut{text-align:right;}
    .mut{color:#667080;font-size:7.6pt;line-height:1.35;}
    .kp{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:0 0 8px;}
    .kp div{border:1px solid #d5d9df;border-radius:4px;padding:5px 7px;}
    .kp b{display:block;font-size:10.5pt;margin-top:1px;}
    .leg{font-size:7.4pt;color:#4b5563;margin:0 0 9px;line-height:1.45;}
    .cred{border:1px solid #cfd4da;border-radius:5px;padding:7px 8px 6px;margin:0 0 9px;break-inside:auto;}
    .ch{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;break-after:avoid;}
    .who{font-weight:700;font-size:9.6pt;}
    .cv{font-weight:700;font-size:11pt;white-space:nowrap;text-align:right;}
    .bar{display:flex;height:6px;background:#d6dae0;border-radius:3px;overflow:hidden;margin:5px 0 4px;}
    .bar i{display:block;height:100%;} .f{background:#2e7d32;} .r{background:#f2a900;} .l{background:#d6dae0;}
    .eq{display:flex;flex-wrap:wrap;gap:3px 14px;font-size:7.8pt;margin-bottom:5px;}
    .d{display:inline-block;width:7px;height:7px;border-radius:2px;margin-right:4px;vertical-align:0;}
    table{width:100%;border-collapse:collapse;table-layout:fixed;}
    th{font-size:7pt;text-transform:uppercase;letter-spacing:.3px;color:#4b5563;text-align:left;border-bottom:1px solid #9aa3ad;padding:3px 4px;}
    td{padding:4px 4px;border-bottom:1px solid #e3e6ea;vertical-align:top;word-wrap:break-word;overflow-wrap:anywhere;}
    table.sm{table-layout:auto;}
    tr{break-inside:avoid;}
    thead{display:table-header-group;}
    .n{text-align:right;}
    td.n{white-space:nowrap;font-size:8pt;}
    tfoot td{font-weight:700;border-top:1px solid #9aa3ad;border-bottom:0;}
    .st{display:inline-block;font-size:7pt;font-weight:700;padding:1px 5px;border-radius:7px;}
    .st.ok{background:#e3f2e5;color:#2e7d32;} .st.res{background:#fff3d6;color:#8a6100;}
    .foot{margin-top:8px;font-size:7pt;color:#8a929c;}
  </style></head><body>
    <div class="top"><div><div class="mut">RAF · Painel de Suprimentos</div><h1>Controle de Saldo — CAP</h1>${fornecedorFiltro?`<div class="mut">Fornecedor: <b>${e(fornecedorFiltro)}</b></div>`:''}${pedidoFiltro && state.pedidos[0]?`<div class="mut">Pedido de compra: <b>${e(state.pedidos[0].numero)}</b></div>`:''}</div>
      <div class="mut">Emitido em ${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}<br>${state.pedidos.length} pedido(s)${fornecedorFiltro||pedidoFiltro?'':' · todos os fornecedores'}${concluidosFora?`<br>${concluidosFora} pedido(s) concluído(s) não incluído(s)`:''}</div></div>
    <div class="kp"><div><span class="mut">Contratado</span><b>${fmtT(gQ)}</b><span class="mut">${fmtR(gV)}</span></div><div><span class="mut">Entregue (líquido)</span><b>${fmtT(gE)}</b><span class="mut">${fmtR(gEV)}${gD>0?` · devolvido ${fmtT(gD)}`:''}</span></div><div><span class="mut">Saldo a entregar</span><b>${fmtT(gS)}</b><span class="mut">${fmtR(gSV)}</span></div><div><span class="mut">Estoque físico atual</span><b>${fmtT(estoque)}</b><span class="mut">${fornecedorFiltro?'em tanque deste fornecedor':'combinado em tanque'}</span></div></div>
    <div class="leg"><i class="d f"></i><b>Entregue</b>: notas fiscais de entrega lançadas no pedido, já descontadas as devoluções. <i class="d r"></i><b>Devolvido</b>: devoluções e estornos, que voltam para o saldo do pedido. <i class="d l"></i><b>Saldo a entregar</b>: quantidade contratada que ainda falta entregar. Pedidos "apenas quantidade" não somam valores em R$.</div>
    ${blocos || `<div class="mut">${concluidosFora ? 'Nenhum pedido com saldo em aberto.' : 'Nenhum pedido de compra cadastrado.'}</div>`}
    ${fornHtml}
    ${obrasHtml}
    <div class="foot">Fonte: pedidos, entregas e devoluções cadastrados no Controle de Saldo CAP no momento da emissão.</div>
  </body></html>`;
}

function atualizarResumoRelatorio() {
  const forn = document.getElementById('relFiltroFornecedor').value;
  const selP = document.getElementById('relFiltroPedido');
  fillPedidoSelect(selP, forn);
  const incl = document.getElementById('relIncluirConcluidos').checked;
  document.getElementById('relIncluirConcluidos').disabled = !!selP.value;
  const info = comRecorte(relRecorte(forn, selP.value, incl), () => ({
    pedidos: state.pedidos.length,
    saldo: state.pedidos.reduce((s,p) => s + pedidoStats(p).saldoQtd, 0)
  }));
  document.getElementById('relFiltroResumo').textContent =
    `${selP.value ? 'Só este pedido' : forn ? 'Só este fornecedor' : 'Relatório geral, com resumo por fornecedor'}: ${info.pedidos} pedido(s)${selP.value || incl ? '' : ' com saldo em aberto'}, saldo a entregar de ${fmtT(info.saldo)}.`;
}
document.getElementById('btnGerarRelatorio').addEventListener('click', () => {
  const sel = document.getElementById('relFiltroFornecedor');
  fillFornecedorSelect(sel);
  // Já abre com o fornecedor escolhido no Dashboard, se houver.
  const dashForn = document.getElementById('dashFiltroFornecedor').value;
  if (dashForn && [...sel.options].some(o => o.value === dashForn)) sel.value = dashForn;
  fillPedidoSelect(document.getElementById('relFiltroPedido'), sel.value);
  document.getElementById('relIncluirConcluidos').checked = exibirConcluidos();
  const dashPed = document.getElementById('dashFiltroPedido').value;
  document.getElementById('relFiltroPedido').value = dashPed && pedidoById(dashPed) ? dashPed : '';
  atualizarResumoRelatorio();
  openModal('modalRelatorio');
});
document.getElementById('relFiltroFornecedor').addEventListener('change', atualizarResumoRelatorio);
document.getElementById('relFiltroPedido').addEventListener('change', atualizarResumoRelatorio);
document.getElementById('relIncluirConcluidos').addEventListener('change', atualizarResumoRelatorio);
document.getElementById('btnConfirmarRelatorio').addEventListener('click', () => {
  const forn = document.getElementById('relFiltroFornecedor').value;
  const html = buildReportHtml(forn, document.getElementById('relFiltroPedido').value, document.getElementById('relIncluirConcluidos').checked);
  closeModal('modalRelatorio');
  // Abre a impressão (ou "Salvar como PDF") em A4, como o relatório de créditos.
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(fr);
  const d = fr.contentWindow.document; d.open(); d.write(html); d.close();
  setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 1500); }, 350);
});

/* ============ LEITURA AUTOMÁTICA DE PDF (Pedido de Compra / Nota Fiscal) ============ */
/* Extração best-effort por padrões de texto — sempre revise os valores antes de salvar. */

function parseNumBR(str) {
  if (!str) return null;
  let s = str.trim();
  if (/\d\.\d{3}(?:[.,]|$)/.test(s) || /,\d{1,2}$/.test(s)) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(',', '.');
  }
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}
function firstMatch(text, patterns) {
  for (const re of patterns) { const m = text.match(re); if (m) return m; }
  return null;
}
function anyDateBR(text) {
  const m = text.match(/(\d{2}\/\d{2}\/\d{4})/);
  return m ? m[1] : null;
}
function dateBRtoIso(dBR) {
  if (!dBR) return null;
  const [d, m, y] = dBR.split('/');
  if (!d || !m || !y) return null;
  return `${y}-${m}-${d}`;
}

async function readPdfText(file) {
  return (await readPdfDoc(file)).text;
}
// Texto corrido + cada trecho com sua posição na página (x, y, largura), para layouts em colunas
async function readPdfDoc(file) {
  await garantirPdf();
  const buf = await file.arrayBuffer();
  const doc = await pdfjsLib.getDocument({ data: buf }).promise;
  let text = '';
  const items = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    text += content.items.map(it => it.str).join(' ') + '\n';
    content.items.forEach(it => {
      if (it.str && it.str.trim()) items.push({ str: it.str.trim(), x: it.transform[4], y: it.transform[5], w: it.width || 0, page: i });
    });
  }
  return { text, items };
}

// Pedido de Compra do Sienge: o nome do fornecedor fica na coluna da esquerda do bloco
// "Dados do fornecedor", quebrado em linhas e intercalado com os rótulos Endereço/CNPJ/IE.
function siengeFornecedor(items) {
  const hdr = items.find(it => /^dados do fornecedor$/i.test(it.str));
  if (!hdr) return null;
  const pag = items.filter(it => it.page === hdr.page);
  const lbl = pag.filter(it => /^endere[çc]o$/i.test(it.str) && Math.abs(it.y - hdr.y) < 4 && it.x > hdr.x)
    .sort((a, b) => a.x - b.x)[0];
  const limX = lbl ? lbl.x : hdr.x + hdr.w + 20;
  const fim = pag.filter(it => /^dados d[ao] (obra|entrega)$|^insumo$/i.test(it.str) && it.y < hdr.y)
    .sort((a, b) => b.y - a.y)[0];
  const minY = fim ? fim.y + 2 : hdr.y - 40;
  const partes = pag.filter(it => it.y < hdr.y - 2 && it.y > minY && it.x + it.w <= limX)
    .sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const nome = partes.map(it => it.str).join(' ').replace(/^\d+\s*-\s*/, '').replace(/\s+/g, ' ').trim();
  return nome ? { value: nome, snippet: partes.map(it => it.str).join(' / ') } : null;
}

// Itens do pedido no formato Sienge: "Insumo ... Qtde. Unid. Pr. unitário ... Preço final"
// seguido de linhas "4738 - CAP ASFALTO   200,0000 t   6.250,0000   0,00 ...   1.250.000,00".
function siengeItens(text) {
  const ini = text.search(/pr\.?\s*unit[aá]rio/i);
  if (ini < 0) return null;
  const fimRel = text.slice(ini).search(/cond\.?\s*pagamento|total\s*das\s*mercadorias|total\s*do\s*pedido/i);
  const trecho = text.slice(ini, fimRel < 0 ? undefined : ini + fimRel);
  const re = /(\d{1,3}(?:\.\d{3})*,\d+)\s+(t|ton|kg)\s+(\d{1,3}(?:\.\d{3})*,\d+)/gi;
  let qtd = 0, total = 0, n = 0, snip = [];
  let m;
  while ((m = re.exec(trecho))) {
    const kg = m[2].toLowerCase() === 'kg';
    let q = parseNumBR(m[1]), pu = parseNumBR(m[3]);
    if (q === null || pu === null) continue;
    if (kg) { q = q / 1000; pu = pu * 1000; }
    qtd += q; total += q * pu; n++; snip.push(m[0].trim());
  }
  if (!n || qtd <= 0) return null;
  return {
    qtd: { value: Math.round(qtd * 10000) / 10000, snippet: snip.join(' | ') },
    preco: { value: Math.round((total / qtd) * 100) / 100, snippet: snip.join(' | '), derived: n > 1 },
  };
}

function extractPedidoFields(text, items) {
  const out = {};
  let m = firstMatch(text, [
    /pedido\s*(?:de\s*compra)?\s*n?[ºo°]?\.?\s*:?\s*(\d{3,8})/i,
    /\b(?:PC|OC)\s*[:\-]?\s*n?[ºo°]?\.?\s*(\d{3,8})/i,
  ]);
  out.numero = m ? { value: m[1], snippet: m[0].trim() } : null;

  m = firstMatch(text, [
    /fornecedor\s*:?\s*([A-Za-zÀ-ÿ0-9.,&\-\/\s]+?)(?=\s+(?:item|material|quantidade|cnpj|endere[çc]o|pedido|data|condi[çc][õo]es|local|valor)\b|$)/i,
  ]);
  out.fornecedor = m && !/^endere[çc]o\b/i.test(m[1].trim()) ? { value: m[1].trim(), snippet: m[0].trim() } : null;
  const fornSienge = items ? siengeFornecedor(items) : null;
  if (fornSienge) out.fornecedor = fornSienge;

  m = firstMatch(text, [
    /quantidade\s*(?:contratada)?\s*:?\s*([\d.,]+)\s*(?:t\b|ton)/i,
    /qtd\.?\s*(?:contratada)?\s*:?\s*([\d.,]+)/i,
  ]);
  out.qtdContratada = m ? { value: parseNumBR(m[1]), snippet: m[0].trim() } : null;

  m = firstMatch(text, [
    /(?:pre[çc]o|valor)\s*(?:unit[aá]rio)?\s*(?:\(?r\$\s*\/\s*t(?:on)?\)?|por\s*ton(?:elada)?|\/\s*ton(?:elada)?)\s*:?\s*r?\$?\s*([\d.,]+)/i,
  ]);
  out.precoTon = m ? { value: parseNumBR(m[1]), snippet: m[0].trim() } : null;

  const itensSienge = siengeItens(text);
  if (itensSienge) {
    out.qtdContratada = itensSienge.qtd;
    out.precoTon = itensSienge.preco;
  }

  m = firstMatch(text, [
    /valor\s*total\s*(?:do\s*pedido)?\s*:?\s*r?\$?\s*([\d.,]+)/i,
    /total\s*do\s*pedido\s*:?\s*r?\$?\s*([\d.,]+)/i,
  ]);
  out.valorTotal = m ? { value: parseNumBR(m[1]), snippet: m[0].trim() } : null;

  m = firstMatch(text, [
    /data\s*(?:(?:do\s*)?pedido)?\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
    /emitido\s*em\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
  ]);
  out.data = m ? { value: m[1], snippet: m[0].trim() } : (anyDateBR(text) ? { value: anyDateBR(text), snippet: null, fallback: true } : null);

  // fallback: derive preço/ton from valor total ÷ quantidade quando o preço unitário não aparece no documento
  if (!out.precoTon && out.valorTotal && out.qtdContratada && out.qtdContratada.value > 0) {
    out.precoTon = { value: Math.round((out.valorTotal.value / out.qtdContratada.value) * 100) / 100, snippet: null, derived: true };
  }
  return out;
}

function extractNfFields(text, pedidosConhecidos) {
  const out = {};
  let m = firstMatch(text, [
    /n[uú]mero\s*:?\s*0*(\d{1,9})\s+s[eé]rie/i,
    /nf-?e?\s*n?[ºo°]?\.?\s*:?\s*0*(\d{4,9})\b/i,
    /nota\s*fiscal\s*(?:eletr[oô]nica)?\s*n?[ºo°]?\.?\s*:?\s*0*(\d{1,9})/i,
  ]);
  out.nf = m ? { value: m[1], snippet: m[0].trim() } : null;

  // Tabela de produtos da DANFE: UNID QUANT. VALOR_UNIT. VALOR_TOTAL — converte KG para toneladas
  m = firstMatch(text, [
    /\b(kg|ton|t)\s+([\d]{1,3}(?:\.\d{3})*,\d{2,4})\s+([\d]{1,3}(?:\.\d{3})*,\d{2,4})\s+([\d]{1,3}(?:\.\d{3})*,\d{2,4})/i,
  ]);
  if (m) {
    const converted = m[1].toLowerCase() === 'kg';
    let val = parseNumBR(m[2]);
    if (converted && val !== null) val = Math.round((val / 1000) * 10000) / 10000;
    out.qtd = { value: val, snippet: m[0].trim(), convertedFromKg: converted };
  } else {
    m = firstMatch(text, [
      /quantidade\s*:?\s*([\d.,]+)\s*(?:un(?:idade)?|ton|t\b)/i,
      /quantidade\s*:?\s*([\d.,]+)/i,
    ]);
    out.qtd = m ? { value: parseNumBR(m[1]), snippet: m[0].trim() } : null;
  }

  m = firstMatch(text, [
    /valor\s*total\s*(?:da\s*nota|da\s*nf)?\s*:?\s*r?\$?\s*([\d.,]+)/i,
  ]);
  out.valor = m ? { value: parseNumBR(m[1]), snippet: m[0].trim() } : null;

  m = firstMatch(text, [
    /data\s*(?:de\s*)?emiss[ãa]o\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
    /emiss[ãa]o\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
  ]);
  out.data = m ? { value: m[1], snippet: m[0].trim() } : (anyDateBR(text) ? { value: anyDateBR(text), snippet: null, fallback: true } : null);

  m = firstMatch(text, [
    /(?:munic[ií]pio|obra\s*\/?\s*local|local\s*(?:de\s*entrega)?)\s*:?\s*([A-Za-zÀ-ÿ0-9º\s\-]+?)(?:\s{2,}|\s+referente|\s+pedido|\s+dados do produto|$)/i,
  ]);
  out.local = m ? { value: m[1].trim(), snippet: m[0].trim() } : null;

  out.pedidoNumero = null;
  if (pedidosConhecidos) {
    for (const num of pedidosConhecidos) {
      const re = new RegExp('pedido\\s*(?:de\\s*compra)?\\s*n?[ºo°]?\\.?\\s*:?\\s*0*' + num + '\\b', 'i');
      if (re.test(text)) { out.pedidoNumero = num; break; }
    }
  }
  return out;
}

function extractDevolucaoFields(text, pedidosConhecidos, entregasConhecidas) {
  const out = {};

  // Número da NF de devolução (formato DANFE: "Nº 8207" ou "NF-e Nº ...")
  let m = firstMatch(text, [
    /n[ºo°]\s*0*(\d{3,9})\s*(?:s[eé]rie)?/i,
    /nf-?e?\s*n?[ºo°]?\.?\s*:?\s*0*(\d{3,9})\b/i,
  ]);
  out.nf = m ? { value: m[1], snippet: m[0].trim() } : null;

  // Quantidade + unidade (tabela de produtos: UNID QUANT. VALOR_UNIT. VALOR_TOTAL) — converte KG para toneladas
  m = firstMatch(text, [
    /\b(kg|ton|un|l)\s+([\d]{1,3}(?:\.\d{3})*,\d{2,4})\s+([\d]{1,3}(?:\.\d{3})*,\d{2,4})\s+([\d]{1,3}(?:\.\d{3})*,\d{2,4})/i,
  ]);
  if (m) {
    const unit = m[1].toLowerCase();
    let val = parseNumBR(m[2]);
    const converted = unit === 'kg';
    if (converted && val !== null) val = Math.round((val / 1000) * 10000) / 10000;
    out.qtd = { value: val, snippet: m[0].trim(), convertedFromKg: converted };
    out.valorItem = { value: parseNumBR(m[4]), snippet: m[0].trim() };
  } else {
    out.qtd = null;
    out.valorItem = null;
  }

  // Valor total da nota
  m = firstMatch(text, [
    /valor\s*total\s*da\s*nota\s*:?\s*r?\$?\s*([\d.,]+)/i,
  ]);
  out.valor = m ? { value: parseNumBR(m[1]), snippet: m[0].trim() } : out.valorItem;

  // Data de emissão
  m = firstMatch(text, [
    /data\s*(?:de\s*)?emiss[ãa]o\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
    /emiss[ãa]o\s*:?\s*(\d{2}\/\d{2}\/\d{4})/i,
  ]);
  out.data = m ? { value: m[1], snippet: m[0].trim() } : (anyDateBR(text) ? { value: anyDateBR(text), snippet: null, fallback: true } : null);

  // Município do destinatário (obra que está devolvendo o material)
  m = firstMatch(text, [
    /munic[ií]pio\s+([A-Za-zÀ-ÿ\s]+?)\s+fone/i,
  ]);
  out.local = m ? { value: m[1].trim(), snippet: m[0].trim() } : null;

  // NF-e original referenciada nas informações complementares — usada para vincular à entrega estornada
  m = firstMatch(text, [
    /emiss[ãa]o\s*original\s*nf-?e?\s*:?\s*\d*\s*0*(\d{3,9})/i,
    /nf-?e?\s*(?:de\s*)?origem\s*:?\s*0*(\d{3,9})/i,
    /referente\s*(?:[àa]\s*)?nf-?e?\s*n?[ºo°]?\.?\s*:?\s*0*(\d{3,9})/i,
  ]);
  out.entregaId = null;
  out.nfOriginal = null;
  if (m && entregasConhecidas) {
    const numOriginal = m[1].replace(/^0+/, '');
    out.nfOriginal = { value: numOriginal, snippet: m[0].trim() };
    const ent = entregasConhecidas.find(e => String(e.nf||'').replace(/^0+/, '') === numOriginal);
    if (ent) out.entregaId = ent.id;
  }

  // Pedido vinculado — herdado da entrega original se encontrada, senão procurado no texto
  out.pedidoNumero = null;
  if (out.entregaId) {
    const ent = entregasConhecidas.find(e => String(e.id) === String(out.entregaId));
    if (ent) {
      const p = pedidoById(ent.pedidoId);
      if (p) out.pedidoNumero = p.numero;
    }
  }
  if (!out.pedidoNumero && pedidosConhecidos) {
    for (const num of pedidosConhecidos) {
      const re = new RegExp('pedido\\s*(?:de\\s*compra)?\\s*n?[ºo°]?\\.?\\s*:?\\s*0*' + num + '\\b', 'i');
      if (re.test(text)) { out.pedidoNumero = num; break; }
    }
  }
  return out;
}

function renderExtractReport(containerId, rawText, fieldReport) {
  const container = document.getElementById(containerId);
  const items = fieldReport.map(f => {
    if (f.data && f.data.value !== null && f.data.value !== undefined && f.data.value !== '') {
      const tag = f.data.derived ? ' (calculado)' : f.data.fallback ? ' (data encontrada no documento)' : f.data.convertedFromKg ? ' (convertido de kg para toneladas)' : '';
      return `<li class="found"><span class="ico">✓</span><span>${f.label}: <b>${escapeHtml(String(f.data.value))}</b>${tag}${f.data.snippet ? ` <span class="snippet">— “${escapeHtml(f.data.snippet)}”</span>` : ''}</span></li>`;
    }
    return `<li class="missing"><span class="ico">–</span><span>${f.label}: não encontrado, preencha manualmente</span></li>`;
  }).join('');
  const rawId = containerId + 'Raw';
  container.innerHTML = `
    <ul>${items}</ul>
    <button type="button" class="extract-toggle" onclick="document.getElementById('${rawId}').classList.toggle('show')">Ver texto extraído do PDF</button>
    <div class="extract-raw" id="${rawId}">${escapeHtml(rawText.trim()).slice(0, 4000)}</div>
  `;
  container.classList.add('show');
}

document.getElementById('pedidoAnexo').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  const statusEl = document.getElementById('pedidoAnexoStatus');
  statusEl.textContent = 'Lendo PDF...';
  statusEl.className = 'attach-status busy';
  try {
    const { text, items } = await readPdfDoc(file);
    if (text.trim().length < 15) {
      statusEl.textContent = '⚠ Este PDF parece não ter texto (provável digitalização/imagem). Preencha os campos manualmente.';
      statusEl.className = 'attach-status error';
      return;
    }
    const fields = extractPedidoFields(text, items);
    if (fields.numero) document.getElementById('pedidoNumero').value = fields.numero.value;
    if (fields.fornecedor) document.getElementById('pedidoFornecedor').value = fields.fornecedor.value;
    if (fields.qtdContratada) document.getElementById('pedidoQtd').value = fields.qtdContratada.value;
    if (fields.precoTon) document.getElementById('pedidoPreco').value = fields.precoTon.value;
    updatePedidoPreview();

    pedidoAnexoNomeAtual = file.name;
    statusEl.textContent = `📄 ${file.name} — campos preenchidos automaticamente, confira antes de salvar.`;
    statusEl.className = 'attach-status';
    renderExtractReport('pedidoAnexoReport', text, [
      { label: 'Número do pedido', data: fields.numero },
      { label: 'Fornecedor', data: fields.fornecedor },
      { label: 'Qtd. contratada (t)', data: fields.qtdContratada },
      { label: 'Preço por tonelada', data: fields.precoTon },
      { label: 'Valor total', data: fields.valorTotal },
      { label: 'Data do documento', data: fields.data },
    ]);
  } catch (err) {
    statusEl.textContent = '⚠ Não foi possível ler este PDF: ' + err.message;
    statusEl.className = 'attach-status error';
  }
});

document.getElementById('entregaAnexo').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  const statusEl = document.getElementById('entregaAnexoStatus');
  statusEl.textContent = 'Lendo PDF...';
  statusEl.className = 'attach-status busy';
  try {
    const text = await readPdfText(file);
    if (text.trim().length < 15) {
      statusEl.textContent = '⚠ Este PDF parece não ter texto (provável digitalização/imagem). Preencha os campos manualmente.';
      statusEl.className = 'attach-status error';
      return;
    }
    const pedidosNumeros = state.pedidos.map(p => p.numero);
    const fields = extractNfFields(text, pedidosNumeros);

    if (fields.nf) document.getElementById('entregaNf').value = fields.nf.value;
    if (fields.qtd) document.getElementById('entregaQtd').value = fields.qtd.value;
    if (fields.local) document.getElementById('entregaLocal').value = fields.local.value;
    if (fields.data) document.getElementById('entregaData').value = dateBRtoIso(fields.data.value) || document.getElementById('entregaData').value;
    if (fields.pedidoNumero) {
      const p = state.pedidos.find(pp => pp.numero === fields.pedidoNumero);
      if (p) document.getElementById('entregaPedido').value = p.id;
    }
    // valor: prioriza o valor total lido da nota; senão deixa o cálculo automático (qtd × preço do pedido) atuar
    if (fields.valor) {
      document.getElementById('entregaValor').value = fields.valor.value;
    } else {
      const pedidoId = document.getElementById('entregaPedido').value;
      const p = pedidoId ? pedidoById(pedidoId) : null;
      if (p && fields.qtd) document.getElementById('entregaValor').value = (fields.qtd.value * p.precoTon).toFixed(2);
    }
    updateEntregaPreview();

    entregaAnexoNomeAtual = file.name;
    const dup = entregaDuplicada(document.getElementById('entregaNf').value, document.getElementById('entregaPedido').value, document.getElementById('entregaEditId').value);
    if (dup) {
      statusEl.textContent = `⚠ ${file.name} — a NF ${dup.nf} já está cadastrada neste pedido (registro de ${fmtDate(dup.data)}). Esta entrega não poderá ser salva em duplicidade.`;
      statusEl.className = 'attach-status error';
    } else {
      statusEl.textContent = `📄 ${file.name} — campos preenchidos automaticamente, confira antes de salvar.`;
      statusEl.className = 'attach-status';
    }
    renderExtractReport('entregaAnexoReport', text, [
      { label: 'Nº da NF', data: fields.nf },
      { label: 'Quantidade (t)', data: fields.qtd },
      { label: 'Valor total da nota', data: fields.valor },
      { label: 'Data de emissão', data: fields.data },
      { label: 'Local / obra', data: fields.local },
      { label: 'Pedido de compra vinculado', data: fields.pedidoNumero ? { value: fields.pedidoNumero } : null },
    ]);
  } catch (err) {
    statusEl.textContent = '⚠ Não foi possível ler este PDF: ' + err.message;
    statusEl.className = 'attach-status error';
  }
});

document.getElementById('devolucaoAnexo').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  if (!file) return;
  const statusEl = document.getElementById('devolucaoAnexoStatus');
  statusEl.textContent = 'Lendo PDF...';
  statusEl.className = 'attach-status busy';
  try {
    const text = await readPdfText(file);
    if (text.trim().length < 15) {
      statusEl.textContent = '⚠ Este PDF parece não ter texto (provável digitalização/imagem). Preencha os campos manualmente.';
      statusEl.className = 'attach-status error';
      return;
    }
    const pedidosNumeros = state.pedidos.map(p => p.numero);
    const fields = extractDevolucaoFields(text, pedidosNumeros, state.entregas);

    if (fields.nf) document.getElementById('devolucaoNf').value = fields.nf.value;
    if (fields.qtd && fields.qtd.value !== null) document.getElementById('devolucaoQtd').value = fields.qtd.value;
    if (fields.valor && fields.valor.value !== null) document.getElementById('devolucaoValor').value = fields.valor.value;
    if (fields.local) document.getElementById('devolucaoLocal').value = fields.local.value;
    if (fields.data) document.getElementById('devolucaoDataDevolucao').value = dateBRtoIso(fields.data.value) || document.getElementById('devolucaoDataDevolucao').value;

    let pedidoIdEncontrado = '';
    if (fields.pedidoNumero) {
      const p = state.pedidos.find(pp => pp.numero === fields.pedidoNumero);
      if (p) pedidoIdEncontrado = p.id;
    }
    refreshDevolucaoPedidoOptions(pedidoIdEncontrado);
    refreshDevolucaoEntregaOptions(pedidoIdEncontrado, fields.entregaId || '');
    if (!document.getElementById('devolucaoMotivo').value && fields.nfOriginal) {
      document.getElementById('devolucaoMotivo').value = 'Devolução conforme NF-e ' + (document.getElementById('devolucaoNf').value || '') + (fields.entregaId ? ' — estorno da NF ' + fields.nfOriginal.value : '');
    }
    updateDevolucaoPreview();

    devolucaoAnexoNomeAtual = file.name;
    statusEl.textContent = `📄 ${file.name} — campos preenchidos automaticamente, confira antes de salvar.`;
    statusEl.className = 'attach-status';
    renderExtractReport('devolucaoAnexoReport', text, [
      { label: 'Nº da NF de devolução', data: fields.nf },
      { label: 'Quantidade devolvida (t)', data: fields.qtd },
      { label: 'Valor total', data: fields.valor },
      { label: 'Data de emissão', data: fields.data },
      { label: 'Local / município', data: fields.local },
      { label: 'NF-e original referenciada', data: fields.nfOriginal },
      { label: 'Pedido de compra vinculado', data: fields.pedidoNumero ? { value: fields.pedidoNumero } : null },
    ]);
  } catch (err) {
    statusEl.textContent = '⚠ Não foi possível ler este PDF: ' + err.message;
    statusEl.className = 'attach-status error';
  }
});

/* ============ EXPOSIÇÃO PARA O DASHBOARD CONSOLIDADO (Controle de Crédito) ============ */
window.CAP = {
  getSummary: function () {
    const totalContratado = state.pedidos.reduce((s, p) => s + p.qtdContratada, 0);
    const totalEntregueBruto = state.entregas.reduce((s, e) => s + Number(e.qtd || 0), 0);
    const totalDevolvido = (state.devolucoes || []).reduce((s, d) => s + Number(d.qtd || 0), 0);
    const totalSaldoQtd = state.pedidos.reduce((s, p) => s + pedidoStats(p).saldoQtd, 0);
    const totalSaldoValor = state.pedidos.reduce((s, p) => s + pedidoStats(p).saldoValor, 0);
    const ledger = estoqueLedger();
    const estoqueAtual = ledger.length ? ledger[ledger.length - 1].saldo : 0;
    return {
      contratadoFmt: fmtT(totalContratado),
      entregueLiquidoFmt: fmtT(totalEntregueBruto - totalDevolvido),
      saldoQtdFmt: fmtT(totalSaldoQtd),
      saldoValorFmt: fmtR(totalSaldoValor),
      estoqueAtualFmt: fmtT(estoqueAtual),
      devolvidoFmt: fmtT(totalDevolvido),
      devolucoesCount: (state.devolucoes || []).length,
      pedidosCount: state.pedidos.length,
      entregasCount: state.entregas.length
    };
  }
};

/* ============ EXPOSIÇÃO DOS HANDLERS DE CLIQUE (onclick inline no HTML gerado) ============
   Os botões de ação de cada linha (editar ✎, estornar ↩, excluir 🗑) são gerados como HTML
   com atributos onclick="...", e por isso são resolvidos no escopo GLOBAL do navegador — não
   no escopo local desta IIFE. Sem expor essas funções em window, o clique falha silenciosamente
   (a função "não existe" do ponto de vista do atributo onclick). */
window.openPedidoModal = openPedidoModal;
window.openSaldoDevModal = openSaldoDevModal;
window.deletePedido = deletePedido;
window.openEntregaModal = openEntregaModal;
window.deleteEntrega = deleteEntrega;
window.estornarEntrega = estornarEntrega;
window.openDevolucaoModal = openDevolucaoModal;
window.deleteDevolucao = deleteDevolucao;

/* ============ INIT ============ */
async function initCap() {
  // Espera a sessão de login terminar de carregar antes de buscar dados que
  // exigem usuário autenticado (mesmo cuidado do init() principal do painel:
  // sem essa espera, a política de RLS pode simplesmente não devolver
  // nenhuma linha porque a sessão ainda não estava pronta no primeiro pedido).
  let uidCap = null;
  try { const r = await window.SB.auth.getSession(); uidCap = r.data.session ? r.data.session.user.id : null; } catch (e) { /* segue mesmo assim */ }
  await reloadCapData();
  renderAll();
  // só recarrega quando o usuário muda (login, logout, troca): voltar para a aba e
  // renovar o token avisam o mesmo usuário de novo e não precisam buscar tudo outra vez
  window.SB.auth.onAuthStateChange(async (event, session) => {
    const uid = session && session.user ? session.user.id : null;
    if (uid === uidCap) return;
    uidCap = uid;
    await reloadCapData();
    renderAll();
  });
}
initCap();

})();
