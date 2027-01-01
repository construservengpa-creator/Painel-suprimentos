(function(){
let records = [];
let chart = null;
// ajuste 16: a antiga classificação fixa "insumoTipos" (nome do insumo ->
// tipo) ficava sempre vazia — era editável só no código e nunca chegou a
// ser preenchida, então todo insumo caía em "Sem classificação" no
// dashboard "Melhor preço e variação". Agora o agrupamento por tipo usa a
// MESMA lista de regras de material crítico (window.CRITICOS_RULES,
// editável por administradores em "Configuração → Classificação de
// insumo crítico") como fonte única de classificação.
function tipoDoInsumo(insumo){
  return (window.classificarMaterialCritico && window.classificarMaterialCritico(insumo)) || '';
}
let tiposColapsado = false;
let criticosColapsado = false;
const STORE_KEY = 'cotacoes_registros';
const TIPOS_KEY = 'cotacoes_tipos_insumo';
const TIPOS_COLAPSO_KEY = 'cotacoes_tipos_colapsado';
const CRITICOS_COLAPSO_KEY = 'insumos_criticos_colapsado';
const ABA_ATIVA_KEY = 'cotacoes_aba_ativa';
let abaAtiva = 'config';

function todayISO(){
  const d = new Date();
  return d.toISOString().slice(0,10);
}

function fmtBRDate(iso){
  const [y,m,d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function fmtMoney(v){
  if(Math.abs(v) < 0.005) v = 0;   // evita "-0,00" por arredondamento
  return v.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
}

function calcTotal(r){
  return (Number(r.valor)||0) + (Number(r.frete)||0);
}

/* ============================================================
   ARMAZENAMENTO EM BANCO DE DADOS (Supabase) — cotações
   ============================================================
   Todas as cotações ficam na tabela "cotacoes" do Supabase, lidas por
   qualquer visitante (SELECT liberado por política RLS) e gravadas apenas
   por usuários logados (INSERT exige auth.uid() != null). A exclusão de um
   registro é restrita a administradores (perfis.is_admin = true), reforçada
   tanto pela política RLS quanto pela ocultação do botão na interface.
   Preferências de interface (aba ativa, painel de classificação recolhido)
   continuam guardadas localmente no navegador — não precisam do servidor. */

function uiGet(key){
  try{ return localStorage.getItem(key); }catch(e){ return null; }
}
function uiSet(key, value){
  try{ localStorage.setItem(key, value); }catch(e){ /* ignora falha de storage local */ }
}
async function storageGet(key){
  const v = uiGet(key);
  return { ok:true, value:v };
}
async function storageSet(key, value){
  uiSet(key, value);
  return { ok:true };
}

// Converte uma linha da tabela "cotacoes" (colunas em português/DB) para o
// formato interno usado pelo restante do script (campos em português curto).
function rowFromDb(row){
  return {
    id: row.id,
    data: row.data,
    fornecedor: row.fornecedor,
    insumo: row.insumo,
    unidade: row.unidade_medida,
    valor: Number(row.valor_unitario)||0,
    frete: Number(row.frete_unitario)||0,
    local: row.localidade_entrega
  };
}
function rowToDb(r){
  return {
    data: r.data,
    fornecedor: r.fornecedor,
    insumo: r.insumo,
    unidade_medida: r.unidade,
    valor_unitario: r.valor,
    frete_unitario: r.frete || 0,
    localidade_entrega: r.local
  };
}

async function loadData(){
  setStorageStatus('saving');
  try{
    const { data, error } = await window.SB.from('cotacoes').select('*').order('data', { ascending:false });
    if(error) throw error;
    records = (data||[]).map(rowFromDb);
    setStorageStatus('ok-cloud');
  }catch(e){
    console.error('Falha ao carregar cotações do servidor:', describeSupabaseError(e), e);
    records = [];
    setStorageStatus('error', describeSupabaseError(e));
  }
}

// Grava um único registro novo no servidor e devolve o registro salvo (com
// o id definitivo gerado pelo banco), ou null se falhar.
async function insertRecord(r){
  setStorageStatus('saving');
  try{
    const { data, error } = await window.SB.from('cotacoes').insert(rowToDb(r)).select().single();
    if(error) throw error;
    setStorageStatus('ok-cloud');
    return rowFromDb(data);
  }catch(e){
    console.error('Falha ao salvar cotação:', e);
    alert('Não foi possível salvar o preço no servidor. Verifique se você está logado.');
    setStorageStatus('error');
    return null;
  }
}

async function insertRecords(list){
  setStorageStatus('saving');
  try{
    const { error } = await window.SB.from('cotacoes').insert(list.map(rowToDb));
    if(error) throw error;
    setStorageStatus('ok-cloud');
    return true;
  }catch(e){
    console.error('Falha ao importar cotações:', e);
    alert('Não foi possível importar os registros no servidor. Verifique se você está logado como admin.');
    setStorageStatus('error');
    return false;
  }
}

async function deleteRecord(id){
  setStorageStatus('saving');
  try{
    const { error } = await window.SB.from('cotacoes').delete().eq('id', id);
    if(error) throw error;
    setStorageStatus('ok-cloud');
    return true;
  }catch(e){
    console.error('Falha ao excluir cotação:', e);
    alert('Não foi possível excluir — apenas administradores podem excluir preços.');
    setStorageStatus('error');
    return false;
  }
}

// Atualiza um registro existente (RLS: admin, supervisor ou operador avançado) e devolve o
// registro salvo, ou null se falhar.
async function updateRecord(id, r){
  setStorageStatus('saving');
  try{
    const { data, error } = await window.SB.from('cotacoes').update(rowToDb(r)).eq('id', id).select().maybeSingle();
    if(error) throw error;
    if(!data) throw new Error('Registro não atualizado (sem permissão ou já excluído).');
    setStorageStatus('ok-cloud');
    return rowFromDb(data);
  }catch(e){
    console.error('Falha ao editar cotação:', e);
    alert('Não foi possível salvar a edição — apenas administradores, supervisores e operadores avançados podem editar preços.\n\n'+describeSupabaseError(e));
    setStorageStatus('error');
    return null;
  }
}

async function deleteAllRecords(){
  setStorageStatus('saving');
  try{
    const { error } = await window.SB.from('cotacoes').delete().not('id','is', null);
    if(error) throw error;
    setStorageStatus('ok-cloud');
    return true;
  }catch(e){
    console.error('Falha ao apagar cotações:', e);
    alert('Não foi possível apagar os dados — apenas administradores podem fazer isso.');
    setStorageStatus('error');
    return false;
  }
}

function setStorageStatus(state, detail){
  const el = document.getElementById('cot-storageStatus');
  if(!el) return;
  if(state === 'ok-cloud'){
    el.textContent = 'Dados sincronizados com o servidor (Supabase)';
    el.style.color = 'var(--good)';
  } else if(state === 'error'){
    el.textContent = detail ? `Falha ao falar com o servidor: ${detail}` : 'Falha ao falar com o servidor — tente novamente';
    el.style.color = 'var(--bad)';
  } else if(state === 'saving'){
    el.textContent = 'Sincronizando...';
    el.style.color = 'var(--text-mut)';
  }
}

async function loadTipos(){
  // Nada a carregar: o agrupamento por tipo usa window.CRITICOS_RULES,
  // já carregado por window.loadCriticosRules() no init().
}

async function loadTiposColapso(){
  const res = await storageGet(TIPOS_COLAPSO_KEY);
  tiposColapsado = !!(res.ok && res.value === 'true');
}

function applyTiposColapso(){
  const content = document.getElementById('cot-tiposContent');
  const btn = document.getElementById('cot-btnToggleTipos');
  if(!content || !btn) return;
  content.style.display = tiposColapsado ? 'none' : '';
  btn.textContent = tiposColapsado ? 'Maximizar' : 'Minimizar';
}

async function toggleTiposColapso(){
  tiposColapsado = !tiposColapsado;
  applyTiposColapso();
  await storageSet(TIPOS_COLAPSO_KEY, tiposColapsado ? 'true' : 'false');
}

/* ============================================================
   CLASSIFICAÇÃO DE INSUMO CRÍTICO (regras editáveis, admin)
   ============================================================
   As regras em si (window.CRITICOS_RULES) são carregadas e aplicadas por
   funções globais definidas no <head> da página (compartilhadas com o
   painel "Prazo de Insumos Críticos"). Aqui só cuidamos da tela de
   administração: listar, adicionar e excluir regras, e do estado local de
   "minimizado" do painel. */

async function loadCriticosColapso(){
  const res = await storageGet(CRITICOS_COLAPSO_KEY);
  criticosColapsado = !!(res.ok && res.value === 'true');
}

function applyCriticosColapso(){
  const content = document.getElementById('crit-content');
  const btn = document.getElementById('crit-btnToggle');
  if(!content || !btn) return;
  content.style.display = criticosColapsado ? 'none' : '';
  btn.textContent = criticosColapsado ? 'Maximizar' : 'Minimizar';
}

async function toggleCriticosColapso(){
  criticosColapsado = !criticosColapsado;
  applyCriticosColapso();
  await storageSet(CRITICOS_COLAPSO_KEY, criticosColapsado ? 'true' : 'false');
}

async function addCriticoRule(){
  const msg = document.getElementById('crit-formMsg');
  const ordemRaw = document.getElementById('crit-fOrdem').value;
  const palavra = document.getElementById('crit-fPalavra').value.trim();
  const excecao = document.getElementById('crit-fExcecao').value.trim();
  const rotulo = document.getElementById('crit-fRotulo').value.trim();

  if(!palavra || !rotulo){
    msg.textContent = 'Preencha ao menos a palavra-chave e o rótulo.';
    return;
  }
  const ordem = ordemRaw === '' ? 0 : parseInt(ordemRaw, 10);
  if(isNaN(ordem)){
    msg.textContent = 'Informe uma ordem numérica válida (ou deixe em branco).';
    return;
  }
  msg.textContent = '';

  const { data: { session } } = await window.SB.auth.getSession();
  if(!session){
    msg.textContent = 'Faça login como administrador para adicionar uma regra.';
    return;
  }

  try{
    const { data, error } = await window.SB.from('insumos_criticos')
      .insert({ ordem, palavra_chave: palavra, excecao: excecao || null, rotulo })
      .select().single();
    if(error) throw error;
    window.CRITICOS_RULES.push(data);
    window.CRITICOS_RULES.sort((a,b)=>(a.ordem||0)-(b.ordem||0));
  }catch(e){
    console.error('Falha ao adicionar regra de material crítico:', e);
    msg.textContent = 'Não foi possível salvar — verifique se você está logado como administrador.';
    return;
  }

  document.getElementById('crit-fOrdem').value = '';
  document.getElementById('crit-fPalavra').value = '';
  document.getElementById('crit-fExcecao').value = '';
  document.getElementById('crit-fRotulo').value = '';

  renderCriticosTable();
  if(window.reclassificarMateriaisCriticos) window.reclassificarMateriaisCriticos();
}

async function deleteCriticoRule(id){
  try{
    const { error } = await window.SB.from('insumos_criticos').delete().eq('id', id);
    if(error) throw error;
  }catch(e){
    console.error('Falha ao excluir regra de material crítico:', e);
    alert('Não foi possível excluir — apenas administradores podem excluir regras.');
    return;
  }
  window.CRITICOS_RULES = window.CRITICOS_RULES.filter(r=>r.id !== id);
  renderCriticosTable();
  if(window.reclassificarMateriaisCriticos) window.reclassificarMateriaisCriticos();
}

function renderCriticosTable(){
  const regras = window.CRITICOS_RULES || [];
  const tbody = document.getElementById('crit-tableBody');
  if(!tbody) return;

  if(regras.length === 0){
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-faint);padding:20px;">Nenhuma regra cadastrada — nenhum insumo será marcado como crítico até que um administrador adicione ao menos uma regra.</td></tr>`;
  } else {
    tbody.innerHTML = regras.map(r=>`
      <tr>
        <td>${esc(r.ordem)}</td>
        <td class="txt">${esc(r.palavra_chave)}</td>
        <td class="txt">${r.excecao ? esc(r.excecao) : '<span style="color:var(--text-faint);">—</span>'}</td>
        <td class="txt">${esc(r.rotulo)}</td>
        <td><button class="danger admin-only" data-id="${r.id}">Excluir</button></td>
      </tr>`).join('');
  }

  document.getElementById('crit-countBadge').textContent = regras.length === 0
    ? 'nenhuma regra'
    : `${regras.length} regra(s)`;

  tbody.querySelectorAll('button.danger').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const id = btn.getAttribute('data-id');
      if(!confirm('Excluir esta regra de material crítico para todo mundo?')) return;
      await deleteCriticoRule(id);
    });
  });
}

function setActiveTab(tab){
  abaAtiva = tab;
  document.querySelectorAll('.cot-tab-btn').forEach(btn=>{
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
  });
  document.querySelectorAll('.cot-tab-panel').forEach(panel=>{
    panel.classList.toggle('active', panel.getAttribute('data-tab-panel') === tab);
  });
}

async function loadAbaAtiva(){
  const res = await storageGet(ABA_ATIVA_KEY);
  const validTabs = ['config','dashboard','lancamento','registros','importexport'];
  if(res.ok && res.value && validTabs.includes(res.value)) abaAtiva = res.value;
}

async function goToTab(tab){
  setActiveTab(tab);
  await storageSet(ABA_ATIVA_KEY, tab);
}

function uniqueSorted(arr){
  return [...new Set(arr)].sort((a,b)=>a.localeCompare(b,'pt-BR'));
}


function updateDatalists(){
  const dlF = document.getElementById('cot-dlFornecedor');
  const dlI = document.getElementById('cot-dlInsumo');
  const dlU = document.getElementById('cot-dlUnidade');
  const dlL = document.getElementById('cot-dlLocal');
  // Os textos das cotações são digitados por usuários: sempre esc() antes de
  // virar HTML, senão um nome com <tags> seria executado no navegador de quem abre o painel.
  dlF.innerHTML = uniqueSorted(records.map(r=>r.fornecedor)).map(v=>`<option value="${esc(v)}">`).join('');
  dlI.innerHTML = uniqueSorted(records.map(r=>r.insumo)).map(v=>`<option value="${esc(v)}">`).join('');
  dlU.innerHTML = uniqueSorted(records.map(r=>r.unidade)).map(v=>`<option value="${esc(v)}">`).join('');
  dlL.innerHTML = uniqueSorted(records.map(r=>r.local)).map(v=>`<option value="${esc(v)}">`).join('');

  const sel = document.getElementById('cot-chartInsumo');
  const prevVal = sel.value;
  const insumos = uniqueSorted(records.map(r=>r.insumo));
  sel.innerHTML = insumos.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if(insumos.includes(prevVal)) sel.value = prevVal;

  const selLocal = document.getElementById('cot-dashLocal');
  const prevLocal = selLocal.value;
  const locais = uniqueSorted(records.map(r=>r.local));
  selLocal.innerHTML = '<option value="">Todas as localidades</option>' + locais.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if(locais.includes(prevLocal)) selLocal.value = prevLocal;

  const selChartLocal = document.getElementById('cot-chartLocal');
  const prevChartLocal = selChartLocal.value;
  selChartLocal.innerHTML = '<option value="">Todas as localidades</option>' + locais.map(v=>`<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if(locais.includes(prevChartLocal)) selChartLocal.value = prevChartLocal;
}

function renderDashboard(){
  const dateVal = document.getElementById('cot-dashDate').value || todayISO();
  const localFiltro = document.getElementById('cot-dashLocal').value;
  // Considera todos os registros até a data selecionada (não só os da data exata),
  // para que o menor preço apareça mesmo sem cotação cadastrada na data corrente.
  let upToDateRecords = records.filter(r=>r.data <= dateVal);
  if(localFiltro) upToDateRecords = upToDateRecords.filter(r=>r.local === localFiltro);
  const grid = document.getElementById('cot-dashGrid');

  if(upToDateRecords.length === 0){
    const localTxt = localFiltro ? ` em ${esc(localFiltro)}` : '';
    grid.innerHTML = `<div class="empty-note">Nenhum preço registrado até ${fmtBRDate(dateVal)}${localTxt}.</div>`;
    return;
  }

  // Para cada insumo + localidade, usa a cotação mais recente disponível até a data
  // selecionada. Se houver mais de um lançamento na mesma data (a mais recente),
  // prevalece o de menor preço total.
  const grouped = {};
  upToDateRecords.forEach(r=>{
    if(!grouped[r.insumo]) grouped[r.insumo] = {};
    const byLocal = grouped[r.insumo];
    const atual = byLocal[r.local];
    if(!atual || r.data > atual.data || (r.data === atual.data && calcTotal(r) < calcTotal(atual))){
      byLocal[r.local] = r;
    }
  });

  const TIPO_SEM = 'Sem classificação';
  const insumos = Object.keys(grouped).sort((a,b)=>a.localeCompare(b,'pt-BR'));

  const porTipo = {};
  insumos.forEach(insumo=>{
    const tipo = tipoDoInsumo(insumo) || TIPO_SEM;
    if(!porTipo[tipo]) porTipo[tipo] = [];
    porTipo[tipo].push(insumo);
  });

  const tipos = Object.keys(porTipo).sort((a,b)=>{
    if(a===TIPO_SEM) return 1;
    if(b===TIPO_SEM) return -1;
    return a.localeCompare(b,'pt-BR');
  });

  grid.innerHTML = tipos.map(tipo=>{
    const insumosDoTipo = porTipo[tipo];
    const blocosInsumo = insumosDoTipo.map(insumo=>{
      const byLocal = grouped[insumo];
      // ordena do menor para o maior preço total: o 1º card é o melhor preço do insumo
      const locais = Object.keys(byLocal).sort((a,b)=>
        calcTotal(byLocal[a]) - calcTotal(byLocal[b]) || a.localeCompare(b,'pt-BR'));
      const melhor = calcTotal(byLocal[locais[0]]);
      const pior = calcTotal(byLocal[locais[locais.length-1]]);
      const cards = locais.map((local,i)=>{
        const r = byLocal[local];
        const total = calcTotal(r);
        const [inteiro, centavos] = fmtMoney(total).split(',');
        const isBest = i === 0 && locais.length > 1;
        const diff = total - melhor;
        const diffPct = melhor > 0 ? diff / melhor * 100 : 0;
        const selo = isBest
          ? `<span class="tk-badge" title="Menor preço entre as localidades">★ Melhor</span>`
          : (diff > 0.004 ? `<span class="tk-delta" title="+R$ ${fmtMoney(diff)} acima do melhor preço">+${diffPct.toLocaleString('pt-BR',{maximumFractionDigits:1})}%</span>` : '');
        const pctProd = total > 0 ? Math.max(0, Math.min(100, (Number(r.valor)||0) / total * 100)) : 100;
        const breakdown = r.frete > 0 ? `
          <div class="tk-split">
            <div class="tk-bar"><span class="prod" style="width:${pctProd.toFixed(1)}%"></span><span class="frete" style="width:${(100-pctProd).toFixed(1)}%"></span></div>
            <div class="tk-legend"><span class="l-prod"><i></i>Produto R$ ${fmtMoney(r.valor)}</span><span class="l-frete"><i></i>Frete R$ ${fmtMoney(r.frete)}</span></div>
          </div>` : '';
        const desatualizado = r.data !== dateVal;
        const rodape = desatualizado
          ? `<div class="tk-foot old" title="Sem preço em ${fmtBRDate(dateVal)} — último preço de ${fmtBRDate(r.data)}"><span class="dot"></span>Último preço em ${fmtBRDate(r.data)}</div>`
          : `<div class="tk-foot ok"><span class="dot"></span>Cotado em ${fmtBRDate(r.data)}</div>`;
        return `
        <div class="ticker-card${desatualizado ? ' is-outdated' : ''}${isBest ? ' is-best' : ''}" data-mapa data-insumo="${esc(insumo)}" data-local="${esc(local)}" tabindex="0" role="button" title="Abrir mapa comparativo de preços">
          <div class="tk-head">
            <div class="local-tag"><span class="tk-rank">${i+1}</span><span class="tk-name" title="${esc(local)}">${esc(local)}</span></div>
            ${selo}
          </div>
          <div class="tk-price"><span class="cur">R$</span><span class="int">${inteiro}</span><span class="dec">,${centavos}</span><span class="unit">/ ${esc(r.unidade)}</span></div>
          <div class="tk-forn">${esc(r.fornecedor)}</div>
          ${breakdown}
          ${rodape}
        </div>`;
      }).join('');
      const faixa = locais.length > 1
        ? `<span class="ig-range">de <b>R$ ${fmtMoney(melhor)}</b> a <b>R$ ${fmtMoney(pior)}</b></span>`
        : '';
      return `
      <div class="insumo-group">
        <div class="insumo-group-title">
          <h3>${esc(insumo)}</h3>
          <div class="ig-info">${faixa}<span class="count">${locais.length} localidade${locais.length===1?'':'s'}</span></div>
        </div>
        <div class="ticker-grid">${cards}</div>
      </div>`;
    }).join('');
    return `
    <div class="tipo-group">
      <div class="tipo-group-title">
        <h2>${esc(tipo)}</h2>
        <span class="count">${insumosDoTipo.length} insumo${insumosDoTipo.length===1?'':'s'}</span>
      </div>
      ${blocosInsumo}
    </div>`;
  }).join('');
}

// Mapa comparativo: ao clicar num card do menor preço, compara todos os
// fornecedores do insumo na localidade e monta a matriz fornecedor × localidade,
// sempre com a cotação mais recente de cada par até a data do painel.
let cotMapaAtual = null;
function cotUltimaPorPar(lista, chave){
  const m = {};
  lista.forEach(r=>{
    const k = chave(r);
    const a = m[k];
    if(!a || r.data > a.data || (r.data === a.data && calcTotal(r) < calcTotal(a))) m[k] = r;
  });
  return m;
}
function abrirMapaComparativo(insumo, local){
  const dateVal = document.getElementById('cot-dashDate').value || todayISO();
  const doInsumo = records.filter(r=>r.insumo === insumo && r.data <= dateVal);
  if(!doInsumo.length) return;
  cotMapaAtual = {insumo, local};
  const pct = (v,base)=> base > 0 ? (v/base*100).toLocaleString('pt-BR',{maximumFractionDigits:1}) : '0';

  // 1) fornecedores na localidade escolhida
  const noLocal = Object.values(cotUltimaPorPar(doInsumo.filter(r=>r.local === local), r=>r.fornecedor))
    .sort((a,b)=>calcTotal(a)-calcTotal(b));
  const totais = noLocal.map(calcTotal);
  const melhor = totais[0], maior = totais[totais.length-1];
  const media = totais.reduce((a,b)=>a+b,0) / totais.length;
  const unidade = noLocal[0] ? noLocal[0].unidade : '';

  // 2) melhor preço do insumo em cada localidade (para comparar a localidade escolhida)
  const porLocal = cotUltimaPorPar(doInsumo, r=>r.local+'\u0000'+r.fornecedor);
  const locais = uniqueSorted(doInsumo.map(r=>r.local));
  const fornecedores = uniqueSorted(doInsumo.map(r=>r.fornecedor));
  const minPorLocal = {};
  Object.values(porLocal).forEach(r=>{
    const t = calcTotal(r);
    if(minPorLocal[r.local] == null || t < minPorLocal[r.local]) minPorLocal[r.local] = t;
  });
  const rankLocais = locais.slice().sort((a,b)=>minPorLocal[a]-minPorLocal[b]);
  const posLocal = rankLocais.indexOf(local) + 1;
  const melhorGeral = minPorLocal[rankLocais[0]];

  document.getElementById('cot-mapaTitulo').textContent = insumo;
  document.getElementById('cot-mapaSub').innerHTML =
    `Localidade <b>${esc(local)}</b> · cotações mais recentes até <b>${fmtBRDate(dateVal)}</b>${unidade ? ` · preços por ${esc(unidade)}` : ''}`;

  const kpis = `
    <div class="mapa-kpis">
      <div class="mapa-kpi best"><div class="k">Melhor preço</div><div class="v">R$ ${fmtMoney(melhor)}</div><div class="d">${esc(noLocal[0].fornecedor)}</div></div>
      <div class="mapa-kpi"><div class="k">Média</div><div class="v">R$ ${fmtMoney(media)}</div><div class="d">${noLocal.length} fornecedor${noLocal.length===1?'':'es'}</div></div>
      <div class="mapa-kpi"><div class="k">Maior preço</div><div class="v">R$ ${fmtMoney(maior)}</div><div class="d">${noLocal.length > 1 ? `+${pct(maior-melhor,melhor)}% sobre o melhor` : 'cotação única'}</div></div>
      <div class="mapa-kpi"><div class="k">Posição da localidade</div><div class="v">${posLocal}º de ${locais.length}</div><div class="d">${posLocal === 1 ? 'menor preço entre as localidades' : `+${pct(melhor-melhorGeral,melhorGeral)}% sobre ${esc(rankLocais[0])}`}</div></div>
    </div>`;

  const linhas = noLocal.map((r,i)=>{
    const t = calcTotal(r);
    const valor = Number(r.valor)||0, frete = Number(r.frete)||0;
    const larg = maior > 0 ? t/maior*100 : 100;
    const pProd = t > 0 ? valor/t*larg : larg;
    const delta = t - melhor;
    return `<tr class="${i===0?'is-best':''}">
      <td><span class="rk">${i+1}</span></td>
      <td><b>${esc(r.fornecedor)}</b></td>
      <td class="num">${fmtMoney(valor)}</td>
      <td class="num">${fmtMoney(frete)}</td>
      <td class="num tot">${fmtMoney(t)}</td>
      <td class="barcell"><div class="mapa-bar"><span class="prod" style="width:${pProd.toFixed(1)}%"></span><span class="frete" style="width:${(larg-pProd).toFixed(1)}%"></span></div></td>
      <td class="num">${i===0 ? '<span class="mapa-delta zero">melhor</span>' : `<span class="mapa-delta">+R$ ${fmtMoney(delta)} (+${pct(delta,melhor)}%)</span>`}</td>
      <td class="${r.data !== dateVal ? 'mapa-old' : ''}">${fmtBRDate(r.data)}</td>
    </tr>`;
  }).join('');

  const cab = locais.map(l=>`<th class="num${l===local?' sel':''}">${esc(l)}</th>`).join('');
  const matriz = fornecedores.map(f=>{
    const cel = locais.map(l=>{
      const r = porLocal[l+'\u0000'+f];
      if(!r) return `<td class="vazio${l===local?' sel':''}">—</td>`;
      const t = calcTotal(r);
      const cls = ['num'];
      if(l===local) cls.push('sel');
      if(Math.abs(t - minPorLocal[l]) < 0.005) cls.push('min');
      return `<td class="${cls.join(' ')}" title="${esc(f)} em ${esc(l)} · ${fmtBRDate(r.data)}">${fmtMoney(t)}</td>`;
    }).join('');
    return `<tr><td class="forn">${esc(f)}</td>${cel}</tr>`;
  }).join('');
  const linhaMelhor = `<tr class="melhor-linha"><td class="forn">Melhor preço</td>${locais.map(l=>`<td class="num${l===local?' sel':''}">${fmtMoney(minPorLocal[l])}</td>`).join('')}</tr>`;

  document.getElementById('cot-mapaCorpo').innerHTML = `
    ${kpis}
    <div class="mapa-sec">
      <h4>Fornecedores em ${esc(local)}</h4>
      <p class="mapa-nota">Preço total = produto + frete. A barra mostra o total em relação ao maior preço (dourado: produto · azul: frete).</p>
      <div class="mapa-scroll"><table class="mapa-tab">
        <thead><tr><th>#</th><th>Fornecedor</th><th class="num">Produto</th><th class="num">Frete</th><th class="num">Total</th><th>Composição</th><th class="num">Diferença</th><th>Data</th></tr></thead>
        <tbody>${linhas}</tbody>
      </table></div>
    </div>
    <div class="mapa-sec">
      <h4>Fornecedor × localidade</h4>
      <p class="mapa-nota">Preço total (R$) da cotação mais recente de cada fornecedor em cada localidade. ★ = menor preço da localidade.</p>
      <div class="mapa-scroll"><table class="mapa-tab mapa-matriz">
        <thead><tr><th>Fornecedor</th>${cab}</tr></thead>
        <tbody>${matriz}${linhaMelhor}</tbody>
      </table></div>
    </div>`;

  const modal = document.getElementById('cot-modalMapa');
  modal.classList.add('open');
  modal.scrollTop = 0;
  document.getElementById('cot-btnMapaFechar').focus();
}
function fecharMapaComparativo(){
  document.getElementById('cot-modalMapa').classList.remove('open');
}
function mapaParaHistorico(){
  if(!cotMapaAtual) return;
  const selIns = document.getElementById('cot-chartInsumo');
  const selLoc = document.getElementById('cot-chartLocal');
  selIns.value = cotMapaAtual.insumo;
  selLoc.value = cotMapaAtual.local;
  renderChart();
  fecharMapaComparativo();
  selIns.closest('.section').scrollIntoView({behavior:'smooth', block:'start'});
}

// botões de período (30 dias / 90 dias / 12 meses / tudo): preenchem as datas do filtro
function cotIsoHoje(desloc){
  const d = new Date(); d.setDate(d.getDate() - (desloc||0));
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function cotAplicarPeriodo(dias){
  document.getElementById('cot-chartStart').value = dias ? cotIsoHoje(dias) : '';
  document.getElementById('cot-chartEnd').value = dias ? cotIsoHoje(0) : '';
  renderChart();
}
function cotMarcarPeriodo(){
  const ini = document.getElementById('cot-chartStart').value, fim = document.getElementById('cot-chartEnd').value;
  document.querySelectorAll('#cot-periodo button').forEach(b=>{
    const dias = Number(b.getAttribute('data-dias'));
    const ativo = dias ? (ini===cotIsoHoje(dias) && (!fim || fim===cotIsoHoje(0))) : (!ini && !fim);
    b.classList.toggle('active', ativo);
  });
}

function renderChart(){
  const insumo = document.getElementById('cot-chartInsumo').value;
  const localFiltro = document.getElementById('cot-chartLocal').value;
  const start = document.getElementById('cot-chartStart').value;
  const end = document.getElementById('cot-chartEnd').value;

  let filtered = records.filter(r=>r.insumo === insumo);
  if(localFiltro) filtered = filtered.filter(r=>r.local === localFiltro);
  if(start) filtered = filtered.filter(r=>r.data >= start);
  if(end) filtered = filtered.filter(r=>r.data <= end);

  const statsEl = document.getElementById('cot-chartStats');
  cotMarcarPeriodo();
  document.getElementById('cot-heroLabel').innerHTML = `Menor preço em <b>${esc(insumo||'—')}</b>${localFiltro?` · <b>${esc(localFiltro)}</b>`:''}`;

  if(filtered.length === 0){
    if(chart){ chart.destroy(); chart = null; }
    const localTxt = localFiltro ? ` em ${esc(localFiltro)}` : '';
    setHero('cot-hero', heroPilula(`Sem cotações neste período${localTxt}`));
    statsEl.innerHTML = '';
    return;
  }

  const withFreight = document.getElementById('cot-chartFreight').checked;
  const valorDe = r => withFreight ? calcTotal(r) : Number(r.valor);

  const seriesKeys = uniqueSorted(filtered.map(r => localFiltro ? r.fornecedor : `${r.fornecedor}|||${r.local}`));
  const dates = uniqueSorted(filtered.map(r=>r.data));
  const palette = ['#F5A524','#6E9B72','#7A8FBF','#C1613F','#B98FC9','#5FA8A0','#D4A574','#8E96A3'];
  const raioBase = dates.length <= 20 ? 2.5 : 0;

  const datasets = seriesKeys.map((key,i)=>{
    const [fornecedor, local] = localFiltro ? [key, localFiltro] : key.split('|||');
    const label = localFiltro ? fornecedor : `${fornecedor} — ${local}`;
    const points = dates.map(d=>{
      const rec = filtered.find(r=>r.fornecedor===fornecedor && r.local===local && r.data===d);
      return rec ? valorDe(rec) : null;
    });
    const cor = palette[i % palette.length];
    // com uma série em destaque (mouse ou clique), as demais ficam apagadas
    const apagada = (c)=> c.chart.$foco!=null && c.chart.$foco!==i;
    return {
      label,
      data: points,
      _corBase: cor,
      borderColor: (c)=> apagada(c) ? cor+'2E' : cor,
      pointBorderColor: (c)=> apagada(c) ? cor+'2E' : cor,
      borderWidth: (c)=> c.chart.$foco===i ? 3 : (apagada(c) ? 1.25 : 2),
      pointRadius: (c)=> c.chart.$foco===i ? 4 : (apagada(c) ? 0 : raioBase),
      pointHoverBorderColor: cor,
      pointHoverRadius: (c)=> apagada(c) ? 0 : 5,
      spanGaps: true,
      tension: 0.35,
      pointBackgroundColor: corGraf('--graf-fundo', '#161C24'),
      // área em degradê sob a linha: sempre com até 3 fornecedores; com mais, só no destacado
      fill: 'start',
      backgroundColor: (c)=>{
        const foco = c.chart.$foco;
        const mostra = foco===i || (foco==null && seriesKeys.length <= 3);
        if(!mostra) return 'transparent';
        return typeof degradeArea==='function' ? degradeArea(c.chart, cor, (seriesKeys.length===1 || foco===i) ? .30 : .14) : 'transparent';
      }
    };
  });

  const ctx = document.getElementById('cot-priceChart');
  if(chart) chart.destroy();
  if(typeof prepararGraficos==='function') prepararGraficos();
  // menor e maior preço do recorte, marcados no próprio gráfico
  let pMin = null, pMax = null;
  datasets.forEach((ds,di)=> ds.data.forEach((v,xi)=>{
    if(v==null) return;
    if(!pMin || v < pMin.v) pMin = { v, di, xi };
    if(!pMax || v > pMax.v) pMax = { v, di, xi };
  }));
  const muitas = datasets.length > 1;
  const focar = (c, idx)=>{
    if(c.$foco === idx) return;
    c.$foco = idx;
    c.data.datasets.forEach((ds,j)=>{ ds.order = (idx===j) ? 0 : 1; });
    c.update('none');
  };
  const extremos = {
    id:'cotExtremos',
    afterDatasetsDraw(c){
      const area = c.chartArea, g = c.ctx;
      const marcas = [[pMax,'▲ MAIOR','#E5484D',-1],[pMin,'▼ MENOR','#2FBF71',1]];
      if(pMin && pMax && pMin.v===pMax.v) marcas.pop();
      g.save();
      marcas.forEach(([pt, tit, cor, dir])=>{
        if(!pt || !c.isDatasetVisible(pt.di)) return;
        const el = c.getDatasetMeta(pt.di).data[pt.xi];
        if(!el || el.skip) return;
        g.beginPath(); g.arc(el.x, el.y, 9, 0, Math.PI*2); g.fillStyle = cor+'33'; g.fill();
        g.beginPath(); g.arc(el.x, el.y, 5, 0, Math.PI*2); g.fillStyle = cor; g.fill();
        g.lineWidth = 2; g.strokeStyle = corGraf('--graf-fundo', '#12151A'); g.stroke();
        const txt = `${tit}  R$ ${fmtMoney(pt.v)}`;
        g.font = `700 11px ${Chart.defaults.font.family}`;
        const w = g.measureText(txt).width + 16, h = 22;
        let x = Math.min(Math.max(el.x - w/2, area.left), area.right - w);
        let y = dir < 0 ? el.y - 16 - h : el.y + 16;
        if(y < area.top) y = el.y + 16;
        if(y + h > area.bottom - 2) y = el.y - 16 - h;
        if(el.x - area.left < w/2) x = Math.max(x, el.x + 14);
        g.beginPath();
        if(g.roundRect) g.roundRect(x, y, w, h, 11); else g.rect(x, y, w, h);
        g.fillStyle = cor; g.fill();
        g.fillStyle = '#0E1116'; g.textBaseline = 'middle'; g.textAlign = 'left';
        g.fillText(txt, x + 8, y + h/2 + .5);
      });
      g.restore();
    }
  };
  chart = new Chart(ctx, {
    type: 'line',
    data: { labels: dates.map(fmtBRDate), datasets },
    plugins: [extremos],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding:{ top:18, left:0, right:4 } },
      interaction: { mode: 'index', intersect: false },
      // passar o mouse perto de uma linha destaca o fornecedor (se nenhum estiver fixado pela legenda)
      onHover: (evt, _els, c)=>{
        if(!muitas || c.$fixo!=null) return;
        if(evt.type==='mouseout'){ focar(c, null); return; }
        const perto = c.getElementsAtEventForMode(evt, 'nearest', { intersect:false, axis:'xy' }, false)[0];
        const dist = perto ? Math.hypot(perto.element.x - evt.x, perto.element.y - evt.y) : Infinity;
        focar(c, dist < 28 ? perto.datasetIndex : null);
      },
      scales: {
        y: eixoValor({ grace:'12%', ticks:{ callback:(v)=>'R$ '+fmtMoney(v) } }),
        x: { ticks: { color:'#8E96A3', font:{ size:10.5, weight:'600' }, maxTicksLimit:8, maxRotation:0 }, grid:{ display:false }, border:{ display:false } }
      },
      plugins: {
        legend: {
          position:'bottom',
          // mantém a ordem original mesmo quando o destaque muda a ordem de desenho
          labels: { color:corGraf('--graf-forte', '#EDE7D9'), font:{ size:11 }, sort:(a,b)=> a.datasetIndex - b.datasetIndex },
          // clique na legenda fixa o destaque no fornecedor (clique de novo para soltar)
          onClick: (e, item, leg)=>{
            const c = leg.chart, idx = item.datasetIndex;
            c.$fixo = (c.$fixo===idx) ? null : idx;
            focar(c, c.$fixo);
          },
          onHover: (e, item, leg)=>{
            const c = leg.chart;
            if(e.native && e.native.target) e.native.target.style.cursor = 'pointer';
            if(muitas && c.$fixo==null) focar(c, item.datasetIndex);
          },
          onLeave: (e, item, leg)=>{
            const c = leg.chart;
            if(e.native && e.native.target) e.native.target.style.cursor = 'default';
            if(c.$fixo==null) focar(c, null);
          }
        },
        tooltip: {
          // com destaque, mostra só o fornecedor destacado; sem destaque, do mais barato ao mais caro
          filter: (it)=> it.chart.$foco==null || it.datasetIndex===it.chart.$foco,
          itemSort: (a,b)=> a.parsed.y - b.parsed.y,
          callbacks:{
            label: (ctx)=> `${ctx.dataset.label}: R$ ${fmtMoney(ctx.parsed.y)}`
          }
        }
      }
    }
  });

  const valores = filtered.map(valorDe);
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const media = valores.reduce((a,b)=>a+b,0)/valores.length;
  const variacao = min>0 ? (((max-min)/min)*100) : 0;
  const quem = (pt)=> pt ? `${esc(datasets[pt.di].label)} · ${esc(fmtBRDate(dates[pt.xi]))}` : '';
  const frete = withFreight ? ' (com frete)' : '';
  statsEl.innerHTML = stripHTML([
    { rotulo:'Menor preço'+frete, valor:'R$ '+fmtMoney(min), sub:quem(pMin), cor:'#2FBF71' },
    { rotulo:'Maior preço'+frete, valor:'R$ '+fmtMoney(max), sub:quem(pMax), cor:'#E5484D' },
    { rotulo:'Preço médio', valor:'R$ '+fmtMoney(media), sub:`${valores.length} cotação(ões) · ${seriesKeys.length} fornecedor(es)`, cor:'#F5A524' },
    { rotulo:'Variação no período', valor:fmtMoney(variacao)+'%', sub:'entre o menor e o maior preço', cor:'#8E96A3' }
  ]);

  // cabeçalho: menor preço na data mais recente, comparado ao da primeira data do período
  const menorNa = (d)=> Math.min(...filtered.filter(r=>r.data===d).map(valorDe));
  const ultima = dates[dates.length-1], primeira = dates[0];
  const atual = menorNa(ultima);
  let pill;
  if(dates.length < 2){
    pill = heroPilula('Uma única data no período', 'neutro', `em ${esc(fmtBRDate(ultima))}`);
  } else {
    const ini = menorNa(primeira), dif = atual - ini, pct = ini ? dif/ini*100 : 0;
    const seta = dif > 0 ? '▲' : (dif < 0 ? '▼' : '■');
    // preço que sobe é ruim (vermelho), que cai é bom (verde)
    pill = heroPilula(`${seta} R$ ${fmtMoney(Math.abs(dif))} (${dif>=0?'+':'−'}${fmtMoney(Math.abs(pct))}%)`, dif>0 ? 'ruim' : (dif<0 ? 'bom' : 'neutro'),
      `desde ${esc(fmtBRDate(primeira))}`);
  }
  setHero('cot-hero', heroNumero(atual, { pre:'R$', casas:2 }) + pill);
}

function renderTable(){
  const filterVal = document.getElementById('cot-filterInsumo').value.trim().toLowerCase();
  let rows = [...records].sort((a,b)=> b.data.localeCompare(a.data));
  if(filterVal){
    rows = rows.filter(r=>r.insumo.toLowerCase().includes(filterVal));
  }

  const minByDayInsumo = {};
  records.forEach(r=>{
    const key = r.data+'|'+r.insumo;
    if(!minByDayInsumo[key] || calcTotal(r) < minByDayInsumo[key]) minByDayInsumo[key] = calcTotal(r);
  });

  const tbody = document.getElementById('cot-tableBody');
  if(rows.length === 0){
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--text-faint);padding:24px;">Nenhum registro encontrado.</td></tr>`;
  } else {
    tbody.innerHTML = rows.map(r=>{
      const key = r.data+'|'+r.insumo;
      const total = calcTotal(r);
      const isMin = minByDayInsumo[key] === total;
      return `
      <tr class="${isMin?'is-min':''}">
        <td>${fmtBRDate(r.data)}</td>
        <td class="txt">${esc(r.insumo)}</td>
        <td class="txt">${esc(r.fornecedor)}</td>
        <td class="txt">${esc(r.unidade)}</td>
        <td>R$ ${fmtMoney(r.valor)}</td>
        <td>R$ ${fmtMoney(r.frete||0)}</td>
        <td class="price-cell">R$ ${fmtMoney(total)}</td>
        <td class="txt">${esc(r.local)}</td>
        <td style="white-space:nowrap;"><button class="ghost mod-criticos-editar-only" data-edit-id="${esc(r.id)}">Editar</button> <button class="danger admin-only" data-id="${esc(r.id)}">Excluir</button></td>
      </tr>`;
    }).join('');
  }
  document.getElementById('cot-countBadge').textContent = `${records.length} registro${records.length===1?'':'s'}`;

  tbody.querySelectorAll('[data-edit-id]').forEach(btn=>{
    btn.addEventListener('click', ()=> abrirEdicaoCotacao(btn.getAttribute('data-edit-id')));
  });
  tbody.querySelectorAll('button.danger').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const id = btn.getAttribute('data-id');
      if(!confirm('Excluir este preço para todo mundo?')) return;
      const ok = await deleteRecord(id);
      if(ok){
        records = records.filter(r=>r.id !== id);
        renderAll();
      }
    });
  });
}

function updateDbInfo(){
  const el = document.getElementById('cot-dbInfo');
  if(!el) return;
  el.textContent = `${records.length} registro${records.length===1?'':'s'} no banco`;
}

function escapeAttr(str){
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

function renderTiposTable(){
  const insumos = uniqueSorted(records.map(r=>r.insumo));
  const tbody = document.getElementById('cot-tiposBody');

  if(insumos.length === 0){
    tbody.innerHTML = `<tr><td colspan="2" style="text-align:center;color:var(--text-faint);padding:20px;">Nenhum insumo lançado ainda.</td></tr>`;
  } else {
    tbody.innerHTML = insumos.map(insumo=>{
      const tipo = tipoDoInsumo(insumo);
      return `
      <tr>
        <td class="txt">${esc(insumo)}</td>
        <td class="txt">${tipo ? escapeAttr(tipo) : '<span style="color:var(--text-faint);">— não classificado —</span>'}</td>
      </tr>`;
    }).join('');
  }

  const semClassificar = insumos.filter(i=>!tipoDoInsumo(i)).length;
  document.getElementById('cot-tiposCountBadge').textContent = insumos.length === 0
    ? 'nenhum insumo'
    : (semClassificar > 0 ? `${semClassificar} de ${insumos.length} sem tipo` : `${insumos.length} insumo(s) classificado(s)`);
}

// usado pela Cotação de Preços (certame) depois de registrar preços aqui
window.COT_RECARREGAR = async function(){ await loadData(); renderAll(); };

/* ---------- nomes equivalentes (insumo, unidade, localidade) ----------
   Chave de comparação que ignora acento, maiúsculas, pontuação e o que
   costuma variar entre o Sienge e o histórico: código no início
   ("4699 - "), "ÓLEO", o "B" da mistura de biodiesel ("OLEO DIESEL B S 10"
   = "DIESEL S10"), sinônimos de unidade (l/lt/litro) e a UF da localidade
   ("Benevides/PA" = "BENEVIDES"). Usada pela unificação abaixo e pelo
   registro de preços vindo do certame (cotacao-certame.js). */
const semAcento = s => String(s==null?'':s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim();
const UNID_SIN = { L:'LITRO', LT:'LITRO', LTS:'LITRO', LITRO:'LITRO', LITROS:'LITRO', T:'TON', TN:'TON', TON:'TON', TONS:'TON', TONELADA:'TON', TONELADAS:'TON',
  KG:'KG', KILO:'KG', QUILO:'KG', QUILOGRAMA:'KG', M3:'M3', UN:'UN', UND:'UN', UNID:'UN', UNIDADE:'UN' };
window.COT_CHAVE = {
  insumo: s => semAcento(s).replace(/^\d+\s*-\s*/,'').replace(/\b(OLEO|TIPO)\b/g,' ').replace(/\bB\b/g,' ').replace(/[^A-Z0-9]/g,''),
  unidade: s => { const k = semAcento(s).replace(/[^A-Z0-9]/g,''); return UNID_SIN[k] || k; },
  local: s => semAcento(s).split('/')[0].replace(/[^A-Z0-9]/g,'')
};
// devolve o nome já usado no histórico que equivale a "nome", ou null
window.COT_EQUIVALENTE = function(campo, nome){
  const f = window.COT_CHAVE[campo]; if(!f || !nome) return null;
  const k = f(nome); if(!k) return null;
  const cont = {};
  records.forEach(r=>{ const v = r[campo]; if(v && f(v)===k) cont[v] = (cont[v]||0)+1; });
  const lista = Object.keys(cont).sort((a,b)=>cont[b]-cont[a]);
  return lista[0] || null;
};

const UNI_COLUNA = { insumo:'insumo', unidade:'unidade_medida', local:'localidade_entrega' };
function abrirUnificar(){
  document.getElementById('cot-uniMsg').textContent = '';
  document.getElementById('cot-uniDestino').value = '';
  renderUnificar();
  document.getElementById('cot-modalUnificar').classList.add('open');
}
function fecharUnificar(){ document.getElementById('cot-modalUnificar').classList.remove('open'); }
function renderUnificar(){
  const campo = document.getElementById('cot-uniCampo').value;
  const chave = window.COT_CHAVE[campo];
  const cont = {};
  records.forEach(r=>{ const v = r[campo]; if(v) cont[v] = (cont[v]||0)+1; });
  const nomes = Object.keys(cont).sort((a,b)=>a.localeCompare(b,'pt-BR'));
  document.getElementById('cot-uniDl').innerHTML = nomes.map(n=>`<option value="${escapeAttr(n)}">`).join('');
  // grupos de nomes parecidos (mesma chave) primeiro, com atalho para marcar o grupo
  const grupos = {};
  nomes.forEach(n=>{ (grupos[chave(n)] = grupos[chave(n)] || []).push(n); });
  const parecidos = Object.values(grupos).filter(g=>g.length>1);
  const linha = n => `<label style="display:flex;align-items:center;gap:8px;padding:5px 2px;font-size:13px;cursor:pointer;">
      <input type="checkbox" data-uni="${escapeAttr(n)}" style="width:auto;"> <span style="flex:1">${esc(n)}</span>
      <span style="color:var(--text-faint);font-size:11.5px;">${cont[n]} registro${cont[n]===1?'':'s'}</span></label>`;
  const el = document.getElementById('cot-uniLista');
  el.innerHTML =
    (parecidos.length ? `<div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--gold);font-weight:600;margin:6px 0;">Parecidos</div>` +
      parecidos.map((g,i)=>`<div style="border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin-bottom:8px;">${g.map(linha).join('')}
        <button class="ghost" type="button" data-grupo="${i}" style="margin-top:4px;font-size:11.5px;padding:4px 10px;">Marcar este grupo</button></div>`).join('')
      : `<div style="font-size:12px;color:var(--text-faint);margin:6px 0;">Nenhum nome parecido encontrado automaticamente — marque abaixo os que forem a mesma coisa.</div>`) +
    `<div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:var(--text-mut);font-weight:600;margin:10px 0 6px;">Todos</div>` +
    nomes.filter(n=>!parecidos.some(g=>g.includes(n))).map(linha).join('');
  el.querySelectorAll('[data-grupo]').forEach(b=>b.addEventListener('click', ()=>{
    const g = parecidos[Number(b.dataset.grupo)];
    el.querySelectorAll('input[data-uni]').forEach(c=>{ c.checked = g.includes(c.dataset.uni); });
    document.getElementById('cot-uniDestino').value = g.slice().sort((a,b)=>cont[b]-cont[a])[0];
  }));
}
async function aplicarUnificar(){
  const campo = document.getElementById('cot-uniCampo').value;
  const destino = document.getElementById('cot-uniDestino').value.trim();
  const msg = document.getElementById('cot-uniMsg');
  const marcados = [...document.querySelectorAll('#cot-uniLista input[data-uni]:checked')].map(c=>c.dataset.uni).filter(n=>n!==destino);
  if(!destino){ msg.textContent = 'Informe o nome que fica.'; return; }
  if(!marcados.length){ msg.textContent = 'Marque pelo menos um nome diferente do nome que fica.'; return; }
  const n = records.filter(r=>marcados.includes(r[campo])).length;
  if(!confirm(`Trocar ${marcados.map(m=>'"'+m+'"').join(', ')} por "${destino}" em ${n} registro(s)?`)) return;
  const btn = document.getElementById('cot-btnUniAplicar'); btn.disabled = true;
  try{
    const { data, error } = await window.SB.from('cotacoes').update({ [UNI_COLUNA[campo]]: destino }).in(UNI_COLUNA[campo], marcados).select('id');
    if(error) throw error;
    if(!data || !data.length) throw new Error('Nenhum registro alterado (sem permissão?).');
    fecharUnificar();
    await loadData(); renderAll();
    alert(`${data.length} registro(s) unificado(s) em "${destino}".`);
  }catch(e){
    console.error('Falha ao unificar nomes:', e);
    msg.textContent = 'Não foi possível unificar — apenas administradores, supervisores e operadores avançados podem editar preços. ' + describeSupabaseError(e);
  }finally{ btn.disabled = false; }
}
document.getElementById('cot-btnUnificar').addEventListener('click', abrirUnificar);
document.getElementById('cot-btnUniCancelar').addEventListener('click', fecharUnificar);
document.getElementById('cot-btnUniAplicar').addEventListener('click', aplicarUnificar);
document.getElementById('cot-uniCampo').addEventListener('change', ()=>{ document.getElementById('cot-uniDestino').value=''; renderUnificar(); });
document.getElementById('cot-modalUnificar').addEventListener('click', e=>{ if(e.target.id==='cot-modalUnificar') fecharUnificar(); });

function renderAll(){
  updateDatalists();
  renderTiposTable();
  renderCriticosTable();
  renderDashboard();
  renderChart();
  renderTable();
  updateDbInfo();
}

function downloadBlob(content, filename, mime){
  const blob = new Blob([content], {type:mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function exportCSV(){
  const header = 'Data;Fornecedor;Insumo;Unidade;Valor Unitario;Frete Unitario;Valor Total Unitario;Localidade de Entrega';
  const lines = [...records].sort((a,b)=>a.data.localeCompare(b.data)).map(r=>
    `${fmtBRDate(r.data)};${r.fornecedor};${r.insumo};${r.unidade};${r.valor.toFixed(2).replace('.',',')};${(r.frete||0).toFixed(2).replace('.',',')};${calcTotal(r).toFixed(2).replace('.',',')};${r.local}`
  );
  const csv = [header, ...lines].join('\n');
  downloadBlob('\uFEFF'+csv, 'preco_insumos_criticos.csv', 'text/csv;charset=utf-8;');
}

function exportJSON(){
  downloadBlob(JSON.stringify(records, null, 2), 'preco_insumos_criticos-backup.json', 'application/json;charset=utf-8;');
}

function makeId(){
  return Date.now().toString(36)+Math.random().toString(36).slice(2,7);
}

function parseValorBR(str){
  if(str === undefined || str === null) return NaN;
  str = String(str).trim().replace(/[R$\s]/g,'');
  if(str.includes(',')){
    str = str.replace(/\./g,'').replace(',', '.');
  }
  return parseFloat(str);
}

function parseDataBR(str){
  if(!str) return null;
  str = String(str).trim();
  const m = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(m){
    const [,d,mo,y] = m;
    return `${y}-${mo.padStart(2,'0')}-${d.padStart(2,'0')}`;
  }
  if(/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  return null;
}

function classifyHeaderCol(token){
  const t = token.toLowerCase();
  if(t.includes('data')) return 'data';
  if(t.includes('fornecedor')) return 'fornecedor';
  if(t.includes('insumo')) return 'insumo';
  if(t.includes('unidade')) return 'unidade';
  if(t.includes('frete')) return 'frete';
  if(t.includes('total')) return null;
  if(t.includes('valor')) return 'valor';
  if(t.includes('local')) return 'local';
  return null;
}

function parseCSVImport(text){
  const lines = text.split(/\r?\n/).filter(l=>l.trim().length>0);
  if(lines.length < 2) return {valid:[], invalid:0};
  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headerCols = lines[0].split(delimiter).map(c=>c.trim().replace(/^"|"$/g,''));
  const colMap = {};
  headerCols.forEach((h,i)=>{
    const key = classifyHeaderCol(h);
    if(key) colMap[key] = i;
  });

  const valid = [];
  let invalid = 0;
  for(let i=1;i<lines.length;i++){
    const cols = lines[i].split(delimiter).map(c=>c.trim().replace(/^"|"$/g,''));
    const get = (key)=> colMap[key] !== undefined ? cols[colMap[key]] : undefined;

    const data = parseDataBR(get('data'));
    const fornecedor = (get('fornecedor')||'').trim();
    const insumo = (get('insumo')||'').trim();
    const unidade = (get('unidade')||'').trim();
    const valor = parseValorBR(get('valor'));
    const freteRaw = get('frete');
    const frete = freteRaw !== undefined && freteRaw !== '' ? parseValorBR(freteRaw) : 0;
    const local = (get('local')||'').trim();

    if(!data || !fornecedor || !insumo || !unidade || isNaN(valor) || valor < 0 || isNaN(frete) || frete < 0 || !local){
      invalid++; continue;
    }
    valid.push({ id: makeId(), data, fornecedor, insumo, unidade, valor, frete, local });
  }
  return {valid, invalid};
}

function parseJSONImport(text){
  const valid = [];
  let invalid = 0;
  let arr;
  try{ arr = JSON.parse(text); }catch(e){ return {valid, invalid: -1}; }
  if(!Array.isArray(arr)) return {valid, invalid: -1};
  arr.forEach(item=>{
    const data = /^\d{4}-\d{2}-\d{2}$/.test(item.data||'') ? item.data : parseDataBR(item.data);
    const valor = typeof item.valor === 'number' ? item.valor : parseValorBR(item.valor);
    const fornecedor = (item.fornecedor||'').toString().trim();
    const insumo = (item.insumo||'').toString().trim();
    const unidade = (item.unidade||'').toString().trim();
    const local = (item.local||'').toString().trim();
    const frete = item.frete === undefined || item.frete === null || item.frete === ''
      ? 0
      : (typeof item.frete === 'number' ? item.frete : parseValorBR(item.frete));
    if(!data || !fornecedor || !insumo || !unidade || isNaN(valor) || valor < 0 || isNaN(frete) || frete < 0 || !local){
      invalid++; return;
    }
    valid.push({ id: item.id || makeId(), data, fornecedor, insumo, unidade, valor, frete, local });
  });
  return {valid, invalid};
}

function recordKey(r){
  return [r.data, r.fornecedor.toLowerCase(), r.insumo.toLowerCase(), r.unidade.toLowerCase(), r.valor, r.frete||0, r.local.toLowerCase()].join('|');
}

async function applyImport(newRecords, mode){
  const msg = document.getElementById('cot-importMsg');
  let toInsert = newRecords;
  if(mode === 'replace'){
    const okDelete = await deleteAllRecords();
    if(!okDelete) return;
  } else {
    const existingKeys = new Set(records.map(recordKey));
    let duplicates = 0;
    toInsert = [];
    newRecords.forEach(r=>{
      const key = recordKey(r);
      if(existingKeys.has(key)){ duplicates++; return; }
      existingKeys.add(key);
      toInsert.push(r);
    });
    if(duplicates>0){
      msg.dataset.dup = duplicates;
    }
  }
  if(toInsert.length){
    const ok = await insertRecords(toInsert);
    if(!ok) return;
  }
  await loadData();
  renderAll();
}

function handleImport(){
  const fileInput = document.getElementById('cot-fileImport');
  const msg = document.getElementById('cot-importMsg');
  const mode = document.querySelector('input[name=importMode]:checked').value;
  const file = fileInput.files[0];
  if(!file){
    msg.textContent = 'Selecione um arquivo .csv ou .json para importar.';
    return;
  }
  const isJSON = file.name.toLowerCase().endsWith('.json');
  const reader = new FileReader();
  reader.onload = async (e)=>{
    const text = e.target.result;
    const result = isJSON ? parseJSONImport(text) : parseCSVImport(text);
    if(result.invalid === -1){
      msg.textContent = 'Não foi possível ler o arquivo JSON. Verifique o formato.';
      return;
    }
    if(result.valid.length === 0){
      msg.textContent = `Nenhum registro válido encontrado (${result.invalid} linha(s) ignorada(s)).`;
      return;
    }
    if(mode === 'replace' && !confirm(`Isso vai substituir todos os ${records.length} registros atuais por ${result.valid.length} novo(s). Continuar?`)){
      return;
    }
    const beforeCount = records.length;
    await applyImport(result.valid, mode);
    const added = mode === 'replace' ? result.valid.length : records.length - beforeCount;
    const dupSkipped = mode === 'add' ? (result.valid.length - added) : 0;
    let text2 = `${added} registro(s) importado(s).`;
    if(result.invalid>0) text2 += ` ${result.invalid} linha(s) inválida(s) ignorada(s).`;
    if(dupSkipped>0) text2 += ` ${dupSkipped} duplicado(s) ignorado(s).`;
    msg.textContent = text2;
    fileInput.value = '';
  };
  reader.onerror = ()=>{ msg.textContent = 'Erro ao ler o arquivo.'; };
  reader.readAsText(file, 'UTF-8');
}

async function clearAllData(){
  if(!confirm(`Isso vai apagar permanentemente os ${records.length} registro(s) salvos no servidor para TODOS os usuários. Exportou um backup? Deseja continuar?`)){
    return;
  }
  const ok = await deleteAllRecords();
  if(ok){
    records = [];
    renderAll();
  }
}

let cotEditId = null;
function abrirEdicaoCotacao(id){
  const r = records.find(x=>String(x.id) === String(id));
  if(!r) return;
  cotEditId = r.id;
  document.getElementById('cot-eData').value = r.data || '';
  document.getElementById('cot-eFornecedor').value = r.fornecedor || '';
  document.getElementById('cot-eInsumo').value = r.insumo || '';
  document.getElementById('cot-eUnidade').value = r.unidade || '';
  document.getElementById('cot-eValor').value = r.valor;
  document.getElementById('cot-eFrete').value = r.frete || 0;
  document.getElementById('cot-eLocal').value = r.local || '';
  document.getElementById('cot-editMsg').textContent = '';
  document.getElementById('cot-modalEditar').classList.add('open');
  document.getElementById('cot-eValor').focus();
}
function fecharEdicaoCotacao(){
  cotEditId = null;
  document.getElementById('cot-modalEditar').classList.remove('open');
}
async function salvarEdicaoCotacao(){
  const msg = document.getElementById('cot-editMsg');
  const data = document.getElementById('cot-eData').value;
  const fornecedor = document.getElementById('cot-eFornecedor').value.trim();
  const insumo = document.getElementById('cot-eInsumo').value.trim();
  const unidade = document.getElementById('cot-eUnidade').value.trim();
  const valorRaw = document.getElementById('cot-eValor').value;
  const freteRaw = document.getElementById('cot-eFrete').value;
  const local = document.getElementById('cot-eLocal').value.trim();
  if(!data || !fornecedor || !insumo || !unidade || valorRaw === '' || !local){
    msg.textContent = 'Preencha todos os campos antes de salvar.';
    return;
  }
  const valor = parseFloat(valorRaw);
  if(isNaN(valor) || valor < 0){ msg.textContent = 'Informe um valor unitário válido.'; return; }
  const frete = freteRaw === '' ? 0 : parseFloat(freteRaw);
  if(isNaN(frete) || frete < 0){ msg.textContent = 'Informe um frete unitário válido (ou deixe em branco).'; return; }
  msg.textContent = '';

  const btn = document.getElementById('cot-btnEditSalvar');
  btn.disabled = true;
  const salvo = await updateRecord(cotEditId, { data, fornecedor, insumo, unidade, valor, frete, local });
  btn.disabled = false;
  if(!salvo) return;
  records = records.map(r=> String(r.id) === String(salvo.id) ? salvo : r);
  fecharEdicaoCotacao();
  renderAll();
}

async function addRecord(){
  const data = document.getElementById('cot-fData').value;
  const fornecedor = document.getElementById('cot-fFornecedor').value.trim();
  const insumo = document.getElementById('cot-fInsumo').value.trim();
  const unidade = document.getElementById('cot-fUnidade').value.trim();
  const valorRaw = document.getElementById('cot-fValor').value;
  const freteRaw = document.getElementById('cot-fFrete').value;
  const local = document.getElementById('cot-fLocal').value.trim();
  const msg = document.getElementById('cot-formMsg');

  if(!data || !fornecedor || !insumo || !unidade || !valorRaw || !local){
    msg.textContent = 'Preencha todos os campos antes de salvar.';
    return;
  }
  const valor = parseFloat(valorRaw);
  if(isNaN(valor) || valor < 0){
    msg.textContent = 'Informe um valor unitário válido.';
    return;
  }
  const frete = freteRaw === '' ? 0 : parseFloat(freteRaw);
  if(isNaN(frete) || frete < 0){
    msg.textContent = 'Informe um frete unitário válido (ou deixe em branco).';
    return;
  }
  msg.textContent = '';

  const { data: { session } } = await window.SB.auth.getSession();
  if(!session){
    msg.textContent = 'Faça login para lançar um preço.';
    return;
  }

  const novo = await insertRecord({ data, fornecedor, insumo, unidade, valor, frete, local });
  if(!novo){ return; }
  records.push(novo);

  document.getElementById('cot-fFornecedor').value = '';
  document.getElementById('cot-fInsumo').value = '';
  document.getElementById('cot-fUnidade').value = '';
  document.getElementById('cot-fValor').value = '';
  document.getElementById('cot-fFrete').value = '';
  document.getElementById('cot-fLocal').value = '';


  renderAll();
}

/* ============================================================
   CONTROLE DE CRÉDITO (créditos por empresa/obra, abatidos por
   pedido de compra vinculado). Três tabelas no Supabase:
   "creditos_obra" (lançamento), "creditos_vinculos" (cada pedido
   de compra vinculado a um crédito, com o valor abatido) e
   "creditos_auditoria" (log automático, gravado por gatilho no
   banco, de todo insert/update/delete nas duas primeiras).
   Lançar, editar e excluir créditos/vínculos são restritos a
   administradores e supervisores (perfis.is_admin ou
   perfis.is_supervisor). A auditoria é só leitura para quem
   gerencia crédito — ninguém edita ou apaga o histórico.
   A base do Sienge usada aqui não tem valor monetário do pedido
   (só quantidades), então o valor a abater é digitado manualmente
   por quem faz o vínculo — validado contra o saldo disponível.
   ============================================================ */
let creditos = [];
let vinculosCredito = [];
// Centros de custo cadastrados manualmente para a empresa devedora, quando a
// obra não existe na base do Sienge nem em créditos anteriores. Tabela
// "creditos_centros_custo" no Supabase (mesmas regras de acesso de
// creditos_obra: leitura para logados, escrita para admin/supervisor).
let centrosCustoCredito = [];
let auditoria = [];
let perfisMap = {};
let auditoriaLimit = 100;
let editingCreditoId = null;
let editingVinculoId = null;
const creditoDetailOpen = new Set();
const creditoGrupoOpen = new Set();
let creditoUnificado = false;
try{ creditoUnificado = localStorage.getItem('creditoUnificado')==='1'; }catch(e){}

function creditoRowFromDb(row){
  return {
    id: row.id,
    empresaBeneficiaria: row.empresa_beneficiaria || '',
    empresaDevedora: row.empresa_devedora || '',
    obra: row.obra,
    valorTotal: Number(row.valor_total)||0,
    dataDisponibilidade: row.data_disponibilidade,
    descricao: row.descricao || '',
    criadoEm: row.criado_em
  };
}
function vinculoRowFromDb(row){
  return {
    id: row.id,
    creditoId: row.credito_id,
    numPedido: row.num_pedido,
    obraPedido: row.obra_pedido || '',
    fornecedor: row.fornecedor || '',
    comprador: row.comprador || '',
    valorPrevisto: Number(row.valor_previsto)||0,
    valorRealizado: Number(row.valor_realizado)||0,
    status: row.status || 'previsto',
    dataVinculo: row.data_vinculo,
    observacao: row.observacao || '',
    pagoAntecipado: row.pago_antecipado === true
  };
}
// Pedido pago antecipadamente: o valor pago (valorPrevisto) conta inteiro no
// crédito desde já — não fica "reservado". As notas fiscais que chegam servem
// só para controlar o saldo de nota fiscal a receber do fornecedor.
function vinculoAntecipado(v){
  return !!(v && v.pagoAntecipado && v.status !== 'cancelado');
}
// Saldo de nota fiscal ainda a receber num pedido pago antecipadamente
// (valor pago − notas já emitidas). Só controle: não mexe no crédito.
function vinculoSaldoNf(v){
  return vinculoAntecipado(v) ? Math.max(0, (v.valorPrevisto||0) - vinculoFaturado(v)) : 0;
}
// A coluna "pago_antecipado" vem de supabase/creditos_vinculos_antecipado.sql;
// enquanto o script não roda, o painel grava os vínculos sem ela.
let vinculoColunaAntecipado = false;
// Valor que efetivamente conta contra o saldo do crédito: enquanto não
// tem nota fiscal, é o previsto (reservado); quando a nota aparece, vira
// o realizado (valor real); se o vínculo foi cancelado, não conta nada.
// Pedido parcialmente entregue: o vínculo continua "previsto" (a reserva do
// restante do pedido segue valendo), mas já guarda em valorRealizado o que
// foi faturado até agora; o efetivo é o maior entre previsto e faturado.
function vinculoValorEfetivo(v){
  const status = vinculoStatusAtual(v);
  if(status === 'cancelado') return 0;
  if(vinculoAntecipado(v)) return v.valorPrevisto||0;
  const fat = vinculoFaturado(v);
  if(status === 'realizado') return fat;
  return Math.max(v.valorPrevisto||0, fat);
}
// Faturado do vínculo com o valor integral das notas que estão na base
// agora, sem esperar a reconciliação regravar valor_realizado (ela só roda
// para admin/supervisor). Mesma regra da reconciliação: quando o pedido tem
// notas na base, vale o valor delas (sobe ou desce); o valor gravado só é
// usado quando o pedido não está na base atual ou ainda não tem nota.
let _pedidosAtuaisCache = { rows:null, extras:null, map:null };
function pedidoAtualDoVinculo(numPedido){
  const c = _pedidosAtuaisCache;
  if(!c.map || c.rows !== state.rows || c.extras !== notasExtrasCredito){
    c.rows = state.rows; c.extras = notasExtrasCredito;
    c.map = new Map(getPedidosUnicos().map(p=>[String(p.numPedido), p]));
  }
  return c.map.get(String(numPedido));
}
function vinculoFaturado(v){
  if(v.status === 'cancelado') return 0;
  const gravado = v.valorRealizado||0;
  const ped = pedidoAtualDoVinculo(v.numPedido);
  if(!ped || !(ped.valorTotal > 0)) return gravado;
  return ped.valorTotal * vinculoFracaoDoPedido(v);
}
// Pedido abatido de vários créditos (um vínculo ativo por crédito): as notas
// fiscais do pedido são repartidas entre os vínculos na proporção do valor
// previsto de cada um. Pedido com um só vínculo: fração 1.
function vinculoFracaoDoPedido(v){
  if(!v || v.status === 'cancelado') return 0;
  const irmaos = vinculosCredito.filter(x=>String(x.numPedido)===String(v.numPedido) && x.status!=='cancelado');
  if(irmaos.length <= 1) return 1;
  const total = irmaos.reduce((t,x)=>t+(x.valorPrevisto||0),0);
  return total > 0.005 ? (v.valorPrevisto||0)/total : 1/irmaos.length;
}
// Pedido encerrado no Sienge (totalmente entregue, saldo cancelado ou
// cancelado): não há mais o que faturar, então o restante deixa de ficar
// reservado e volta para o saldo do crédito.
function pedidoEncerradoNoSienge(p){
  if(!p) return false;
  if(p.situacoes.length > 0 && p.situacoes.every(s => /totalmente entregue|atendida integralmente|sem saldo|saldo cancelado|^cancelad/i.test(s))) return true;
  return p.saldoPedido!=null && p.saldoPedido <= 1;
}
// Status do vínculo já com a situação atual do pedido: um "previsto" cujo
// pedido foi encerrado e tem nota conta como "realizado" na hora, sem
// esperar a reconciliação gravar (ela só roda para admin/supervisor).
function vinculoStatusAtual(v){
  if(v.status !== 'previsto') return v.status;
  const ped = pedidoAtualDoVinculo(v.numPedido);
  return ped && ped.valorTotal > 0 && pedidoEncerradoNoSienge(ped) ? 'realizado' : 'previsto';
}
function vinculoStatusBadge(status, v){
  if(status!=='cancelado' && vinculoAntecipado(v)){
    const sNf = vinculoSaldoNf(v);
    return `<span class="badge dentro" title="Pedido pago antecipadamente: o valor pago já conta inteiro no crédito; as notas fiscais servem só para controlar o saldo de nota fiscal">💰 Pago antecipado${sNf>0.005?` · NF a receber R$ ${fmtMoney(sNf)}`:' · NF completa'}</span>`;
  }
  if(status==='previsto' && v && vinculoFaturado(v)>0.005) return `<span class="badge dentro" title="Pedido parcialmente entregue: R$ ${fmtMoney(vinculoFaturado(v))} já faturado; o restante continua reservado">Parcial · R$ ${fmtMoney(vinculoFaturado(v))} faturado</span>`;
  if(status==='realizado') return '<span class="badge dentro">Realizado</span>';
  if(status==='cancelado') return '<span class="badge sem-data">Cancelado</span>';
  return '<span class="badge hoje">Previsto</span>';
}

async function loadCreditos(){
  try{
    const { data, error } = await window.SB.from('creditos_obra').select('*').order('criado_em', { ascending:false });
    if(error) throw error;
    creditos = (data||[]).map(creditoRowFromDb);
  }catch(e){
    console.error('Falha ao carregar créditos (é preciso estar logado para ver esta aba):', e);
    creditos = [];
  }
}
function centroCustoLabel(codigo, nome){
  const c = String(codigo||'').trim(), n = String(nome||'').trim();
  return c && n ? `${c} - ${n}` : (c || n);
}
async function loadCentrosCustoCredito(){
  try{
    const { data, error } = await window.SB.from('creditos_centros_custo').select('*').order('codigo', { ascending:true });
    if(error) throw error;
    centrosCustoCredito = (data||[]).map(r=>({
      id: r.id,
      empresaDevedora: r.empresa_devedora || '',
      codigo: r.codigo || '',
      nome: r.nome || '',
      label: centroCustoLabel(r.codigo, r.nome)
    }));
  }catch(e){
    console.error('Falha ao carregar centros de custo cadastrados (a tabela creditos_centros_custo existe?):', e);
    centrosCustoCredito = [];
  }
}
async function insertCentroCustoCredito(cc){
  const { error } = await window.SB.from('creditos_centros_custo').insert({
    empresa_devedora: cc.empresaDevedora, codigo: cc.codigo, nome: cc.nome
  });
  if(error) throw error;
}
// Notas fiscais por pedido importadas do relatório "Pedido x Nota Fiscal" do
// Sienge (tabela creditos_notas). O relatório principal traz só uma nota por
// item de pedido; estas completam as demais notas do mesmo pedido.
let notasExtrasCredito = new Map();   // num_pedido -> [{numero, valor, data, chave, saldoPedido}]
// "Total do pedido" de cada pedido do mesmo relatório (tabela
// creditos_pedidos_totais) — de todos os pedidos importados, não só dos
// vinculados: é o que preenche o "Valor a abater" ao escolher o pedido no
// formulário de vínculo. Sem a tabela, o painel segue sem esse valor.
let totaisPedidoCredito = new Map();  // num_pedido -> total do pedido (R$)
async function loadTotaisPedidoCredito(){
  try{
    const m = new Map();
    for(let de = 0; ; de += 1000){
      const { data, error } = await window.SB.from('creditos_pedidos_totais').select('num_pedido,total_pedido').range(de, de + 999);
      if(error) throw error;
      (data||[]).forEach(r=>{ if(Number(r.total_pedido) > 0) m.set(String(r.num_pedido).trim(), Number(r.total_pedido)); });
      if(!data || data.length < 1000) break;
    }
    totaisPedidoCredito = m;
  }catch(e){
    console.warn('Totais de pedido indisponíveis (rode supabase/creditos_pedidos_totais.sql):', e.message || e);
  }
}
// Número da nota: o que vem depois do tipo ("NFSE.4 / SU" → 4, "NFE .8670 / 1"
// → 8670); sem tipo na frente, o primeiro número com 3 dígitos ou mais.
const chaveNotaFiscal = (n)=>{ const s = String(n||''), m = s.match(/^\s*NF[A-Z]*\s*[.\-\/]?\s*\.?\s*(\d+)/i) || s.match(/(\d{3,})/); return m ? String(Number(m[1])) : ''; };
async function loadNotasExtrasCredito(){
  try{
    const { data, error } = await window.SB.from('creditos_notas').select('num_pedido,nota,nota_key,emissao,valor,saldo_pedido,importado_em');
    if(error) throw error;
    const m = new Map();
    (data||[]).forEach(n=>{
      const k = String(n.num_pedido).trim();
      if(!m.has(k)) m.set(k, []);
      m.get(k).push({ numero:n.nota, valor:Number(n.valor)||0, data:n.emissao?fmtBRDate(n.emissao):'', chave:String(Number(n.nota_key)), saldoPedido:n.saldo_pedido==null?null:Number(n.saldo_pedido), importadoEm:n.importado_em });
    });
    notasExtrasCredito = m;
  }catch(e){
    console.error('Falha ao carregar notas complementares:', e);
  }
  await loadTotaisPedidoCredito();
}
// Acesso de fora deste bloco (Ranking de fornecedores, na aba Pedidos por Centro de Custo).
window.creditoPedidosDados = {
  get totais(){ return totaisPedidoCredito; },
  get notas(){ return notasExtrasCredito; },
  chaveNota: n => chaveNotaFiscal(n),
  carregar: () => loadNotasExtrasCredito()
};
// Anexos do crédito (relatório de origem): arquivos no bucket privado
// "creditos-anexos" do Storage, com os dados em creditos_anexos. Sem a
// tabela (supabase/creditos_anexos.sql), o painel segue sem anexos.
const CREDITO_ANEXOS_BUCKET = 'creditos-anexos';
const CREDITO_ANEXO_MAX = 20 * 1024 * 1024;
let anexosCredito = new Map();   // credito_id -> [{id, nome, caminho, tamanho, tipo, enviadoEm}]
let anexosCreditoDisponivel = true;
const creditoAnexoEnviando = new Set();
async function loadAnexosCredito(){
  try{
    const { data, error } = await window.SB.from('creditos_anexos').select('id,credito_id,nome,caminho,tamanho,tipo,enviado_em').order('enviado_em', { ascending:true });
    if(error) throw error;
    const m = new Map();
    (data||[]).forEach(r=>{
      const k = String(r.credito_id);
      if(!m.has(k)) m.set(k, []);
      m.get(k).push({ id:r.id, nome:r.nome, caminho:r.caminho, tamanho:r.tamanho==null?null:Number(r.tamanho), tipo:r.tipo||'', enviadoEm:r.enviado_em });
    });
    anexosCredito = m;
    anexosCreditoDisponivel = true;
  }catch(e){
    console.warn('Anexos de crédito indisponíveis (rode supabase/creditos_anexos.sql):', e.message || e);
    anexosCredito = new Map();
    anexosCreditoDisponivel = false;
  }
}
const anexosDoCredito = (id)=> anexosCredito.get(String(id)) || [];
function fmtTamanhoArquivo(b){
  if(b==null || !isFinite(b)) return '';
  if(b < 1024) return `${b} B`;
  if(b < 1024*1024) return `${(b/1024).toLocaleString('pt-BR',{maximumFractionDigits:0})} KB`;
  return `${(b/1024/1024).toLocaleString('pt-BR',{maximumFractionDigits:1})} MB`;
}
// Nome seguro para a chave do Storage (sem acento, espaço ou símbolo);
// o nome original fica na tabela e é o que aparece na tela.
function nomeArquivoStorage(nome){
  const n = String(nome||'arquivo').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\w.\-]+/g,'_').replace(/_+/g,'_').slice(-120);
  return n || 'arquivo';
}
async function enviarAnexosCredito(creditoId, files){
  files = Array.from(files||[]);
  if(!files.length) return;
  const grandes = files.filter(f=>f.size > CREDITO_ANEXO_MAX);
  if(grandes.length){
    alert(`Arquivo(s) acima de 20 MB não foram enviados:\n${grandes.map(f=>f.name).join('\n')}`);
    files = files.filter(f=>f.size <= CREDITO_ANEXO_MAX);
    if(!files.length) return;
  }
  const id = String(creditoId);
  creditoAnexoEnviando.add(id);
  renderCreditos();
  const falhas = [];
  for(const f of files){
    const caminho = `${id}/${Date.now()}-${Math.random().toString(36).slice(2,8)}-${nomeArquivoStorage(f.name)}`;
    try{
      const up = await window.SB.storage.from(CREDITO_ANEXOS_BUCKET).upload(caminho, f, { contentType: f.type || 'application/octet-stream', upsert:false });
      if(up.error) throw up.error;
      const { error } = await window.SB.from('creditos_anexos').insert({ credito_id: creditoId, nome: f.name, caminho, tamanho: f.size, tipo: f.type || null });
      if(error){
        await window.SB.storage.from(CREDITO_ANEXOS_BUCKET).remove([caminho]);
        throw error;
      }
    }catch(e){
      console.error('Falha ao anexar arquivo ao crédito:', e);
      falhas.push(`${f.name}: ${e.message || e}`);
    }
  }
  creditoAnexoEnviando.delete(id);
  await loadAnexosCredito();
  renderCreditos();
  if(falhas.length) alert(`Não foi possível anexar:\n${falhas.join('\n')}\n\nVerifique se você está logado como administrador ou supervisor e se supabase/creditos_anexos.sql já foi rodado.`);
}
function anexoChipHtml(a){
  const meta = [fmtTamanhoArquivo(a.tamanho), a.enviadoEm ? `enviado em ${fmtBRDate(String(a.enviadoEm).slice(0,10))}` : ''].filter(Boolean).join(' · ');
  return `<span class="cr-anexo-chip">📎 <a data-abrir-anexo="${a.id}" title="${esc(a.nome)}${meta?` (${esc(meta)})`:''} — abrir em nova aba">${esc(a.nome)}</a><button class="credito-toggle no-print" data-baixar-anexo="${a.id}" title="Baixar">⬇</button><button class="credito-toggle mod-creditos-editar-only no-print" data-del-anexo="${a.id}" title="Excluir anexo">✕</button></span>`;
}
function ligarAcoesAnexos(root){
  root.querySelectorAll('[data-abrir-anexo]').forEach(a=>a.addEventListener('click', ()=> abrirAnexoCredito(a.getAttribute('data-abrir-anexo'))));
  root.querySelectorAll('[data-baixar-anexo]').forEach(b=>b.addEventListener('click', ()=> baixarAnexoCredito(b.getAttribute('data-baixar-anexo'))));
  root.querySelectorAll('[data-del-anexo]').forEach(b=>b.addEventListener('click', ()=> excluirAnexoCredito(b.getAttribute('data-del-anexo'))));
}
// Um único seletor de arquivo para o botão "📎 Anexar" de cada linha.
function escolherAnexosCredito(creditoId){
  const inp = document.createElement('input');
  inp.type = 'file'; inp.multiple = true;
  inp.addEventListener('change', ()=> enviarAnexosCredito(creditoId, Array.from(inp.files||[])));
  inp.click();
}
// Formulário "Lançar Crédito": arquivos já anexados (na edição) e os
// escolhidos agora, que sobem depois de salvar o crédito.
function renderAnexosFormCredito(){
  const box = document.getElementById('credito-anexosLista');
  if(!box) return;
  const field = document.getElementById('credito-anexosField');
  if(field) field.style.display = anexosCreditoDisponivel ? '' : 'none';
  const atuais = editingCreditoId ? anexosDoCredito(editingCreditoId) : [];
  const novos = Array.from(document.getElementById('credito-fAnexos')?.files || []);
  box.innerHTML = (atuais.length ? `<div class="cr-anexos-linha">${atuais.map(a=>anexoChipHtml(a)).join('')}</div>` : '')
    + (novos.length ? `<div class="cr-anexos-msg">Será(ão) anexado(s) ao salvar: ${novos.map(f=>esc(f.name)).join(', ')}</div>` : '')
    + (!atuais.length && !novos.length ? `<div class="cr-anexos-msg">Nenhum arquivo anexado. Anexe o relatório que deu origem ao crédito (PDF, planilha, imagem... até 20 MB).</div>` : '');
  ligarAcoesAnexos(box);
}
async function abrirAnexoCredito(anexoId){
  const a = [...anexosCredito.values()].flat().find(x=>String(x.id)===String(anexoId));
  if(!a) return;
  // abre a janela já no clique (senão o bloqueador de pop-up barra) e só
  // depois aponta para o link assinado, que vale 5 minutos
  const w = window.open('', '_blank');
  try{
    const { data, error } = await window.SB.storage.from(CREDITO_ANEXOS_BUCKET).createSignedUrl(a.caminho, 300);
    if(error) throw error;
    if(w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
  }catch(e){
    if(w) w.close();
    console.error('Falha ao abrir anexo:', e);
    alert('Não foi possível abrir o anexo.');
  }
}
async function baixarAnexoCredito(anexoId){
  const a = [...anexosCredito.values()].flat().find(x=>String(x.id)===String(anexoId));
  if(!a) return;
  try{
    const { data, error } = await window.SB.storage.from(CREDITO_ANEXOS_BUCKET).download(a.caminho);
    if(error) throw error;
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url; link.download = a.nome;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 10000);
  }catch(e){
    console.error('Falha ao baixar anexo:', e);
    alert('Não foi possível baixar o anexo.');
  }
}
async function excluirAnexoCredito(anexoId){
  const a = [...anexosCredito.values()].flat().find(x=>String(x.id)===String(anexoId));
  if(!a || !confirm(`Excluir o anexo "${a.nome}"?`)) return;
  try{
    const { error } = await window.SB.from('creditos_anexos').delete().eq('id', a.id);
    if(error) throw error;
    const rm = await window.SB.storage.from(CREDITO_ANEXOS_BUCKET).remove([a.caminho]);
    if(rm.error) console.warn('Registro do anexo excluído, mas o arquivo ficou no Storage:', rm.error);
  }catch(e){
    console.error('Falha ao excluir anexo:', e);
    alert('Não foi possível excluir o anexo. Verifique se você está logado como administrador ou supervisor.');
  }
  await loadAnexosCredito();
  renderCreditos();
}
async function loadVinculosCredito(){
  try{
    const { data, error } = await window.SB.from('creditos_vinculos').select('*').order('data_vinculo', { ascending:false });
    if(error) throw error;
    if(data && data.length) vinculoColunaAntecipado = Object.prototype.hasOwnProperty.call(data[0], 'pago_antecipado');
    vinculosCredito = (data||[]).map(vinculoRowFromDb);
  }catch(e){
    console.error('Falha ao carregar vínculos de crédito:', e);
    vinculosCredito = [];
  }
}
async function insertCredito(c){
  try{
    const { data, error } = await window.SB.from('creditos_obra').insert({
      empresa_beneficiaria: c.empresaBeneficiaria, empresa_devedora: c.empresaDevedora, obra: c.obra, valor_total: c.valorTotal, data_disponibilidade: c.dataDisponibilidade, descricao: c.descricao || null
    }).select('id').single();
    if(error) throw error;
    return data && data.id != null ? data.id : true;
  }catch(e){
    console.error('Falha ao lançar crédito:', e);
    alert('Não foi possível lançar o crédito. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function updateCredito(id, c){
  try{
    const { error } = await window.SB.from('creditos_obra').update({
      empresa_beneficiaria: c.empresaBeneficiaria, empresa_devedora: c.empresaDevedora, obra: c.obra, valor_total: c.valorTotal, data_disponibilidade: c.dataDisponibilidade, descricao: c.descricao || null
    }).eq('id', id);
    if(error) throw error;
    return true;
  }catch(e){
    console.error('Falha ao atualizar crédito:', e);
    alert('Não foi possível salvar as alterações. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function deleteCredito(id){
  const anexos = anexosDoCredito(id);
  if(!confirm(`Excluir este crédito e todos os vínculos de pedidos associados a ele?${anexos.length ? `\n\nOs ${anexos.length} anexo(s) do crédito também serão excluídos.` : ''}`)) return false;
  try{
    const { error } = await window.SB.from('creditos_obra').delete().eq('id', id);
    if(error) throw error;
    if(anexos.length){
      const rm = await window.SB.storage.from(CREDITO_ANEXOS_BUCKET).remove(anexos.map(a=>a.caminho));
      if(rm.error) console.warn('Crédito excluído, mas os arquivos anexos ficaram no Storage:', rm.error);
    }
    return true;
  }catch(e){
    console.error('Falha ao excluir crédito:', e);
    alert('Não foi possível excluir. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
// Só manda "pago_antecipado" quando a coluna existe (ou quando o usuário marcou
// a opção — aí o erro avisa que falta rodar o script do banco).
function vinculoCampoAntecipado(v){
  return (vinculoColunaAntecipado || v.pagoAntecipado) ? { pago_antecipado: !!v.pagoAntecipado } : {};
}
function erroColunaAntecipado(e){
  const txt = String((e && (e.message||e.details)) || '');
  if(!/pago_antecipado/i.test(txt)) return false;
  alert('Para marcar pedido pago antecipadamente, o banco precisa da coluna nova: rode o script supabase/creditos_vinculos_antecipado.sql no SQL Editor do Supabase e tente de novo.');
  return true;
}
async function insertVinculoCredito(v){
  try{
    const { error } = await window.SB.from('creditos_vinculos').insert({
      credito_id: v.creditoId, num_pedido: v.numPedido, obra_pedido: v.obraPedido || null,
      fornecedor: v.fornecedor || null, comprador: v.comprador || null,
      valor_previsto: v.valorPrevisto, valor_realizado: v.valorRealizado, status: v.status,
      data_vinculo: v.dataVinculo, observacao: v.observacao || null,
      ...vinculoCampoAntecipado(v)
    });
    if(error) throw error;
    return true;
  }catch(e){
    console.error('Falha ao vincular pedido ao crédito:', e);
    if(erroColunaAntecipado(e)) return false;
    if(e && e.code==='23505'){ alert('Este pedido já está vinculado a este crédito (ou o banco ainda não permite dividir um pedido entre créditos: rode supabase/creditos_vinculos_multicredito.sql no SQL Editor do Supabase).'); return false; }
    alert('Não foi possível vincular o pedido. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function updateVinculoCredito(id, v){
  try{
    const { error } = await window.SB.from('creditos_vinculos').update({
      credito_id: v.creditoId, num_pedido: v.numPedido, obra_pedido: v.obraPedido || null,
      fornecedor: v.fornecedor || null, comprador: v.comprador || null,
      valor_previsto: v.valorPrevisto, valor_realizado: v.valorRealizado, status: v.status,
      data_vinculo: v.dataVinculo, observacao: v.observacao || null,
      ...vinculoCampoAntecipado(v)
    }).eq('id', id);
    if(error) throw error;
    return true;
  }catch(e){
    console.error('Falha ao atualizar vínculo:', e);
    if(erroColunaAntecipado(e)) return false;
    if(e && e.code==='23505'){ alert('Este pedido já está vinculado a um crédito. Não é possível ter dois vínculos ativos para o mesmo pedido.'); return false; }
    alert('Não foi possível salvar as alterações. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}
async function deleteVinculoCredito(id){
  if(!confirm('Remover este vínculo? O valor deixa de ser abatido do crédito.')) return false;
  try{
    const { error } = await window.SB.from('creditos_vinculos').delete().eq('id', id);
    if(error) throw error;
    return true;
  }catch(e){
    console.error('Falha ao remover vínculo:', e);
    alert('Não foi possível remover. Verifique se você está logado como administrador ou supervisor.');
    return false;
  }
}

function vinculosDoCredito(creditoId){
  return vinculosCredito.filter(v=>String(v.creditoId)===String(creditoId));
}
function creditoAbatidoBruto(creditoId){
  return vinculosDoCredito(creditoId).reduce((s,v)=>s+vinculoValorEfetivo(v),0);
}
// Dentro do total "comprometido" (creditoAbatido), separa o que ainda é
// só reserva (previsto, sem nota fiscal) do que já foi de fato realizado
// (com nota fiscal confirmada) — pra não apresentar um valor reservado
// como se já tivesse sido abatido de verdade.
function creditoReservadoBruto(creditoId){
  return vinculosDoCredito(creditoId).filter(v=>vinculoStatusAtual(v)==='previsto' && !vinculoAntecipado(v)).reduce((s,v)=>s+Math.max(0,(v.valorPrevisto||0)-vinculoFaturado(v)),0);
}
// Abatido de fato: notas fiscais dos pedidos normais + valor integral dos
// pedidos pagos antecipadamente.
function creditoRealizadoAbatidoBruto(creditoId){
  return vinculosDoCredito(creditoId).filter(v=>v.status==='realizado'||v.status==='previsto').reduce((s,v)=>s+(vinculoAntecipado(v) ? (v.valorPrevisto||0) : vinculoFaturado(v)),0);
}
// Parte do abatido que é pagamento antecipado (já pago, independe das notas).
function creditoPagoAntecipado(creditoId){
  return vinculosDoCredito(creditoId).filter(vinculoAntecipado).reduce((s,v)=>s+(v.valorPrevisto||0),0);
}

// Transbordo entre créditos do mesmo credor e da mesma obra: um crédito não
// fica negativo. Se os pedidos vinculados passarem do valor do crédito (ex.:
// a nota fiscal veio maior que o previsto no vínculo), o excedente é abatido
// do crédito seguinte do grupo (do mais antigo para o mais novo, a mesma
// ordem de consumo do vínculo). Só o último crédito do grupo pode ficar
// negativo — aí o grupo inteiro realmente estourou.
// Retorna, por crédito: { saiFat, saiRes, entraFat, entraRes, para:[{id,valor}], de:[{id,valor}] }.
let _transbordoCache = { chave:null, mapa:null };
function transbordoCreditos(){
  const c = _transbordoCache;
  const chave = [creditos, vinculosCredito, state.rows, notasExtrasCredito];
  if(c.mapa && c.chave && c.chave.every((x,i)=>x===chave[i])) return c.mapa;
  const mapa = new Map();
  const norm = t=>String(t||'').trim().toUpperCase();
  const grupos = new Map();
  creditos.forEach(cr=>{
    const k = norm(cr.empresaBeneficiaria)+'|'+norm(cr.obra);
    if(!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(cr);
  });
  const r2 = v=>Math.round(v*100)/100;
  grupos.forEach(itens=>{
    if(itens.length < 2) return;
    itens.sort(compararCreditosMaisAntigoPrimeiro);
    // excedente ainda sem crédito: { fat, res, de:[{id,valor}] }
    let pend = { fat:0, res:0, de:[] };
    itens.forEach((cr, i)=>{
      const t = { saiFat:0, saiRes:0, entraFat:0, entraRes:0, para:[], de:[] };
      mapa.set(String(cr.id), t);
      // recebe o excedente dos créditos anteriores, até o saldo livre deste
      if(pend.fat + pend.res > 0.005){
        const livre = Math.max(0, cr.valorTotal - creditoAbatidoBruto(cr.id));
        const ultimo = i === itens.length-1;
        let cabe = ultimo ? pend.fat + pend.res : Math.min(livre, pend.fat + pend.res);
        const entraFat = Math.min(cabe, pend.fat); cabe -= entraFat;
        const entraRes = Math.min(cabe, pend.res);
        t.entraFat = r2(entraFat); t.entraRes = r2(entraRes);
        let resta = t.entraFat + t.entraRes;
        pend.fat = r2(pend.fat - t.entraFat); pend.res = r2(pend.res - t.entraRes);
        // de quem veio (na ordem em que transbordou)
        while(resta > 0.005 && pend.de.length){
          const o = pend.de[0], q = r2(Math.min(o.valor, resta));
          t.de.push({ id:o.id, valor:q });
          const origem = mapa.get(o.id); if(origem) origem.para.push({ id:String(cr.id), valor:q });
          o.valor = r2(o.valor - q); resta = r2(resta - q);
          if(o.valor <= 0.005) pend.de.shift();
        }
      }
      if(i === itens.length-1) return;   // o último fica com o que sobrar
      // o que passar do valor deste crédito segue para o próximo
      const fat = creditoRealizadoAbatidoBruto(cr.id) + t.entraFat;
      const res = creditoReservadoBruto(cr.id) + t.entraRes;
      const exc = r2(fat + res - cr.valorTotal);
      if(exc > 0.005){
        // o faturado tem prioridade no crédito; sai primeiro a reserva
        t.saiRes = r2(Math.min(exc, res));
        t.saiFat = r2(exc - t.saiRes);
        pend.fat = r2(pend.fat + t.saiFat); pend.res = r2(pend.res + t.saiRes);
        pend.de.push({ id:String(cr.id), valor:exc });
      }
    });
  });
  c.chave = chave; c.mapa = mapa;
  return mapa;
}
function creditoTransbordo(creditoId){
  return transbordoCreditos().get(String(creditoId)) || { saiFat:0, saiRes:0, entraFat:0, entraRes:0, para:[], de:[] };
}
function creditoReservado(creditoId){
  const t = creditoTransbordo(creditoId);
  return creditoReservadoBruto(creditoId) - t.saiRes + t.entraRes;
}
function creditoRealizadoAbatido(creditoId){
  const t = creditoTransbordo(creditoId);
  return creditoRealizadoAbatidoBruto(creditoId) - t.saiFat + t.entraFat;
}
function creditoAbatido(creditoId){
  const t = creditoTransbordo(creditoId);
  return creditoAbatidoBruto(creditoId) - t.saiFat - t.saiRes + t.entraFat + t.entraRes;
}
// Saldo livre do crédito: valor total menos o que os pedidos vinculados
// comprometem (já com o transbordo entre créditos do mesmo grupo).
function creditoSaldoBruto(c){
  return c.valorTotal - creditoAbatido(c.id);
}
function creditoSaldo(c){
  return creditoSaldoBruto(c);
}
// Linhas de explicação do transbordo, para o detalhe e o relatório.
function creditoTransbordoTextos(creditoId){
  const t = creditoTransbordo(creditoId);
  const nome = id=>{ const c = creditos.find(cc=>String(cc.id)===String(id)); return c ? (c.descricao || c.obra) : 'outro crédito'; };
  const soma = l=>{ const m = new Map(); l.forEach(x=>m.set(x.id,(m.get(x.id)||0)+x.valor)); return [...m.entries()]; };
  return {
    para: soma(t.para).map(([id,v])=>({ nome:nome(id), valor:v })),
    de: soma(t.de).map(([id,v])=>({ nome:nome(id), valor:v }))
  };
}

// Identifica a "empresa" de uma obra a partir do código no início do nome
// (ex.: "203" em "203 - Contrato 1 - ES-162 - Lote 1 - Capixaba") — o
// Sienge não traz um campo de empresa separado, então esse código é o que
// usamos para garantir que um pedido só seja vinculado a um crédito da
// mesma empresa devedora.
function codigoObra(obraLabel){
  if(!obraLabel) return '';
  const m = String(obraLabel).trim().match(/^(\S+)/);
  return m ? m[1] : '';
}

// Lista de pedidos de compra únicos, a partir da MESMA base do Sienge já
// importada no Painel de Suprimentos (state.rows) — não existe cadastro de
// pedidos separado para o Controle de Crédito.
function getPedidosUnicos(){
  const map = new Map();
  (state.rows||[]).forEach(r=>{
    if(!r.numPedido) return;
    if(!map.has(r.numPedido)){
      map.set(r.numPedido, { numPedido:r.numPedido, obra:r.obraOriginalLabel||r.obraLabel, fornecedor: normLabel(r.fornecedor)||'', comprador:r.compradorLabel||'', valorTotal:0, notas:[], _notasVistas:new Set(), _notaPorChave:new Map(), _situacoes:new Set() });
    }
    if(r.situacaoPedido) map.get(r.numPedido)._situacoes.add(String(r.situacaoPedido).trim());
    // O Sienge não traz um "valor do pedido" único, só o valor de cada nota
    // fiscal emitida contra ele — um pedido pode ter várias linhas de
    // insumo repetindo a mesma nota, então contamos por nota fiscal distinta
    // (não por linha), senão o mesmo documento entraria somado várias vezes.
    // Guardamos também o número de cada nota, não só o total, para o
    // relatório poder apontar o documento e o valor de cada uma.
    const p = map.get(r.numPedido);
    const valor = parseNumBR(r.valorNota);
    const numNota = normLabel(r.numNotaFiscal);
    if(valor > 0){
      const chaveNota = chaveNotaFiscal(numNota) || numNota || ('linha-'+p._notasVistas.size);
      if(!p._notasVistas.has(chaveNota)){
        p._notasVistas.add(chaveNota);
        p.valorTotal += valor;
        const nota = { numero: numNota || '(sem número)', valor, data: normLabel(r.dataNotaFiscal)||'' };
        p.notas.push(nota);
        p._notaPorChave.set(chaveNota, nota);
      }
    }
  });
  // completa com as notas do relatório Pedido x Nota Fiscal (sem duplicar).
  // Quando a mesma nota já veio da base principal, vale o "Total atendido
  // nota" deste relatório: é o quanto o Sienge abate do pedido, e pode
  // diferir do "Valor da nota" da base (ex.: frete/impostos rateados) —
  // assim faturado e saldo batem com o Acompanhamento de Pedidos.
  notasExtrasCredito.forEach((lista, num)=>{
    let p = map.get(num);
    if(!p){
      p = { numPedido:num, obra:'', fornecedor:'', comprador:'', valorTotal:0, notas:[], _notasVistas:new Set(), _notaPorChave:new Map(), _situacoes:new Set() };
      map.set(num, p);
    }
    lista.forEach(n=>{
      if(n.saldoPedido!=null && (!p._saldoEm || n.importadoEm >= p._saldoEm)){ p._saldoPedido = n.saldoPedido; p._saldoEm = n.importadoEm; }
      if(!n.chave || !(n.valor>0)) return;
      const daBase = p._notaPorChave.get(n.chave);
      if(daBase){
        p.valorTotal += n.valor - daBase.valor;
        daBase.valor = n.valor;
        p._notaPorChave.delete(n.chave);
        return;
      }
      if(p._notasVistas.has(n.chave)) return;
      p._notasVistas.add(n.chave);
      p.valorTotal += n.valor;
      p.notas.push({ numero:n.numero, valor:n.valor, data:n.data });
    });
  });
  return [...map.values()]
    .map(p=>({ numPedido:p.numPedido, obra:p.obra, fornecedor:p.fornecedor, comprador:p.comprador, valorTotal:p.valorTotal, totalPedido:totaisPedidoCredito.get(String(p.numPedido))||0, notas:p.notas, situacoes:[...p._situacoes], saldoPedido:p._saldoPedido==null?null:p._saldoPedido }))
    .sort((a,b)=>String(a.numPedido).localeCompare(String(b.numPedido),'pt-BR',{numeric:true}));
}


// ---------- Importação do relatório "Acompanhamento de Pedidos" (Pedido x Nota Fiscal) do Sienge ----------
// Aceita o PDF que o Sienge gera ou a exportação em Excel. Cada linha útil tem:
// pedido · [contrato] · fornecedor · total do pedido · nota fiscal · emissão ·
// total atendido nota · saldo do pedido · parcela · vlr. parcela · vencimento · situação
const _nzNF = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim().toLowerCase();
const _dtISO = v => {
  if(!v) return null;
  if(v instanceof Date) return v.getFullYear()+'-'+String(v.getMonth()+1).padStart(2,'0')+'-'+String(v.getDate()).padStart(2,'0');
  const m = String(v).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}` : null;
};
const _numBR = s => { const v = parseNumBR(String(s)); return isNaN(v) ? 0 : v; };
const RX_NF = /\bNF[A-Z]*\s*[.\-\/]?\s*\.?\s*(\d+)(?:\s*\/\s*\d+)?/i;
const RX_MONEY = /-?\d{1,3}(?:\.\d{3})*,\d{2}/g;

// Interpreta uma linha de texto do relatório (vinda do PDF ou de uma linha do Excel)
function linhaNotaPedido(txt){
  const m = txt.match(/^\s*(\d{4,7})\s+(.*)$/);
  if(!m) return null;
  const ped = m[1], resto = m[2];
  const nf = resto.match(RX_NF);
  if(!nf) return null;
  const antes = resto.slice(0, nf.index), depois = resto.slice(nf.index + nf[0].length);
  const dt = depois.match(/(\d{2}\/\d{2}\/\d{4})/);
  const aposData = dt ? depois.slice(dt.index + dt[0].length) : depois;
  const vals = aposData.match(RX_MONEY) || [];
  if(!vals.length) return null;
  const totPed = (antes.match(RX_MONEY) || []).pop();
  let forn = antes.replace(RX_MONEY,'').trim();
  let contrato = null;
  const cm = forn.match(/^([A-Z]{2,}[\w.\-]*\/[\w.\-\/]+)\s+(.*)$/);   // ex.: CFM/TP201/2026
  if(cm){ contrato = cm[1]; forn = cm[2]; }
  const sit = (aposData.match(/(Paga|Em aberto|Aberta|Vencida|Cancelad\w*|Baixad\w*)\s*$/i) || [])[1] || null;
  return { num_pedido: ped, nota: nf[0].replace(/\s+/g,' ').trim(), nota_key: String(Number(nf[1])),
           emissao: dt ? _dtISO(dt[1]) : null, valor: Math.round(_numBR(vals[0])*100)/100,
           saldo_pedido: vals.length > 1 ? _numBR(vals[1]) : null, total_pedido: totPed ? _numBR(totPed) : null,
           fornecedor: forn || null, contrato, situacao: sit };
}

// Linha de pedido ainda sem nota fiscal: "59333  FORNECEDOR LTDA  643.623,00
// 643.623,00 ..." — o primeiro valor é o total do pedido. Linhas com nota
// ficam com linhaNotaPedido (que também traz o total).
function linhaTotalPedido(txt){
  const m = String(txt||'').match(/^\s*(\d{4,7})\s+(.*)$/);
  if(!m || RX_NF.test(m[2])) return null;
  const vals = m[2].match(RX_MONEY);
  if(!vals) return null;
  const forn = m[2].slice(0, m[2].search(RX_MONEY)).trim();
  if(!/[A-Za-zÀ-ú]{3,}/.test(forn)) return null;   // precisa do fornecedor antes do valor
  const total = _numBR(vals[0]);
  return total > 0 ? { num_pedido: m[1], total_pedido: total } : null;
}

async function linhasTextoPdf(file){
  await garantirPdf();
  const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const linhas = [];
  for(let pg = 1; pg <= doc.numPages; pg++){
    const page = await doc.getPage(pg);
    const vp = page.getViewport({ scale: 1 });          // já considera página girada (relatório em paisagem)
    const tc = await page.getTextContent();
    const rows = [];
    tc.items.forEach(it=>{
      if(!it.str || !it.str.trim()) return;
      const tr = pdfjsLib.Util.transform(vp.transform, it.transform);
      const x = tr[4], y = -tr[5];                       // y da tela cresce para baixo; invertido para manter a ordenação abaixo
      let r = rows.find(r => Math.abs(r.y - y) < 2.5);
      if(!r){ r = { y, itens: [] }; rows.push(r); }
      r.itens.push({ x, s: it.str });
    });
    rows.sort((a,b)=>b.y-a.y).forEach(r => linhas.push(r.itens.sort((a,b)=>a.x-b.x).map(i=>i.s).join(' ').replace(/\s+/g,' ').trim()));
  }
  return linhas;
}
window.linhasTextoPdf = linhasTextoPdf;   // usado também pelo importador de atendimento pelo estoque (outro <script>)

function linhasExcel(wb){
  const out = { porCabecalho: [], texto: [], totais: [] };
  const fmt = v => {
    if(v == null) return '';
    if(v instanceof Date) return String(v.getDate()).padStart(2,'0')+'/'+String(v.getMonth()+1).padStart(2,'0')+'/'+v.getFullYear();
    if(typeof v === 'number') return Number.isInteger(v) && v > 1000 && v < 10000000 ? String(v) : v.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
    return String(v).replace(/\s+/g,' ').trim();
  };
  wb.SheetNames.forEach(nome=>{
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header:1, raw:true, defval:null });
    // 1) por cabeçalho (o cabeçalho pode ocupar 1 ou 2 linhas)
    let hi = -1, H = null, dupla = false;
    for(let r = 0; r < Math.min(aoa.length, 80) && hi < 0; r++){
      const a = (aoa[r]||[]).map(_nzNF), b = (aoa[r+1]||[]).map(_nzNF);
      const n = Math.max(a.length, b.length), comb = Array.from({length:n}, (_,i)=>((a[i]||'')+' '+(b[i]||'')).trim());
      const temPed = c => c.some(x => x === 'pedido');
      const temNF = c => c.some(x => /nota fiscal|^nf$|^nota$/.test(x));
      if(temPed(a) && temNF(a)){ hi = r; H = a; }
      else if((temPed(a) || temPed(comb)) && temNF(comb)){ hi = r; H = comb; dupla = true; }
    }
    if(hi >= 0){
      const col = f => H.findIndex(f);
      const iP = col(h=>h==='pedido' || h.startsWith('pedido ')), iN = col(h=>/nota fiscal|^nf$|^nota$/.test(h)),
            iE = col(h=>h.includes('emissao')), iV = col(h=>h.includes('total atendido')), iS = col(h=>h.includes('saldo')),
            iT = col(h=>h.startsWith('total') && h.includes('pedido') && !h.includes('atendido')),
            iC = col(h=>h.includes('contrato')), iF = col(h=>h.includes('fornecedor')), iSit = col(h=>h.includes('situacao'));
      if(iP >= 0 && iN >= 0 && iV >= 0){
        for(let r = hi + (dupla?2:1); r < aoa.length; r++){
          const a = aoa[r]; if(!a) continue;
          const ped = a[iP]==null ? '' : String(a[iP]).replace(/\.0+$/,'').trim();
          const nota = a[iN]==null ? '' : String(a[iN]).replace(/\s+/g,' ').trim();
          const nk = chaveNotaFiscal(nota);
          const num = v => typeof v === 'number' ? v : _numBR(v);
          if(/^\d{4,7}$/.test(ped) && iT >= 0 && a[iT] != null && num(a[iT]) > 0) out.totais.push({ num_pedido:ped, total_pedido:num(a[iT]) });
          if(!/^\d{4,7}$/.test(ped) || !nk) continue;
          out.porCabecalho.push({ num_pedido:ped, nota, nota_key:String(Number(nk)), emissao:iE>=0?_dtISO(a[iE]):null,
            valor:Math.round(num(a[iV])*100)/100, saldo_pedido:iS>=0&&a[iS]!=null?num(a[iS]):null,
            total_pedido:iT>=0&&a[iT]!=null?num(a[iT]):null, fornecedor:iF>=0&&a[iF]!=null?String(a[iF]).replace(/\s+/g,' ').trim():null,
            contrato:iC>=0&&a[iC]!=null?String(a[iC]).trim():null, situacao:iSit>=0&&a[iSit]!=null?String(a[iSit]).trim():null });
        }
      }
    }
    // 2) alternativa: cada linha vira texto e passa pelo mesmo leitor do PDF
    aoa.forEach(a => { if(a && a.some(v=>v!=null)) out.texto.push(a.map(fmt).filter(Boolean).join(' ')); });
  });
  return out;
}

// Notas gravadas de pedidos que não têm (ou deixaram de ter) vínculo com
// crédito — sobras de importações anteriores ou de vínculos excluídos. Só
// apaga depois que o usuário confirma, mostrando quantas e de quais pedidos.
async function limparNotasSemVinculo(vinculados){
  const orfaos = [...notasExtrasCredito.keys()].filter(num=>!vinculados.has(String(num)));
  if(!orfaos.length) return;
  const qtd = orfaos.reduce((s,num)=>s+(notasExtrasCredito.get(num)||[]).length,0);
  const lista = orfaos.slice(0,15).join(', ') + (orfaos.length>15 ? ` e mais ${orfaos.length-15}` : '');
  if(!confirm(`Há ${qtd} nota(s) gravada(s) de ${orfaos.length} pedido(s) sem vínculo com crédito (${lista}).\nElas não entram em nenhum cálculo. Apagar do banco?`)) return;
  for(let i=0;i<orfaos.length;i+=200){
    const { error } = await window.SB.from('creditos_notas').delete().in('num_pedido', orfaos.slice(i,i+200));
    if(error){
      console.error('Falha ao apagar notas sem vínculo:', error);
      alert('Não foi possível apagar as notas sem vínculo: ' + (error.message || error));
      break;
    }
  }
  await loadNotasExtrasCredito();
  renderCreditos();
}

// Guarda o "Total do pedido" de cada pedido do relatório (com ou sem nota
// fiscal) em creditos_pedidos_totais. Melhor esforço: sem a tabela, avisa
// no console e a importação das notas segue normalmente.
async function gravarTotaisPedido(lidas, arquivo){
  const totais = new Map();
  lidas.forEach(l=>{ if(l && /^\d{4,7}$/.test(String(l.num_pedido)) && l.total_pedido > 0) totais.set(String(l.num_pedido), Math.round(l.total_pedido*100)/100); });
  if(!totais.size) return 0;
  const agora = new Date().toISOString();
  const linhas = [...totais].map(([num_pedido, total_pedido])=>({ num_pedido, total_pedido, arquivo, importado_em: agora }));
  try{
    for(let i=0;i<linhas.length;i+=500){
      const { error } = await window.SB.from('creditos_pedidos_totais').upsert(linhas.slice(i,i+500), { onConflict:'num_pedido' });
      if(error) throw error;
    }
    return linhas.length;
  }catch(e){
    console.warn('Não foi possível gravar os totais dos pedidos (rode supabase/creditos_pedidos_totais.sql):', e.message || e);
    return 0;
  }
}

async function importarNotasPedidoSienge(file){
  try{
    const ehPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    let lidas = [];
    let totaisLidos = [];   // pedidos ainda sem nota: só o "Total do pedido"
    if(ehPdf){
      const txt = await linhasTextoPdf(file);
      lidas = txt.map(linhaNotaPedido).filter(Boolean);
      totaisLidos = txt.map(linhaTotalPedido).filter(Boolean);
    } else {
      await garantirXLSX();
      const wb = XLSX.read(await file.arrayBuffer(), { type:'array', cellDates:true });
      const x = linhasExcel(wb);
      lidas = x.porCabecalho.length ? x.porCabecalho : x.texto.map(linhaNotaPedido).filter(Boolean);
      totaisLidos = x.totais;
      if(!x.porCabecalho.length) totaisLidos = totaisLidos.concat(x.texto.map(linhaTotalPedido).filter(Boolean));
    }
    const totaisGravados = await gravarTotaisPedido(lidas.concat(totaisLidos), file.name);
    const vistos = new Map();
    lidas.forEach(l=>{
      if(!l || !l.nota_key || !(l.valor > 0)) return;
      const k = l.num_pedido+'|'+l.nota_key;
      if(!vistos.has(k)) vistos.set(k, Object.assign(l, { arquivo:file.name, importado_em:new Date().toISOString() }));   // a mesma nota se repete por parcela
    });
    const lidasValidas = [...vistos.values()];
    if(!lidasValidas.length && totaisGravados){
      await loadNotasExtrasCredito();
      renderCreditos();
      alert(`Nenhuma nota fiscal no arquivo; gravado o valor total de ${totaisGravados} pedido(s), usado para preencher o "Valor a abater" ao vincular.`);
      return;
    }
    if(!lidasValidas.length) throw new Error('não encontrei notas fiscais no arquivo. Use o relatório "Acompanhamento de Pedidos" do Sienge (com as colunas Pedido, Nota Fiscal, Emissão e Total atendido nota), em PDF ou Excel.');
    // Só interessam notas de pedidos vinculados a algum crédito: as demais
    // não são gravadas (o relatório pode vir com todos os pedidos do período).
    await loadVinculosCredito();
    const vinculados = new Set(vinculosCredito.map(v=>String(v.numPedido)));
    const linhas = lidasValidas.filter(l=>vinculados.has(String(l.num_pedido)));
    const ignoradas = lidasValidas.length - linhas.length;
    for(let i=0;i<linhas.length;i+=500){
      const { error } = await window.SB.from('creditos_notas').upsert(linhas.slice(i,i+500), { onConflict:'num_pedido,nota_key' });
      if(error) throw error;
    }
    await loadNotasExtrasCredito();
    await reconciliarVinculosComNotasFiscais();
    await loadVinculosCredito();
    renderCreditos();
    const peds = [...new Set(linhas.map(l=>l.num_pedido))];
    const tot = linhas.reduce((s,l)=>s+l.valor,0);
    alert((linhas.length
        ? `Importadas ${linhas.length} nota(s) fiscal(is), total R$ ${fmtMoney(tot)}, de ${peds.length} pedido(s) vinculado(s) a créditos: ${peds.join(', ')}. Os vínculos foram recalculados.`
        : 'Nenhuma nota do arquivo é de pedido vinculado a um crédito; nenhuma nota foi gravada.') +
      (ignoradas ? `\n${ignoradas} nota(s) de pedidos sem vínculo foram ignoradas.` : '') +
      (totaisGravados ? `\nValor total de ${totaisGravados} pedido(s) gravado — preenche o "Valor a abater" ao vincular.` : ''));
    await limparNotasSemVinculo(vinculados);
  }catch(e){
    console.error('Falha ao importar notas:', e);
    alert('Não foi possível importar as notas: ' + (e.message || e));
  }
}

// ---------- Relatório de créditos em A4 ----------
function imprimirRelatorioCreditos(){
  const lista = getCreditosFiltrados();
  const pedidosMap = new Map(getPedidosUnicos().map(p=>[String(p.numPedido), p]));
  const e = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const m = v => 'R$ ' + fmtMoney(v||0);
  const pc = (v,t) => t>0 ? (v/t*100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%' : '0%';
  let gT=0,gF=0,gR=0,gA=0;
  const blocos = lista.map(c=>{
    const res = creditoReservado(c.id), abt = creditoRealizadoAbatido(c.id), ant = creditoPagoAntecipado(c.id), fat = abt - ant, sal = c.valorTotal - res - abt;
    gT += c.valorTotal; gF += fat; gR += res; gA += ant;
    const pf = c.valorTotal>0 ? Math.min(100, fat/c.valorTotal*100) : 0, pa = c.valorTotal>0 ? Math.min(100-pf, ant/c.valorTotal*100) : 0, pr = c.valorTotal>0 ? Math.min(100-pf-pa, res/c.valorTotal*100) : 0;
    const vs = vinculosDoCredito(c.id);
    const trTx = creditoTransbordoTextos(c.id);
    let tP=0,tF=0,tR=0,tE=0;
    const linhas = vs.map(v=>{
      const ped = pedidosMap.get(String(v.numPedido)), status = vinculoStatusAtual(v), cancel = status==='cancelado';
      const an = vinculoAntecipado(v), sNf = vinculoSaldoNf(v);
      const f = vinculoFaturado(v), r = (!cancel && !an && status==='previsto') ? Math.max(0,(v.valorPrevisto||0)-f) : 0, ef = vinculoValorEfetivo(v);
      tP += cancel?0:(v.valorPrevisto||0); tF += f; tR += r; tE += ef;
      const st = cancel ? 'Cancelado' : an ? 'Pago antecipado' : status==='realizado' ? 'Concluído' : f>0.005 ? 'Em faturamento · '+pc(f, v.valorPrevisto) : 'Aguardando nota';
      const stc = cancel ? 'off' : an ? 'ant' : status==='realizado' ? 'ok' : f>0.005 ? 'fat' : 'res';
      const sit = ped && ped.situacoes && ped.situacoes.length ? ped.situacoes.join(' / ') : '';
      const nfs = ped && ped.notas && ped.notas.length ? ped.notas.map(n=>`<div class="nf">${e(n.numero)}${n.data?` · ${e(n.data)}`:''}<span>${m(n.valor)}</span></div>`).join('') : '<div class="mut">sem nota</div>';
      // Pedido com muitas notas não cabe numa página: deixa a linha quebrar
      // em vez de empurrá-la inteira e deixar a página anterior em branco.
      return `<tr${ped && ped.notas && ped.notas.length > 8 ? ' class="longa"' : ''}>
        <td><b>${e(v.numPedido)}</b><div class="mut">${v.dataVinculo?fmtBRDate(v.dataVinculo):''}</div></td>
        <td>${e(v.fornecedor)}${v.observacao?`<div class="mut">${e(v.observacao)}</div>`:''}</td>
        <td><span class="st ${stc}">${st}</span>${an?`<div class="mut"><i>Notas: só controle de saldo de NF (${pc(f, v.valorPrevisto)} recebido)</i></div>`:''}${sit?`<div class="mut">Sienge: ${e(sit)}</div>`:''}${ped&&ped.saldoPedido!=null?`<div class="mut">Saldo do pedido: ${m(ped.saldoPedido)}</div>`:''}</td>
        <td class="n">${m(v.valorPrevisto)}</td>
        <td class="n">${nfs}${!an && f>0.005 && ped && Math.abs((ped.valorTotal||0)-f)>0.005 ? `<div class="mut" title="Pedido dividido entre créditos: só esta parte das notas conta neste crédito">considerado neste crédito: <b>${m(f)}</b></div>`:''}</td>
        <td class="n">${an ? `<div class="mut"><i>${sNf>0.005?'NF a receber':'NF completa'}</i></div>${sNf>0.005?`<span class="mut">${m(sNf)}</span>`:''}` : r>0.005?m(r):'—'}</td>
        <td class="n"><b>${m(ef)}</b></td></tr>`;
    });
    return `<section class="cred">
      <div class="ch">
        <div><div class="who">${e(c.empresaBeneficiaria)||'—'} <span class="mut">←</span> ${e(c.empresaDevedora)||'—'}</div>
          <div class="mut">Obra ${e(c.obra)}${c.descricao?' · '+e(c.descricao):''} · disponível desde ${c.dataDisponibilidade?fmtBRDate(c.dataDisponibilidade):'—'}</div></div>
        <div class="cv">${m(c.valorTotal)}</div>
      </div>
      <div class="bar"><i class="f" style="width:${pf}%"></i><i class="a" style="width:${pa}%"></i><i class="r" style="width:${pr}%"></i></div>
      <div class="eq"><span><i class="d f"></i>Faturado <b>${m(fat)}</b> (${pc(fat,c.valorTotal)})</span>${ant>0.005?`<span><i class="d a"></i>Pago antecipado <b>${m(ant)}</b> (${pc(ant,c.valorTotal)})</span>`:''}<span><i class="d r"></i>Reservado <b>${m(res)}</b> (${pc(res,c.valorTotal)})</span><span><i class="d l"></i>Saldo livre <b>${m(sal)}</b> (${pc(Math.max(0,sal),c.valorTotal)})</span></div>
      ${vs.length ? `<table><colgroup><col style="width:9.5%"><col style="width:16.5%"><col style="width:15%"><col style="width:13%"><col style="width:20%"><col style="width:13%"><col style="width:13%"></colgroup>
        <thead><tr><th>Pedido</th><th>Fornecedor / finalidade</th><th>Situação</th><th class="n">Previsto</th><th class="n">Faturado (notas)</th><th class="n">Reservado</th><th class="n">Conta no crédito</th></tr></thead>
        <tbody>${linhas.slice(0,-1).join('')}</tbody>
        <tbody class="fim">${linhas[linhas.length-1]}<tr class="tot"><td colspan="3">Total dos pedidos vinculados</td><td class="n">${m(tP)}</td><td class="n">${m(tF)}</td><td class="n">${m(tR)}</td><td class="n">${m(tE)}</td></tr>${trTx.para.map(x=>`<tr class="tot"><td colspan="6">Excedente abatido do crédito seguinte (${e(x.nome)})</td><td class="n">− ${m(x.valor)}</td></tr>`).join('')}${trTx.de.map(x=>`<tr class="tot"><td colspan="6">Excedente recebido de ${e(x.nome)}</td><td class="n">+ ${m(x.valor)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="mut" style="padding:6px 0">Nenhum pedido vinculado a este crédito.</div>'}
    </section>`;
  }).join('');
  const gS = gT - gF - gA - gR, agora = new Date();
  const doc = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Controle de Crédito entre Obras</title><style>
    @page{size:A4 portrait;margin:11mm 10mm 12mm;}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
    body{font-family:Inter,"Segoe UI",Arial,sans-serif;font-size:8.6pt;color:#1d2228;margin:0;}
    h1{font-size:14pt;margin:0;font-weight:700;letter-spacing:.2px;}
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
    .cv{font-weight:700;font-size:11pt;white-space:nowrap;}
    .bar{display:flex;height:6px;background:#e6e9ed;border-radius:3px;overflow:hidden;margin:5px 0 4px;}
    .bar i{display:block;height:100%;} .f{background:#2e7d32;} .a{background:#7e57c2;} .r{background:#f2a900;} .l{background:#d6dae0;}
    .eq{display:flex;flex-wrap:wrap;gap:3px 14px;font-size:7.8pt;margin-bottom:5px;}
    .d{display:inline-block;width:7px;height:7px;border-radius:2px;margin-right:4px;vertical-align:0;}
    table{width:100%;border-collapse:collapse;table-layout:fixed;}
    th{font-size:7pt;text-transform:uppercase;letter-spacing:.3px;color:#4b5563;text-align:left;border-bottom:1px solid #9aa3ad;padding:3px 4px;}
    td{padding:4px 4px;border-bottom:1px solid #e3e6ea;vertical-align:top;word-wrap:break-word;overflow-wrap:anywhere;}
    tr{break-inside:avoid;}
    tr.longa{break-inside:auto;}
    thead{display:table-header-group;}
    tbody.fim{break-inside:avoid;}
    .n{text-align:right;}
    td.n{white-space:nowrap;font-size:8pt;}
    tr.tot td{font-weight:700;border-top:1px solid #9aa3ad;border-bottom:0;}
    .nf{font-size:7.3pt;line-height:1.3;white-space:normal;text-align:right;margin-bottom:2px;}
    .nf span{display:block;white-space:nowrap;font-weight:600;}
    .st{display:inline-block;font-size:7pt;font-weight:700;padding:1px 5px;border-radius:7px;}
    .st.ok{background:#e3f2e5;color:#2e7d32;} .st.fat{background:#e3eefc;color:#1d5fb4;} .st.res{background:#fff3d6;color:#8a6100;} .st.off{background:#eceef1;color:#667080;} .st.ant{background:#ede5fb;color:#5e35b1;}
    .foot{margin-top:6px;font-size:7pt;color:#8a929c;}
  </style></head><body>
    <div class="top"><div><div class="mut">RAF · Painel de Suprimentos</div><h1>Controle de Crédito entre Obras</h1></div>
      <div class="mut">Emitido em ${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}<br>${lista.length} crédito(s)</div></div>
    <div class="kp"><div><span class="mut">Total dos créditos</span><b>${m(gT)}</b></div><div><span class="mut">Faturado (notas)${gA>0.005?' + pago antecipado':''}</span><b>${m(gF+gA)}</b>${gA>0.005?`<span class="mut">antecipado: ${m(gA)}</span>`:''}</div><div><span class="mut">Reservado em pedidos</span><b>${m(gR)}</b></div><div><span class="mut">Saldo livre</span><b>${m(gS)}</b></div></div>
    <div class="leg"><i class="d f"></i><b>Faturado</b>: notas fiscais emitidas nos pedidos vinculados (abatimento confirmado). <i class="d r"></i><b>Reservado</b>: parte dos pedidos ainda sem nota. <i class="d l"></i><b>Saldo livre</b>: crédito disponível para novos pedidos. Pedido parcialmente entregue continua reservando o restante até ser encerrado no Sienge. <i class="d a"></i><b>Pago antecipado</b>: pedido já pago ao fornecedor — conta inteiro no crédito; as notas fiscais dele são apenas controle de saldo de nota fiscal.</div>
    ${blocos || '<div class="mut">Nenhum crédito com o filtro atual.</div>'}
    <div class="foot">Fonte: relatórios do Sienge importados no Painel de Suprimentos (pedidos e notas fiscais por pedido).</div>
  </body></html>`;
  const fr = document.createElement('iframe');
  fr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(fr);
  const d = fr.contentWindow.document; d.open(); d.write(doc); d.close();
  setTimeout(()=>{ fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(()=>fr.remove(), 1500); }, 350);
}

let reconciliandoVinculos = false;
// Roda toda vez que um relatório é carregado (login normal ou reimportação):
// para cada vínculo ainda "previsto" (reservado, sem nota fiscal na época em
// que foi lançado), verifica se o pedido já tem nota fiscal na base atual —
// se tiver, promove o vínculo pra "realizado" com o valor real da(s)
// nota(s), automaticamente, sem precisar de ação manual. Só quem tem
// permissão de editar vínculo (admin/supervisor) consegue de fato gravar
// essa atualização — para os demais, a leitura acontece normal, só a
// escrita fica pulada (RLS bloquearia mesmo).
async function reconciliarVinculosComNotasFiscais(){
  const ehGestor = typeof window.moduloPode === 'function' && window.moduloPode('creditos', true);
  if(!ehGestor || reconciliandoVinculos) return;
  if(!vinculosCredito || !vinculosCredito.length) return;
  // previstos (aguardando/parciais) e também realizados — o realizado segue
  // o valor atual das notas do pedido, inclusive para baixo (ex.: valor
  // digitado errado no vínculo)
  const pendentes = vinculosCredito.filter(v=>v.status==='previsto' || v.status==='realizado');
  if(!pendentes.length) return;
  reconciliandoVinculos = true;
  try{
    const pedidosPorNumero = new Map(getPedidosUnicos().map(p=>[String(p.numPedido), p]));
    let algumAtualizado = false;
    // Pedido encerrado (totalmente entregue, saldo cancelado ou cancelado):
    // o vínculo vira "realizado" com o valor das notas. Pedido ainda
    // parcialmente atendido: continua "previsto", só atualiza o faturado.
    for(const v of pendentes){
      const pedido = pedidosPorNumero.get(String(v.numPedido));
      if(!pedido || !(pedido.valorTotal > 0)) continue;
      // pedido dividido entre créditos: cada vínculo fica com a sua parte
      const fat = Math.round(pedido.valorTotal * vinculoFracaoDoPedido(v) * 100) / 100;
      let novo = null;
      if(v.status==='realizado'){
        if(Math.abs(fat - (v.valorRealizado||0)) > 0.005) novo = { valorRealizado: fat };
      } else if(pedidoEncerradoNoSienge(pedido)) novo = { valorRealizado: fat, status: 'realizado' };
      else if(Math.abs((v.valorRealizado||0) - fat) > 0.005) novo = { valorRealizado: fat };
      if(!novo) continue;
      const ok = await updateVinculoCredito(v.id, Object.assign({}, v, novo));
      if(ok) algumAtualizado = true;
    }
    if(algumAtualizado){
      await loadVinculosCredito();
      renderCreditos();
    }
  } finally {
    reconciliandoVinculos = false;
  }
}

function populateCreditoDatalists(){
  // Empresa beneficiária e devedora: não vêm de nenhuma base pronta (não
  // existe cadastro de empresas no Sienge importado aqui), então sugerimos
  // as já usadas em créditos anteriores, mas os campos continuam aceitando
  // texto livre.
  const beneficiariasDisponiveis = uniqueSorted(creditos.map(c=>c.empresaBeneficiaria));
  const dlBeneficiaria = document.getElementById('credito-dlBeneficiaria');
  if(dlBeneficiaria) dlBeneficiaria.innerHTML = beneficiariasDisponiveis.map(e=>`<option value="${esc(e)}">`).join('');

  const fBeneficiaria = document.getElementById('fCreditoBeneficiaria');
  if(fBeneficiaria){
    const atual = fBeneficiaria.value;
    fBeneficiaria.innerHTML = '<option value="">Todas</option>' + beneficiariasDisponiveis.map(e=>`<option value="${esc(e)}">${esc(e)}</option>`).join('');
    if([...fBeneficiaria.options].some(o=>o.value===atual)) fBeneficiaria.value = atual;
  }

  const empresasDisponiveis = uniqueSorted(creditos.map(c=>c.empresaDevedora));
  const dlEmpresa = document.getElementById('credito-dlEmpresa');
  if(dlEmpresa) dlEmpresa.innerHTML = empresasDisponiveis.map(e=>`<option value="${esc(e)}">`).join('');

  const fEmpresa = document.getElementById('fCreditoEmpresa');
  if(fEmpresa){
    const atual = fEmpresa.value;
    fEmpresa.innerHTML = '<option value="">Todas</option>' + empresasDisponiveis.map(e=>`<option value="${esc(e)}">${esc(e)}</option>`).join('');
    if([...fEmpresa.options].some(o=>o.value===atual)) fEmpresa.value = atual;
  }

  // Empresa/Obra: caixa de seleção (não mais texto livre), montada a partir
  // da base do Sienge + obras já usadas em créditos antigos (garante que um
  // crédito lançado antes de uma obra sair do relatório mais recente ainda
  // apareça selecionado corretamente ao editar). Ao digitar a empresa
  // devedora, as obras já usadas por ela em créditos anteriores aparecem
  // separadas no topo, como sugestão — sem impedir escolher outra.
  const obrasDisponiveis = uniqueSorted([...(state.rows||[]).map(r=>r.obraOriginalLabel||r.obraLabel), ...creditos.map(c=>c.obra), ...centrosCustoCredito.map(cc=>cc.label)]);
  const empresaDigitada = (document.getElementById('credito-fEmpresa')||{}).value || '';

  const selObraForm = document.getElementById('credito-fObra');
  if(selObraForm){
    const atual = selObraForm.value;
    const empresaNorm = empresaDigitada.trim().toLowerCase();
    let html = '<option value="">Selecione...</option>';
    if(empresaNorm){
      const obrasDaEmpresa = new Set([
        ...creditos.filter(c=>(c.empresaDevedora||'').trim().toLowerCase()===empresaNorm).map(c=>c.obra),
        ...centrosCustoCredito.filter(cc=>cc.empresaDevedora.trim().toLowerCase()===empresaNorm).map(cc=>cc.label)
      ]);
      const sugeridas = obrasDisponiveis.filter(o=>obrasDaEmpresa.has(o));
      const outras = obrasDisponiveis.filter(o=>!obrasDaEmpresa.has(o));
      if(sugeridas.length){
        html += `<optgroup label="Obras já usadas por ${esc(empresaDigitada.trim())}">` + sugeridas.map(o=>`<option value="${esc(o)}">${esc(o)}</option>`).join('') + `</optgroup>`;
        html += `<optgroup label="Outras obras">` + outras.map(o=>`<option value="${esc(o)}">${esc(o)}</option>`).join('') + `</optgroup>`;
      } else {
        html += outras.map(o=>`<option value="${esc(o)}">${esc(o)}</option>`).join('');
      }
    } else {
      html += obrasDisponiveis.map(o=>`<option value="${esc(o)}">${esc(o)}</option>`).join('');
    }
    html += '<option value="__novo_cc__">+ Cadastrar novo centro de custo…</option>';
    selObraForm.innerHTML = html;
    if(atual !== '__novo_cc__' && [...selObraForm.options].some(o=>o.value===atual)) selObraForm.value = atual;
    selObraForm.dataset.anterior = selObraForm.value;
  }
  atualizarHintCentroCusto();

  const fObra = document.getElementById('fCreditoObra');
  if(fObra){
    const atual = fObra.value;
    fObra.innerHTML = '<option value="">Todas</option>' + obrasDisponiveis.map(o=>`<option value="${esc(o)}">${esc(o)}</option>`).join('');
    if([...fObra.options].some(o=>o.value===atual)) fObra.value = atual;
  }

  // Crédito no formulário de vínculo: normalmente só mostra créditos com
  // saldo disponível; em modo de edição, soma de volta o valor já abatido
  // pelo próprio vínculo sendo editado, senão o crédito desapareceria da
  // lista assim que ele mesmo zerasse o saldo.
  const selCredito = document.getElementById('vinculo-fCredito');
  if(selCredito){
    const atual = selCredito.value;
    const vinculoEmEdicao = editingVinculoId ? vinculosCredito.find(v=>String(v.id)===String(editingVinculoId)) : null;
    const candidatos = creditos.map(c=>{
      let saldo = creditoSaldo(c);
      if(vinculoEmEdicao && String(vinculoEmEdicao.creditoId)===String(c.id)) saldo += vinculoValorEfetivo(vinculoEmEdicao);
      return { c, saldo };
    }).filter(x=>x.saldo > 0.005);
    // Créditos do MESMO credor (empresa beneficiária) e da mesma obra
    // aparecem unificados numa única opção, com o saldo somado; ao gravar,
    // o vínculo vai para um dos créditos do grupo ou é dividido entre eles
    // (ver addVinculoCredito). Créditos de credores diferentes nunca se
    // somam. O value é o id do primeiro crédito do grupo e data-ids guarda todos.
    const norm = t=>String(t||'').trim().toUpperCase();
    const grupos = new Map();
    candidatos.forEach(x=>{
      const chave = norm(x.c.empresaBeneficiaria)+'|'+norm(x.c.obra);
      if(!grupos.has(chave)) grupos.set(chave, { obra:x.c.obra, credor:x.c.empresaBeneficiaria, ids:[], saldo:0 });
      const g = grupos.get(chave);
      g.ids.push(String(x.c.id)); g.saldo += x.saldo;
    });
    selCredito.innerHTML = grupos.size
      ? [...grupos.values()].map(g=>`<option value="${esc(g.ids[0])}" data-ids="${esc(g.ids.join(','))}">${esc(g.obra)}${g.credor ? ` — credor: ${esc(g.credor)}` : ''} — saldo R$ ${fmtMoney(g.saldo)}${g.ids.length>1 ? ` (${g.ids.length} créditos)` : ''}</option>`).join('')
      : '<option value="">Nenhum crédito com saldo disponível</option>';
    selecionarCreditoNoForm(atual);
  }
}

// Ordem de consumo dos créditos unificados: o mais antigo primeiro (data de
// disponibilidade; empate ou sem data: o cadastrado antes).
function compararCreditosMaisAntigoPrimeiro(a, b){
  const da = a.dataDisponibilidade || '9999-12-31', db = b.dataDisponibilidade || '9999-12-31';
  if(da !== db) return da < db ? -1 : 1;
  return String(a.criadoEm||'').localeCompare(String(b.criadoEm||''));
}
// Seleciona no formulário de vínculo a opção (grupo de créditos da mesma
// obra) que contém o crédito informado.
function selecionarCreditoNoForm(creditoId){
  const sel = document.getElementById('vinculo-fCredito');
  if(!sel || !creditoId) return;
  const opt = [...sel.options].find(o=>(o.dataset.ids||o.value).split(',').includes(String(creditoId)));
  if(opt) sel.value = opt.value;
}
// Ids dos créditos unificados na opção selecionada.
function creditosDoGrupoSelecionado(){
  const sel = document.getElementById('vinculo-fCredito');
  const opt = sel ? sel.selectedOptions[0] : null;
  if(!opt || !opt.value) return [];
  const ids = (opt.dataset.ids||opt.value).split(',');
  return ids.map(id=>creditos.find(c=>String(c.id)===id)).filter(Boolean);
}

// Pedido de compra: só pode ser vinculado se pertencer à mesma "empresa" do
// crédito — como o Sienge não traz um campo de empresa, usamos o código da
// obra (primeiro token do nome da obra, ex.: "203" em "203 - Contrato 1 -
// ES-162 - Lote 1 - Capixaba") como identificador. Retorna só os pedidos
// da mesma empresa do crédito selecionado no formulário de vínculo.
function getPedidosDisponiveisParaVinculo(){
  const selCredito = document.getElementById('vinculo-fCredito');
  const creditoSelecionado = creditos.find(c=>String(c.id)===String(selCredito ? selCredito.value : ''));
  let pedidos = getPedidosUnicos();
  if(creditoSelecionado){
    const codigo = codigoObra(creditoSelecionado.obra);
    pedidos = pedidos.filter(p=>codigoObra(p.obra)===codigo);
  }
  // Pedido já vinculado (vínculo ativo, em qualquer crédito) não aparece de
  // novo na lista — exceto o próprio pedido do vínculo em edição.
  return pedidos.filter(p=>!vinculoAtivoDoPedido(p.numPedido, editingVinculoId));
}

// Vínculo ativo (não cancelado) já existente para o pedido, ignorando o
// vínculo em edição. Um pedido só é vinculado uma vez (podendo ser dividido
// entre créditos no mesmo lançamento): vincular de novo abateria duas vezes.
// Pedido dividido entre vários créditos: os demais vínculos do mesmo pedido
// do vínculo em edição também são ignorados (fazem parte da mesma divisão).
function vinculoAtivoDoPedido(numPedido, ignorarId){
  const ignorado = ignorarId ? vinculosCredito.find(v=>String(v.id)===String(ignorarId)) : null;
  if(ignorado && String(ignorado.numPedido)===String(numPedido)) return null;
  return vinculosCredito.find(v=>
    String(v.numPedido)===String(numPedido) && v.status!=='cancelado' &&
    (!ignorarId || String(v.id)!==String(ignorarId))
  ) || null;
}

// Rotina de pesquisa do pedido de compra: mostra uma lista clicável abaixo
// do campo (funciona no celular, ao contrário do <datalist> nativo, que o
// Chrome Android não exibe). Sem texto digitado, mostra os pedidos
// disponíveis da obra devedora; digitando, filtra por número, obra,
// fornecedor ou comprador.
function renderPedidoSearchResults(){
  const input = document.getElementById('vinculo-fPedido');
  const box = document.getElementById('vinculo-fPedidoResults');
  if(!input || !box) return;
  const termo = input.value.trim().toUpperCase();
  let pedidos = getPedidosDisponiveisParaVinculo();
  if(termo){
    pedidos = pedidos.filter(p=>
      String(p.numPedido).toUpperCase().includes(termo) ||
      (p.obra||'').toUpperCase().includes(termo) ||
      (p.fornecedor||'').toUpperCase().includes(termo) ||
      (p.comprador||'').toUpperCase().includes(termo)
    );
  }
  pedidos = pedidos.slice(0, 30);
  if(!pedidos.length){
    box.innerHTML = `<div class="pedido-search-empty">${termo ? 'Nenhum pedido encontrado com esse termo.' : 'Nenhum pedido disponível para a empresa deste crédito.'}</div>`;
  } else {
    box.innerHTML = pedidos.map(p=>`<div class="pedido-search-item" data-pedido="${esc(p.numPedido)}" data-valor="${valorSugeridoPedido(p)}"><b>${esc(p.numPedido)}</b> — ${esc(p.obra)} — ${esc(p.fornecedor)}${
      p.totalPedido>0 ? ` — pedido R$ ${fmtMoney(p.totalPedido)}${p.valorTotal>0 ? ` (faturado R$ ${fmtMoney(p.valorTotal)})` : ''}`
      : p.valorTotal>0 ? ` — faturado R$ ${fmtMoney(p.valorTotal)}` : ''}</div>`).join('');
    box.querySelectorAll('[data-pedido]').forEach(item=>{
      item.addEventListener('mousedown', (ev)=>{
        ev.preventDefault();
        input.value = item.getAttribute('data-pedido');
        const valorSugerido = Number(item.getAttribute('data-valor'))||0;
        if(valorSugerido > 0) document.getElementById('vinculo-fValor').value = valorSugerido.toFixed(2);
        box.classList.remove('open');
      });
    });
  }
  box.classList.add('open');
}

// Valor a abater sugerido ao escolher o pedido: o total do pedido (relatório
// "Acompanhamento de Pedidos"); sem ele, a soma das notas já emitidas. Pedido
// já encerrado no Sienge (entregue, saldo cancelado ou cancelado) não vai
// faturar mais nada: vale só o que tem nota.
function valorSugeridoPedido(p){
  if(!p) return 0;
  if(p.valorTotal > 0 && pedidoEncerradoNoSienge(p)) return p.valorTotal;
  return p.totalPedido > 0 ? p.totalPedido : (p.valorTotal || 0);
}
// Pedido digitado em vez de escolhido na lista: ao sair do campo, preenche o
// valor se ele ainda estiver vazio.
function preencherValorPedidoDigitado(){
  const num = document.getElementById('vinculo-fPedido').value.trim();
  const campo = document.getElementById('vinculo-fValor');
  if(!num || campo.value) return;
  const v = valorSugeridoPedido(getPedidosDisponiveisParaVinculo().find(p=>String(p.numPedido)===num));
  if(v > 0) campo.value = v.toFixed(2);
}

// Formata as notas fiscais de um pedido como texto para exibir no
// relatório/tabela de vínculos: "NÚMERO (R$ VALOR)", separadas por vírgula
// quando o pedido tiver mais de uma nota emitida.
function notasDoPedidoFormatadas(numPedido){
  const pedido = getPedidosUnicos().find(p=>p.numPedido===numPedido);
  if(!pedido || !pedido.notas || !pedido.notas.length) return '';
  return pedido.notas.map(n=>`${n.numero} (R$ ${fmtMoney(n.valor)})`).join(', ');
}

function toggleCreditoDetail(id){
  id = String(id);
  if(creditoDetailOpen.has(id)) creditoDetailOpen.delete(id); else creditoDetailOpen.add(id);
  renderCreditos();
}

function getCreditosFiltrados(){
  const fBeneficiariaEl = document.getElementById('fCreditoBeneficiaria');
  const fEmpresaEl = document.getElementById('fCreditoEmpresa');
  const fObraEl = document.getElementById('fCreditoObra');
  const fSaldoEl = document.getElementById('fCreditoSaldo');
  const fBeneficiaria = fBeneficiariaEl ? fBeneficiariaEl.value : '';
  const fEmpresa = fEmpresaEl ? fEmpresaEl.value : '';
  const fObra = fObraEl ? fObraEl.value : '';
  const fSaldo = fSaldoEl ? fSaldoEl.value : '';
  let lista = creditos.slice();
  if(fBeneficiaria) lista = lista.filter(c=>c.empresaBeneficiaria===fBeneficiaria);
  if(fEmpresa) lista = lista.filter(c=>c.empresaDevedora===fEmpresa);
  if(fObra) lista = lista.filter(c=>c.obra===fObra);
  if(fSaldo==='com-saldo') lista = lista.filter(c=>creditoSaldo(c) > 0.005);
  else if(fSaldo==='zerado') lista = lista.filter(c=>creditoSaldo(c) <= 0.005);
  return lista;
}

function renderCreditoKpis(lista){
  const totalLancado = lista.reduce((s,c)=>s+c.valorTotal,0);
  const totalReservado = lista.reduce((s,c)=>s+creditoReservado(c.id),0);
  const totalRealizado = lista.reduce((s,c)=>s+creditoRealizadoAbatido(c.id),0);
  const saldoDisponivel = totalLancado - totalReservado - totalRealizado;
  const grid = document.getElementById('creditoKpiGrid');
  if(!grid) return;
  const vinculosDaLista = vinculosCredito.filter(v=>lista.some(c=>String(c.id)===String(v.creditoId)));
  const qtdReservados = vinculosDaLista.filter(v=>vinculoStatusAtual(v)==='previsto').length;
  const qtdRealizados = vinculosDaLista.filter(v=>vinculoStatusAtual(v)==='realizado').length;
  grid.innerHTML = `
    <div class="kpi-card c-total"><p class="kpi-label">Total lançado</p><div class="kpi-value">R$ ${fmtMoney(totalLancado)}</div><p class="kpi-foot">${lista.length} crédito(s)</p></div>
    <div class="kpi-card c-solic"><p class="kpi-label">Reservado (previsto)</p><div class="kpi-value">R$ ${fmtMoney(totalReservado)}</div><p class="kpi-foot">${qtdReservados} vínculo(s) sem nota ainda</p></div>
    <div class="kpi-card c-ped"><p class="kpi-label">Abatido (realizado)</p><div class="kpi-value">R$ ${fmtMoney(totalRealizado)}</div><p class="kpi-foot">${qtdRealizados} vínculo(s) com nota</p></div>
    <div class="kpi-card c-crit"><p class="kpi-label">Saldo disponível</p><div class="kpi-value">R$ ${fmtMoney(saldoDisponivel)}</div><p class="kpi-foot">${lista.filter(c=>creditoSaldo(c)>0.005).length} com saldo</p></div>
  `;
}

/* ============================================================
   CONTROLE DE CRÉDITO — DASHBOARD CONSOLIDADO
   Reúne os valores dos dois sub-menus (Crédito entre Obras e CAP)
   em um único painel de KPIs. É chamado sempre que os créditos são
   recarregados/renderizados (renderCreditos) e sempre que o app CAP
   embutido recalcula seus próprios totais (via window.CAP.getSummary,
   exposto pelo script do CAP em #tab-creditos-cap).
   ============================================================ */
function renderCreditosDashboard(){
  const gridCredito = document.getElementById('creditosDashKpiGridCredito');
  const gridCap = document.getElementById('creditosDashKpiGridCap');
  if(!gridCredito || !gridCap) return;

  const totalLancado = creditos.reduce((s,c)=>s+c.valorTotal,0);
  const totalReservado = creditos.reduce((s,c)=>s+creditoReservado(c.id),0);
  const totalRealizado = creditos.reduce((s,c)=>s+creditoRealizadoAbatido(c.id),0);
  const saldoDisponivel = totalLancado - totalReservado - totalRealizado;
  const comSaldo = creditos.filter(c=>creditoSaldo(c)>0.005).length;

  gridCredito.innerHTML = `
    <div class="kpi-card c-total"><p class="kpi-label">Total lançado</p><div class="kpi-value">R$ ${fmtMoney(totalLancado)}</div><p class="kpi-foot">${creditos.length} crédito(s)</p></div>
    <div class="kpi-card c-solic"><p class="kpi-label">Reservado (previsto)</p><div class="kpi-value">R$ ${fmtMoney(totalReservado)}</div><p class="kpi-foot">vínculo(s) sem nota ainda</p></div>
    <div class="kpi-card c-ped"><p class="kpi-label">Abatido (realizado)</p><div class="kpi-value">R$ ${fmtMoney(totalRealizado)}</div><p class="kpi-foot">vínculo(s) com nota</p></div>
    <div class="kpi-card c-crit"><p class="kpi-label">Saldo disponível</p><div class="kpi-value">R$ ${fmtMoney(saldoDisponivel)}</div><p class="kpi-foot">${comSaldo} obra(s) com saldo</p></div>
  `;

  // Créditos agrupados por empresa beneficiária (a empresa credora, dona
  // do crédito) — dá pra ver de relance quanto cada empresa tem lançado,
  // reservado, abatido de fato e disponível, sem precisar somar crédito
  // por crédito.
  const porEmpresaEl = document.getElementById('creditosDashPorEmpresa');
  if(porEmpresaEl){
    const porEmpresa = new Map();
    creditos.forEach(c=>{
      const chave = c.empresaBeneficiaria || '(sem empresa informada)';
      if(!porEmpresa.has(chave)) porEmpresa.set(chave, { lancado:0, reservado:0, realizado:0, qtd:0, devedoras:new Set() });
      const grupo = porEmpresa.get(chave);
      grupo.lancado += c.valorTotal;
      grupo.reservado += creditoReservado(c.id);
      grupo.realizado += creditoRealizadoAbatido(c.id);
      grupo.qtd += 1;
      if(c.empresaDevedora) grupo.devedoras.add(c.empresaDevedora);
    });
    const linhas = Array.from(porEmpresa.entries()).sort((a,b)=>b[1].lancado - a[1].lancado);
    porEmpresaEl.innerHTML = !linhas.length ? '' : `
      <p class="eyebrow" style="margin:0 0 10px;">Créditos por empresa</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Empresa beneficiária</th><th>Créditos</th><th>Lançado</th><th>Reservado</th><th>Abatido</th><th>Saldo disponível</th><th>Empresas devedoras</th></tr></thead>
          <tbody>
            ${linhas.map(([empresa, g])=>{
              const saldo = g.lancado - g.reservado - g.realizado;
              return `<tr>
                <td class="txt">${esc(empresa)}</td>
                <td>${g.qtd}</td>
                <td>R$ ${fmtMoney(g.lancado)}</td>
                <td>R$ ${fmtMoney(g.reservado)}</td>
                <td>R$ ${fmtMoney(g.realizado)}</td>
                <td><span class="saldo-pill ${saldo>0.005?'pos':'zero'}">R$ ${fmtMoney(saldo)}</span></td>
                <td class="txt">${esc(Array.from(g.devedoras).join(', '))||'—'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  const cap = (window.CAP && typeof window.CAP.getSummary === 'function') ? window.CAP.getSummary() : null;
  gridCap.innerHTML = cap ? `
    <div class="kpi-card c-solic"><p class="kpi-label">Saldo a entregar</p><div class="kpi-value">${cap.saldoQtdFmt}</div><p class="kpi-foot">${cap.saldoValorFmt}</p></div>
    <div class="kpi-card c-crit"><p class="kpi-label">Estoque físico atual</p><div class="kpi-value">${cap.estoqueAtualFmt}</div><p class="kpi-foot">saldo combinado em tanque</p></div>
    <div class="kpi-card c-ped"><p class="kpi-label">Devolvido / estornado</p><div class="kpi-value">${cap.devolvidoFmt}</div><p class="kpi-foot">${cap.devolucoesCount} devolução(ões)</p></div>
    <div class="kpi-card c-total"><p class="kpi-label">Entregue (líquido)</p><div class="kpi-value">${cap.entregueLiquidoFmt}</div><p class="kpi-foot">${cap.pedidosCount} pedido(s) · ${cap.entregasCount} entrega(s)</p></div>
  ` : `<div class="kpi-card"><p class="kpi-label">CAP</p><div class="kpi-value" style="font-size:14px;color:var(--text-faint);">carregando…</div></div>`;
}

function renderCreditos(){
  if(!document.getElementById('tab-creditos')) return;
  populateCreditoDatalists();

  const lista = getCreditosFiltrados();
  renderAnexosFormCredito();
  renderCreditoKpis(lista);
  renderCreditosDashboard();
  renderVinculosLista();

  const badge = document.getElementById('creditoCountBadge');
  if(badge) badge.textContent = `${lista.length} crédito(s)`;

  const tbody = document.getElementById('creditoTableBody');
  if(!tbody) return;
  if(!lista.length){
    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--text-faint);padding:24px;">Nenhum crédito lançado com esse filtro.</td></tr>`;
    return;
  }

  let html = '';
  const pedidosMap = new Map(getPedidosUnicos().map(p=>[String(p.numPedido), p]));
  const pct = (v,t)=> t>0 ? (v/t*100) : 0;
  const pctTxt = (v,t)=> t>0 ? (v/t*100).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%' : '0%';
  const htmlCredito = (c, sub)=>{
    let html = '';
    const reservado = creditoReservado(c.id);
    const abatidoTot = creditoRealizadoAbatido(c.id);
    const antecipado = creditoPagoAntecipado(c.id);
    const faturado = abatidoTot - antecipado;   // só notas fiscais de pedidos normais
    const saldo = c.valorTotal - reservado - abatidoTot;
    const trTx = creditoTransbordoTextos(c.id);
    const isOpen = creditoDetailOpen.has(String(c.id));
    const vinculos = vinculosDoCredito(c.id);
    const anexos = anexosDoCredito(c.id);
    const enviando = creditoAnexoEnviando.has(String(c.id));
    const pf = Math.min(100, pct(faturado, c.valorTotal)), pa = Math.min(100-pf, pct(antecipado, c.valorTotal)), pr = Math.min(100-pf-pa, pct(reservado, c.valorTotal));
    html += `<tr${sub?' class="cr-sub-row"':''}>
      <td class="no-print"><button class="credito-toggle" data-toggle="${c.id}" title="Ver pedidos vinculados">${isOpen?'▾':'▸'}</button></td>
      <td class="txt">
        <span class="cr-who">${esc(c.empresaBeneficiaria)||'—'}<span class="arrow">←</span>${esc(c.empresaDevedora)||'—'}</span>
        <span class="cr-sub">Obra ${esc(c.obra)}${c.descricao?` · ${esc(c.descricao)}`:''}</span>
        <span class="cr-sub">${vinculos.length ? `${vinculos.length} pedido(s) vinculado(s)` : 'Nenhum pedido vinculado'}</span>
        ${anexos.length ? `<span class="cr-anexos-linha">${anexos.map(a=>anexoChipHtml(a)).join('')}</span>` : ''}
      </td>
      <td><span class="cr-big">R$ ${fmtMoney(c.valorTotal)}</span></td>
      <td>
        <div class="cr-bar" title="Faturado ${pctTxt(faturado,c.valorTotal)}${antecipado>0.005?` · Pago antecipado ${pctTxt(antecipado,c.valorTotal)}`:''} · Reservado ${pctTxt(reservado,c.valorTotal)} · Livre ${pctTxt(Math.max(0,saldo),c.valorTotal)}"><i class="fat" style="width:${pf}%"></i><i class="ant" style="width:${pa}%"></i><i class="res" style="width:${pr}%"></i></div>
        <div class="cr-num"><span class="cr-dot fat"></span><span class="lbl">Faturado</span> R$ ${fmtMoney(faturado)} <span class="cr-pct">(${pctTxt(faturado,c.valorTotal)})</span></div>
        ${antecipado>0.005?`<div class="cr-num" title="Pedidos pagos antecipadamente: o valor pago já conta no crédito; as notas fiscais são só controle de saldo de NF"><span class="cr-dot ant"></span><span class="lbl">Pago antecipado</span> R$ ${fmtMoney(antecipado)} <span class="cr-pct">(${pctTxt(antecipado,c.valorTotal)})</span></div>`:''}
        <div class="cr-num"><span class="cr-dot res"></span><span class="lbl">Reservado</span> R$ ${fmtMoney(reservado)} <span class="cr-pct">(${pctTxt(reservado,c.valorTotal)})</span></div>
      </td>
      <td><span class="saldo-pill ${saldo>0.005?'pos':'zero'}">R$ ${fmtMoney(saldo)}</span><span class="cr-sub">${pctTxt(Math.max(0,saldo),c.valorTotal)} do crédito</span>${trTx.para.map(x=>`<span class="cr-sub" title="Os pedidos vinculados passaram do valor deste crédito; o excedente foi abatido do crédito seguinte do mesmo credor e obra">R$ ${fmtMoney(x.valor)} excedente → ${esc(x.nome)}</span>`).join('')}${trTx.de.map(x=>`<span class="cr-sub" title="Excedente de um crédito anterior do mesmo credor e obra, abatido deste">inclui R$ ${fmtMoney(x.valor)} excedente de ${esc(x.nome)}</span>`).join('')}</td>
      <td>${c.dataDisponibilidade?fmtBRDate(c.dataDisponibilidade):'—'}</td>
      <td class="no-print cr-acoes">${anexosCreditoDisponivel ? `<button class="ghost mod-creditos-editar-only" data-anexar-credito="${c.id}" title="Anexar o relatório/documento de origem do crédito (PDF, planilha, imagem... até 20 MB)" ${enviando?'disabled':''}>${enviando?'Enviando…':'📎 Anexar'}</button> ` : ''}<button class="ghost mod-creditos-editar-only" data-edit-credito="${c.id}">Editar</button> <button class="danger mod-creditos-editar-only" data-del-credito="${c.id}">Excluir</button></td>
    </tr>`;
    // ---- detalhe: pedidos vinculados ----
    let tPrev=0,tFat=0,tRes=0,tEf=0,tNf=0;
    const linhas = vinculos.map(v=>{
      const ped = pedidosMap.get(String(v.numPedido));
      const status = vinculoStatusAtual(v), cancel = status==='cancelado';
      const ant = vinculoAntecipado(v);
      const fat = vinculoFaturado(v);
      const res = (!cancel && !ant && status==='previsto') ? Math.max(0,(v.valorPrevisto||0)-fat) : 0;
      const sNf = vinculoSaldoNf(v);
      const ef = vinculoValorEfetivo(v);
      tPrev += cancel?0:(v.valorPrevisto||0); tFat += fat; tRes += res; tEf += ef; tNf += sNf;
      let st;
      if(cancel) st = '<span class="cr-st off">Cancelado</span>';
      else if(ant) st = `<span class="cr-st ant" title="Pedido pago antecipadamente: o valor pago já conta inteiro no crédito">💰 Pago antecipado</span><span class="cr-nfctl">Notas: só controle de saldo de NF · ${pctTxt(fat, v.valorPrevisto)} recebido</span>`;
      else if(status==='realizado') st = '<span class="cr-st ok" title="Pedido encerrado no Sienge: vale o valor das notas">Concluído</span>';
      else if(fat>0.005) st = `<span class="cr-st fat" title="Pedido com entrega parcial: o restante continua reservado">Em faturamento · ${pctTxt(fat, v.valorPrevisto)}</span>`;
      else st = '<span class="cr-st res">Aguardando nota</span>';
      const sit = ped && ped.situacoes && ped.situacoes.length ? ped.situacoes.join(' / ') : (ped ? '' : 'não está no relatório atual');
      const nfs = ped && ped.notas && ped.notas.length
        ? ped.notas.map(n=>`<span class="cr-nf">${esc(n.numero)} · R$ ${fmtMoney(n.valor)}${n.data?` <span class="cr-pct">${esc(n.data)}</span>`:''}</span>`).join('')
        : '<span class="cr-sub">—</span>';
      const obraDif = v.obraPedido && codigoObra(v.obraPedido)!==codigoObra(c.obra) ? `<span class="cr-sub">Obra ${esc(v.obraPedido)}</span>` : '';
      return `<tr>
          <td><b>${esc(v.numPedido)}</b><span class="cr-sub">vinculado em ${v.dataVinculo?fmtBRDate(v.dataVinculo):'—'}</span></td>
          <td class="txt">${esc(v.fornecedor)||'—'}${v.observacao?`<span class="cr-sub">${esc(v.observacao)}</span>`:''}${obraDif}</td>
          <td>${st}${sit?`<span class="cr-sub">Sienge: ${esc(sit)}</span>`:''}</td>
          <td class="num">R$ ${fmtMoney(v.valorPrevisto||0)}</td>
          <td class="num">${nfs}${!ant && fat>0.005 && ped && Math.abs(ped.valorTotal-fat)>0.005 ? `<span class="cr-sub">considerado: R$ ${fmtMoney(fat)}</span>`:''}</td>
          <td class="num">${ant ? (sNf>0.005 ? `<span class="cr-nfctl">NF a receber (controle)</span>R$ ${fmtMoney(sNf)}` : '<span class="cr-nfctl">NF completa</span>') : res>0.005?`R$ ${fmtMoney(res)}`:'—'}</td>
          <td class="num"><b>R$ ${fmtMoney(ef)}</b></td>
          <td class="no-print"><button class="credito-toggle mod-creditos-editar-only" data-edit-vinculo="${v.id}" title="Editar vínculo">✎</button><button class="credito-toggle mod-creditos-editar-only" data-del-vinculo="${v.id}" title="Remover vínculo">✕</button></td>
        </tr>`;
    }).join('');
    html += `<tr class="credito-detail-row ${isOpen?'open':''}"><td colspan="7">
      <div class="cr-detail-head">
        <span>Crédito <b>R$ ${fmtMoney(c.valorTotal)}</b></span><span class="eq">=</span>
        <span><span class="cr-dot fat"></span>faturado <b>R$ ${fmtMoney(faturado)}</b></span><span class="eq">+</span>
        ${antecipado>0.005?`<span><span class="cr-dot ant"></span>pago antecipado <b>R$ ${fmtMoney(antecipado)}</b></span><span class="eq">+</span>`:''}
        <span><span class="cr-dot res"></span>reservado <b>R$ ${fmtMoney(reservado)}</b></span><span class="eq">+</span>
        <span><span class="cr-dot liv"></span>saldo livre <b>R$ ${fmtMoney(saldo)}</b></span>
      </div>
      ${vinculos.length ? `<table class="vinculos-mini"><thead><tr>
          <th>Pedido</th><th>Fornecedor / finalidade</th><th>Situação</th><th class="num">Previsto no pedido</th><th class="num">Faturado (notas)</th><th class="num">Ainda reservado</th><th class="num">Conta no crédito</th><th class="no-print"></th>
        </tr></thead><tbody>${linhas}</tbody>
        <tfoot><tr><td colspan="3">Total dos pedidos vinculados</td><td class="num">R$ ${fmtMoney(tPrev)}</td><td class="num">R$ ${fmtMoney(tFat)}</td><td class="num">R$ ${fmtMoney(tRes)}</td><td class="num">R$ ${fmtMoney(tEf)}</td><td class="no-print"></td></tr>
        ${trTx.para.map(x=>`<tr><td colspan="6">Excedente abatido do crédito seguinte (${esc(x.nome)})</td><td class="num">− R$ ${fmtMoney(x.valor)}</td><td class="no-print"></td></tr>`).join('')}
        ${trTx.de.map(x=>`<tr><td colspan="6">Excedente recebido de ${esc(x.nome)}</td><td class="num">+ R$ ${fmtMoney(x.valor)}</td><td class="no-print"></td></tr>`).join('')}
        ${vinculos.some(vinculoAntecipado)?`<tr><td colspan="8" class="cr-nfctl" style="text-align:left;">💰 Pedidos pagos antecipadamente contam inteiros no crédito pelo valor pago. As notas fiscais deles são apenas controle de saldo de nota fiscal${tNf>0.005?` — ainda faltam R$ ${fmtMoney(tNf)} em NF a receber (não entra no "Ainda reservado")`:' — notas completas'}.</td></tr>`:''}</tfoot>
        </table>`
        : `<div class="empty-mini">Nenhum pedido vinculado a este crédito ainda.</div>`}
    </td></tr>`;
    return html;
  };

  const btnUnif = document.getElementById('credito-btnUnificado');
  if(btnUnif){
    btnUnif.classList.toggle('on', creditoUnificado);
    btnUnif.textContent = creditoUnificado ? '☰ Mostrar individual' : '⧉ Mostrar unificado';
  }

  if(!creditoUnificado){
    lista.forEach(c=>{ html += htmlCredito(c, false); });
  } else {
    // Agrupa pelo par credora ← devedora, mantendo a ordem da lista.
    const grupos = new Map();
    lista.forEach(c=>{
      const k = `${String(c.empresaBeneficiaria||'').trim().toUpperCase()}§${String(c.empresaDevedora||'').trim().toUpperCase()}`;
      if(!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(c);
    });
    grupos.forEach((itens, k)=>{
      if(itens.length===1){ html += htmlCredito(itens[0], false); return; }
      const c0 = itens[0];
      let total=0, fat=0, res=0, ant=0, nVinc=0, dataMin='';
      const obras = new Set();
      itens.forEach(c=>{
        total += c.valorTotal; res += creditoReservado(c.id); fat += creditoRealizadoAbatido(c.id); ant += creditoPagoAntecipado(c.id);
        nVinc += vinculosDoCredito(c.id).length;
        if(c.obra) obras.add(c.obra);
        if(c.dataDisponibilidade && (!dataMin || String(c.dataDisponibilidade) < String(dataMin))) dataMin = c.dataDisponibilidade;
      });
      const saldo = total - res - fat;
      fat -= ant;   // daqui em diante "faturado" = só notas; antecipado aparece à parte
      const pf = Math.min(100, pct(fat, total)), pa = Math.min(100-pf, pct(ant, total)), pr = Math.min(100-pf-pa, pct(res, total));
      const aberto = creditoGrupoOpen.has(k);
      html += `<tr class="cr-grupo-row">
        <td class="no-print"><button class="credito-toggle" data-toggle-grupo="${esc(k)}" title="Ver os créditos deste grupo">${aberto?'▾':'▸'}</button></td>
        <td class="txt">
          <span class="cr-who">${esc(c0.empresaBeneficiaria)||'—'}<span class="arrow">←</span>${esc(c0.empresaDevedora)||'—'}<span class="cr-grupo-tag">${itens.length} créditos</span></span>
          <span class="cr-sub">Obra ${Array.from(obras).map(o=>esc(o)).join(' · ')||'—'}</span>
          <span class="cr-sub">${nVinc ? `${nVinc} pedido(s) vinculado(s)` : 'Nenhum pedido vinculado'}</span>
        </td>
        <td><span class="cr-big">R$ ${fmtMoney(total)}</span></td>
        <td>
          <div class="cr-bar" title="Faturado ${pctTxt(fat,total)}${ant>0.005?` · Pago antecipado ${pctTxt(ant,total)}`:''} · Reservado ${pctTxt(res,total)} · Livre ${pctTxt(Math.max(0,saldo),total)}"><i class="fat" style="width:${pf}%"></i><i class="ant" style="width:${pa}%"></i><i class="res" style="width:${pr}%"></i></div>
          <div class="cr-num"><span class="cr-dot fat"></span><span class="lbl">Faturado</span> R$ ${fmtMoney(fat)} <span class="cr-pct">(${pctTxt(fat,total)})</span></div>
          ${ant>0.005?`<div class="cr-num"><span class="cr-dot ant"></span><span class="lbl">Pago antecipado</span> R$ ${fmtMoney(ant)} <span class="cr-pct">(${pctTxt(ant,total)})</span></div>`:''}
          <div class="cr-num"><span class="cr-dot res"></span><span class="lbl">Reservado</span> R$ ${fmtMoney(res)} <span class="cr-pct">(${pctTxt(res,total)})</span></div>
        </td>
        <td><span class="saldo-pill ${saldo>0.005?'pos':'zero'}">R$ ${fmtMoney(saldo)}</span><span class="cr-sub">${pctTxt(Math.max(0,saldo),total)} do crédito</span></td>
        <td>${dataMin?fmtBRDate(dataMin):'—'}</td>
        <td class="no-print"></td>
      </tr>`;
      if(aberto) itens.forEach(c=>{ html += htmlCredito(c, true); });
    });
  }
  tbody.innerHTML = html;

  tbody.querySelectorAll('[data-toggle-grupo]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const k = btn.getAttribute('data-toggle-grupo');
      if(creditoGrupoOpen.has(k)) creditoGrupoOpen.delete(k); else creditoGrupoOpen.add(k);
      renderCreditos();
    });
  });

  tbody.querySelectorAll('[data-toggle]').forEach(btn=>{
    btn.addEventListener('click', ()=> toggleCreditoDetail(btn.getAttribute('data-toggle')));
  });
  tbody.querySelectorAll('[data-edit-credito]').forEach(btn=>{
    btn.addEventListener('click', ()=> startEditCredito(btn.getAttribute('data-edit-credito')));
  });
  tbody.querySelectorAll('[data-del-credito]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const ok = await deleteCredito(btn.getAttribute('data-del-credito'));
      if(ok){ await loadCreditos(); await loadVinculosCredito(); renderCreditos(); }
    });
  });
  tbody.querySelectorAll('[data-edit-vinculo]').forEach(btn=>{
    btn.addEventListener('click', ()=> startEditVinculo(btn.getAttribute('data-edit-vinculo')));
  });
  tbody.querySelectorAll('[data-anexar-credito]').forEach(btn=>{
    btn.addEventListener('click', ()=> escolherAnexosCredito(btn.getAttribute('data-anexar-credito')));
  });
  ligarAcoesAnexos(tbody);
  tbody.querySelectorAll('[data-del-vinculo]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const ok = await deleteVinculoCredito(btn.getAttribute('data-del-vinculo'));
      if(ok){ await loadVinculosCredito(); renderCreditos(); }
    });
  });
}

/* ============================================================
   VINCULAR PEDIDO — listagem de tudo que já foi vinculado
   Mostra, direto na aba "Vincular Pedido", todos os vínculos já
   lançados (creditos_vinculos), sem precisar ir até "Créditos" e
   expandir cada linha. Reaproveita startEditVinculo/deleteVinculoCredito,
   que já existiam prontas mas não tinham nenhuma lista chamando-as.
   ============================================================ */
function renderVinculosLista(){
  const tbody = document.getElementById('vinculoListaTableBody');
  if(!tbody) return;
  const busca = (document.getElementById('fVinculoListaBusca')?.value || '').trim().toUpperCase();
  const creditosPorId = new Map(creditos.map(c=>[String(c.id), c]));
  let lista = vinculosCredito.slice();
  if(busca){
    lista = lista.filter(v=>{
      const c = creditosPorId.get(String(v.creditoId));
      const alvo = [v.numPedido, v.obraPedido, v.fornecedor, v.observacao, c?.empresaBeneficiaria, c?.empresaDevedora]
        .map(x=>String(x||'').toUpperCase()).join(' § ');
      return alvo.includes(busca);
    });
  }
  lista.sort((a,b)=> new Date(b.dataVinculo||0) - new Date(a.dataVinculo||0));

  const badge = document.getElementById('vinculoListaCountBadge');
  if(badge) badge.textContent = `${lista.length} vínculo(s)`;

  if(!lista.length){
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-faint);padding:24px;">Nenhum pedido vinculado ainda.</td></tr>`;
    return;
  }
  tbody.innerHTML = lista.map(v=>{
    const c = creditosPorId.get(String(v.creditoId));
    const rotuloCredito = c ? `${esc(c.empresaBeneficiaria||'—')} → ${esc(c.empresaDevedora||'—')}` : '<span style="color:var(--text-faint);">crédito não encontrado</span>';
    return `<tr>
      <td class="txt">${rotuloCredito}</td>
      <td>${esc(v.numPedido)}</td>
      <td class="txt">${esc(v.obraPedido)}</td>
      <td class="txt">${esc(v.fornecedor)}</td>
      <td>${vinculoStatusBadge(vinculoStatusAtual(v), v)}</td>
      <td>R$ ${fmtMoney(vinculoValorEfetivo(v))}</td>
      <td>${v.dataVinculo?fmtBRDate(v.dataVinculo):'—'}</td>
      <td class="txt">${esc(v.observacao)||'—'}</td>
      <td class="no-print"><button class="ghost" data-ver-pedido-vinculado="${esc(v.numPedido)}">Ver pedido</button> <button class="ghost mod-creditos-editar-only" data-edit-vinculo-lista="${v.id}">Editar</button>${v.status==='previsto' ? ` <button class="ghost mod-creditos-editar-only" data-cancel-vinculo-lista="${v.id}" title="Libera o valor reservado sem excluir o histórico">Cancelar</button>` : ''} <button class="danger mod-creditos-editar-only" data-del-vinculo-lista="${v.id}">Excluir</button></td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('[data-ver-pedido-vinculado]').forEach(btn=>{
    btn.addEventListener('click', ()=> abrirModalVerPedido(btn.getAttribute('data-ver-pedido-vinculado')));
  });

  tbody.querySelectorAll('[data-edit-vinculo-lista]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      startEditVinculo(btn.getAttribute('data-edit-vinculo-lista'));
      document.getElementById('vinculo-fPedido')?.scrollIntoView({behavior:'smooth', block:'center'});
    });
  });
  tbody.querySelectorAll('[data-del-vinculo-lista]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const ok = await deleteVinculoCredito(btn.getAttribute('data-del-vinculo-lista'));
      if(ok){ await loadVinculosCredito(); renderCreditos(); }
    });
  });
  tbody.querySelectorAll('[data-cancel-vinculo-lista]').forEach(btn=>{
    btn.addEventListener('click', async ()=>{
      const ok = await cancelarVinculo(btn.getAttribute('data-cancel-vinculo-lista'));
      if(ok){ await loadVinculosCredito(); renderCreditos(); }
    });
  });
}
// Cancela um vínculo ainda "previsto" (pedido nunca ganhou nota fiscal —
// ex.: compra cancelada) sem apagar o histórico como se fosse uma
// exclusão comum: o valor reservado é liberado de volta pro saldo do
// crédito, mas o registro continua existindo, marcado como cancelado.
async function cancelarVinculo(id){
  const v = vinculosCredito.find(vv=>String(vv.id)===String(id));
  if(!v) return false;
  if(!confirm(`Cancelar este vínculo (pedido ${v.numPedido})? O valor reservado de R$ ${fmtMoney(v.valorPrevisto)} volta a ficar disponível no crédito. O registro continua no histórico, marcado como cancelado.`)) return false;
  return updateVinculoCredito(id, Object.assign({}, v, { status:'cancelado' }));
}
(function(){
  const el = document.getElementById('fVinculoListaBusca');
  if(el) el.addEventListener('input', renderVinculosLista);
})();

/* ============================================================
   "VER PEDIDO" — modal com os dados completos do pedido de compra
   vinculado, no espírito do relatório de Reprogramação de Pedidos do
   Sienge: informações do pedido (obra, fornecedor, comprador, situação)
   e a programação por lote/insumo (previsão, quantidade, saldo).
   ============================================================ */
function abrirModalVerPedido(numPedido){
  const modal = document.getElementById('modalVerPedidoVinculado');
  const titulo = document.getElementById('verPedidoVinculadoTitulo');
  const conteudo = document.getElementById('verPedidoVinculadoConteudo');
  if(!modal || !conteudo) return;
  titulo.textContent = `Pedido de compra nº ${numPedido}`;

  const rows = (typeof state!=='undefined' && state.rows) ? state.rows : [];
  const alvo = String(numPedido||'').trim();
  const lotes = rows.filter(r => r.temPedido && String(r.numPedido||'').trim() === alvo);

  if(!lotes.length){
    conteudo.innerHTML = '<p style="color:var(--text-faint);font-size:12.5px;">Não foi possível encontrar esse pedido na base de Suprimentos atual (pode ter sido importado num relatório mais antigo, ou o número foi digitado manualmente no vínculo).</p>';
    modal.classList.add('open');
    return;
  }

  const primeiro = lotes[0];
  const fmtQ = n => Number(n||0).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
  const totalSolicitado = lotes.reduce((s,r)=>s+(r.qtdSolicitadaNum||0),0);
  const totalEntregue = lotes.reduce((s,r)=>s+(r.qtdEntregueNum||0),0);
  const totalSaldo = lotes.reduce((s,r)=>s+(r.saldoNum||0),0);

  conteudo.innerHTML = `
    <div class="pedido-info-grid">
      <div><span class="lbl">Obra</span><span class="val">${esc(primeiro.obra||'—')}</span></div>
      <div><span class="lbl">Fornecedor</span><span class="val">${esc(primeiro.fornecedor||'—')}</span></div>
      <div><span class="lbl">Comprador</span><span class="val">${esc(primeiro.compradorLabel||'—')}</span></div>
      <div><span class="lbl">Situação</span><span class="val">${esc(primeiro.situacaoPedido||'—')}</span></div>
      <div><span class="lbl">Qtd. solicitada (total)</span><span class="val">${fmtQ(totalSolicitado)} ${esc(primeiro.unidadeMovimento||'')}</span></div>
      <div><span class="lbl">Entregue (total)</span><span class="val">${fmtQ(totalEntregue)} ${esc(primeiro.unidadeMovimento||'')}</span></div>
      <div><span class="lbl">Saldo (total)</span><span class="val">${fmtQ(totalSaldo)} ${esc(primeiro.unidadeMovimento||'')}</span></div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Insumo</th><th>Detalhe</th><th>Qtd. solicitada</th><th>Entregue</th><th>Saldo</th><th>Previsão de entrega</th><th>Situação</th></tr></thead>
        <tbody>
          ${lotes.map(r=>`<tr>
            <td class="txt">${esc(r.descricaoInsumo||'—')}</td>
            <td class="txt">${esc(r.detalhe||'—')}</td>
            <td>${fmtQ(r.qtdSolicitadaNum)} ${esc(r.unidadeMovimento||'')}</td>
            <td>${fmtQ(r.qtdEntregueNum)} ${esc(r.unidadeMovimento||'')}</td>
            <td>${fmtQ(r.saldoNum)} ${esc(r.unidadeMovimento||'')}</td>
            <td>${r.dPrevisao?fmtDate(r.dPrevisao):'—'}</td>
            <td class="txt">${esc(r.situacaoPedido||'—')}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
  `;
  modal.classList.add('open');
}
(function(){
  const modal = document.getElementById('modalVerPedidoVinculado');
  const btnFechar = document.getElementById('btnFecharVerPedidoVinculado');
  if(btnFechar) btnFechar.addEventListener('click', ()=> modal.classList.remove('open'));
  if(modal) modal.addEventListener('click', e=>{ if(e.target===modal) modal.classList.remove('open'); });
  document.addEventListener('keydown', e=>{
    if(e.key==='Escape' && modal && modal.classList.contains('open')) modal.classList.remove('open');
  });
})();
// Este bloco roda dentro de uma IIFE — renderCreditos fica privada por
// padrão. O carregamento da base do Sienge (outro bloco de script) chama
// o renderAll() do painel principal quando os dados terminam de carregar
// (de forma assíncrona), e é ele quem precisa re-popular a seleção de
// Obra/lista de pedidos deste formulário. Por isso expomos a função aqui.
window.renderCreditos = renderCreditos;
// Chamada pelo bloco de autenticação sempre que o estado de login muda
// (login, logout, ou carregamento inicial da sessão) — como a leitura de
// creditos_obra/creditos_vinculos exige usuário logado, é preciso buscar
// de novo a cada mudança de sessão, não só uma vez no carregamento da página.
window.refreshCreditosAposLogin = async function(){
  await loadCentrosCustoCredito();
  await loadCreditos();
  await loadVinculosCredito();
  await loadNotasExtrasCredito();
  await loadAnexosCredito();
  renderCreditos();
  // o relatório do Sienge pode ter carregado antes do login/dos vínculos:
  // nesse caso a reconciliação do loadRows saiu sem fazer nada — roda de novo
  if(state.rows && state.rows.length) reconciliarVinculosComNotasFiscais();
};

function startEditCredito(id){
  const c = creditos.find(cc=>String(cc.id)===String(id));
  if(!c) return;
  editingCreditoId = id;
  setCreditoTab('lancar');
  populateCreditoDatalists();
  document.getElementById('credito-fBeneficiaria').value = c.empresaBeneficiaria;
  document.getElementById('credito-fEmpresa').value = c.empresaDevedora;
  document.getElementById('credito-fObra').value = c.obra;
  document.getElementById('credito-fValor').value = c.valorTotal;
  document.getElementById('credito-fData').value = c.dataDisponibilidade;
  document.getElementById('credito-fDescricao').value = c.descricao;
  document.getElementById('credito-fAnexos').value = '';
  renderAnexosFormCredito();
  document.getElementById('credito-formTitle').textContent = '✏️ Editar crédito';
  document.getElementById('credito-btnAdd').textContent = 'Salvar alterações';
  document.getElementById('credito-btnCancelEdit').style.display = 'inline-block';
  document.getElementById('credito-formMsg').textContent = '';
}
function cancelEditCredito(){
  editingCreditoId = null;
  document.getElementById('credito-fBeneficiaria').value = '';
  document.getElementById('credito-fEmpresa').value = '';
  document.getElementById('credito-fObra').value = '';
  document.getElementById('credito-fValor').value = '';
  document.getElementById('credito-fData').value = todayISO();
  document.getElementById('credito-fDescricao').value = '';
  document.getElementById('credito-fAnexos').value = '';
  renderAnexosFormCredito();
  document.getElementById('credito-formTitle').textContent = '➕ Lançar crédito';
  document.getElementById('credito-btnAdd').textContent = 'Lançar crédito';
  document.getElementById('credito-btnCancelEdit').style.display = 'none';
  document.getElementById('credito-formMsg').textContent = '';
}

// Aviso abaixo do campo "Obra vinculada ao devedor": quando a empresa
// devedora digitada ainda não tem nenhum centro de custo associado (nem em
// créditos anteriores, nem cadastrado), destaca o atalho de cadastro.
function atualizarHintCentroCusto(){
  const hint = document.getElementById('credito-obraHint');
  const txt = document.getElementById('credito-obraHintTxt');
  if(!hint || !txt) return;
  const empresa = ((document.getElementById('credito-fEmpresa')||{}).value || '').trim();
  const norm = empresa.toLowerCase();
  const temObra = norm && (
    creditos.some(c=>(c.empresaDevedora||'').trim().toLowerCase()===norm) ||
    centrosCustoCredito.some(cc=>cc.empresaDevedora.trim().toLowerCase()===norm)
  );
  if(empresa && !temObra){
    hint.classList.add('vazio');
    txt.textContent = `Nenhum centro de custo vinculado a ${empresa}.`;
  } else {
    hint.classList.remove('vazio');
    txt.textContent = '';
  }
}
function abrirModalCentroCusto(){
  const modal = document.getElementById('modalNovoCentroCusto');
  document.getElementById('cc-fEmpresa').value = (document.getElementById('credito-fEmpresa').value || '').trim();
  document.getElementById('cc-fCodigo').value = '';
  document.getElementById('cc-fNome').value = '';
  document.getElementById('cc-formMsg').textContent = '';
  atualizarPreviewCentroCusto();
  modal.classList.add('open');
  const primeiroVazio = document.getElementById('cc-fEmpresa').value ? 'cc-fCodigo' : 'cc-fEmpresa';
  setTimeout(()=> document.getElementById(primeiroVazio).focus(), 0);
}
function fecharModalCentroCusto(){
  document.getElementById('modalNovoCentroCusto').classList.remove('open');
}
function atualizarPreviewCentroCusto(){
  const label = centroCustoLabel(document.getElementById('cc-fCodigo').value, document.getElementById('cc-fNome').value);
  document.getElementById('cc-preview').innerHTML = label && document.getElementById('cc-fCodigo').value.trim() && document.getElementById('cc-fNome').value.trim()
    ? `Vai aparecer como: <b>${esc(label)}</b>` : '';
}
async function salvarCentroCusto(){
  const msg = document.getElementById('cc-formMsg');
  const btn = document.getElementById('cc-btnSalvar');
  msg.textContent = '';
  const empresaDevedora = document.getElementById('cc-fEmpresa').value.trim();
  const codigo = document.getElementById('cc-fCodigo').value.trim();
  const nome = document.getElementById('cc-fNome').value.trim();
  if(!empresaDevedora || !codigo || !nome){
    msg.textContent = 'Informe a empresa devedora, o código e o nome da obra.';
    return;
  }
  if(/\s/.test(codigo)){
    msg.textContent = 'O código não pode ter espaços — ele é usado para ligar o crédito aos pedidos de compra.';
    return;
  }
  const label = centroCustoLabel(codigo, nome);
  const empresaNorm = empresaDevedora.toLowerCase();
  const jaCadastrado = centrosCustoCredito.find(cc=>cc.empresaDevedora.trim().toLowerCase()===empresaNorm && cc.codigo.toLowerCase()===codigo.toLowerCase());
  if(jaCadastrado){
    msg.textContent = `O código ${codigo} já está cadastrado para ${empresaDevedora} como "${jaCadastrado.label}".`;
    return;
  }
  // Se o mesmo código já existe na base do Sienge com outro nome, avisa:
  // os pedidos desse código serão tratados como da mesma obra no vínculo.
  const noSienge = uniqueSorted((state.rows||[]).map(r=>r.obraOriginalLabel||r.obraLabel)).find(o=>codigoObra(o)===codigo && o!==label);
  if(noSienge && !confirm(`O código ${codigo} já existe no Sienge como "${noSienge}".\n\nNa aba Vincular Pedido, os pedidos dessa obra poderão ser vinculados a este crédito. Cadastrar mesmo assim?`)) return;

  btn.disabled = true;
  try{
    await insertCentroCustoCredito({ empresaDevedora, codigo, nome });
  }catch(e){
    console.error('Falha ao cadastrar centro de custo:', e);
    const m = String((e && (e.message||e.details)) || '');
    msg.textContent = /does not exist|relation|schema cache/i.test(m)
      ? 'A tabela creditos_centros_custo ainda não existe no Supabase. Rode o script de criação antes de usar o cadastro.'
      : 'Não foi possível cadastrar. Verifique se você está logado como administrador ou supervisor.';
    btn.disabled = false;
    return;
  }
  btn.disabled = false;
  await loadCentrosCustoCredito();
  // Preenche o formulário de crédito com a empresa e a obra recém-cadastrada.
  document.getElementById('credito-fEmpresa').value = empresaDevedora;
  populateCreditoDatalists();
  const sel = document.getElementById('credito-fObra');
  sel.value = label;
  sel.dataset.anterior = label;
  fecharModalCentroCusto();
  const fMsg = document.getElementById('credito-formMsg');
  fMsg.style.color = 'var(--good, #0ca30c)';
  fMsg.textContent = `Centro de custo ${label} cadastrado e selecionado.`;
  setTimeout(()=>{ if(fMsg.textContent.startsWith('Centro de custo')){ fMsg.textContent=''; fMsg.style.color=''; } }, 4000);
}

async function addCredito(){
  const msg = document.getElementById('credito-formMsg');
  msg.textContent = '';
  msg.style.color = '';
  const empresaBeneficiaria = document.getElementById('credito-fBeneficiaria').value.trim();
  const empresaDevedora = document.getElementById('credito-fEmpresa').value.trim();
  const obraSel = document.getElementById('credito-fObra').value.trim();
  const obra = obraSel === '__novo_cc__' ? '' : obraSel;
  const valor = parseFloat(document.getElementById('credito-fValor').value);
  const data = document.getElementById('credito-fData').value;
  const descricao = document.getElementById('credito-fDescricao').value.trim();
  if(!empresaBeneficiaria || !empresaDevedora || !obra || !valor || valor<=0 || !data){
    msg.textContent = 'Informe a empresa beneficiária, a empresa devedora, selecione a obra vinculada ao devedor, o valor (maior que zero) e a data de disponibilidade.';
    return;
  }
  if(empresaBeneficiaria.toLowerCase() === empresaDevedora.toLowerCase()){
    msg.textContent = 'A empresa beneficiária e a empresa devedora não podem ser a mesma.';
    return;
  }
  const payload = { empresaBeneficiaria, empresaDevedora, obra, valorTotal: valor, dataDisponibilidade: data, descricao };
  const ok = editingCreditoId ? await updateCredito(editingCreditoId, payload) : await insertCredito(payload);
  if(ok){
    const creditoId = editingCreditoId || (ok !== true ? ok : null);
    const arquivos = Array.from(document.getElementById('credito-fAnexos')?.files || []);
    cancelEditCredito();
    await loadCreditos();
    renderCreditos();
    if(arquivos.length && creditoId != null) await enviarAnexosCredito(creditoId, arquivos);
  }
}

function startEditVinculo(id){
  const v = vinculosCredito.find(vv=>String(vv.id)===String(id));
  if(!v) return;
  editingVinculoId = id;
  setCreditoTab('vincular');
  populateCreditoDatalists();
  selecionarCreditoNoForm(v.creditoId);
  document.getElementById('vinculo-fPedido').value = v.numPedido;
  document.getElementById('vinculo-fValor').value = vinculoValorEfetivo(v);
  document.getElementById('vinculo-fData').value = v.dataVinculo;
  document.getElementById('vinculo-fObs').value = v.observacao;
  document.getElementById('vinculo-fAntecipado').checked = !!v.pagoAntecipado;
  document.getElementById('vinculo-formTitle').textContent = 'Editar vínculo';
  document.getElementById('vinculo-btnAdd').textContent = 'Salvar alterações';
  document.getElementById('vinculo-btnCancelEdit').style.display = 'inline-block';
  document.getElementById('vinculo-formMsg').textContent = '';
}
function cancelEditVinculo(){
  editingVinculoId = null;
  document.getElementById('vinculo-fPedido').value = '';
  document.getElementById('vinculo-fValor').value = '';
  document.getElementById('vinculo-fData').value = todayISO();
  document.getElementById('vinculo-fObs').value = '';
  document.getElementById('vinculo-fAntecipado').checked = false;
  document.getElementById('vinculo-formTitle').textContent = 'Vincular pedido de compra a um crédito';
  document.getElementById('vinculo-btnAdd').textContent = 'Vincular';
  document.getElementById('vinculo-btnCancelEdit').style.display = 'none';
  document.getElementById('vinculo-formMsg').textContent = '';
  populateCreditoDatalists();
}

async function addVinculoCredito(){
  const msg = document.getElementById('vinculo-formMsg');
  msg.textContent = '';
  const grupoCreditos = creditosDoGrupoSelecionado();
  let creditoId = document.getElementById('vinculo-fCredito').value;
  const numPedido = document.getElementById('vinculo-fPedido').value.trim();
  const valor = parseFloat(document.getElementById('vinculo-fValor').value);
  const data = document.getElementById('vinculo-fData').value;
  const obs = document.getElementById('vinculo-fObs').value.trim();
  const pagoAntecipado = !!document.getElementById('vinculo-fAntecipado')?.checked;

  if(!creditoId){ msg.textContent = 'Selecione um crédito.'; return; }
  if(!numPedido){ msg.textContent = 'Informe o número do pedido de compra.'; return; }
  if(!valor || valor<=0){ msg.textContent = 'Informe o valor a abater (maior que zero).'; return; }
  if(!data){ msg.textContent = 'Informe a data do vínculo.'; return; }

  // Créditos do mesmo credor e da mesma obra são exibidos unificados e
  // consumidos do MAIS ANTIGO para o mais novo (data de disponibilidade):
  // o pedido abate primeiro o saldo livre do crédito mais antigo e só o que
  // não couber nele passa para o seguinte — dividindo o pedido em um vínculo
  // por crédito quando preciso. Vale também na edição: salvar um vínculo
  // existente redistribui o pedido se um crédito mais antigo tiver saldo.
  const vinculoEditado = editingVinculoId ? vinculosCredito.find(vv=>String(vv.id)===String(editingVinculoId)) : null;
  const saldoNoForm = c=>{
    let s = creditoSaldo(c);
    if(vinculoEditado && String(vinculoEditado.creditoId)===String(c.id)) s += vinculoValorEfetivo(vinculoEditado);
    return s;
  };
  let divisao = null;
  if(grupoCreditos.length > 1){
    // Créditos que já têm outra parte deste mesmo pedido ficam de fora (um
    // vínculo ativo por pedido em cada crédito); a parte deles não muda.
    const comIrmao = new Set(vinculosCredito.filter(x=>
      String(x.numPedido)===String(numPedido) && x.status!=='cancelado' &&
      (!vinculoEditado || String(x.id)!==String(vinculoEditado.id))
    ).map(x=>String(x.creditoId)));
    const ordenados = grupoCreditos.filter(c=>!comIrmao.has(String(c.id))).sort(compararCreditosMaisAntigoPrimeiro);
    const soma = ordenados.reduce((t,c)=>t+Math.max(0,saldoNoForm(c)),0);
    if(!ordenados.length){
      msg.textContent = `O pedido ${numPedido} já está vinculado a todos os créditos deste grupo. Edite os vínculos existentes.`;
      return;
    }
    if(valor > soma + 0.005){
      msg.textContent = `Valor maior que o saldo disponível (R$ ${fmtMoney(soma)}).`;
      return;
    }
    const partes = [];
    let resta = Math.round(valor*100)/100;
    for(const c of ordenados){
      if(resta <= 0.005) break;
      const parte = Math.min(resta, Math.floor(saldoNoForm(c)*100 + 1e-6)/100);
      if(parte <= 0.005) continue;
      partes.push({ creditoId:String(c.id), valor:parte });
      resta = Math.round((resta-parte)*100)/100;
    }
    if(resta > 0.005 && partes.length) partes[partes.length-1].valor = Math.round((partes[partes.length-1].valor+resta)*100)/100;
    if(!partes.length){ msg.textContent = 'Nenhum crédito do grupo tem saldo disponível.'; return; }
    if(partes.length === 1){
      creditoId = partes[0].creditoId;
    } else {
      divisao = partes;
      creditoId = partes[0].creditoId;
      const rotulo = id=>{
        const c = creditos.find(cc=>String(cc.id)===String(id));
        if(!c) return 'crédito';
        return `${c.descricao || c.obra}${c.dataDisponibilidade ? ` (disp. ${fmtBRDate(c.dataDisponibilidade)})` : ''}`;
      };
      const resumo = partes.map(d=>`• ${rotulo(d.creditoId)}: R$ ${fmtMoney(d.valor)}`).join('\n');
      if(!confirm(`O pedido ${numPedido} (R$ ${fmtMoney(valor)}) será dividido entre os créditos, começando pelo mais antigo:\n\n${resumo}\n\nConfirmar?`)) return;
    }
  }

  const credito = creditos.find(c=>String(c.id)===String(creditoId));
  const pedido = getPedidosUnicos().find(p=>p.numPedido===numPedido);

  if(!pedido){
    msg.textContent = 'Este número de pedido não foi encontrado na base importada do Sienge. Selecione um pedido da lista sugerida.';
    return;
  }

  const duplicado = vinculoAtivoDoPedido(numPedido, editingVinculoId);
  if(duplicado){
    const credDup = creditos.find(c=>String(c.id)===String(duplicado.creditoId));
    msg.textContent = `O pedido ${numPedido} já está vinculado${credDup ? ` ao crédito "${credDup.obra}"` : ''} (em ${duplicado.dataVinculo ? fmtBRDate(duplicado.dataVinculo) : '—'}). Edite o vínculo existente em vez de criar outro.`;
    return;
  }

  if(credito){
    const codigoCredito = codigoObra(credito.obra);
    const codigoPedido = codigoObra(pedido.obra);
    if(codigoCredito && codigoPedido && codigoCredito !== codigoPedido){
      msg.textContent = `Este pedido é da obra "${pedido.obra}" — diferente da empresa do crédito selecionado ("${credito.obra}"). Só é possível vincular pedidos da mesma empresa devedora.`;
      return;
    }
  }

  if(credito && !divisao){
    let saldoDisponivel = creditoSaldo(credito);
    if(editingVinculoId){
      const atual = vinculosCredito.find(vv=>String(vv.id)===String(editingVinculoId));
      if(atual && String(atual.creditoId)===String(credito.id)) saldoDisponivel += vinculoValorEfetivo(atual);
    }
    if(valor > saldoDisponivel + 0.005){
      msg.textContent = `Valor maior que o saldo disponível (R$ ${fmtMoney(saldoDisponivel)}).`;
      return;
    }
  }

  // Status do vínculo: se está editando um já existente, mantém o status
  // atual (editar aqui não promove nem rebaixa previsto/realizado — isso
  // só acontece automaticamente quando a nota fiscal aparece num relatório
  // reimportado). Se é um vínculo novo, nasce "realizado" quando o pedido
  // já tem nota fiscal na base atual, ou "previsto" (reservado) quando
  // ainda não tem.
  let status, valorPrevisto, valorRealizado;
  const vinculoAtual = editingVinculoId ? vinculosCredito.find(vv=>String(vv.id)===String(editingVinculoId)) : null;
  // O valor digitado é sempre a parte do pedido prevista neste crédito; o
  // realizado vem das notas fiscais do pedido (a reconciliação, chamada logo
  // após gravar, reparte as notas entre os créditos do pedido). Antes, editar
  // um vínculo realizado gravava o valor digitado como realizado, mesmo sem
  // nota que o justificasse.
  const notasDoPedido = pedido && pedido.valorTotal > 0 ? pedido.valorTotal : 0;
  if(vinculoAtual){
    status = vinculoAtual.status;
    valorPrevisto = valor;
    valorRealizado = status==='realizado' && notasDoPedido ? Math.min(valor, notasDoPedido) : vinculoAtual.valorRealizado;
  } else if(notasDoPedido){
    status = 'realizado'; valorPrevisto = valor; valorRealizado = Math.min(valor, notasDoPedido);
  } else {
    status = 'previsto'; valorPrevisto = valor; valorRealizado = 0;
  }
  // Pago antecipadamente: o valor informado é o que foi pago e é ele que
  // conta no crédito, seja qual for o status das notas.
  if(pagoAntecipado) valorPrevisto = valor;

  const payload = {
    creditoId, numPedido,
    obraPedido: pedido?pedido.obra:'', fornecedor: pedido?pedido.fornecedor:'', comprador: pedido?pedido.comprador:'',
    valorPrevisto, valorRealizado, status, dataVinculo: data, observacao: obs, pagoAntecipado
  };
  let ok;
  if(divisao){
    // Pedido dividido: um vínculo por crédito, cada um com a sua parte
    // (previsto e realizado repartidos na proporção de cada parte). Na
    // edição, o vínculo editado fica com a parte do seu crédito (ou com a
    // primeira, se o crédito dele saiu da divisão) e as demais viram
    // vínculos novos.
    const cent = p => Math.round(p*100)/100;
    const partesGravar = divisao.map(d=>({ creditoId:d.creditoId, valorPrevisto:cent((valorPrevisto||0)*d.valor/valor), valorRealizado:cent((valorRealizado||0)*d.valor/valor) }));
    const ult = partesGravar[partesGravar.length-1];
    ult.valorPrevisto = cent((valorPrevisto||0) - partesGravar.slice(0,-1).reduce((t,d)=>t+d.valorPrevisto,0));
    ult.valorRealizado = cent((valorRealizado||0) - partesGravar.slice(0,-1).reduce((t,d)=>t+d.valorRealizado,0));
    let idxEditado = -1;
    if(vinculoEditado){
      idxEditado = partesGravar.findIndex(d=>String(d.creditoId)===String(vinculoEditado.creditoId));
      if(idxEditado < 0) idxEditado = 0;
    }
    ok = true;
    let gravados = 0;
    // Primeiro reduz o vínculo editado (libera o saldo), depois cria os novos.
    const ordem = idxEditado >= 0 ? [idxEditado, ...partesGravar.map((_,i)=>i).filter(i=>i!==idxEditado)] : partesGravar.map((_,i)=>i);
    for(const i of ordem){
      const parcial = Object.assign({}, payload, partesGravar[i]);
      const r = i===idxEditado ? await updateVinculoCredito(editingVinculoId, parcial) : await insertVinculoCredito(parcial);
      if(!r){ ok = false; break; }
      gravados++;
    }
    if(!ok && gravados) alert(`Atenção: o pedido foi gravado em só ${gravados} de ${partesGravar.length} créditos. Confira em "Pedidos já vinculados".`);
    if(gravados){ cancelEditVinculo(); await loadVinculosCredito(); await reconciliarVinculosComNotasFiscais(); renderCreditos(); }
    return;
  }
  ok = editingVinculoId ? await updateVinculoCredito(editingVinculoId, payload) : await insertVinculoCredito(payload);
  if(ok){
    cancelEditVinculo();
    await loadVinculosCredito();
    await reconciliarVinculosComNotasFiscais();
    renderCreditos();
  }
}

/* ---- Sub-abas do Controle de Crédito ---- */
function setCreditoTab(tab){
  document.querySelectorAll('.credito-tab-btn').forEach(b=>b.classList.toggle('active', b.getAttribute('data-ctab')===tab));
  document.querySelectorAll('.credito-tab-panel').forEach(p=>p.classList.toggle('active', p.getAttribute('data-ctab-panel')===tab));
  if(tab==='config'){ loadAuditoria(auditoriaLimit).then(renderAuditoria); }
}

/* ---- Configurações: auditoria de ações ---- */
async function loadPerfisMap(){
  try{
    const { data, error } = await window.SB.from('perfis').select('id,nome');
    if(error) throw error;
    perfisMap = {};
    (data||[]).forEach(p=>{ perfisMap[p.id] = p.nome || p.id; });
  }catch(e){
    console.error('Falha ao carregar nomes de usuários para a auditoria:', e);
  }
}
async function loadAuditoria(limit){
  try{
    const { data, error } = await window.SB.from('creditos_auditoria').select('*').order('criado_em', { ascending:false }).limit(limit||auditoriaLimit);
    if(error) throw error;
    auditoria = data||[];
  }catch(e){
    console.error('Falha ao carregar auditoria:', e);
    auditoria = [];
  }
}
function resumoAuditoria(a){
  const novo = a.dados_novos || {};
  const antigo = a.dados_antigos || {};
  if(a.tabela === 'creditos_obra'){
    if(a.operacao === 'INSERT') return `Lançou crédito de R$ ${fmtMoney(Number(novo.valor_total)||0)} — beneficiária: ${novo.empresa_beneficiaria||'—'}, devedora: ${novo.empresa_devedora||'—'} (${novo.obra||'—'})`;
    if(a.operacao === 'DELETE') return `Excluiu crédito de R$ ${fmtMoney(Number(antigo.valor_total)||0)} — beneficiária: ${antigo.empresa_beneficiaria||'—'}, devedora: ${antigo.empresa_devedora||'—'} (${antigo.obra||'—'})`;
    if(a.operacao === 'UPDATE'){
      const mudou = [];
      if(antigo.valor_total !== novo.valor_total) mudou.push(`valor de R$ ${fmtMoney(Number(antigo.valor_total)||0)} para R$ ${fmtMoney(Number(novo.valor_total)||0)}`);
      if(antigo.empresa_beneficiaria !== novo.empresa_beneficiaria) mudou.push(`empresa beneficiária de "${antigo.empresa_beneficiaria}" para "${novo.empresa_beneficiaria}"`);
      if(antigo.empresa_devedora !== novo.empresa_devedora) mudou.push(`empresa devedora de "${antigo.empresa_devedora}" para "${novo.empresa_devedora}"`);
      if(antigo.obra !== novo.obra) mudou.push(`obra de "${antigo.obra}" para "${novo.obra}"`);
      if(antigo.descricao !== novo.descricao) mudou.push('descrição');
      if(antigo.data_disponibilidade !== novo.data_disponibilidade) mudou.push('data de disponibilidade');
      return mudou.length ? `Alterou crédito de ${novo.obra||antigo.obra}: ${mudou.join('; ')}` : `Alterou crédito de ${novo.obra||antigo.obra}`;
    }
  } else if(a.tabela === 'creditos_vinculos'){
    const efetivoRaw = (row) => !row ? 0 : (row.status==='cancelado' ? 0 : row.pago_antecipado ? Number(row.valor_previsto)||0 : row.status==='realizado' ? Number(row.valor_realizado)||0 : Math.max(Number(row.valor_previsto)||0, Number(row.valor_realizado)||0));
    if(a.operacao === 'INSERT') return `Vinculou pedido ${novo.num_pedido||'—'} (R$ ${fmtMoney(efetivoRaw(novo))}, ${novo.status||'previsto'})`;
    if(a.operacao === 'DELETE') return `Removeu vínculo do pedido ${antigo.num_pedido||'—'} (R$ ${fmtMoney(efetivoRaw(antigo))})`;
    if(a.operacao === 'UPDATE'){
      const mudou = [];
      if(antigo.status !== novo.status) mudou.push(`status de "${antigo.status}" para "${novo.status}"`);
      if(efetivoRaw(antigo) !== efetivoRaw(novo)) mudou.push(`valor de R$ ${fmtMoney(efetivoRaw(antigo))} para R$ ${fmtMoney(efetivoRaw(novo))}`);
      if(antigo.num_pedido !== novo.num_pedido) mudou.push(`pedido de ${antigo.num_pedido} para ${novo.num_pedido}`);
      if(!!antigo.pago_antecipado !== !!novo.pago_antecipado) mudou.push(novo.pago_antecipado ? 'marcou como pago antecipadamente' : 'desmarcou pago antecipadamente');
      return mudou.length ? `Alterou vínculo do pedido ${novo.num_pedido||antigo.num_pedido}: ${mudou.join('; ')}` : `Alterou vínculo do pedido ${novo.num_pedido||antigo.num_pedido}`;
    }
  }
  return `${a.operacao} em ${a.tabela}`;
}
function getAuditoriaFiltrada(){
  const fTabela = document.getElementById('fAuditoriaTabela').value;
  const fOp = document.getElementById('fAuditoriaOperacao').value;
  const fSearch = (document.getElementById('fAuditoriaSearch').value||'').trim().toUpperCase();
  let lista = auditoria.slice();
  if(fTabela) lista = lista.filter(a=>a.tabela===fTabela);
  if(fOp) lista = lista.filter(a=>a.operacao===fOp);
  if(fSearch){
    lista = lista.filter(a=>{
      const nome = (perfisMap[a.usuario_id]||'').toUpperCase();
      const resumo = resumoAuditoria(a).toUpperCase();
      return nome.includes(fSearch) || resumo.includes(fSearch);
    });
  }
  return lista;
}
async function renderAuditoria(){
  if(!document.getElementById('tab-creditos')) return;
  await loadPerfisMap();
  const lista = getAuditoriaFiltrada();
  const badge = document.getElementById('auditoriaCountBadge');
  if(badge) badge.textContent = `${lista.length} registro(s)`;
  const tbody = document.getElementById('auditoriaTableBody');
  if(!tbody) return;
  if(!lista.length){
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:var(--text-faint);padding:24px;">Nenhum registro encontrado.</td></tr>`;
    return;
  }
  const acaoLabel = {INSERT:'Lançamento',UPDATE:'Alteração',DELETE:'Exclusão'};
  tbody.innerHTML = lista.map(a=>`<tr>
    <td>${new Date(a.criado_em).toLocaleString('pt-BR')}</td>
    <td class="txt">${esc(perfisMap[a.usuario_id]||'—')}</td>
    <td class="txt">${a.tabela==='creditos_obra'?'Créditos':'Vínculos'}</td>
    <td class="txt">${esc(acaoLabel[a.operacao]||a.operacao)}</td>
    <td class="txt">${esc(resumoAuditoria(a))}</td>
  </tr>`).join('');
}

/* ---- Exportação para Excel (SheetJS, baixada sob demanda) ---- */
function exportCreditosExcel(){
  if(typeof XLSX==='undefined'){comXLSX(exportCreditosExcel);return}
  const lista = getCreditosFiltrados();
  const wsCreditos = XLSX.utils.json_to_sheet(lista.map(c=>({
    'Empresa beneficiária': c.empresaBeneficiaria,
    'Empresa devedora': c.empresaDevedora,
    'Obra do devedor': c.obra,
    'Valor total': c.valorTotal,
    'Reservado (previsto)': creditoReservado(c.id),
    'Abatido (realizado)': creditoRealizadoAbatido(c.id),
    'Saldo': creditoSaldo(c),
    'Disponível a partir de': c.dataDisponibilidade ? fmtBRDate(c.dataDisponibilidade) : '',
    'Descrição': c.descricao
  })));
  const vinculosFiltrados = vinculosCredito.filter(v=>lista.some(c=>String(c.id)===String(v.creditoId)));
  const wsVinculos = XLSX.utils.json_to_sheet(vinculosFiltrados.map(v=>({
    'Empresa/Obra do crédito': (creditos.find(c=>String(c.id)===String(v.creditoId))||{}).obra || v.obraPedido,
    'Pedido': v.numPedido,
    'Obra do pedido': v.obraPedido,
    'Fornecedor': v.fornecedor,
    'Comprador': v.comprador,
    'Nota(s) fiscal(is)': notasDoPedidoFormatadas(v.numPedido),
    'Status': vinculoStatusAtual(v) === 'realizado' ? 'Realizado' : (v.status === 'cancelado' ? 'Cancelado' : 'Previsto'),
    'Valor previsto': v.valorPrevisto,
    'Valor realizado': vinculoFaturado(v),
    'Valor considerado no saldo': vinculoValorEfetivo(v),
    'Data': v.dataVinculo ? fmtBRDate(v.dataVinculo) : '',
    'Observação': v.observacao
  })));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsCreditos, 'Créditos');
  XLSX.utils.book_append_sheet(wb, wsVinculos, 'Vínculos');
  XLSX.writeFile(wb, `controle_credito_${todayISO()}.xlsx`);
}
function exportAuditoriaExcel(){
  if(typeof XLSX==='undefined'){comXLSX(exportAuditoriaExcel);return}
  const lista = getAuditoriaFiltrada();
  const acaoLabel = {INSERT:'Lançamento',UPDATE:'Alteração',DELETE:'Exclusão'};
  const ws = XLSX.utils.json_to_sheet(lista.map(a=>({
    'Quando': new Date(a.criado_em).toLocaleString('pt-BR'),
    'Usuário': perfisMap[a.usuario_id] || a.usuario_id || '—',
    'Tabela': a.tabela==='creditos_obra' ? 'Créditos' : 'Vínculos',
    'Ação': acaoLabel[a.operacao] || a.operacao,
    'Detalhe': resumoAuditoria(a)
  })));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Auditoria');
  XLSX.writeFile(wb, `auditoria_credito_${todayISO()}.xlsx`);
}

async function init(){
  document.getElementById('cot-dashDate').value = todayISO();
  document.getElementById('cot-fData').value = todayISO();
  document.getElementById('credito-fData').value = todayISO();
  document.getElementById('vinculo-fData').value = todayISO();

  // Espera a sessão de login terminar de carregar antes de buscar dados que
  // exigem usuário autenticado. As demais tabelas deste painel (cotações,
  // insumos críticos etc.) têm leitura aberta a qualquer visitante, então
  // nunca dependeram disso — mas "creditos_obra"/"creditos_vinculos" só
  // liberam leitura para quem está logado, e sem essa espera a consulta
  // podia disparar antes da sessão carregar e voltar vazia silenciosamente
  // (nem erro aparece: a política de segurança simplesmente não retorna
  // nenhuma linha para quem "ainda não está logado" naquele instante).
  try{ await window.SB.auth.getSession(); }catch(e){ /* segue mesmo assim */ }

  // Consultas independentes: em paralelo (antes, uma esperava a outra).
  await Promise.all([
    loadData(),
    loadTipos(),
    loadTiposColapso(),
    window.criticosRulesPromise || window.loadCriticosRules(),
    loadCriticosColapso(),
    loadAbaAtiva(),
    loadCentrosCustoCredito(),
    loadCreditos(),
    loadVinculosCredito(),
    loadNotasExtrasCredito(),
    loadAnexosCredito(),
  ]);
  renderAll();
  renderCreditos();
  applyTiposColapso();
  applyCriticosColapso();
  setActiveTab(abaAtiva);

  document.getElementById('cot-btnToggleTipos').addEventListener('click', toggleTiposColapso);
  document.getElementById('crit-btnToggle').addEventListener('click', toggleCriticosColapso);
  document.getElementById('crit-btnAdd').addEventListener('click', addCriticoRule);
  document.querySelectorAll('.cot-tab-btn').forEach(btn=>{
    btn.addEventListener('click', ()=> goToTab(btn.getAttribute('data-tab')));
  });

  document.getElementById('vinculo-fCredito').addEventListener('change', ()=>{ populateCreditoDatalists(); renderPedidoSearchResults(); });
  document.getElementById('credito-fEmpresa').addEventListener('input', populateCreditoDatalists);
  document.getElementById('credito-fObra').addEventListener('change', (ev)=>{
    const sel = ev.target;
    if(sel.value === '__novo_cc__'){
      sel.value = sel.dataset.anterior || '';
      abrirModalCentroCusto();
    } else {
      sel.dataset.anterior = sel.value;
    }
  });
  document.getElementById('credito-btnNovoCC').addEventListener('click', abrirModalCentroCusto);
  document.getElementById('cc-btnSalvar').addEventListener('click', salvarCentroCusto);
  document.getElementById('cc-btnCancelar').addEventListener('click', fecharModalCentroCusto);
  document.getElementById('cc-fCodigo').addEventListener('input', atualizarPreviewCentroCusto);
  document.getElementById('cc-fNome').addEventListener('input', atualizarPreviewCentroCusto);
  ['cc-fEmpresa','cc-fCodigo','cc-fNome'].forEach(id=> document.getElementById(id).addEventListener('keydown', e=>{ if(e.key==='Enter') salvarCentroCusto(); }));
  (function(){
    const modal = document.getElementById('modalNovoCentroCusto');
    modal.addEventListener('click', e=>{ if(e.target===modal) fecharModalCentroCusto(); });
    document.addEventListener('keydown', e=>{ if(e.key==='Escape' && modal.classList.contains('open')) fecharModalCentroCusto(); });
  })();
  document.getElementById('vinculo-fPedido').addEventListener('input', renderPedidoSearchResults);
  document.getElementById('vinculo-fPedido').addEventListener('focus', renderPedidoSearchResults);
  document.getElementById('vinculo-fPedido').addEventListener('change', preencherValorPedidoDigitado);
  document.addEventListener('click', (ev)=>{
    const box = document.getElementById('vinculo-fPedidoResults');
    if(box && !ev.target.closest('.pedido-search-wrap')) box.classList.remove('open');
  });
  document.getElementById('credito-btnAdd').addEventListener('click', addCredito);
  document.getElementById('credito-fAnexos').addEventListener('change', renderAnexosFormCredito);
  document.getElementById('credito-btnCancelEdit').addEventListener('click', cancelEditCredito);
  document.getElementById('vinculo-btnAdd').addEventListener('click', addVinculoCredito);
  document.getElementById('vinculo-btnCancelEdit').addEventListener('click', cancelEditVinculo);
  document.getElementById('fCreditoBeneficiaria').addEventListener('change', renderCreditos);
  document.getElementById('fCreditoEmpresa').addEventListener('change', renderCreditos);
  document.getElementById('fCreditoObra').addEventListener('change', renderCreditos);
  document.getElementById('fCreditoSaldo').addEventListener('change', renderCreditos);
  document.getElementById('credito-btnExportExcel').addEventListener('click', exportCreditosExcel);
  document.getElementById('credito-btnUnificado').addEventListener('click', ()=>{
    creditoUnificado = !creditoUnificado;
    try{ localStorage.setItem('creditoUnificado', creditoUnificado?'1':'0'); }catch(e){}
    renderCreditos();
  });
  document.getElementById('credito-btnPrint').addEventListener('click', ()=>{ setCreditoTab('lista'); imprimirRelatorioCreditos(); });
  document.getElementById('credito-btnImportNotas').addEventListener('click', ()=> document.getElementById('credito-fileNotas').click());
  document.getElementById('credito-fileNotas').addEventListener('change', async (e)=>{
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if(f) await importarNotasPedidoSienge(f);
  });
  document.querySelectorAll('.credito-tab-btn').forEach(btn=>{
    btn.addEventListener('click', ()=> setCreditoTab(btn.getAttribute('data-ctab')));
  });
  document.getElementById('fAuditoriaTabela').addEventListener('change', renderAuditoria);
  document.getElementById('fAuditoriaOperacao').addEventListener('change', renderAuditoria);
  document.getElementById('fAuditoriaSearch').addEventListener('input', renderAuditoria);
  document.getElementById('auditoria-btnExportExcel').addEventListener('click', exportAuditoriaExcel);
  document.getElementById('auditoria-btnLoadMore').addEventListener('click', async ()=>{
    auditoriaLimit += 100;
    await loadAuditoria(auditoriaLimit);
    renderAuditoria();
  });

  document.getElementById('cot-btnHoje').addEventListener('click', ()=>{
    document.getElementById('cot-dashDate').value = todayISO();
    renderDashboard();
  });
  document.getElementById('cot-dashDate').addEventListener('change', renderDashboard);
  document.getElementById('cot-dashLocal').addEventListener('change', renderDashboard);
  const cotDashGrid = document.getElementById('cot-dashGrid');
  const cotCardMapa = e=>{
    const card = e.target.closest('.ticker-card[data-mapa]');
    if(card) abrirMapaComparativo(card.getAttribute('data-insumo'), card.getAttribute('data-local'));
  };
  cotDashGrid.addEventListener('click', cotCardMapa);
  cotDashGrid.addEventListener('keydown', e=>{
    if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); cotCardMapa(e); }
  });
  document.getElementById('cot-btnMapaFechar').addEventListener('click', fecharMapaComparativo);
  document.getElementById('cot-btnMapaOk').addEventListener('click', fecharMapaComparativo);
  document.getElementById('cot-btnMapaHist').addEventListener('click', mapaParaHistorico);
  document.getElementById('cot-modalMapa').addEventListener('click', e=>{ if(e.target.id === 'cot-modalMapa') fecharMapaComparativo(); });
  document.getElementById('cot-modalMapa').addEventListener('keydown', e=>{ if(e.key === 'Escape') fecharMapaComparativo(); });
  document.getElementById('cot-chartInsumo').addEventListener('change', renderChart);
  document.getElementById('cot-chartLocal').addEventListener('change', renderChart);
  document.getElementById('cot-chartStart').addEventListener('change', renderChart);
  document.getElementById('cot-chartEnd').addEventListener('change', renderChart);
  document.getElementById('cot-chartFreight').addEventListener('change', renderChart);
  document.querySelectorAll('#cot-periodo button').forEach(b=>b.addEventListener('click', ()=> cotAplicarPeriodo(Number(b.getAttribute('data-dias')))));
  document.getElementById('cot-filterInsumo').addEventListener('input', renderTable);
  document.getElementById('cot-btnAdd').addEventListener('click', addRecord);
  document.getElementById('cot-btnEditSalvar').addEventListener('click', salvarEdicaoCotacao);
  document.getElementById('cot-btnEditCancelar').addEventListener('click', fecharEdicaoCotacao);
  document.getElementById('cot-modalEditar').addEventListener('click', e=>{ if(e.target.id === 'cot-modalEditar') fecharEdicaoCotacao(); });
  document.getElementById('cot-modalEditar').addEventListener('keydown', e=>{
    if(e.key === 'Escape') fecharEdicaoCotacao();
    if(e.key === 'Enter' && e.target.tagName === 'INPUT') salvarEdicaoCotacao();
  });
  document.getElementById('cot-btnExportCSV').addEventListener('click', exportCSV);
  document.getElementById('cot-btnExportJSON').addEventListener('click', exportJSON);
  document.getElementById('cot-btnImport').addEventListener('click', handleImport);
  document.getElementById('cot-btnClearDb').addEventListener('click', clearAllData);
}

// recarrega o histórico de preços de quem entrou com a página já aberta
window.recarregarCotacoesAposLogin = async function(){
  await loadData();
  renderAll();
};

init();

})();
