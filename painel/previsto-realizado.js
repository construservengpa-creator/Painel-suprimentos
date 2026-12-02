/* ============================================================
   PREVISTO × REALIZADO — visão única em R$, por obra e por mês.
   Previsto (a realizar): provisões do contas a pagar do Sienge —
   contratos (PCT, limitadas ao saldo do contrato), pedidos (PPC) e
   outras (PRV). Realizado: medições dos contratos (aumento do Total
   medido entre as posições importadas, window.CTR.pxr) e notas fiscais
   dos pedidos (base do Sienge, state.rows). A pagar: documentos já
   lançados e em aberto no contas a pagar.
   ============================================================ */
(function(){
'use strict';
const $=id=>document.getElementById(id);
const MESES=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const ymOf=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
const ymLabel=ym=>{const [y,m]=ym.split('-');return MESES[+m-1]+'/'+y.slice(2)};
const ymAdd=(ym,k)=>{const [y,m]=ym.split('-').map(Number);return ymOf(new Date(y,m-1+k,1))};
const nfmt=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
const brl=v=>nfmt.format(v||0);
const brlC=v=>{const a=Math.abs(v||0);if(a>=1e6)return 'R$ '+(v/1e6).toLocaleString('pt-BR',{maximumFractionDigits:1})+' mi';if(a>=1e3)return 'R$ '+(v/1e3).toLocaleString('pt-BR',{maximumFractionDigits:0})+' mil';return brl(v)};
const pct=(a,b)=>b>0?Math.round(a/b*100)+'%':'—';
const int=n=>(n||0).toLocaleString('pt-BR');
const normTxt=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').trim().toLowerCase();

// pedidos, contratos e títulos se encontram pelo código da obra (1º termo do centro de custo)
function obraKey(label){
  const m=String(label||'').trim().match(/^(\d+)\b/);
  return m?'c:'+Number(m[1]):'n:'+normTxt(label).replace(/\s+/g,' ');
}
// realizado dos pedidos: notas fiscais pela data da nota (cada nota uma vez por pedido)
function notasPedidos(){
  const obras=new Map(), vistas=new Set();
  for(const r of (state.rows||[])){
    if(!r.temPedido||r.pedidoCancelado)continue;
    const label=r.obraLabel, key=obraKey(label);
    (r.nfsAgrupadas||[{n:r.numNotaFiscal,d:r.dataNotaFiscal,v:r.valorNota}]).forEach(n=>{
      const v=parseNumBR(n.v), d=parseDateBR(n.d);if(!(v>0)||!d)return;
      const k=r.numPedido+'§'+(normKey(n.n)||normLabel(n.d)+'§'+v);
      if(vistas.has(k))return;vistas.add(k);
      let o=obras.get(key);if(!o){o={label,m:new Map(),det:new Map()};obras.set(key,o)}
      const ym=ymOf(d);o.m.set(ym,(o.m.get(ym)||0)+v);
      let l=o.det.get(ym);if(!l){l=[];o.det.set(ym,l)}
      l.push({data:d,pedido:r.numPedido,fornecedor:normLabel(r.fornecedor),nota:n.n||'',v});
    });
  }
  return obras;
}
/* ---------- financeiro: títulos a pagar (PCT, PPC e documentos) ---------- */
// Relatório "contas a pagar por vencimento" do Sienge (.csv; títulos em
// aberto). PCT = provisão de contrato e PPC = provisão de pedido de compra:
// o previsto que ainda não virou documento. Os demais tipos (NFE, NFSE,
// boleto, guia...) são o realizado; PRV (outras provisões) também é previsto.
// Gravado em contas_pagar_posicoes (última posição vale); sem a tabela ou
// sem login, fica guardado só neste navegador.
const CP_LOCAL='pxr.contasPagar';
// empCod/emp: empresa do bloco "Empresa" quando o relatório é gerado com separação por empresa
const CP_FIELDS=['venc','credor','doc','lanc','total','empCod','emp'];
let CP=null, cpCarregado=false;
const isoOf=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const brData=s=>s?String(s).split('-').reverse().join('/'):'—';
const tipoDoc=doc=>{const m=String(doc||'').match(/^\s*([A-Za-z]+)\s*\./);return m?m[1].toUpperCase():'OUTROS'};
const numDoc=doc=>String(doc||'').replace(/^\s*[A-Za-z]+\s*\.\s*/,'').trim();
const chaveNum=v=>{const k=normKey(v);return /^\d+$/.test(k)?k.replace(/^0+(?=\d)/,''):k};
const grupoDe=t=>t==='PCT'?'pct':t==='PPC'?'ppc':t==='PRV'?'prv':'doc';
const SEM_OBRA='x:sem-obra';

function lerContasPagar(buf){
  let txt;
  try{txt=new TextDecoder('utf-8',{fatal:true}).decode(buf)}catch(e){txt=new TextDecoder('windows-1252').decode(buf)}
  const cels=l=>{const s=l.trim().replace(/;$/,'');return s.startsWith('"')?s.slice(1,-1).split('";"'):s.split(';')};
  let venc=null, ref=null, periodo='', blocos=0, empCod=null, emp='';
  const rows=[];
  for(const l of txt.split(/\r?\n/)){
    const c=cels(l), h=String(c[0]||'').trim();
    // "Empresa";"1 - AMETA ENGENHARIA LTDA": os títulos seguintes são dessa empresa
    if(h==='Empresa'){const m=String(c[1]||'').trim().match(/^(\d+)\s*-\s*(.+)$/);empCod=m?+m[1]:null;emp=(m?m[2]:String(c[1]||'')).replace(/\s+/g,' ').trim();venc=null;continue}
    if(h==='Data de vencimento'){const d=parseDateBR(c[1]);venc=d?isoOf(d):null;blocos++;continue}
    if(h==='Período'||h==='Periodo'){periodo=c[1]||'';const d=parseDateBR(c[3]);if(d)ref=isoOf(d);continue}
    if(c.length<10||h==='Credor'||!venc)continue;
    const total=parseNumBR(c[9]);
    if(!(Math.abs(total)>0.005))continue;
    rows.push([venc,h.replace(/\s+/g,' '),String(c[1]||'').replace(/\s+/g,' ').trim(),String(c[2]||'').trim(),Math.round(total*100)/100,empCod,emp]);
  }
  if(!blocos||!rows.length)throw new Error('o arquivo não parece o relatório de contas a pagar por vencimento (não há "Data de vencimento" com títulos).');
  return {data_ref:ref||isoOf(TODAY),periodo,dados:{fields:CP_FIELDS,rows}};
}
function cpLocal(){try{const x=JSON.parse(localStorage.getItem(CP_LOCAL)||'null');return x&&x.dados?Object.assign(x,{fonte:'local'}):null}catch(e){return null}}
function cpGravarLocal(x){try{localStorage.setItem(CP_LOCAL,JSON.stringify(x));return true}catch(e){return false}}
const logado=()=>document.body.classList.contains('is-logged')&&window.SB;
async function carregarContasPagar(){
  let x=null;
  if(logado()){
    const r=await window.SB.from('contas_pagar_posicoes').select('data_ref,nome_arquivo,periodo,dados,importado_em').order('data_ref',{ascending:false}).limit(1).maybeSingle();
    if(!r.error&&r.data)x=Object.assign(r.data,{fonte:'nuvem'});
  }
  const loc=cpLocal();
  if(loc&&(!x||loc.data_ref>x.data_ref))x=loc;
  try{await carregarTitulosCompl()}catch(e){console.error('Relatório de títulos:',e)}
  CP=x;cpCarregado=true;
}
function finMsg(t,ok){['pxrFinMsg','cpgMsg'].forEach(id=>{const m=$(id);m.innerHTML=t;m.className='ctr-msg on '+(ok?'ok':'err')})}
async function importarContasPagar(f){
  if(!podeImportarFin()){finMsg('Seu acesso ao Financeiro é só de consulta.');return}
  finMsg('Lendo '+esc(f.name)+'…',true);
  try{
    const x=Object.assign(lerContasPagar(await f.arrayBuffer()),{nome_arquivo:f.name});
    const n=x.dados.rows.length;
    let onde='', aviso='';
    if(logado()){
      const {error}=await window.SB.from('contas_pagar_posicoes').upsert({data_ref:x.data_ref,nome_arquivo:f.name,periodo:x.periodo,total_titulos:n,dados:x.dados},{onConflict:'data_ref'});
      if(error)aviso=' Não foi possível gravar para todos ('+esc(error.message)+'); ficou guardado só neste navegador.';
      else{onde='nuvem';try{localStorage.removeItem(CP_LOCAL)}catch(e){}}
    } else aviso=' Sem login, ficou guardado só neste navegador.';
    if(onde!=='nuvem'&&!cpGravarLocal(x))aviso+=' O navegador não deixou guardar: vale só até recarregar a página.';
    CP=Object.assign(x,{fonte:onde||'local'});cpCarregado=true;
    finMsg(`Importado <b>${esc(f.name)}</b>: ${int(n)} títulos, posição de <b>${brData(x.data_ref)}</b>.${aviso}`,!aviso);
    render();renderCpg();
  }catch(e){console.error(e);finMsg('Não foi possível importar: '+esc(e.message||String(e)))}
}

/* ---------- complemento: relatório de títulos do Sienge (.xlsx) ---------- */
// Uma linha por título (sem vencimento nem obra). Guardamos só os títulos em
// aberto e casamos com os do relatório por vencimento por tipo + nº do
// documento (e credor, quando o mesmo documento aparece para mais de um).
const CT_LOCAL='pxr.contasPagarTitulos';
const CT_FIELDS=['tit','tipo','ndoc','credor','codEmp','empresa','origem','prev','ciencia','anexo','consist','vOrig','vLiq','vPago','vAPagar','imposto','desc','acresc','emissao','compet','obs','usuCad','usuCiencia','parcelas','chave'];
const CT_COLS={tit:'Título',tipo:'Documento',ndoc:'Nº documento',credor:'Credor',codEmp:'Cód empresa',empresa:'Empresa',origem:'Origem',prev:'Documento previsão',ciencia:'Ciência do título',anexo:'Anexo',consist:'Consistência do registro',vOrig:'Valor original',vLiq:'Valor líquido',vPago:'Valor pago',vAPagar:'Valor a pagar',imposto:'Imposto retido',desc:'Desconto do título',acresc:'Acréscimo',emissao:'Data emissão',compet:'Data competência',obs:'Observação',usuCad:'Usuário que cadastrou',usuCiencia:'Usuário da ciência',parcelas:'Nº de parcelas',chave:'Chave NFE'};
let CT=null;
const ORIGENS={AC:'Compras (pedido)',ME:'Medição de contrato',CP:'Lançamento financeiro'};
const origemNome=o=>ORIGENS[o]||(o?'Outras ('+o+')':'—');
const simNao=v=>v===true||v===1||/^(s|sim|true|1|verdadeiro)$/i.test(String(v==null?'':v).trim())?1:0;
const isoDe=v=>{
  if(v==null||v==='')return '';
  if(typeof v==='number'&&typeof XLSX!=='undefined'&&XLSX.SSF){const d=XLSX.SSF.parse_date_code(v);return d?d.y+'-'+String(d.m).padStart(2,'0')+'-'+String(d.d).padStart(2,'0'):''}
  const d=parseDateBR(v);return d?isoOf(d):'';
};
function lerTitulosCompl(buf){
  if(typeof XLSX==='undefined')throw new Error('a biblioteca de Excel não carregou. Recarregue a página.');
  const wb=XLSX.read(buf,{type:'array'});
  let aoa=null, h=-1;
  for(const n of wb.SheetNames){
    const a=XLSX.utils.sheet_to_json(wb.Sheets[n],{header:1,raw:true,defval:''});
    const i=a.slice(0,30).findIndex(r=>r.some(c=>normTxt(c)==='titulo')&&r.some(c=>normTxt(c)==='valor a pagar'));
    if(i>=0){aoa=a;h=i;break}
  }
  if(!aoa)throw new Error('o arquivo não parece o relatório de títulos do Sienge (faltam as colunas "Título" e "Valor a pagar").');
  const H=aoa[h].map(normTxt), C={};
  for(const k of CT_FIELDS)C[k]=H.indexOf(normTxt(CT_COLS[k]));
  const faltam=['tipo','ndoc','credor','vAPagar'].filter(k=>C[k]<0).map(k=>'"'+CT_COLS[k]+'"');
  if(faltam.length)throw new Error('faltam as colunas '+faltam.join(', ')+'.');
  const get=(r,k)=>C[k]<0?'':r[C[k]];
  const NUM=new Set(['vOrig','vLiq','vPago','vAPagar','imposto','desc','acresc','parcelas']), BOOL=new Set(['prev','ciencia','anexo']);
  const rows=[];
  for(const r of aoa.slice(h+1)){
    const tipo=String(get(r,'tipo')||'').trim().toUpperCase();
    if(!tipo||!(parseNumBR(get(r,'vAPagar'))>0.005))continue;
    rows.push(CT_FIELDS.map(k=>{const v=get(r,k);
      if(NUM.has(k))return Math.round(parseNumBR(v)*100)/100;
      if(BOOL.has(k))return simNao(v);
      if(k==='consist')return C[k]<0||String(v).trim()===''?1:simNao(v);
      if(k==='emissao'||k==='compet')return isoDe(v);
      if(k==='tipo')return tipo;
      return String(v==null?'':v).replace(/\s+/g,' ').trim().slice(0,k==='obs'?400:120);
    }));
  }
  if(!rows.length)throw new Error('nenhum título em aberto (Valor a pagar maior que zero) no arquivo.');
  return {data_ref:isoOf(TODAY),dados:{fields:CT_FIELDS,rows}};
}
function ctLocal(){try{const x=JSON.parse(localStorage.getItem(CT_LOCAL)||'null');return x&&x.dados?Object.assign(x,{fonte:'local'}):null}catch(e){return null}}
async function carregarTitulosCompl(){
  let x=null;
  if(logado()){
    const r=await window.SB.from('contas_pagar_titulos').select('data_ref,nome_arquivo,dados,importado_em').order('data_ref',{ascending:false}).limit(1).maybeSingle();
    if(!r.error&&r.data)x=Object.assign(r.data,{fonte:'nuvem'});
  }
  const loc=ctLocal();
  if(loc&&(!x||loc.data_ref>=x.data_ref))x=loc;
  CT=x;
}
async function importarTitulosCompl(f){
  if(!podeImportarFin()){finMsg('Seu acesso ao Financeiro é só de consulta.');return}
  finMsg('Lendo '+esc(f.name)+'…',true);
  try{
    await garantirXLSX();
    const x=Object.assign(lerTitulosCompl(await f.arrayBuffer()),{nome_arquivo:f.name});
    const n=x.dados.rows.length;let onde='', aviso='';
    if(logado()){
      const {error}=await window.SB.from('contas_pagar_titulos').upsert({data_ref:x.data_ref,nome_arquivo:f.name,total_titulos:n,dados:x.dados},{onConflict:'data_ref'});
      if(error)aviso=' Não foi possível gravar para todos ('+esc(error.message)+'); ficou guardado só neste navegador.';
      else{onde='nuvem';try{localStorage.removeItem(CT_LOCAL)}catch(e){}}
    } else aviso=' Sem login, ficou guardado só neste navegador.';
    if(onde!=='nuvem'){try{localStorage.setItem(CT_LOCAL,JSON.stringify(x))}catch(e){aviso+=' O navegador não deixou guardar: vale só até recarregar a página.'}}
    CT=Object.assign(x,{fonte:onde||'local'});
    const T=titulos(), cas=T?T.comp.casados:0;
    finMsg(`Importado <b>${esc(f.name)}</b>: ${int(n)} títulos em aberto${T?`, ${int(cas)} de ${int(T.lista.length)} parcelas do contas a pagar casadas`:''}.${aviso}`,!aviso);
    render();renderCpg();
  }catch(e){console.error(e);finMsg('Não foi possível importar os títulos: '+esc(e.message||String(e)))}
}
// índice do complemento: tipo § nº do documento -> títulos
function indiceCompl(){
  if(!CT||!CT.dados)return null;
  const F=CT.dados.fields||CT_FIELDS, m=new Map();
  for(const r of CT.dados.rows){
    const o={};F.forEach((k,i)=>o[k]=r[i]);
    const k=o.tipo+'§'+chaveNum(o.ndoc);let a=m.get(k);if(!a){a=[];m.set(k,a)}a.push(o);
  }
  return m;
}
// nomes das empresas como vêm no relatório de títulos, pelo código e pelo nome normalizado,
// para pôr na empresa certa a PCT que não está nesse relatório (pela empresa do contrato);
// porObra: empresa de cada obra pelos contratos importados (último recurso, ver titulos())
function indiceEmpresas(){
  const porCod=new Map(), porNome=new Map(), porObra=new Map();
  const lista=window.CTR&&window.CTR.dados?window.CTR.dados().lista||[]:[];
  for(const c of lista){
    if(c.obraCod==null||(c.empresaCod==null&&!c.empresa))continue;
    const k='c:'+c.obraCod;let m=porObra.get(k);if(!m){m=new Map();porObra.set(k,m)}
    m.set(c,(m.get(c)||0)+1);
  }
  // obra → contrato representativo da empresa mais frequente na obra
  porObra.forEach((m,k)=>{
    const n=new Map();m.forEach((q,c)=>{const e=c.empresaCod!=null?'#'+c.empresaCod:normKey(c.empresa);const a=n.get(e)||{q:0,c};a.q+=q;n.set(e,a)});
    porObra.set(k,[...n.values()].sort((a,b)=>b.q-a.q)[0].c);
  });
  if(!CT||!CT.dados)return {porCod,porNome,porObra};
  const F=CT.dados.fields||CT_FIELDS, iCod=F.indexOf('codEmp'), iNome=F.indexOf('empresa');
  for(const r of CT.dados.rows){
    const nome=r[iNome];if(!nome)continue;
    const cod=iCod>=0?parseInt(r[iCod],10):NaN;if(!isNaN(cod)&&!porCod.has(String(cod)))porCod.set(String(cod),nome);
    if(!porNome.has(normKey(nome)))porNome.set(normKey(nome),nome);
  }
  return {porCod,porNome,porObra};
}
const empresaDoContrato=(E,c)=>!c?'':(c.empresaCod!=null&&E.porCod.get(String(+c.empresaCod)))||E.porNome.get(normKey(c.empresa))||c.empresa||'';
function complDe(CI,tipo,credor,doc,empCod){
  if(!CI)return null;
  let a=CI.get(tipo+'§'+chaveNum(numDoc(doc)));if(!a)return null;
  // com a empresa do relatório por vencimento, o mesmo documento de outra empresa não casa
  if(empCod!=null){const b=a.filter(x=>x.codEmp==null||x.codEmp===''||+x.codEmp===empCod);if(b.length)a=b}
  if(a.length===1)return a[0];
  const f=normKey(credor);return a.find(x=>normKey(x.credor)===f)||null;
}
// colunas do complemento na exportação para Excel
function complXL(t){
  if(!CT)return t.emp?{'Empresa':t.emp}:{};
  const c=t.c||{}, sn=v=>t.c?(v?'Sim':'Não'):'';
  return {'Empresa':t.emp||'','Origem':t.c?origemNome(c.origem):'','Documento previsão':sn(c.prev),'Ciência':sn(c.ciencia),'Anexo':sn(c.anexo),'Registro consistente':sn(c.consist),
    'Valor original do título (R$)':t.c?c.vOrig:'','Valor pago do título (R$)':t.c?c.vPago:'','Valor a pagar do título (R$)':t.c?c.vAPagar:'','Imposto retido (R$)':t.c?c.imposto:'',
    'Emissão':brData(c.emissao),'Competência':brData(c.compet),'Nº de parcelas':t.c?c.parcelas:'','Observação':c.obs||'','Cadastrado por':c.usuCad||'','Ciência por':c.usuCiencia||''};
}

// obra de cada título: PCT pelo nº do contrato, PPC pelo nº do pedido e
// documentos pelo nº da nota fiscal (com o fornecedor) dos pedidos.
// nº do contrato só com o número principal ("CT-0484/2025" → "484"), para quando o
// contrato e a PCT escrevem o número de jeitos diferentes
const numPrincipal=v=>{const m=String(v||'').match(/\d+/);return m?m[0].replace(/^0+(?=\d)/,''):''};
// fornecedor sem pontuação e sem o tipo da empresa (LTDA, ME, EIRELI, S/A...)
const fornKey=v=>normKey(String(v||'').replace(/\b(LTDA|EIRELI|EPP|ME|S\s*\/?\s*A)\b\.?/gi,''));
const addLista=(m,k,x)=>{if(!k)return;let a=m.get(k);if(!a){a=[];m.set(k,a)}if(!a.includes(x))a.push(x)};
function indices(){
  const ctrs=new Map(), ctrsNum=new Map(), ctrsForn=new Map(), peds=new Map(), nfs=new Map(), nfNum=new Map();
  const lista=window.CTR&&window.CTR.dados?window.CTR.dados().lista||[]:[];
  for(const c of lista){
    if(c.contrato==null)continue;
    const nome=(c.obras&&c.obras[0])||c.obra||'';
    const o=c.obraCod!=null?{key:'c:'+c.obraCod,label:c.obraCod+' - '+nome}:{key:obraKey(nome),label:nome||'(sem obra)'};
    Object.assign(o,{forn:normKey(c.fornecedor),c});
    addLista(ctrs,chaveNum(c.contrato),o);
    addLista(ctrsNum,numPrincipal(c.contrato),o);
    addLista(ctrsForn,fornKey(c.fornecedor),o);
  }
  for(const r of (state.rows||[])){
    if(!r.temPedido)continue;
    const o={key:obraKey(r.obraLabel),label:r.obraLabel};
    if(r.numPedido){
      // comprador do pedido (o distribuído quando o pedido não tem comprador): o primeiro item com nome vale
      const kp=chaveNum(r.numPedido), ant=peds.get(kp);
      peds.set(kp,Object.assign({},o,{comp:ant&&ant.comp||compradorDe(r)}));
    }
    const forn=normKey(r.fornecedor), on=r.numPedido?Object.assign({},o,{ped:chaveNum(r.numPedido)}):o;
    (r.nfsAgrupadas||[{n:r.numNotaFiscal}]).forEach(n=>{
      const k=chaveNum(n.n);if(!k)return;
      nfs.set(forn+'§'+k,on);
      let s=nfNum.get(k);if(!s){s=new Map();nfNum.set(k,s)}s.set(o.key,o);
    });
  }
  return {ctrs,ctrsNum,ctrsForn,peds,nfs,nfNum,temCtr:lista.length>0,temPed:peds.size>0};
}
const SEM_COMP_VAL=new Set(['','(não atribuído)','Nenhum']);
const compradorDe=r=>[r.compradorLabel,r.compradorDistribuidoLabel].find(c=>!SEM_COMP_VAL.has(c||''))||'';
function obraDoTitulo(I,g,credor,doc){
  const k=chaveNum(numDoc(doc));if(!k)return null;
  if(g==='pct'){
    const f=normKey(credor), fk=fornKey(credor);
    const escolhe=a=>!a||!a.length?null:a.length===1?a[0]:(a.find(x=>x.forn===f)||a.find(x=>fornKey(x.c.fornecedor)===fk)||(new Set(a.map(x=>x.key)).size===1?a[0]:null));
    const o=escolhe(I.ctrs.get(k));if(o)return o;
    // nº escrito de outro jeito: vale só se o fornecedor do contrato for o credor da PCT
    const n=numPrincipal(numDoc(doc)), alt=(I.ctrsNum.get(n)||[]).filter(x=>fornKey(x.c.fornecedor)===fk);
    if(alt.length)return Object.assign({},escolhe(alt)||alt[0],{via:'num'});
    // sem o nº: pelo fornecedor, quando os contratos dele (os ativos, se houver) ficam numa obra só.
    // Sem certeza do contrato, a PCT não é limitada pelo saldo (sem "c")
    const doForn=I.ctrsForn.get(fk)||[], ativos=doForn.filter(x=>x.c.ativo), base=ativos.length?ativos:doForn;
    if(base.length&&new Set(base.map(x=>x.key)).size===1)
      return {key:base[0].key,label:base[0].label,via:'forn',cands:base.map(x=>x.c)};
    return null;
  }
  if(g==='ppc')return I.peds.get(k)||null;
  if(g==='doc'){
    const o=I.nfs.get(normKey(credor)+'§'+k);if(o)return o;
    const s=I.nfNum.get(k);return s&&s.size===1&&k.length>=4?[...s.values()][0]:null;
  }
  return null;
}
// quanto um contrato ainda pode gerar de previsão: nada se cancelado,
// encerrado, reprovado ou totalmente medido; senão, o saldo a medir
function limiteContrato(c){
  const sit=normTxt(c.situacao);
  if(normTxt(c.autorizacao)==='reprovada'||/cancel|encerr|conclu|totalmente medido/.test(sit))return {v:0,motivo:c.situacao||'Encerrado'};
  return {v:Math.max(0,+c.saldo||0),motivo:'Saldo do contrato'};
}

// títulos do contas a pagar, com a obra e o valor ajustado das PCT
function titulos(){
  if(!CP||!CP.dados)return null;
  const F=CP.dados.fields||CP_FIELDS, ix=k=>F.indexOf(k), iV=ix('venc'), iC=ix('credor'), iD=ix('doc'), iT=ix('total'), iEC=ix('empCod'), iE=ix('emp');
  const I=indices(), CI=indiceCompl(), E=indiceEmpresas(), ref=CP.data_ref||isoOf(TODAY), lista=[], porCtr=new Map(), lig={pct:[0,0],ppc:[0,0],doc:[0,0]};
  const comp={tem:!!CI,casados:0,prevN:0,prevV:0,ref:CT&&CT.data_ref,fonte:CT&&CT.fonte};
  for(const r of CP.dados.rows){
    const t=tipoDoc(r[iD]), g0=grupoDe(t), v=+r[iT]||0, o=obraDoTitulo(I,g0,r[iC],r[iD]);
    const empCod=iEC>=0&&r[iEC]!=null?+r[iEC]:null, empRel=iE>=0&&r[iE]?r[iE]:'', c=complDe(CI,t,r[iC],r[iD],empCod);
    if(lig[g0]){lig[g0][1]++;if(o)lig[g0][0]++}
    // documento marcado como "Documento previsão" no Sienge (ex.: PICT, estimativa de impostos) conta como previsão
    const prevC=!!(c&&c.prev&&g0==='doc'), g=prevC?'prv':g0;
    if(c)comp.casados++;if(prevC){comp.prevN++;comp.prevV+=v}
    const x={venc:r[iV],ym:String(r[iV]).slice(0,7),credor:r[iC],doc:r[iD],tipo:t,g,v,aj:v,
      key:o?o.key:SEM_OBRA,label:o?o.label:'(obra não identificada)',vencido:r[iV]<ref,
      // empresa: a do relatório por vencimento (gerado com separação por empresa), com o nome
      // como no relatório de títulos; senão a do relatório de títulos; senão as deduções abaixo
      c,emp:empRel?empresaDoContrato(E,{empresaCod:empCod,empresa:empRel}):c?c.empresa:'',orig:c?c.origem:'',prevC,
      ctr:g0==='pct'?{c:o&&(o.c||(o.cands&&o.cands.length===1?o.cands[0]:null)),via:o?o.via||'':'',n:o&&o.cands?o.cands.length:0}:null,
      pedK:g0==='ppc'?chaveNum(numDoc(r[iD])):g0==='doc'&&o&&o.ped||'',ped:g0==='ppc'&&!!o,comp:g0==='ppc'&&o?o.comp||'':''};
    // PCT fora do relatório de títulos: a empresa vem do contrato ligado
    if(!x.emp&&x.ctr&&x.ctr.c){x.emp=empresaDoContrato(E,x.ctr.c);x.empCtr=!!x.emp}
    lista.push(x);
    if(g==='pct'&&o&&o.c){let a=porCtr.get(o.c.id);if(!a){a={c:o.c,obra:o.label,tits:[]};porCtr.set(o.c.id,a)}a.tits.push(x)}
  }
  // demais títulos fora do relatório de títulos (PPC, documentos, PCT sem contrato certo):
  // 1) empresa das notas do mesmo pedido de compra que estão no relatório;
  // 2) empresa mais frequente nos títulos da mesma obra que estão no relatório;
  // 3) empresa da obra pelos contratos importados
  const empPed=new Map(), empObra=new Map();
  lista.forEach(x=>{
    if(!x.c||!x.c.empresa)return;
    if(x.pedK&&!empPed.has(x.pedK))empPed.set(x.pedK,x.c.empresa);
    if(x.key!==SEM_OBRA){let m=empObra.get(x.key);if(!m){m=new Map();empObra.set(x.key,m)}m.set(x.c.empresa,(m.get(x.c.empresa)||0)+1)}
  });
  lista.forEach(x=>{
    if(x.emp)return;
    if(x.pedK&&empPed.has(x.pedK)){x.emp=empPed.get(x.pedK);x.empVia='pedido';return}
    if(x.key===SEM_OBRA)return;
    const m=empObra.get(x.key);
    if(m){x.emp=[...m].sort((a,b)=>b[1]-a[1])[0][0];x.empVia='obra';return}
    if(E.porObra.has(x.key)){x.emp=empresaDoContrato(E,E.porObra.get(x.key));if(x.emp)x.empVia='obra'}
  });
  // PCT de cada contrato até o saldo, pela ordem de vencimento: o que passa fica de fora
  const ajustes=[];
  porCtr.forEach(a=>{
    const lim=limiteContrato(a.c), tot=a.tits.reduce((s,t)=>s+t.v,0);
    if(tot<=lim.v+0.5)return;
    let resto=lim.v;
    a.tits.sort((p,q)=>p.venc<q.venc?-1:p.venc>q.venc?1:0).forEach(t=>{t.aj=Math.max(0,Math.min(t.v,resto));resto-=t.aj});
    ajustes.push({contrato:a.c.contrato,fornecedor:a.c.fornecedor,obra:a.obra,motivo:lim.motivo,pct:tot,limite:lim.v,fora:tot-lim.v,n:a.tits.length});
  });
  ajustes.sort((p,q)=>q.fora-p.fora);
  return {lista,ajustes,ref,lig,comp,temCtr:I.temCtr,temPed:I.temPed};
}

const vazio=()=>({pct:0,ppc:0,prv:0,med:0,est:0,nf:0,doc:0,atr:0,docVenc:0,fora:0});
const prevT=b=>b.pct+b.ppc+b.prv, realT=b=>b.med+b.nf;
function soma(a,x){if(x)for(const k in a)a[k]+=x[k]||0;return a}

let obraSel='', ctr=null, carregando=false;
// filtro escolhido no gráfico: um mês (e, nas barras do previsto, o grupo de títulos)
let selMes='', selGrupo='';
const GRUPO_TXT={pct:'Contratos (PCT)',ppc:'Pedidos (PPC)',prv:'Outras (PRV)'};
function selecionar(ym,g){
  g=GRUPO_TXT[g]?g:'';
  if(selMes===ym&&selGrupo===g)selMes=selGrupo='';
  else{selMes=ym;selGrupo=g}
  render();
}
// coluna (mês) do gráfico sob o ponteiro, pela posição no eixo x; -1 fora dele
function mesDoClique(e,ch){
  const xs=ch&&ch.scales&&ch.scales.x;if(!xs||e.x<xs.left||e.x>xs.right||e.y<ch.chartArea.top)return -1;
  const i=Math.round(xs.getValueForPixel(e.x));return i>=0&&i<ch.data.labels.length?i:-1;
}
const esmaecer=cor=>{
  if(/^#[0-9a-f]{6}$/i.test(cor))return 'rgba('+[1,3,5].map(i=>parseInt(cor.substr(i,2),16)).join(',')+',.22)';
  const m=String(cor).match(/^rgba?\(([^)]+)\)$/);if(m){const v=m[1].split(',').slice(0,3);return 'rgba('+v.join(',')+',.12)'}
  return cor;
};
// cor da barra: esmaece o que ficou fora do filtro
const corSel=(porMes,cor,g)=>ctx=>{const x=porMes[ctx.dataIndex];return selMes&&x&&(x.ym!==selMes||(selGrupo&&g!==selGrupo))?esmaecer(cor):cor};

function periodo(){
  let de=$('pxrDe').value, ate=$('pxrAte').value;
  const hoje=ymOf(TODAY);
  if(!de)de=$('pxrDe').value=ymAdd(hoje,-5);
  if(!ate)ate=$('pxrAte').value=ymAdd(hoje,6);
  if(ate<de){const t=de;de=ate;ate=t}
  const meses=[];for(let m=de;m<=ate&&meses.length<120;m=ymAdd(m,1))meses.push(m);
  return meses;
}

function montar(){
  const meses=periodo(), hoje=ymOf(TODAY), T=titulos(), N=notasPedidos(), C=ctr&&ctr.obras?ctr.obras:new Map();
  const obras=new Map();
  const cel=(key,label,ym)=>{let o=obras.get(key);if(!o){o={label,m:new Map()};obras.set(key,o)}else if(label&&o.label==='(obra não identificada)')o.label=label;
    let x=o.m.get(ym);if(!x){x=vazio();o.m.set(ym,x)}return x};
  if(T)T.lista.forEach(t=>{const x=cel(t.key,t.label,t.ym);
    if(t.g==='doc'){x.doc+=t.v;if(t.vencido)x.docVenc+=t.v}
    else{x[t.g]+=t.aj;x.fora+=t.v-t.aj;if(t.vencido)x.atr+=t.aj}});
  C.forEach((o,k)=>o.m.forEach((z,ym)=>{const x=cel(k,o.label,ym);x.med+=z.real;x.est+=z.est}));
  N.forEach((o,k)=>o.m.forEach((v,ym)=>{cel(k,o.label,ym).nf+=v}));
  // filtro de obra
  const sel=$('pxrObra'), ord=[...obras].filter(([k])=>k!==SEM_OBRA).sort((a,b)=>String(a[1].label).localeCompare(String(b[1].label),'pt-BR',{numeric:true}));
  sel.innerHTML='<option value="">Todas as obras</option>'+ord.map(([k,o])=>`<option value="${esc(k)}">${esc(o.label)}</option>`).join('');
  if(obraSel&&!obras.has(obraSel))obraSel='';
  sel.value=obraSel;
  if(selMes&&!meses.includes(selMes))selMes=selGrupo='';
  const mesesSel=selMes?[selMes]:meses, naObra=k=>!obraSel||k===obraSel;
  const porMes=meses.map(ym=>{const a=vazio();obras.forEach((o,k)=>{if(naObra(k))soma(a,o.m.get(ym))});return {ym,a,fut:ym>hoje}});
  const porObra=[...obras].filter(([k])=>naObra(k)).map(([k,o])=>{const a=vazio();mesesSel.forEach(ym=>soma(a,o.m.get(ym)));return {k,label:o.label,a}})
    .filter(o=>prevT(o.a)+realT(o.a)+o.a.doc>0.5).sort((p,q)=>(prevT(q.a)+realT(q.a))-(prevT(p.a)+realT(p.a)));
  const tot=porMes.filter(x=>mesesSel.includes(x.ym)).reduce((s,x)=>soma(s,x.a),vazio());
  const ms=new Set(mesesSel);
  const tits=T?T.lista.filter(t=>t.g!=='doc'&&naObra(t.key)&&ms.has(t.ym)&&(!selGrupo||t.g===selGrupo)):[];
  return {meses,mesesSel,hoje,T,N,C,obras,porMes,porObra,tot,tits,naObra};
}

function fontes(D){
  const T=D.T, pl=g=>T&&T.lig[g][1]?Math.round(T.lig[g][0]/T.lig[g][1]*100)+'%':'—';
  const ctrTxt=!ctr||carregando?'carregando contratos…':ctr.estado==='nologin'?'entre com seu usuário para ver os contratos':ctr.estado==='empty'?'nenhuma posição de contratos importada':ctr.estado==='error'?'não foi possível carregar os contratos':`contratos na posição de ${brData(ctr.dataRef)}`;
  const partes=[];
  if(T)partes.push(`Contas a pagar de ${brData(T.ref)}${CP.fonte==='local'?' (só neste navegador)':''}`);
  else partes.push(cpCarregado?'<b>Importe o relatório de contas a pagar do Sienge</b> para ver o previsto':'carregando contas a pagar…');
  partes.push(ctrTxt);
  if(!(state.rows||[]).length)partes.push('base do Sienge não carregada (notas dos pedidos)');
  if(T)partes.push(`obra identificada: contratos ${pl('pct')}, pedidos ${pl('ppc')}, documentos ${pl('doc')}`);
  if(T&&T.ajustes.length){const f=T.ajustes.reduce((s,a)=>s+a.fora,0);partes.push(`ajuste pelo saldo dos contratos: −${brl(f)} em ${int(T.ajustes.length)} contrato(s)`)}
  else if(T&&!T.temCtr)partes.push('sem contratos carregados, as PCT não foram ajustadas');
  $('pxrFontes').innerHTML=partes.join(' · ');
}

function render(){
  if(!$('tab-pxr').classList.contains('active'))return;
  const D=montar(), t=D.tot, quando=selMes?'em '+ymLabel(selMes):'no período';
  fontes(D);
  $('pxrSel').classList.toggle('on',!!selMes);
  $('pxrSelTxt').innerHTML=selMes?`Filtrado pelo gráfico: <b>${ymLabel(selMes)}</b>${selGrupo?' · <b>'+GRUPO_TXT[selGrupo]+'</b>':''}`:'';
  $('pxrKpis').innerHTML=`
    <div class="kpi-card c-solic"><p class="kpi-label">Previsto ${quando}</p><div class="kpi-value">${brlC(prevT(t))}</div><div class="kpi-foot">contratos ${brlC(t.pct)} · pedidos ${brlC(t.ppc)} · outras ${brlC(t.prv)}</div></div>
    <div class="kpi-card c-ped"><p class="kpi-label">Realizado ${quando}</p><div class="kpi-value">${brlC(realT(t))}</div><div class="kpi-foot">medições ${brlC(t.med)} · notas ${brlC(t.nf)}</div></div>
    <div class="kpi-card c-crit"><p class="kpi-label">% realizado</p><div class="kpi-value">${pct(realT(t),realT(t)+prevT(t))}</div><div class="kpi-foot">realizado ÷ (realizado + previsto)</div></div>
    <div class="kpi-card c-late ${t.atr>0.5?'ctr-kpi-hot':''}"><p class="kpi-label">Previsto atrasado</p><div class="kpi-value">${brlC(t.atr)}</div><div class="kpi-foot">vencimento já passou e ainda sem documento</div></div>
    <div class="kpi-card c-total"><p class="kpi-label">A pagar (documentos)</p><div class="kpi-value">${brlC(t.doc)}</div><div class="kpi-foot">${t.docVenc>0.5?brlC(t.docVenc)+' vencidos':'nenhum vencido'}</div></div>`;

  // gráfico: previsto (contratos, pedidos, outras) × realizado (medições, notas)
  prepararGraficos();
  destroyChart('pxr');
  const P=D.porMes, ds=(label,k,cor,stack)=>({label,data:P.map(x=>Math.round(x.a[k])),backgroundColor:corSel(P,cor,k),stack,borderRadius:3});
  const grupos=['pct','ppc','prv','med','nf'];
  charts.pxr=new Chart($('pxrChart'),{type:'bar',
    data:{labels:P.map(x=>ymLabel(x.ym)),datasets:[ds('Previsto: contratos','pct','#4C8DFF','p'),ds('Previsto: pedidos','ppc','#8FB8FF','p'),ds('Previsto: outras','prv','#B9C7DD','p'),
      ds('Realizado: medições','med','#F5C433','r'),ds('Realizado: notas','nf','#3CCF5A','r')]},
    options:{responsive:true,maintainAspectRatio:false,
      // o render recria o gráfico: só depois que o Chart.js terminar de tratar o clique
      // qualquer ponto da coluna do mês filtra o mês; em cima de uma barra, também o tipo
      onClick:(e,els,ch)=>{const i=mesDoClique(e,ch);if(i<0)return;const g=els.length?grupos[els[0].datasetIndex]:'';setTimeout(()=>selecionar(P[i].ym,g),0)},
      onHover:(e,els,ch)=>{if(e.native&&e.native.target)e.native.target.style.cursor=mesDoClique(e,ch)>=0?'pointer':'default'},
      plugins:{legend:{position:'bottom'},tooltip:{callbacks:{label:c=>c.dataset.label+': '+brl(c.raw)}}},
      scales:{x:{stacked:true,grid:{display:false}},y:{stacked:true,beginAtZero:true,grid:{color:GRID_COLOR},ticks:{callback:v=>brlC(v)}}}}});

  // tabelas por mês e por obra (mesmas colunas)
  const atr=v=>v>0.5?`<span class="pxr-neg">${brl(v)}</span>`:'—';
  const est=a=>a.est>Math.max(1,Math.abs(a.med)*0.01)?'<span class="pxr-est" title="Inclui medido estimado (anterior à 1ª posição de contratos importada)">*</span>':'';
  const head=first=>`<thead><tr><th rowspan="2">${first}</th><th colspan="4" class="pxr-g pxr-sep">Previsto (R$)</th><th colspan="3" class="pxr-g pxr-sep">Realizado (R$)</th><th rowspan="2" class="num pxr-sep">% realizado</th><th rowspan="2" class="num">Previsto atrasado</th><th rowspan="2" class="num">A pagar</th></tr>
    <tr><th class="num pxr-sep">Contratos</th><th class="num">Pedidos</th><th class="num">Outras</th><th class="num">Total</th><th class="num pxr-sep">Medições</th><th class="num">Notas</th><th class="num">Total</th></tr></thead>`;
  // valores clicáveis (data-c): abrem a composição
  const v=(c,val,html,cls)=>`<td class="num${cls||''}${Math.abs(val)>0.5?' pxr-v" data-c="'+c+'" title="Ver a composição':''}">${html}</td>`;
  const cols=a=>v('pct',a.pct,brl(a.pct),' pxr-sep')+v('ppc',a.ppc,brl(a.ppc))+v('prv',a.prv,brl(a.prv))+v('prev',prevT(a),`<b>${brl(prevT(a))}</b>`)+
    v('med',a.med,brl(a.med)+est(a),' pxr-sep')+v('nf',a.nf,brl(a.nf))+v('real',realT(a),`<b>${brl(realT(a))}</b>`)+
    `<td class="num pxr-sep">${pct(realT(a),realT(a)+prevT(a))}</td>`+v('atr',a.atr,atr(a.atr))+v('doc',a.doc,brl(a.doc));
  const marcado=ym=>selMes?ym===selMes:ym===D.hoje;
  const totPer=P.reduce((s,x)=>soma(s,x.a),vazio());
  $('pxrTMes').innerHTML=head('Mês')+'<tbody>'+P.map(x=>`<tr data-ym="${x.ym}" class="pxr-clk${x.fut?' pxr-fut':''}${marcado(x.ym)?' pxr-sel':''}" title="${x.fut?'Mês futuro. ':x.ym===D.hoje?'Mês atual, em andamento. ':''}Clique para filtrar este mês"><td class="mono">${ymLabel(x.ym)}</td>${cols(x.a)}</tr>`).join('')+
    `<tr class="pxr-tot"><td>Total</td>${cols(totPer)}</tr></tbody>`;
  $('pxrTMes').onclick=e=>{const tr=e.target.closest('tbody tr');if(!tr)return;const td=e.target.closest('td[data-c]');
    if(td)composicao(D,td.dataset.c,tr.dataset.ym?{ym:tr.dataset.ym}:{tot:true});else if(tr.dataset.ym)selecionar(tr.dataset.ym,'')};
  $('pxrMesSub').textContent=obraSel?($('pxrObra').selectedOptions[0]||{}).textContent:'Todas as obras';
  $('pxrObraSub').textContent=(selMes?'Mês de '+ymLabel(selMes):'Soma do período')+'. Clique numa obra para ver só ela';
  $('pxrTObra').innerHTML=head('Obra')+'<tbody>'+(D.porObra.map(o=>`<tr data-k="${esc(o.k)}" class="${o.k===SEM_OBRA?'':'pxr-clk'}${o.k===obraSel?' pxr-sel':''}"><td><span class="ctr-subtxt" style="max-width:280px;color:var(--text)">${esc(o.label)}</span></td>${cols(o.a)}</tr>`).join('')||'<tr><td colspan="11" class="ctr-mt">Nada previsto ou realizado no período.</td></tr>')+'</tbody>';
  $('pxrTObra').onclick=e=>{const tr=e.target.closest('tbody tr[data-k]');if(!tr)return;const td=e.target.closest('td[data-c]');
    if(td)composicao(D,td.dataset.c,{k:tr.dataset.k,label:tr.querySelector('td').textContent});else if(tr.dataset.k!==SEM_OBRA){obraSel=obraSel===tr.dataset.k?'':tr.dataset.k;render()}};

  // títulos: sem filtro, as previsões atrasadas; com filtro, as previsões escolhidas
  const lst=(selMes?D.tits:D.tits.filter(x=>x.vencido&&x.aj>0.5)).sort((p,q)=>q.aj-p.aj||q.v-p.v);
  $('pxrTitT').textContent=selMes?`Previsões de ${ymLabel(selMes)}${selGrupo?' · '+GRUPO_TXT[selGrupo]:''}`:'Previsões atrasadas';
  $('pxrTitSub').textContent=D.T?`${int(lst.length)} títulos · ${brl(lst.reduce((s,x)=>s+x.aj,0))}${selMes?'':' com vencimento já passado e ainda sem documento'}`:'';
  const valor=x=>x.aj<x.v-0.5?`${brl(x.aj)} <span class="pxr-est" title="PCT acima do saldo do contrato: ${brl(x.v-x.aj)} desconsiderado">de ${brl(x.v)}</span>`:brl(x.v);
  $('pxrTTit').innerHTML=`<thead><tr><th>Vencimento</th><th>Credor</th><th>Documento</th><th>Obra</th><th class="num">Valor</th></tr></thead><tbody>`+
    (lst.slice(0,30).map(x=>`<tr><td class="mono${x.vencido?' pxr-neg':''}">${brData(x.venc)}</td><td><span class="ctr-subtxt" style="max-width:280px;color:var(--text)">${esc(x.credor)}</span></td><td class="mono">${esc(x.doc)}</td><td><span class="ctr-subtxt" style="max-width:220px">${esc(x.label)}</span></td><td class="num">${valor(x)}</td></tr>`).join('')||
      `<tr><td colspan="5" class="ctr-mt">${D.T?'Nenhuma previsão no filtro.':'Importe o relatório de contas a pagar.'}</td></tr>`)+
    (lst.length>30?`<tr><td colspan="5" class="ctr-mt">Mais ${int(lst.length-30)} títulos na exportação para Excel.</td></tr>`:'')+'</tbody>';

  // ajustes feitos com os dados dos contratos
  const aj=D.T?D.T.ajustes:[];
  $('pxrAjCard').style.display=aj.length?'':'none';
  $('pxrAjSub').textContent=aj.length?`${int(aj.length)} contrato(s) com PCT acima do que ainda pode ser medido · ${brl(aj.reduce((s,a)=>s+a.fora,0))} fora do previsto`:'';
  $('pxrTAj').innerHTML=`<thead><tr><th>Contrato</th><th>Fornecedor</th><th>Obra</th><th>Limite</th><th class="num">PCT em aberto</th><th class="num">Pode medir</th><th class="num">Desconsiderado</th></tr></thead><tbody>`+
    aj.slice(0,30).map(a=>`<tr><td class="mono">${esc(a.contrato)}</td><td><span class="ctr-subtxt" style="max-width:260px;color:var(--text)">${esc(a.fornecedor||'')}</span></td><td><span class="ctr-subtxt" style="max-width:200px">${esc(a.obra)}</span></td><td>${esc(a.motivo)}</td><td class="num">${brl(a.pct)}</td><td class="num">${brl(a.limite)}</td><td class="num pxr-neg">${brl(a.fora)}</td></tr>`).join('')+
    (aj.length>30?`<tr><td colspan="7" class="ctr-mt">Mais ${int(aj.length-30)} contratos na exportação para Excel.</td></tr>`:'')+'</tbody>';
}

/* ---------- painel lateral de composição (Previsto × Realizado e Contas a pagar) ---------- */
// limite de linhas por tabela do painel (escolhido no topo do painel e lembrado no navegador)
const LIM_KEY='pxr.limitePainel';
let LIM=(()=>{try{const v=localStorage.getItem(LIM_KEY);return v==null?300:+v||Infinity}catch(e){return 300}})();
const cortado=n=>n>LIM?`<p class="ctr-mt">Mostrando os ${int(LIM)} maiores de ${int(n)}. <button class="btn small" data-lim="0">Mostrar todos</button></p>`:'';
// painel aberto: como redesenhar (ao mudar o limite) e como exportar
let painel={redesenhar:null,exportar:null};
function limitePainel(v){
  LIM=+v||Infinity;$('pxrDLim').value=LIM===Infinity?'0':String(LIM);
  try{localStorage.setItem(LIM_KEY,LIM===Infinity?'0':String(LIM))}catch(e){}
  const B=$('pxrDB'), y=B.scrollTop;if(painel.redesenhar){painel.redesenhar();B.scrollTop=y}
}
// planilhas: [{nome, linhas:[{...}]}]
function exportarPainel(nome,abas){
  if(typeof XLSX==='undefined'){comXLSX(()=>exportarPainel(nome,abas));return}
  const wb=XLSX.utils.book_new(), usados=new Set();
  abas.forEach(a=>{let n=String(a.nome).replace(/[\\/?*\[\]:]/g,' ').slice(0,31)||'Planilha', i=2;
    while(usados.has(n))n=n.slice(0,28)+' '+(i++);usados.add(n);
    XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(a.linhas.length?a.linhas:[{'':'Nada'}]),n)});
  XLSX.writeFile(wb,'composicao_'+normTxt(nome).replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,60)+'.xlsx');
}
const r2x=v=>+(v||0).toFixed(2);
const tabela=(cab,linhas)=>`<div class="table-scroll"><table class="data ctr-tbl pxr-tbl"><thead><tr>${cab}</tr></thead><tbody>${linhas.join('')||'<tr><td colspan="9" class="ctr-mt">Nada.</td></tr>'}</tbody></table></div>`;
const txt=s=>`<span class="ctr-subtxt" style="max-width:240px;color:var(--text)">${esc(s||'')}</span>`;
// títulos do contas a pagar; val dá o valor considerado (PCT ajustada ou não)
// detalhes do relatório de títulos (complemento): empresa, origem, pago, alertas e observação
function detTitulo(t){
  const c=t.c;if(!c)return '';
  const b=[];if(t.emp)b.push(esc(t.emp));b.push(esc(origemNome(c.origem)));
  if(c.vPago>0.005)b.push(`pago ${brl(c.vPago)} de ${brl(c.vLiq||c.vOrig)}`);
  const f=[];if(t.prevC)f.push('documento previsão');
  if(t.g==='doc'&&!c.ciencia)f.push('sem ciência');if(t.g==='doc'&&!c.anexo)f.push('sem anexo');if(!c.consist)f.push('registro inconsistente');
  return `<div class="cpg-det">${b.join(' · ')}${f.length?` · <span class="pxr-neg">${f.join(' · ')}</span>`:''}${c.obs?`<div class="cpg-obs" title="${esc(c.obs)}">${esc(c.obs)}</div>`:''}</div>`;
}
// PCT: contrato ligado (nº, objeto, situação e saldo) ou o motivo de não ter achado
function ctrTitulo(t){
  if(!t.ctr)return '';
  const x=t.ctr, c=x.c;
  if(!c&&!x.via)return `<div class="cpg-det"><span class="pxr-neg">contrato ${esc(numDoc(t.doc))} não encontrado nos contratos importados</span></div>`;
  const via=x.via==='num'?' · nº escrito de outro jeito no contrato':x.via==='forn'?(c?' · ligado pelo fornecedor':` · pelo fornecedor (${int(x.n)} contratos na mesma obra)`):'';
  if(!c)return `<div class="cpg-det">${esc(via.slice(3))}</div>`;
  return `<div class="cpg-det">${t.empCtr?esc(t.emp)+' (empresa do contrato) · ':''}Contrato ${esc(c.contrato)}${c.objeto?' · '+esc(c.objeto):''} · ${esc(c.situacao||'—')} · saldo ${brl(+c.saldo||0)}${via?`<span class="pxr-est">${esc(via)}</span>`:''}</div>`;
}
const ctrXL=t=>{if(!t.ctr)return {};const c=t.ctr.c;return {'Contrato':c?c.contrato:'','Objeto do contrato':c?c.objeto||'':'','Situação do contrato':c?c.situacao||'':'','Saldo do contrato (R$)':c?r2x(+c.saldo||0):'','Ligação com o contrato':!c&&!t.ctr.via?'não encontrado':t.ctr.via==='num'?'pelo nº (formato diferente)':t.ctr.via==='forn'?'pelo fornecedor':'pelo nº'}};
function titulosHTML(l,val){
  const vtxt=t=>val(t)<t.v-0.5?`${brl(val(t))} <span class="pxr-est" title="PCT acima do saldo do contrato">de ${brl(t.v)}</span>`:brl(val(t));
  return tabela('<th>Vencimento</th><th>Credor</th><th>Documento</th><th>Obra</th><th class="num">Valor</th>',
    l.slice(0,LIM).map(t=>`<tr><td class="mono${t.vencido?' pxr-neg':''}">${brData(t.venc)}</td><td>${txt(t.credor)}${detTitulo(t)}${t.empVia?`<div class="cpg-det">${esc(t.emp)} <span class="pxr-est">(empresa ${t.empVia==='pedido'?'das notas do pedido':'da obra'})</span></div>`:''}</td><td class="mono">${esc(t.doc)}${ctrTitulo(t)}</td><td>${txt(t.label)}</td><td class="num">${vtxt(t)}</td></tr>`))+cortado(l.length);
}
function abrirPainel(titulo,sub,total,n,partes,op){
  painel=op||{redesenhar:null,exportar:null};
  $('pxrDXls').style.display=painel.exportar?'':'none';
  $('pxrDLim').value=LIM===Infinity?'0':String(LIM);
  $('pxrDT').textContent=titulo;
  $('pxrDS').textContent=sub;
  $('pxrDB').onclick=null;
  $('pxrDB').innerHTML=`<div class="pxr-dtot"><span>Total <b>${brl(total)}</b></span><span>${int(n)} itens</span></div>`+partes.join('');
  $('pxrScrim').classList.add('on');$('pxrDrawer').classList.add('on');$('pxrDrawer').setAttribute('aria-hidden','false');
}
function fecharComposicao(){$('pxrScrim').classList.remove('on');$('pxrDrawer').classList.remove('on');$('pxrDrawer').setAttribute('aria-hidden','true')}

/* ---------- composição de um valor das tabelas ---------- */
const COL_TXT={pct:'Previsto · contratos (PCT)',ppc:'Previsto · pedidos (PPC)',prv:'Previsto · outras (PRV)',prev:'Previsto total',med:'Realizado · medições',nf:'Realizado · notas',real:'Realizado total',atr:'Previsto atrasado',doc:'A pagar (documentos)'};
function composicao(D,col,esc0){
  // escopo: um mês (obras do filtro), uma obra (meses do filtro) ou o total do período
  const meses=new Set(esc0.ym?[esc0.ym]:esc0.k?D.mesesSel:D.meses);
  const naObra=k=>esc0.k?k===esc0.k:D.naObra(k);
  const quando=esc0.ym?ymLabel(esc0.ym):esc0.k&&selMes?ymLabel(selMes):ymLabel(D.meses[0])+' a '+ymLabel(D.meses[D.meses.length-1]);
  const onde=quando+' · '+(esc0.k?esc0.label:obraSel?($('pxrObra').selectedOptions[0]||{}).textContent:'todas as obras');
  const partes=[], abas=[];let total=0, n=0;
  const titulosDe=filtro=>{
    const val=t=>t.g==='doc'?t.v:t.aj;
    const l=(D.T?D.T.lista.filter(t=>meses.has(t.ym)&&naObra(t.key)&&filtro(t)):[]).sort((a,b)=>val(b)-val(a));
    const s=l.reduce((a,t)=>a+val(t),0);total+=s;n+=l.length;
    return {s,n:l.length,html:titulosHTML(l,val),xl:l.map(t=>Object.assign({'Vencimento':brData(t.venc),'Credor':t.credor,'Documento':t.doc,'Tipo':t.tipo,'Obra':t.label,'Vencido':t.vencido?'Sim':'Não','Valor (R$)':t.v,'Valor considerado (R$)':r2x(val(t))},complXL(t)))};
  };
  const medicoes=()=>{
    const m=new Map(), info=ctr&&ctr.info||new Map();
    D.C.forEach((o,k)=>{if(!naObra(k))return;o.m.forEach((z,ym)=>{if(!meses.has(ym)||!z.det)return;
      z.det.forEach((d,id)=>{const key=id+'§'+k;let x=m.get(key);if(!x){const i=info.get(id)||{};x={contrato:i.contrato||id,fornecedor:i.fornecedor||'',obra:o.label,v:0,est:0};m.set(key,x)}x.v+=d.v;x.est+=d.est})})});
    const l=[...m.values()].filter(x=>Math.abs(x.v)>0.5).sort((a,b)=>b.v-a.v), s=l.reduce((a,x)=>a+x.v,0);total+=s;n+=l.length;
    return {s,n:l.length,xl:l.map(x=>({'Contrato':x.contrato,'Fornecedor':x.fornecedor,'Obra':x.obra,'Medido (R$)':r2x(x.v),'Medido estimado (R$)':r2x(x.est)})),html:tabela('<th>Contrato</th><th>Fornecedor</th><th>Obra</th><th class="num">Medido</th>',
      l.slice(0,LIM).map(x=>`<tr><td class="mono">${esc(x.contrato)}</td><td>${txt(x.fornecedor)}</td><td>${txt(x.obra)}</td><td class="num">${brl(x.v)}${x.est>Math.max(1,Math.abs(x.v)*0.01)?'<span class="pxr-est" title="Medido estimado (anterior à 1ª posição importada)">*</span>':''}</td></tr>`))+cortado(l.length)};
  };
  const notas=()=>{
    const l=[];D.N.forEach((o,k)=>{if(!naObra(k))return;o.det.forEach((arr,ym)=>{if(meses.has(ym))arr.forEach(x=>l.push(Object.assign({obra:o.label},x)))})});
    l.sort((a,b)=>b.v-a.v);const s=l.reduce((a,x)=>a+x.v,0);total+=s;n+=l.length;
    return {s,n:l.length,xl:l.map(x=>({'Data':fmtDate(x.data),'Pedido':x.pedido,'Fornecedor':x.fornecedor,'Nota':x.nota,'Obra':x.obra,'Valor (R$)':r2x(x.v)})),html:tabela('<th>Data</th><th>Pedido</th><th>Fornecedor</th><th>Nota</th><th>Obra</th><th class="num">Valor</th>',
      l.slice(0,LIM).map(x=>`<tr><td class="mono">${fmtDate(x.data)}</td><td class="mono">${esc(x.pedido)}</td><td>${txt(x.fornecedor)}</td><td class="mono">${esc(x.nota)}</td><td>${txt(x.obra)}</td><td class="num">${brl(x.v)}</td></tr>`))+cortado(l.length)};
  };
  const secao=(titulo,r)=>{partes.push(`<h4>${titulo} · ${brl(r.s)} (${int(r.n)})</h4>${r.html}`);abas.push({nome:titulo,linhas:r.xl})};
  const G={pct:'Contratos (PCT)',ppc:'Pedidos (PPC)',prv:'Outras (PRV)'};
  if(G[col])secao(G[col],titulosDe(t=>t.g===col&&t.aj>0.005));
  else if(col==='prev')['pct','ppc','prv'].forEach(g=>secao(G[g],titulosDe(t=>t.g===g&&t.aj>0.005)));
  else if(col==='atr')secao('Previsões vencidas sem documento',titulosDe(t=>t.g!=='doc'&&t.vencido&&t.aj>0.005));
  else if(col==='doc')secao('Documentos lançados em aberto',titulosDe(t=>t.g==='doc'));
  else if(col==='med')secao('Contratos medidos',medicoes());
  else if(col==='nf')secao('Notas fiscais dos pedidos',notas());
  else if(col==='real'){secao('Medições dos contratos',medicoes());secao('Notas fiscais dos pedidos',notas())}
  const titulo=COL_TXT[col]||'Composição';
  abrirPainel(titulo,onde,total,n,partes,{redesenhar:()=>composicao(D,col,esc0),exportar:()=>exportarPainel(titulo+' '+onde,abas)});
}

function exportar(){
  if(typeof XLSX==='undefined'){comXLSX(exportar);return}
  const D=montar(), wb=XLSX.utils.book_new(), r2=v=>+(v||0).toFixed(2);
  const T=D.T, linhas=[];
  // obra × mês com as mesmas colunas da tela
  [...D.obras].filter(([k])=>!obraSel||k===obraSel).forEach(([k,o])=>D.mesesSel.forEach(ym=>{
    const a=o.m.get(ym);if(!a||prevT(a)+realT(a)+a.doc<0.5)return;
    linhas.push({'Obra':o.label,'Mês':ymLabel(ym),'Previsto contratos (R$)':r2(a.pct),'Previsto pedidos (R$)':r2(a.ppc),'Previsto outras (R$)':r2(a.prv),'Previsto total (R$)':r2(prevT(a)),
      'Realizado medições (R$)':r2(a.med),'Realizado notas (R$)':r2(a.nf),'Realizado total (R$)':r2(realT(a)),'Previsto atrasado (R$)':r2(a.atr),'A pagar documentos (R$)':r2(a.doc)});
  }));
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(linhas.length?linhas:[{'Obra':'Nada no período'}]),'Previsto x Realizado');
  if(T){
    const ms=new Set(D.mesesSel), GL={pct:'Previsto contratos (PCT)',ppc:'Previsto pedidos (PPC)',prv:'Previsto outras (PRV)',doc:'A pagar (documento)'};
    const tl=T.lista.filter(t=>ms.has(t.ym)&&(!obraSel||t.key===obraSel)&&(!selGrupo||t.g===selGrupo)).sort((p,q)=>p.venc<q.venc?-1:p.venc>q.venc?1:0)
      .map(t=>Object.assign({'Vencimento':brData(t.venc),'Mês':ymLabel(t.ym),'Credor':t.credor,'Documento':t.doc,'Tipo':t.tipo,'Conta como':GL[t.g],'Obra':t.label,'Vencido':t.vencido?'Sim':'Não','Valor (R$)':t.v,'Valor considerado (R$)':r2(t.aj)},complXL(t)));
    XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(tl.length?tl:[{'Credor':'Nada no período'}]),'Títulos');
    if(T.ajustes.length)XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(T.ajustes.map(a=>({'Contrato':a.contrato,'Fornecedor':a.fornecedor,'Obra':a.obra,'Limite':a.motivo,'PCT em aberto (R$)':r2(a.pct),'Pode medir (R$)':r2(a.limite),'Desconsiderado (R$)':r2(a.fora),'Títulos PCT':a.n}))),'Ajuste contratos');
  }
  XLSX.writeFile(wb,`previsto_realizado_${D.mesesSel[0]}_${D.mesesSel[D.mesesSel.length-1]}.xlsx`);
}

/* ============ CONTAS A PAGAR: a pagar × previsão financeira, por mês ============ */
// Mesmos títulos de titulos(): documentos (a pagar) e PCT/PPC/PRV (previsão).
// Títulos antes/depois do período ficam em linhas próprias, para o total
// bater com o relatório.
let cpgObra='', cpgMes='';
const CPG_COL={doc:'A pagar (documentos)',pct:'Previsão · contratos (PCT)',ppc:'Previsão · pedidos (PPC)',prv:'Previsão · outras (PRV)',prev:'Previsão financeira',tot:'Total',venc:'Vencido'};
function cpgPeriodo(){
  let de=$('cpgDe').value, ate=$('cpgAte').value;
  const hoje=ymOf(TODAY);
  if(!de)de=$('cpgDe').value=hoje;
  if(!ate)ate=$('cpgAte').value=ymAdd(hoje,11);
  if(ate<de){const t=de;de=ate;ate=t}
  const meses=[];for(let m=de;m<=ate&&meses.length<120;m=ymAdd(m,1))meses.push(m);
  return meses;
}
const cpgVal=t=>t.g==='doc'||!$('cpgAjuste').checked?t.v:t.aj;
const SEM_EMP='x:sem-empresa';
// empresas marcadas (várias); vazio = todas
const cpgEmps=new Set();let cpgEmpLista=[];
const empNome=k=>k===SEM_EMP?'(empresa não identificada)':k;
function cpgEmpUI(){
  const n=cpgEmps.size, b=$('cpgEmpBtn');
  b.textContent=!n?'Todas as empresas':n===1?empNome([...cpgEmps][0]):n+' empresas';
  b.title=n?[...cpgEmps].map(empNome).join('\n'):'Filtrar por uma ou mais empresas';
  b.classList.toggle('on',n>0);
  if(!$('cpgEmpBox').classList.contains('aberto'))return;
  const q=normTxt($('cpgEmpBusca').value), L=$('cpgEmpLista'), y=L.scrollTop;
  L.innerHTML=cpgEmpLista.filter(([k])=>!q||normTxt(empNome(k)).includes(q)).map(([k,c])=>
    `<label><input type="checkbox" value="${esc(k)}"${cpgEmps.has(k)?' checked':''}><span>${esc(empNome(k))}</span><small>${int(c)}</small></label>`).join('')||'<p class="ctr-mt">Nenhuma empresa.</p>';
  L.scrollTop=y;
}
// controles do relatório de títulos (complemento)
const CPG_CTRL={semCiencia:['Documentos sem ciência',t=>!!t.c&&t.g==='doc'&&!t.c.ciencia,'documentos em aberto ainda sem ciência no Sienge'],
  semAnexo:['Documentos sem anexo',t=>!!t.c&&t.g==='doc'&&!t.c.anexo,'documentos em aberto sem arquivo anexado'],
  inconsist:['Registro inconsistente',t=>!!t.c&&!t.c.consist,'títulos com consistência do registro = N'],
  parcial:['Pagamento parcial',t=>!!t.c&&t.c.vPago>0.005,'títulos que já tiveram parte paga']};
const cpgCtrlDe=k=>CPG_CTRL[k]?CPG_CTRL[k][1]:()=>true;
const cpgVazio=()=>({doc:0,pct:0,ppc:0,prv:0,venc:0,n:0});
function cpgAdd(a,t){const v=cpgVal(t);a[t.g]+=v;if(t.vencido)a.venc+=v;a.n++;return a}
const cpgPrev=a=>a.pct+a.ppc+a.prv, cpgTot=a=>a.doc+cpgPrev(a);
function cpgDados(){
  const T=titulos();if(!T)return null;
  const meses=cpgPeriodo(), ini=meses[0], fim=meses[meses.length-1], busca=normTxt($('cpgBusca').value);
  // filtro de obra
  const obras=new Map();T.lista.forEach(t=>{if(t.key!==SEM_OBRA&&!obras.has(t.key))obras.set(t.key,t.label)});
  const sel=$('cpgObra');
  sel.innerHTML='<option value="">Todas as obras</option><option value="'+SEM_OBRA+'">(obra não identificada)</option>'+[...obras].sort((a,b)=>String(a[1]).localeCompare(String(b[1]),'pt-BR',{numeric:true})).map(([k,l])=>`<option value="${esc(k)}">${esc(l)}</option>`).join('');
  if(cpgObra&&cpgObra!==SEM_OBRA&&!obras.has(cpgObra))cpgObra='';
  sel.value=cpgObra;
  if(cpgMes&&!meses.includes(cpgMes))cpgMes='';
  // filtros de classificação, tipo de documento e situação
  const classe=$('cpgClasse').value, sit=$('cpgSit').value, selT=$('cpgTipo');
  const naClasse=t=>!classe||(classe==='prev'?t.g!=='doc':t.g===classe);
  const tipos=new Map();T.lista.forEach(t=>{if(naClasse(t))tipos.set(t.tipo,(tipos.get(t.tipo)||0)+1)});
  const tipoSel=tipos.has(selT.value)?selT.value:'';
  selT.innerHTML='<option value="">Todos os tipos de documento</option>'+[...tipos].sort((a,b)=>b[1]-a[1]).map(([k,n])=>`<option value="${esc(k)}">${esc(cpgTipoNome(k))} (${int(n)})</option>`).join('');
  selT.value=tipoSel;
  // complemento (relatório de títulos): empresa, origem e controle
  document.body.classList.toggle('cpg-tem-comp',T.comp.tem);
  let orig='', ctrl='';
  if(T.comp.tem){
    const emps=new Map();T.lista.forEach(t=>{const k=t.emp||SEM_EMP;emps.set(k,(emps.get(k)||0)+1)});
    [...cpgEmps].forEach(k=>{if(!emps.has(k))cpgEmps.delete(k)});
    cpgEmpLista=[...emps].sort((a,b)=>a[0]===SEM_EMP?1:b[0]===SEM_EMP?-1:a[0].localeCompare(b[0],'pt-BR'));
    cpgEmpUI();orig=$('cpgOrig').value;ctrl=$('cpgCtrl').value;
  } else cpgEmps.clear();
  const naEmp=t=>!cpgEmps.size||cpgEmps.has(t.emp||SEM_EMP);
  const naOrig=t=>!orig||(orig==='sem'?!t.c:orig==='out'?!!t.c&&!ORIGENS[t.orig]:t.orig===orig);
  const naCtrl=t=>!ctrl||cpgCtrlDe(ctrl)(t);
  const base=T.lista.filter(t=>(!cpgObra||t.key===cpgObra)&&naClasse(t)&&(!tipoSel||t.tipo===tipoSel)&&(!sit||(sit==='venc')===t.vencido)&&naEmp(t)&&naOrig(t)&&naCtrl(t)&&(!busca||normTxt(t.credor+' '+t.doc+' '+t.emp+' '+t.comp+' '+(t.c?t.c.obs:'')).includes(busca)));
  const porMes=new Map(meses.map(m=>[m,cpgVazio()])), antes=cpgVazio(), depois=cpgVazio();
  base.forEach(t=>cpgAdd(t.ym<ini?antes:t.ym>fim?depois:porMes.get(t.ym),t));
  // escopo dos indicadores e da tabela por credor: o mês filtrado ou o período
  const noEscopo=t=>cpgMes?t.ym===cpgMes:t.ym>=ini&&t.ym<=fim;
  return {T,meses,ini,fim,base,porMes,antes,depois,noEscopo};
}
// títulos de uma célula: esc0 = {ym} | {antes} | {depois} | {tot} | {credor} | {emp} | {comp}
function cpgTitulos(D,col,esc0){
  const naLinha=esc0.ym?t=>t.ym===esc0.ym:esc0.antes?t=>t.ym<D.ini:esc0.depois?t=>t.ym>D.fim:esc0.credor!=null?t=>t.credor===esc0.credor&&D.noEscopo(t):esc0.emp!=null?t=>(t.emp||SEM_EMP)===esc0.emp&&D.noEscopo(t):esc0.comp!=null?t=>t.g==='ppc'&&cpgCompDe(t)===esc0.comp&&D.noEscopo(t):()=>true;
  const naCol=col==='doc'?t=>t.g==='doc':['pct','ppc','prv'].includes(col)?t=>t.g===col:col==='prev'?t=>t.g!=='doc':col==='venc'?t=>t.vencido:()=>true;
  return D.base.filter(t=>naLinha(t)&&naCol(t)&&cpgVal(t)>0.005);
}
// classificação de cada título: o tipo do documento (prefixo antes do ponto)
const CPG_TIPOS={NFE:'Nota fiscal eletrônica',NF:'Nota fiscal',NFS:'Nota fiscal de serviço',NFSE:'Nota fiscal de serviço',CTE:'Conhecimento de transporte',BOL:'Boleto',BOLETO:'Boleto',FAT:'Fatura',DUP:'Duplicata',REC:'Recibo',GUIA:'Guia',DARF:'DARF',GPS:'GPS',GRF:'FGTS',FGTS:'FGTS',ALU:'Aluguel',CONT:'Contrato',ADT:'Adiantamento',PCT:'Previsão de contrato',PPC:'Previsão de pedido',PRV:'Outras previsões',PICT:'Estimativa de impostos',OUTROS:'Sem tipo'};
const cpgTipoNome=k=>CPG_TIPOS[k]&&k!=='OUTROS'?k+' · '+CPG_TIPOS[k]:CPG_TIPOS[k]||k;
// comprador de um título PPC, pelo pedido carregado no painel
const SEM_PED='x:sem-pedido', SEM_COMP='x:sem-comprador';
const cpgCompDe=t=>!t.ped?SEM_PED:t.comp||SEM_COMP;
const cpgCompNome=k=>k===SEM_PED?'(pedido não encontrado no painel)':k===SEM_COMP?'(pedido sem comprador)':k;
const CPG_GRUPOS=[['doc','A pagar (documentos)'],['pct','Previsão · contratos (PCT)'],['ppc','Previsão · pedidos (PPC)'],['prv','Previsão · outras (PRV)']];
function cpgComposicao(D,col,esc0){
  const l=cpgTitulos(D,col,esc0);
  // classificações: grupo (a pagar/PCT/PPC/PRV) e, dentro dele, o tipo do documento
  const cls=[];
  CPG_GRUPOS.forEach(([g,nome])=>{
    const porTipo=new Map();l.filter(t=>t.g===g).forEach(t=>{let a=porTipo.get(t.tipo);if(!a){a=[];porTipo.set(t.tipo,a)}a.push(t)});
    [...porTipo].map(([tipo,x])=>({id:g+'§'+tipo,g,grupo:nome,tipo,x:x.sort((a,b)=>cpgVal(b)-cpgVal(a)),s:x.reduce((a,t)=>a+cpgVal(t),0)}))
      .sort((a,b)=>b.s-a.s).forEach(c=>cls.push(c));
  });
  const total=cls.reduce((a,c)=>a+c.s,0);
  const quando=esc0.ym?ymLabel(esc0.ym):esc0.antes?'antes de '+ymLabel(D.ini):esc0.depois?'depois de '+ymLabel(D.fim):esc0.credor!=null||esc0.emp!=null||esc0.comp!=null?(cpgMes?ymLabel(cpgMes):ymLabel(D.ini)+' a '+ymLabel(D.fim)):'todos os vencimentos';
  const titulo=(esc0.credor!=null?esc0.credor+' · ':esc0.emp!=null?(esc0.emp===SEM_EMP?'(empresa não identificada)':esc0.emp)+' · ':esc0.comp!=null?'Comprador: '+cpgCompNome(esc0.comp)+' · ':'')+(CPG_COL[col]||'Títulos'), onde=quando+' · '+(cpgObra?($('cpgObra').selectedOptions[0]||{}).textContent:'todas as obras');
  // classificações marcadas (várias ao mesmo tempo); vazio = todas
  const sel=new Set(), marcada=c=>sel.has(c.id)||sel.has(c.g), visiveis=()=>cls.filter(c=>!sel.size||marcada(c));
  // exporta a classificação escolhida (ou todas), sem o limite de linhas
  const exportar=()=>{
    const vis=visiveis(), tv=vis.reduce((a,c)=>a+c.s,0);
    exportarPainel(titulo+' '+onde,[
      {nome:'Por classificação',linhas:vis.map(c=>({'Classificação':c.grupo,'Tipo de documento':cpgTipoNome(c.tipo),'Títulos':c.x.length,'Valor (R$)':r2x(c.s),'%':tv>0?+(c.s/tv*100).toFixed(1):0}))},
      {nome:'Títulos',linhas:vis.flatMap(c=>c.x.map(t=>Object.assign({'Classificação':c.grupo,'Tipo de documento':cpgTipoNome(c.tipo),'Vencimento':brData(t.venc),'Credor':t.credor,'Documento':t.doc,'Obra':t.label,'Vencido':t.vencido?'Sim':'Não','Valor (R$)':t.v,'Valor considerado (R$)':r2x(cpgVal(t))},ctrXL(t),complXL(t))))}]);
  };
  abrirPainel(titulo,onde,total,l.length,[],{redesenhar:()=>desenhar(),exportar});
  const B=$('pxrDB'), topo=B.innerHTML;
  const desenhar=()=>{
    const vis=visiveis();
    const chips=cls.length>1?`<div class="cpg-chips"><button class="cpg-chip${sel.size?'':' on'}" data-f="">Todas</button>`+
      CPG_GRUPOS.filter(([g])=>cls.filter(c=>c.g===g).length>1).map(([g,nome])=>`<button class="cpg-chip${sel.has(g)?' on':''}" data-f="${g}">${esc(nome)}</button>`).join('')+
      cls.map(c=>`<button class="cpg-chip${marcada(c)?' on':''}" data-f="${esc(c.id)}">${esc(c.tipo)}</button>`).join('')+'</div>'+
      (sel.size?`<p class="pxr-fontes">Marcados: <b>${brl(vis.reduce((a,c)=>a+c.s,0))}</b> em ${int(vis.reduce((a,c)=>a+c.x.length,0))} títulos (${pct(vis.reduce((a,c)=>a+c.s,0),total)} do total) · clique de novo para desmarcar</p>`:'<p class="pxr-fontes">Marque um ou mais tipos para ver só os títulos deles</p>'):'';
    const resumo=cls.length>1?`<h4>Por classificação</h4>`+tabela('<th>Classificação</th><th>Tipo de documento</th><th class="num">Títulos</th><th class="num">Valor</th><th class="num">%</th>',
      cls.map(c=>`<tr class="cpg-cls${marcada(c)?' on':''}" data-f="${esc(c.id)}" title="Marcar ou desmarcar esta classificação"><td><input type="checkbox" tabindex="-1"${marcada(c)?' checked':''} style="pointer-events:none;margin:0 6px 0 0;vertical-align:middle">${esc(c.grupo)}</td><td>${esc(cpgTipoNome(c.tipo))}</td><td class="num">${int(c.x.length)}</td><td class="num">${brl(c.s)}</td><td class="num">${pct(c.s,total)}</td></tr>`)):'';
    let grupoAnt='';
    const secoes=vis.map(c=>{
      const cab=c.grupo!==grupoAnt?`<h4>${esc(c.grupo)} · ${brl(cls.filter(z=>z.g===c.g).reduce((a,z)=>a+z.s,0))}</h4>`:'';grupoAnt=c.grupo;
      return cab+`<h5>${esc(cpgTipoNome(c.tipo))} · ${brl(c.s)} (${int(c.x.length)})</h5>`+titulosHTML(c.x,cpgVal);
    });
    B.innerHTML=topo+chips+resumo+secoes.join('');
  };
  B.onclick=e=>{const el=e.target.closest('[data-f]');if(!el)return;const f=el.dataset.f;
    if(!f)sel.clear();
    else if(sel.has(f))sel.delete(f);
    else{
      // tipo dentro de um grupo marcado: desmarca o grupo e mantém os outros tipos dele
      const c=cls.find(z=>z.id===f);
      if(c&&sel.has(c.g)){sel.delete(c.g);cls.forEach(z=>{if(z.g===c.g&&z.id!==f)sel.add(z.id)})}
      else{sel.add(f);if(!c)cls.forEach(z=>{if(z.g===f)sel.delete(z.id)})}
    }
    desenhar()};
  desenhar();
}
function renderCpg(){
  if(!$('tab-cpg').classList.contains('active'))return;
  const D=cpgDados();
  const ajTxt=D&&D.T.ajustes.length?` · ajuste das PCT pelo saldo dos contratos: −${brl(D.T.ajustes.reduce((a,x)=>a+x.fora,0))}${$('cpgAjuste').checked?'':' (desligado)'}`:D&&!D.T.temCtr?' · sem contratos carregados, as PCT não foram ajustadas':'';
  const cm=D&&D.T.comp, compTxt=cm&&cm.tem?` · relatório de títulos de ${brData(cm.ref)}${cm.fonte==='local'?' (só neste navegador)':''}: ${int(cm.casados)} de ${int(D.T.lista.length)} parcelas casadas (${pct(cm.casados,D.T.lista.length)})${cm.prevN?` · ${int(cm.prevN)} marcadas como documento previsão contam como previsão (${brlC(cm.prevV)})`:''}`:D?' · importe o relatório de títulos (complemento) para ver empresa, origem e controles':'';
  $('cpgFontes').innerHTML=D?`Contas a pagar de ${brData(D.T.ref)}${CP.fonte==='local'?' (só neste navegador)':''} · ${int(D.T.lista.length)} títulos${ajTxt}${compTxt}`:cpCarregado?'<b>Importe o relatório de contas a pagar do Sienge</b> (títulos a pagar por data de vencimento, .csv)':'Carregando contas a pagar…';
  $('cpgSel').classList.toggle('on',!!cpgMes);
  $('cpgSelTxt').innerHTML=cpgMes?`Filtrado pelo gráfico: <b>${ymLabel(cpgMes)}</b>`:'';
  if(!D){$('cpgKpis').innerHTML='';$('cpgCtrlKpis').innerHTML='';$('cpgTEmp').innerHTML='';$('cpgTMes').innerHTML='';$('cpgTCred').innerHTML='';$('cpgTComp').innerHTML='';$('cpgCompSub').textContent='';destroyChart('cpg');return}
  const esc0=D.base.filter(D.noEscopo).reduce((a,t)=>cpgAdd(a,t),cpgVazio());
  const venc=D.base.filter(t=>t.vencido).reduce((a,t)=>cpgAdd(a,t),cpgVazio());
  const hoje=ymOf(TODAY), mesAtual=D.base.filter(t=>t.ym===hoje).reduce((a,t)=>cpgAdd(a,t),cpgVazio());
  const quando=cpgMes?'em '+ymLabel(cpgMes):'no período';
  $('cpgKpis').innerHTML=`
    <div class="kpi-card c-total"><p class="kpi-label">A pagar ${quando}</p><div class="kpi-value">${brlC(esc0.doc)}</div><div class="kpi-foot">documentos já lançados</div></div>
    <div class="kpi-card c-solic"><p class="kpi-label">Previsão financeira ${quando}</p><div class="kpi-value">${brlC(cpgPrev(esc0))}</div><div class="kpi-foot">PCT ${brlC(esc0.pct)} · PPC ${brlC(esc0.ppc)} · PRV ${brlC(esc0.prv)}</div></div>
    <div class="kpi-card c-ped"><p class="kpi-label">Total ${quando}</p><div class="kpi-value">${brlC(cpgTot(esc0))}</div><div class="kpi-foot">${pct(esc0.doc,cpgTot(esc0))} já em documento</div></div>
    <div class="kpi-card c-crit"><p class="kpi-label">Mês atual (${ymLabel(hoje)})</p><div class="kpi-value">${brlC(cpgTot(mesAtual))}</div><div class="kpi-foot">a pagar ${brlC(mesAtual.doc)} · previsão ${brlC(cpgPrev(mesAtual))}</div></div>
    <div class="kpi-card c-late ${venc.n?'ctr-kpi-hot':''}"><p class="kpi-label">Vencido em aberto</p><div class="kpi-value">${brlC(cpgTot(venc))}</div><div class="kpi-foot">documentos ${brlC(venc.doc)} · previsões ${brlC(cpgPrev(venc))}</div></div>`;
  // controles do relatório de títulos, sobre todos os vencimentos em aberto (clique para filtrar)
  const ctrlSel=$('cpgCtrl').value;
  $('cpgCtrlKpis').innerHTML=D.T.comp.tem?Object.entries(CPG_CTRL).map(([k,[nome,f,dica]])=>{const l=D.base.filter(f), s=l.reduce((a,t)=>a+cpgVal(t),0);
    return `<div class="kpi-card c-late${ctrlSel===k?' on':''}" data-ctrl="${k}" title="${esc(dica)} · clique para filtrar"><p class="kpi-label">${esc(nome)}</p><div class="kpi-value">${brlC(s)}</div><div class="kpi-foot">${int(l.length)} parcelas · todos os vencimentos</div></div>`}).join(''):'';
  $('cpgCtrlKpis').onclick=e=>{const c=e.target.closest('[data-ctrl]');if(!c)return;$('cpgCtrl').value=$('cpgCtrl').value===c.dataset.ctrl?'':c.dataset.ctrl;renderCpg()};

  prepararGraficos();
  destroyChart('cpg');
  const M=D.meses, cor=c=>ctx=>cpgMes&&M[ctx.dataIndex]!==cpgMes?esmaecer(c):c;
  const ds=(label,k,c)=>({label,data:M.map(m=>Math.round(D.porMes.get(m)[k])),backgroundColor:cor(c),stack:'t',borderRadius:3});
  charts.cpg=new Chart($('cpgChart'),{type:'bar',
    data:{labels:M.map(ymLabel),datasets:[ds('A pagar (documentos)','doc','#F5C433'),ds('Previsão: contratos (PCT)','pct','#4C8DFF'),ds('Previsão: pedidos (PPC)','ppc','#8FB8FF'),ds('Previsão: outras (PRV)','prv','#B9C7DD')]},
    options:{responsive:true,maintainAspectRatio:false,
      onClick:(e,els,ch)=>{const i=mesDoClique(e,ch);if(i<0)return;setTimeout(()=>{cpgMes=cpgMes===M[i]?'':M[i];renderCpg()},0)},
      onHover:(e,els,ch)=>{if(e.native&&e.native.target)e.native.target.style.cursor=mesDoClique(e,ch)>=0?'pointer':'default'},
      plugins:{legend:{position:'bottom'},tooltip:{callbacks:{label:c=>c.dataset.label+': '+brl(c.raw),footer:it=>'Total: '+brl(it.reduce((a,c)=>a+c.raw,0))}}},
      scales:{x:{stacked:true,grid:{display:false}},y:{stacked:true,beginAtZero:true,grid:{color:GRID_COLOR},ticks:{callback:v=>brlC(v)}}}}});

  // tabela por mês
  const v=(c,val,html,cls)=>`<td class="num${cls||''}${Math.abs(val)>0.5?' pxr-v" data-c="'+c+'" title="Ver os títulos':''}">${html}</td>`;
  const cols=(a,acum)=>v('doc',a.doc,brl(a.doc),' pxr-sep')+v('pct',a.pct,brl(a.pct),' pxr-sep')+v('ppc',a.ppc,brl(a.ppc))+v('prv',a.prv,brl(a.prv))+v('prev',cpgPrev(a),`<b>${brl(cpgPrev(a))}</b>`)+
    v('tot',cpgTot(a),`<b>${brl(cpgTot(a))}</b>`,' pxr-sep')+`<td class="num">${acum==null?'':brl(acum)}</td>`+v('venc',a.venc,a.venc>0.5?`<span class="pxr-neg">${brl(a.venc)}</span>`:'—');
  let acum=0;
  const linhas=[];
  if(D.antes.n)linhas.push(`<tr data-l="antes" title="Vencimento antes do período"><td>Antes de ${ymLabel(D.ini)}</td>${cols(D.antes,null)}</tr>`);
  D.meses.forEach(m=>{const a=D.porMes.get(m);acum+=cpgTot(a);
    linhas.push(`<tr data-ym="${m}" class="pxr-clk${m<hoje?' pxr-fut':''}${(cpgMes?m===cpgMes:m===hoje)?' pxr-sel':''}" title="Clique no mês para filtrar"><td class="mono">${ymLabel(m)}</td>${cols(a,acum)}</tr>`)});
  if(D.depois.n)linhas.push(`<tr data-l="depois" title="Vencimento depois do período"><td>Depois de ${ymLabel(D.fim)}</td>${cols(D.depois,null)}</tr>`);
  const tot=D.base.reduce((a,t)=>cpgAdd(a,t),cpgVazio());
  $('cpgTMes').innerHTML=`<thead><tr><th rowspan="2">Mês</th><th rowspan="2" class="num pxr-sep">A pagar</th><th colspan="4" class="pxr-g pxr-sep">Previsão financeira</th><th colspan="3" class="pxr-g pxr-sep">Total</th></tr>
    <tr><th class="num pxr-sep">PCT (contratos)</th><th class="num">PPC (pedidos)</th><th class="num">PRV (outras)</th><th class="num">Previsão</th><th class="num pxr-sep">Mês</th><th class="num">Acumulado</th><th class="num">Vencido</th></tr></thead><tbody>`+
    linhas.join('')+`<tr class="pxr-tot" data-l="tot"><td>Total</td>${cols(tot,null)}</tr></tbody>`;
  $('cpgTMes').onclick=e=>{const tr=e.target.closest('tbody tr');if(!tr)return;const td=e.target.closest('td[data-c]');
    const esc1=tr.dataset.ym?{ym:tr.dataset.ym}:tr.dataset.l==='antes'?{antes:1}:tr.dataset.l==='depois'?{depois:1}:{tot:1};
    if(td)cpgComposicao(D,td.dataset.c,esc1);else if(tr.dataset.ym){cpgMes=cpgMes===tr.dataset.ym?'':tr.dataset.ym;renderCpg()}};

  // por credor, no escopo
  const cred=new Map();D.base.filter(D.noEscopo).forEach(t=>{let a=cred.get(t.credor);if(!a){a=cpgVazio();cred.set(t.credor,a)}cpgAdd(a,t)});
  const cl=[...cred].filter(([,a])=>cpgTot(a)>0.5).sort((p,q)=>cpgTot(q[1])-cpgTot(p[1]));
  $('cpgCredSub').textContent=`${cpgMes?ymLabel(cpgMes):ymLabel(D.ini)+' a '+ymLabel(D.fim)} · ${int(cl.length)} credores · clique num valor para ver os títulos`;
  $('cpgTCred').innerHTML=`<thead><tr><th>Credor</th><th class="num pxr-sep">A pagar</th><th class="num pxr-sep">PCT</th><th class="num">PPC</th><th class="num">PRV</th><th class="num">Previsão</th><th class="num pxr-sep">Total</th><th class="num">Vencido</th><th class="num">Títulos</th></tr></thead><tbody>`+
    (cl.slice(0,100).map(([c,a])=>`<tr data-cr="${esc(c)}"><td>${txt(c)}</td>${v('doc',a.doc,brl(a.doc),' pxr-sep')}${v('pct',a.pct,brl(a.pct),' pxr-sep')}${v('ppc',a.ppc,brl(a.ppc))}${v('prv',a.prv,brl(a.prv))}${v('prev',cpgPrev(a),brl(cpgPrev(a)))}${v('tot',cpgTot(a),`<b>${brl(cpgTot(a))}</b>`,' pxr-sep')}${v('venc',a.venc,a.venc>0.5?`<span class="pxr-neg">${brl(a.venc)}</span>`:'—')}<td class="num">${int(a.n)}</td></tr>`).join('')||'<tr><td colspan="9" class="ctr-mt">Nada no período.</td></tr>')+
    (cl.length>100?`<tr><td colspan="9" class="ctr-mt">Mais ${int(cl.length-100)} credores na exportação para Excel.</td></tr>`:'')+'</tbody>';
  $('cpgTCred').onclick=e=>{const tr=e.target.closest('tbody tr[data-cr]');if(!tr)return;const td=e.target.closest('td[data-c]');cpgComposicao(D,td?td.dataset.c:'tot',{credor:tr.dataset.cr})};

  // PPC por comprador do pedido, no escopo
  const cp=cpgPorComprador(D), cpT=cp.reduce((a,x)=>a+x.s,0), cpVenc=cp.reduce((a,x)=>a+x.venc,0), cpN=cp.reduce((a,x)=>a+x.n,0);
  const semPed=cp.find(x=>x.k===SEM_PED);
  $('cpgCompSub').textContent=`${cpgMes?ymLabel(cpgMes):ymLabel(D.ini)+' a '+ymLabel(D.fim)} · comprador pelo pedido de compra (nº do PPC)`+
    (cp.length?` · ${int(cp.filter(x=>x.k!==SEM_PED&&x.k!==SEM_COMP).length)} compradores${semPed?` · ${int(semPed.peds)} PPC sem pedido no painel`:''}`:'')+' · clique num comprador para ver os títulos';
  $('cpgTComp').innerHTML=`<thead><tr><th>Comprador</th><th class="num">PPC</th><th class="num">Parcelas</th><th class="num pxr-sep">Previsão (PPC)</th><th class="num">%</th><th class="num">Vencido</th></tr></thead><tbody>`+
    (cp.map(x=>`<tr data-comp="${esc(x.k)}" class="pxr-clk" title="Ver os títulos deste comprador"><td>${x.k===SEM_PED||x.k===SEM_COMP?`<span class="pxr-est">${esc(cpgCompNome(x.k))}</span>`:txt(x.k)}</td><td class="num">${int(x.peds)}</td><td class="num">${int(x.n)}</td><td class="num pxr-sep">${brl(x.s)}</td><td class="num">${pct(x.s,cpT)}</td>${x.venc>0.5?`<td class="num pxr-v" data-c="venc" title="Ver só as parcelas vencidas"><span class="pxr-neg">${brl(x.venc)}</span></td>`:'<td class="num">—</td>'}</tr>`).join('')+
      (cp.length?`<tr class="pxr-tot"><td>Total</td><td class="num">${int(cp.reduce((a,x)=>a+x.peds,0))}</td><td class="num">${int(cpN)}</td><td class="num pxr-sep">${brl(cpT)}</td><td class="num">100%</td><td class="num">${cpVenc>0.5?brl(cpVenc):'—'}</td></tr>`
        :`<tr><td colspan="6" class="ctr-mt">${!(state.rows||[]).length?'Base do Sienge não carregada: sem ela não dá para saber o comprador dos pedidos.':'Nenhuma previsão de pedido (PPC) no filtro.'}</td></tr>`))+'</tbody>';
  // clique no vencido abre só as parcelas vencidas; no resto da linha, todas as do comprador
  $('cpgTComp').onclick=e=>{const tr=e.target.closest('tbody tr[data-comp]');if(!tr)return;const td=e.target.closest('td[data-c]');cpgComposicao(D,td?td.dataset.c:'ppc',{comp:tr.dataset.comp})};

  // por empresa (relatório de títulos), no escopo
  if(D.T.comp.tem){
    const em=new Map();D.base.filter(D.noEscopo).forEach(t=>{const k=t.emp||SEM_EMP;let a=em.get(k);if(!a){a=cpgVazio();em.set(k,a)}cpgAdd(a,t)});
    const el=[...em].filter(([,a])=>cpgTot(a)>0.5).sort((p,q)=>cpgTot(q[1])-cpgTot(p[1]));
    $('cpgEmpSub').textContent=`${cpgMes?ymLabel(cpgMes):ymLabel(D.ini)+' a '+ymLabel(D.fim)} · ${int(el.length)} empresas · clique num valor para ver os títulos`;
    $('cpgTEmp').innerHTML=`<thead><tr><th>Empresa</th><th class="num pxr-sep">A pagar</th><th class="num pxr-sep">PCT</th><th class="num">PPC</th><th class="num">PRV</th><th class="num">Previsão</th><th class="num pxr-sep">Total</th><th class="num">Vencido</th><th class="num">Títulos</th></tr></thead><tbody>`+
      (el.map(([k,a])=>`<tr data-emp="${esc(k)}"><td>${k===SEM_EMP?'<span class="pxr-est">(empresa não identificada)</span>':txt(k)}</td>${v('doc',a.doc,brl(a.doc),' pxr-sep')}${v('pct',a.pct,brl(a.pct),' pxr-sep')}${v('ppc',a.ppc,brl(a.ppc))}${v('prv',a.prv,brl(a.prv))}${v('prev',cpgPrev(a),brl(cpgPrev(a)))}${v('tot',cpgTot(a),`<b>${brl(cpgTot(a))}</b>`,' pxr-sep')}${v('venc',a.venc,a.venc>0.5?`<span class="pxr-neg">${brl(a.venc)}</span>`:'—')}<td class="num">${int(a.n)}</td></tr>`).join('')||'<tr><td colspan="9" class="ctr-mt">Nada no período.</td></tr>')+'</tbody>';
    $('cpgTEmp').onclick=e=>{const tr=e.target.closest('tbody tr[data-emp]');if(!tr)return;const td=e.target.closest('td[data-c]');cpgComposicao(D,td?td.dataset.c:'tot',{emp:tr.dataset.emp})};
  } else $('cpgTEmp').innerHTML='';
}
// PPC no escopo agrupadas pelo comprador do pedido (maior valor primeiro; sem comprador no fim)
function cpgPorComprador(D){
  const m=new Map();
  D.base.filter(t=>t.g==='ppc'&&D.noEscopo(t)&&cpgVal(t)>0.005).forEach(t=>{const k=cpgCompDe(t);let a=m.get(k);if(!a){a={k,s:0,venc:0,n:0,docs:new Set()};m.set(k,a)}
    const v=cpgVal(t);a.s+=v;if(t.vencido)a.venc+=v;a.n++;a.docs.add(chaveNum(numDoc(t.doc)))});
  const fim=k=>k===SEM_PED||k===SEM_COMP;
  return [...m.values()].map(a=>Object.assign(a,{peds:a.docs.size})).sort((p,q)=>fim(p.k)-fim(q.k)||q.s-p.s);
}
function exportarCpg(){
  if(typeof XLSX==='undefined'){comXLSX(exportarCpg);return}
  const D=cpgDados();if(!D){alert('Importe o relatório de contas a pagar primeiro.');return}
  const r2=x=>+(x||0).toFixed(2), wb=XLSX.utils.book_new();
  const valores=a=>({'A pagar (R$)':r2(a.doc),'PCT (R$)':r2(a.pct),'PPC (R$)':r2(a.ppc),'PRV (R$)':r2(a.prv),'Previsão (R$)':r2(cpgPrev(a)),'Total (R$)':r2(cpgTot(a)),'Vencido (R$)':r2(a.venc),'Títulos':a.n});
  const linha=(nome,a)=>Object.assign({'Mês':nome},valores(a));
  const meses=[];if(D.antes.n)meses.push(linha('Antes de '+ymLabel(D.ini),D.antes));
  D.meses.forEach(m=>meses.push(linha(ymLabel(m),D.porMes.get(m))));
  if(D.depois.n)meses.push(linha('Depois de '+ymLabel(D.fim),D.depois));
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(meses),'Por mês');
  const cred=new Map();D.base.filter(D.noEscopo).forEach(t=>{let a=cred.get(t.credor);if(!a){a=cpgVazio();cred.set(t.credor,a)}cpgAdd(a,t)});
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet([...cred].sort((p,q)=>cpgTot(q[1])-cpgTot(p[1])).map(([c,a])=>Object.assign({'Credor':c},valores(a)))),'Por credor');
  if(D.T.comp.tem){
    const em=new Map();D.base.filter(D.noEscopo).forEach(t=>{const k=t.emp||'(empresa não identificada)';let a=em.get(k);if(!a){a=cpgVazio();em.set(k,a)}cpgAdd(a,t)});
    XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet([...em].sort((p,q)=>cpgTot(q[1])-cpgTot(p[1])).map(([c,a])=>Object.assign({'Empresa':c},valores(a)))),'Por empresa');
  }
  const cp=cpgPorComprador(D);
  if(cp.length)XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(cp.map(x=>({'Comprador':cpgCompNome(x.k),'PPC':x.peds,'Parcelas':x.n,'Previsão PPC (R$)':r2(x.s),'Vencido (R$)':r2(x.venc)}))),'PPC por comprador');
  const GL={doc:'A pagar (documento)',pct:'Previsão contratos (PCT)',ppc:'Previsão pedidos (PPC)',prv:'Previsão outras (PRV)'};
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(D.base.slice().sort((p,q)=>p.venc<q.venc?-1:p.venc>q.venc?1:0).map(t=>Object.assign({'Vencimento':brData(t.venc),'Credor':t.credor,'Documento':t.doc,'Tipo':t.tipo,'Conta como':GL[t.g],'Obra':t.label,'Comprador (PPC)':t.g==='ppc'?cpgCompNome(cpgCompDe(t)):'','Vencido':t.vencido?'Sim':'Não','Valor (R$)':t.v,'Valor considerado (R$)':r2(cpgVal(t))},ctrXL(t),complXL(t)))),'Títulos');
  XLSX.writeFile(wb,`contas_a_pagar_${D.ini}_${D.fim}.xlsx`);
}
function showCpg(){
  if(!gestor())return;
  renderCpg();
  if(!cpCarregado)carregarContasPagar().catch(e=>{console.error('Contas a pagar:',e);cpCarregado=true}).then(renderCpg);
  // contratos: para ajustar as PCT pelo saldo
  if(window.CTR&&(!ctr||ctr.estado==='idle'||ctr.estado==='loading'))window.CTR.ensure().then(()=>{atualizarContratos();renderCpg()},()=>renderCpg());
}

function atualizarContratos(){
  ctr=window.CTR?window.CTR.pxr():null;
}
function show(){
  if(!gestor())return;
  atualizarContratos();
  render();
  if(!cpCarregado)carregarContasPagar().catch(e=>{console.error('Contas a pagar:',e);cpCarregado=true}).then(render);
  if(window.CTR&&(!ctr||ctr.estado==='idle'||ctr.estado==='loading')){
    carregando=true;render();
    window.CTR.ensure().then(()=>{carregando=false;atualizarContratos();render()},()=>{carregando=false;render()});
  }
}
function refresh(){if(!$('tab-pxr').classList.contains('active')&&!$('tab-cpg').classList.contains('active'))return;atualizarContratos();render();renderCpg()}

$('pxrDe').onchange=render;$('pxrAte').onchange=render;
$('pxrObra').onchange=e=>{obraSel=e.target.value;render()};
$('pxrExp').onclick=exportar;
$('pxrSelLimpar').onclick=()=>{selMes=selGrupo='';render()};
$('cpgDe').onchange=renderCpg;$('cpgAte').onchange=renderCpg;$('cpgAjuste').onchange=renderCpg;$('cpgBusca').oninput=renderCpg;
$('cpgObra').onchange=e=>{cpgObra=e.target.value;renderCpg()};
$('cpgClasse').onchange=renderCpg;
$('cpgEmpBtn').onclick=()=>{const bx=$('cpgEmpBox'), ab=!bx.classList.contains('aberto');bx.classList.toggle('aberto',ab);$('cpgEmpBtn').setAttribute('aria-expanded',ab);if(ab){$('cpgEmpBusca').value='';cpgEmpUI();$('cpgEmpBusca').focus()}};
$('cpgEmpBusca').oninput=cpgEmpUI;
$('cpgEmpLista').onchange=e=>{const c=e.target;if(c.type!=='checkbox')return;if(c.checked)cpgEmps.add(c.value);else cpgEmps.delete(c.value);renderCpg()};
$('cpgEmpTodas').onclick=()=>{$('cpgEmpLista').querySelectorAll('input[type=checkbox]').forEach(c=>cpgEmps.add(c.value));renderCpg()};
$('cpgEmpLimpar').onclick=()=>{cpgEmps.clear();renderCpg()};
document.addEventListener('click',e=>{const bx=$('cpgEmpBox');if(bx.classList.contains('aberto')&&!bx.contains(e.target)){bx.classList.remove('aberto');$('cpgEmpBtn').setAttribute('aria-expanded','false')}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('cpgEmpBox').classList.contains('aberto')){$('cpgEmpBox').classList.remove('aberto');$('cpgEmpBtn').focus()}});$('cpgOrig').onchange=renderCpg;$('cpgCtrl').onchange=renderCpg;
$('cpgArqTit').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)importarTitulosCompl(f)};$('cpgTipo').onchange=renderCpg;$('cpgSit').onchange=renderCpg;
$('cpgExp').onclick=exportarCpg;
$('cpgSelLimpar').onclick=()=>{cpgMes='';renderCpg()};
$('cpgArq').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)importarContasPagar(f)};
$('pxrDX').onclick=fecharComposicao;
$('pxrDLim').onchange=e=>limitePainel(e.target.value);
// largura do painel: arrastar a borda esquerda ou ampliar; lembrada no navegador
(()=>{
  const dr=$('pxrDrawer'), KEY='pxr.larguraPainel', MIN=420;
  const aplicar=(w,salvar)=>{
    if(w==null){dr.style.width='';}else{w=Math.max(MIN,Math.min(window.innerWidth,Math.round(w)));dr.style.width=w+'px'}
    const cheio=w!=null&&w>=window.innerWidth-2;
    $('pxrDLarg').textContent=cheio?'⤡':'⤢';$('pxrDLarg').title=cheio?'Voltar ao tamanho padrão':'Ampliar o painel para a tela toda';
    if(salvar)try{w==null?localStorage.removeItem(KEY):localStorage.setItem(KEY,String(w))}catch(e){}
  };
  try{const w=+localStorage.getItem(KEY);aplicar(w>0?w:null)}catch(e){aplicar(null)}
  $('pxrDLarg').onclick=()=>aplicar(dr.offsetWidth>=window.innerWidth-2?null:window.innerWidth,true);
  const h=$('pxrDRes');
  h.addEventListener('pointerdown',e=>{
    e.preventDefault();h.setPointerCapture(e.pointerId);dr.classList.add('pxr-arrastando');
    const mover=ev=>aplicar(window.innerWidth-ev.clientX,false);
    const soltar=()=>{h.removeEventListener('pointermove',mover);h.removeEventListener('pointerup',soltar);h.removeEventListener('pointercancel',soltar);
      dr.classList.remove('pxr-arrastando');aplicar(dr.offsetWidth,true)};
    h.addEventListener('pointermove',mover);h.addEventListener('pointerup',soltar);h.addEventListener('pointercancel',soltar);
  });
  h.addEventListener('dblclick',()=>aplicar(null,true));
})();
$('pxrDXls').onclick=()=>{if(painel.exportar)painel.exportar()};
$('pxrDrawer').addEventListener('click',e=>{const b=e.target.closest('[data-lim]');if(b)limitePainel(b.dataset.lim)});$('pxrScrim').onclick=fecharComposicao;
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('pxrDrawer').classList.contains('on'))fecharComposicao()});
$('pxrFinArq').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)importarContasPagar(f)};
// Financeiro: módulo financeiro (ver; importar = editar). Quem perde o acesso
// (saiu, trocou de usuário) e está numa das abas vai para a primeira aba liberada
const gestor=()=>(typeof window.moduloPode==='function'&&window.moduloPode('financeiro'));
const podeImportarFin=()=>(typeof window.moduloPode==='function'&&window.moduloPode('financeiro',true));
document.addEventListener('perfil-atualizado',()=>{
  if(gestor()||!['tab-pxr','tab-cpg'].some(id=>$(id).classList.contains('active')))return;
  fecharComposicao();
  const inicio=window.primeiraAbaLiberada&&window.primeiraAbaLiberada();if(inicio)inicio.click();
});
window.PXR={show,showCpg,refresh,recarregarFinanceiro:()=>{cpCarregado=false;CP=null;CT=null;if($('tab-pxr').classList.contains('active'))show();if($('tab-cpg').classList.contains('active'))showCpg()}};
})();
