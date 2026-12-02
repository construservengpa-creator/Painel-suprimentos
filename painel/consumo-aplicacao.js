/* ============================================================
   CONSUMO POR APLICAÇÃO — insumos apropriados e consumidos em cada
   equipamento/veículo, pelo relatório "Apropriações de Insumos" do
   Sienge (um .xlsx por obra). Hierarquia do relatório: Obra →
   Unidade construtiva → Célula construtiva → Etapa (tipo de
   equipamento) → Subetapa (a aplicação: "01.001.002 MN-05 MOTONIVELADORA…")
   → insumos (qtd. e valor orçado / apropriado / consumido).
   Cruzamento: cada lançamento com prefixo é ligado à solicitação (SC) da
   mesma obra e do mesmo insumo cuja observação cita o prefixo (relatório de
   solicitações do Sienge, importado aqui) e, pelo nº da SC, ao pedido de
   compra e às notas fiscais do relatório principal do painel (state.rows).
   Gravado em consumo_apropriacoes (supabase/consumo_aplicacao.sql), uma
   linha por obra, com os dados compactados; sem a tabela ou sem login,
   fica guardado só neste navegador (IndexedDB).
   ============================================================ */
(function(){
'use strict';
const $=id=>document.getElementById(id);
if(!$('tab-consumo'))return;

const brl=v=>(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const brl0=v=>(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
const int=n=>(n||0).toLocaleString('pt-BR');
const nf=v=>v==null||v===''?'':Number(v).toLocaleString('pt-BR',{maximumFractionDigits:3});
const up=s=>String(s==null?'':s).normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase();
const limpa=s=>String(s==null?'':s).replace(/\s+/g,' ').trim();
const logado=()=>document.body.classList.contains('is-logged')&&window.SB;
const r2=v=>Math.round(v*100)/100;
// valores do relatório: número, "1.234,56" ou negativo entre parênteses "( 1,05 )"
function num(v){
  if(v==null||v==='')return 0;
  if(typeof v==='number')return v;
  const s=String(v).trim(),neg=/^\(.*\)$/.test(s)||/^-/.test(s);
  const n=parseNumBR(s.replace(/[()\-]/g,''));
  return neg?-Math.abs(n):n;
}

/* ---------- compactação (gzip + base64) para a nuvem ---------- */
const b64=u8=>{let s='';for(let i=0;i<u8.length;i+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));return btoa(s)};
async function compactar(obj){
  if(typeof CompressionStream==='undefined')return null;
  const st=new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'));
  return b64(new Uint8Array(await new Response(st).arrayBuffer()));
}
async function descompactar(z){
  const u8=Uint8Array.from(atob(z),c=>c.charCodeAt(0));
  const st=new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(st).text());
}

/* ---------- prefixo no texto da observação (MN-05 ~ MN 05, MN05, MN-5; CB-4H12 ~ CB 4H12) ---------- */
const SEP='[\\s\\-._/]*';
function padraoPrefixo(p){
  const s=up(p).trim();
  let m=s.match(/^([A-Z]+(?:-[A-Z])?)-(\d+)$/);
  if(m)return '(?<![A-Z0-9])'+m[1].replace(/[^A-Z]/g,'').split('').join(SEP)+SEP+'0*'+Number(m[2])+'(?![0-9])';
  m=s.match(/^([A-Z]+)-(\d)([A-Z0-9]\d\d)$/);
  if(m)return '(?<![A-Z0-9])'+m[1]+SEP+m[2]+'[\\s\\-]*'+m[3]+'(?![0-9A-Z])';
  const t=s.match(/[A-Z0-9]+/g);
  return t?'(?<![A-Z0-9])'+t.join(SEP)+'(?![A-Z0-9])':null;
}
const isoBR=v=>{if(v==null||v==='')return '';if(typeof v==='number'&&XLSX.SSF){const d=XLSX.SSF.parse_date_code(v);return d?d.y+'-'+String(d.m).padStart(2,'0')+'-'+String(d.d).padStart(2,'0'):''}
  const d=parseDateBR(v);return d?d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'):''};

/* ---------- leitura do relatório ---------- */
const RE_PREFIXO=/^([A-Z]{1,4}(?:-[A-Z])?-[0-9][0-9A-Z]{1,3}(?:-\d)?)(?=\s|$)\s*(.*)$/;
function lerApropriacoes(buf,nome){
  const wb=XLSX.read(buf,{type:'array',dense:true});
  for(const sn of wb.SheetNames){
    const aoa=XLSX.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:''});
    if(!aoa.slice(0,15).some(r=>r.some(c=>/apropria..es de insumos/i.test(String(c)))))continue;
    const dim={u:[],c:[],e:[],s:[]},idx={u:new Map(),c:new Map(),e:new Map(),s:new Map()};
    const di=(k,v)=>{v=limpa(v);let i=idx[k].get(v);if(i==null){i=dim[k].length;dim[k].push(v);idx[k].set(v,i)}return i};
    let obra='',periodo='',cur={u:'',c:'',e:'',s:''},col=null,totalObra=null;
    const rows=[];
    for(const r of aoa){
      const a=limpa(r[0]);
      if(a==='Período'||a==='Periodo'){periodo=limpa(r[1]);continue}
      if(a==='Obra'){const o=limpa(r[1]);if(obra&&o!==obra)throw new Error('o arquivo tem mais de uma obra ('+obra+' e '+o+'); exporte uma obra por arquivo.');obra=o;continue}
      if(a==='Unidade Construtiva'){cur={u:limpa(r[1]),c:'',e:'',s:''};continue}
      if(a==='Célula Construtiva'){cur.c=limpa(r[1]);cur.e=cur.s='';continue}
      if(a==='Etapa'){cur.e=limpa(r[1]);cur.s='';continue}
      if(a==='Subetapa'){cur.s=limpa(r[1]);continue}
      if(a==='Insumo'){
        // 1º trio Orçado/Apropriado/Consumido = quantidades; 2º = valores
        const H=r.map(c=>normKey(c)),tri=[];
        H.forEach((h,i)=>{if(h==='ORCADO')tri.push(i)});
        col={un:H.indexOf('UN'),q:tri[0],v:tri[1]};
        continue;
      }
      if(a==='Total da Obra'){totalObra=col?num(r[col.v+1]):null;continue}
      const m=a.match(/^(\d+)\s*-\s*(.*)$/);
      if(!m||!col||!cur.s)continue;
      const resto=m[2],k=resto.indexOf(' / ');
      const desc=limpa(k>=0?resto.slice(0,k):resto),det=limpa(k>=0?resto.slice(k+3):'');
      rows.push([di('u',cur.u),di('c',cur.c),di('e',cur.e),di('s',cur.s),+m[1],desc,det,limpa(r[col.un]),
        num(r[col.q]),num(r[col.q+1]),num(r[col.q+2]),r2(num(r[col.v])),r2(num(r[col.v+1])),r2(num(r[col.v+2]))]);
    }
    if(!obra)throw new Error('não encontrei a obra no cabeçalho do relatório.');
    if(!rows.length)throw new Error('nenhum insumo encontrado no relatório.');
    const soma=rows.reduce((t,x)=>t+x[12],0);
    const cod=(obra.match(/^(\d+)/)||[])[1]||normKey(obra);
    return {obra:cod,obra_nome:obra,periodo,nome_arquivo:nome,total_linhas:rows.length,
      dados:{fields:['u','c','e','s','cod','ins','det','un','qO','qA','qC','vO','vA','vC'],dim,rows,totalObra,soma:r2(soma)}};
  }
  throw new Error('o arquivo não parece o relatório "Apropriações de Insumos" do Sienge.');
}

// Relatório de solicitações do Sienge (uma linha por item, com a observação da SC).
// Guarda só as SCs das obras já importadas, a partir de 6 meses antes do início do
// período das apropriações, cuja observação cita algum prefixo das apropriações.
const SC_KEY='_sc';
function lerSolicitacoes(buf,nome){
  const obras=new Set(OBRAS.keys()), apps=base().apps.filter(a=>!a.geral);
  if(!obras.size||!apps.length)throw new Error('importe primeiro as apropriações: é delas que vêm as obras e os prefixos procurados nas observações.');
  let ini='';
  OBRAS.forEach(o=>{const m=String(o.periodo||'').match(/(\d{2})\/(\d{2})\/(\d{4})/);if(m){const d=new Date(+m[3],+m[2]-1,+m[1]);if(!ini||d<ini)ini=d}});
  const desde=ini?(d=>{d.setMonth(d.getMonth()-6);return d.toISOString().slice(0,10)})(new Date(ini)):'';
  // uma expressão com um grupo por prefixo: uma passada no texto diz quais foram citados
  const pats=apps.map(a=>padraoPrefixo(a.p));
  const todos=new RegExp(pats.map(p=>'('+p+')').join('|'),'g');
  const wb=XLSX.read(buf,{type:'array',dense:true});
  for(const sn of wb.SheetNames){
    const aoa=XLSX.utils.sheet_to_json(wb.Sheets[sn],{header:1,raw:true,defval:''});
    const h=aoa.slice(0,40).findIndex(r=>r.some(c=>normKey(c).startsWith('OBSERVACAO'))&&r.some(c=>normKey(c)==='CODINSUMO'));
    if(h<0)continue;
    const H=aoa[h].map(normKey),col=k=>H.indexOf(k);
    const C={n:H.findIndex(k=>/^(N|NUMERO)?(DA)?SOLICITACAO$/.test(k)),obs:H.findIndex(k=>k.startsWith('OBSERVACAO')),cod:col('CODINSUMO'),ins:col('DESCRICAOINSUMO'),
      det:col('DESCRICAODETALHE'),obra:col('CODOBRA'),dt:H.findIndex(k=>k==='DATASOLICITACAO'||k==='DATADASOLICITACAO'),sol:col('SOLICITANTE'),sit:col('SITUACAO'),
      qa:col('QUANTATENDIDA'),un:col('SIMBOLOUNIDADEMEDIDA')};
    const faltam=['n','obs','cod','obra'].filter(k=>C[k]<0);
    if(faltam.length)throw new Error('faltam colunas no relatório de solicitações (Nº da solicitação, Observação, Cód. insumo, Cód. obra).');
    const scs=new Map(),itens=[];let lidas=0;const todasSc=new Set();
    for(let i=h+1;i<aoa.length;i++){
      const r=aoa[i],n=String(r[C.n]==null?'':r[C.n]).replace(/\D/g,'').replace(/^0+(?=\d)/,'');if(!n)continue;
      todasSc.add(n);
      const ob=String(r[C.obra]==null?'':r[C.obra]).trim();if(!obras.has(ob))continue;
      const dt=C.dt>=0?isoBR(r[C.dt]):'';if(desde&&dt&&dt<desde)continue;
      let s=scs.get(n);
      if(!s){
        const obs=String(r[C.obs]==null?'':r[C.obs]),t=up(obs),pre=new Set();let m;todos.lastIndex=0;
        while((m=todos.exec(t))){if(!m[0].length){todos.lastIndex++;continue}for(let g=1;g<m.length;g++)if(m[g]!==undefined){pre.add(apps[g-1].k);break}}
        s={n,dt,sol:C.sol>=0?limpa(r[C.sol]):'',obra:ob,obs:obs.replace(/\r/g,'').replace(/\n{3,}/g,'\n\n').trim().slice(0,1500),pre:[...pre]};
        scs.set(n,s);
      }
      if(!s.pre.length)continue;
      const sit=C.sit>=0?limpa(r[C.sit]):'';if(/cancel/i.test(sit))continue;
      itens.push([n,+r[C.cod]||0,C.ins>=0?limpa(r[C.ins]):'',C.det>=0?limpa(r[C.det]):'',num(r[C.qa]),C.un>=0?limpa(r[C.un]):'',sit]);
    }
    lidas=todasSc.size;
    const lista=[...scs.values()].filter(s=>s.pre.length);
    if(!lista.length)throw new Error('nenhuma solicitação das obras importadas cita os prefixos das apropriações.');
    return {obra:SC_KEY,obra_nome:'Solicitações (observações)',periodo:desde?'desde '+desde.split('-').reverse().join('/'):'',nome_arquivo:nome,total_linhas:itens.length,
      dados:{scs:lista.map(s=>[s.n,s.dt,s.sol,s.obra,s.obs,s.pre]),itens,lidas,desde}};
  }
  throw new Error('o arquivo não parece o relatório de solicitações do Sienge (faltam as colunas "Observação da solicitação" e "Cód. insumo").');
}

/* ---------- guarda: nuvem (consumo_apropriacoes) + cópia no navegador ---------- */
const IDB='PainelConsumoApropriacoes';
function idb(){return new Promise((res,rej)=>{if(!('indexedDB' in window))return rej(new Error('sem IndexedDB'));const q=indexedDB.open(IDB,1);q.onupgradeneeded=e=>{const db=e.target.result;if(!db.objectStoreNames.contains('obras'))db.createObjectStore('obras')};q.onsuccess=e=>res(e.target.result);q.onerror=()=>rej(q.error)})}
async function idbTodas(){try{const db=await idb();return await new Promise(r=>{const out=[];const q=db.transaction('obras','readonly').objectStore('obras').openCursor();q.onsuccess=e=>{const c=e.target.result;if(c){out.push(c.value);c.continue()}else r(out)};q.onerror=()=>r(out)})}catch(e){return []}}
async function idbGravar(x){try{const db=await idb();await new Promise((r,j)=>{const tx=db.transaction('obras','readwrite');tx.objectStore('obras').put(x,x.obra);tx.oncomplete=r;tx.onerror=()=>j(tx.error)});return true}catch(e){return false}}
async function idbApagar(k){try{const db=await idb();db.transaction('obras','readwrite').objectStore('obras').delete(k)}catch(e){}}
// apaga a base antiga (observações das solicitações), que não é mais usada
try{indexedDB.deleteDatabase('PainelConsumoAplicacao')}catch(e){}

const OBRAS=new Map();   // obra -> {obra,obra_nome,periodo,nome_arquivo,total_linhas,dados,importado_em,fonte}
let SCX=null;           // relatório de solicitações (chave SC_KEY), mesmo formato
let carregado=false,carregando=null,versao=0,geracao=0;
let subiu=[];
async function carregar(){
  const g=geracao;subiu=[];
  if(!temAcesso()){OBRAS.clear();SCX=null;carregado=false;return}
  const loc=new Map((await idbTodas()).map(x=>[x.obra,x]));
  if(logado()){
    const r=await window.SB.from('consumo_apropriacoes').select('obra,obra_nome,periodo,nome_arquivo,total_linhas,importado_em');
    if(!r.error){
      const nuvem=new Map((r.data||[]).map(x=>[x.obra,x]));
      for(const [k,m] of nuvem){
        const x=loc.get(k);
        if(x&&x.fonte==='nuvem'&&x.importado_em===m.importado_em)continue;
        if(x&&x.fonte==='local'&&x.importado_em>m.importado_em)continue;
        const d=await window.SB.from('consumo_apropriacoes').select('dados').eq('obra',k).maybeSingle();
        if(d.error||!d.data)continue;
        try{
          const dados=d.data.dados&&d.data.dados.z?await descompactar(d.data.dados.z):d.data.dados;
          const y=Object.assign({},m,{dados,fonte:'nuvem'});loc.set(k,y);idbGravar(y);
        }catch(e){console.error(e)}
      }
      for(const [k,x] of loc)if(x.fonte==='nuvem'&&!nuvem.has(k)){loc.delete(k);idbApagar(k)}   // removida na nuvem
      // importada sem login ou antes de a tabela existir: grava para todos agora (sem permissão, continua local)
      for(const [k,x] of loc)if(x.fonte==='local'&&(!nuvem.has(k)||x.importado_em>nuvem.get(k).importado_em)){
        if(g!==geracao)return;
        const aviso=await gravar(x);if(!aviso)subiu.push(x.obra_nome);
      }
    }
  }
  if(g!==geracao)return;
  OBRAS.clear();SCX=null;loc.forEach((x,k)=>{if(k===SC_KEY)SCX=x;else OBRAS.set(k,x)});
  carregado=true;versao++;
  if(subiu.length)setTimeout(()=>msg('Gravado para todos: '+subiu.map(esc).join(', ')+' (estava só neste navegador).',true),0);
}
async function gravar(x){
  let aviso='',fonte='local';
  if(logado()){
    const z=await compactar(x.dados).catch(()=>null);
    const {data,error}=await window.SB.from('consumo_apropriacoes').upsert({obra:x.obra,obra_nome:x.obra_nome,periodo:x.periodo,nome_arquivo:x.nome_arquivo,total_linhas:x.total_linhas,dados:z?{z}:x.dados},{onConflict:'obra'}).select('importado_em').maybeSingle();
    if(error)aviso=' Não foi possível gravar para todos ('+esc(error.message)+'); ficou guardado só neste navegador.';
    else{fonte='nuvem';if(data&&data.importado_em)x.importado_em=data.importado_em}
  }else aviso=' Sem login, ficou guardado só neste navegador.';
  if(!x.importado_em)x.importado_em=new Date().toISOString();
  x.fonte=fonte;
  if(!(await idbGravar(x))&&fonte!=='nuvem')aviso+=' O navegador não deixou guardar: vale só até recarregar a página.';
  return aviso;
}
function msg(html,ok){const m=$('cpaMsg');m.innerHTML=html;m.className='ctr-msg on'+(ok===true?' ok':ok===false?' err':'')}

async function importar(files){
  if(!podeImportar()){msg(temAcesso()?'Seu acesso a Frotas é só de consulta.':'Sem acesso a Frotas.',false);return}
  msg('Lendo '+files.length+' arquivo(s)…');
  try{await garantirXLSX()}catch(e){msg(esc(e.message),false);return}
  const ok=[],erros=[];let avisos='';
  for(const f of files){
    try{
      const x=lerApropriacoes(await f.arrayBuffer(),f.name);
      const a=await gravar(x);if(a&&!avisos.includes(a))avisos+=a;
      OBRAS.set(x.obra,x);versao++;
      const t=x.dados.totalObra,dif=t==null?0:Math.abs(t-x.dados.soma);
      ok.push(`<b>${esc(x.obra_nome)}</b> (${esc(x.periodo)}): ${int(x.total_linhas)} lançamentos, ${brl(x.dados.soma)} apropriado${dif>1?` <span style="color:var(--amber)">— atenção: o total da obra no relatório é ${brl(t)}</span>`:''}`);
    }catch(e){console.error(e);erros.push(`${esc(f.name)}: ${esc(e.message||String(e))}`)}
  }
  msg((ok.length?'Importado: '+ok.join('<br>'):'')+(erros.length?(ok.length?'<br>':'')+'Não foi possível importar '+erros.join('<br>'):'')+(avisos?'<br>'+avisos.trim():''),erros.length||avisos?(ok.length?null:false):true);
  st.sel=null;render();
}
async function importarSolicitacoes(f){
  if(!podeImportar()){msg(temAcesso()?'Seu acesso a Frotas é só de consulta.':'Sem acesso a Frotas.',false);return}
  msg('Lendo '+esc(f.name)+'… (arquivos grandes levam alguns segundos)');
  try{
    await garantirXLSX();
    if(!carregado)await (carregando||carregar());
    const x=lerSolicitacoes(await f.arrayBuffer(),f.name);
    const aviso=await gravar(x);
    SCX=x;versao++;
    const c=cobertura();
    msg(`Importado <b>${esc(f.name)}</b>: ${int(x.dados.lidas)} solicitações lidas, <b>${int(x.dados.scs.length)}</b> das obras importadas citam prefixos (${int(x.total_linhas)} itens). ${c?`Ligado a solicitação: <b>${c.pSc}%</b> do valor apropriado com prefixo; com pedido de compra no painel: <b>${c.pPed}%</b>${c.temPainel?` (${int(c.noPainel)} de ${int(c.scs)} SCs ligadas estão no relatório do Sienge do painel)`:' — o relatório do Sienge ainda não está carregado no painel'}.`:''}${aviso?'<br>'+aviso.trim():''}`,!aviso);
    render();
  }catch(e){console.error(e);msg('Não foi possível importar as solicitações: '+esc(e.message||String(e)),false)}
}
async function remover(k){
  const x=k===SC_KEY?SCX:OBRAS.get(k);if(!x)return;
  if(!confirm('Remover a base '+(k===SC_KEY?'das solicitações':'da obra '+x.obra_nome)+'?'+(x.fonte==='nuvem'?' Ela deixa de aparecer para todos.':'')))return;
  let aviso='';
  if(x.fonte==='nuvem'&&logado()){const {error}=await window.SB.from('consumo_apropriacoes').delete().eq('obra',k);if(error)aviso=' Não foi possível apagar na nuvem ('+esc(error.message)+').'}
  await idbApagar(k);if(k===SC_KEY)SCX=null;else OBRAS.delete(k);versao++;
  msg('Base '+(k===SC_KEY?'das solicitações':'da obra '+esc(x.obra_nome))+' removida.'+aviso,!aviso);render();
}

/* ---------- aplicações ---------- */
// "01.001.002 MN-05 MOTONIVELADORA CATERPILLAR 140K SERIE: JPA00454 ANO: 2010"
function lerSubetapa(s){
  const t=limpa(s).replace(/^[\d.]+\s+/,'');
  const m=up(t).match(RE_PREFIXO);
  if(!m)return {chave:'G:'+normKey(t),p:'',d:t,extra:'',geral:true};
  const resto=t.slice(t.length-m[2].length);
  const k=resto.search(/\b(SERIE|SÉRIE|CHASSI|RENAVAM)\s*:/i);
  return {chave:'P:'+normKey(m[1]),p:m[1],d:limpa(k>0?resto.slice(0,k):resto),extra:limpa(k>0?resto.slice(k):''),geral:false};
}
// "01.001 EQUIPAMENTOS PESADOS - MOTONIVELADORA:" -> tipo e grupo
// tipo de despesa pelo insumo (descrição + detalhe): Licenciamento, Seguro, Plano de
// manutenção, Serviços, Peças (inclui lubrificantes, pneus e filtros) e Outros (aquisição
// de veículo ou máquina, combustível)
const TDESP=[['lic','Licenciamento','var(--td-lic)'],['seg','Seguro','var(--td-seg)'],['plano','Plano de manutenção','var(--td-plano)'],['pecas','Peças','var(--td-pecas)'],['serv','Serviços','var(--td-serv)'],['outros','Outros','var(--td-outros)']];
const TD_NOME=Object.fromEntries(TDESP.map(([k,n])=>[k,n])),TD_COR=Object.fromEntries(TDESP.map(([k,,c])=>[k,c]));
const RE_LIC=/EMPLACAMENTO|LICENCIAMENTO|IPVA|DPVAT|DETRAN|VISTORIA|\bAET\b|AUTORIZACAO ESPECIAL DE TRANSITO|CRLV|TRANSFERENCIA DE PROPRIEDADE/;
const RE_PLANO=/PLANO\s*(DE\s*)?MANUTEN/;
const RE_SERV=/^PRESTA|SERVIC|SERVCO|MAO DE OBRA|FRETE|LOCACAO|MONITORAMENTO|RECONDICIONAMENTO/;
const RE_AQ=/^(CAMINHAO|MICRO\s*-?\s*ONIBUS|ONIBUS|AUTOMOVEL|MOTOCICLETA|CARRETA|SEMI-?REBOQUE|REBOQUE|CAMIONETE|PICK-?UP|ESCAVADEIRA|MOTONIVELADORA|RETROESCAVADEIRA|ROLO COMPACTADOR|TRATOR|PA CARREGADEIRA|VIBROACABADORA|USINA)\b(?!.*(VEICULOS|MAQUINAS|PECA))/;
function tipoDespesa(ins,det){
  const d=up(ins).trim(),t=d+' / '+up(det);
  if(RE_LIC.test(t))return ['lic',''];
  if(RE_PLANO.test(t))return ['plano',''];
  if(/SEGURO|APOLICE/.test(d))return ['seg',''];
  if(RE_AQ.test(d))return ['outros','aquisição'];
  if(/^(OLEO DIESEL|GASOLINA|ETANOL)/.test(d))return ['outros','combustível'];
  if(RE_SERV.test(d))return ['serv',''];
  return ['pecas',''];
}
const tdTag=(k,sub)=>`<span class="cpa-td" style="--c:${TD_COR[k]}">${esc(TD_NOME[k])}${sub?' · '+esc(sub):''}</span>`;
function lerEtapa(e){const t=limpa(e).replace(/^[\d.]+\s+/,'').replace(/:\s*$/,'');
  // etapa com o nome do próprio veículo ("OU-0A96 ONIBUS URBANO … CHASSI …"): sem grupo
  if(RE_PREFIXO.test(up(t)))return {tipo:'(sem grupo) '+t.replace(/\s+(CHASSI|SERIE|SÉRIE|RENAVAM)\s*:.*$/i,''),grupo:'(sem grupo)'};
  const i=t.indexOf(' - ');return {tipo:t||'(sem etapa)',grupo:i>0?t.slice(0,i):t||'(sem etapa)'}}

let baseCache={v:-1,rows:null,val:null};
function base(){
  const rowsPainel=(typeof state!=='undefined'&&state.rows)||[];
  if(baseCache.v===versao&&baseCache.rows===rowsPainel)return baseCache.val;
  const apps=new Map(),lancs=[];
  [...OBRAS.values()].sort((a,b)=>String(a.obra).localeCompare(String(b.obra),'pt-BR',{numeric:true})).forEach(o=>{
    const d=o.dados,D=d.dim;
    const subs=D.s.map(lerSubetapa),etps=D.e.map(lerEtapa);
    d.rows.forEach(r=>{
      const sub=subs[r[3]],etp=etps[r[2]];
      let a=apps.get(sub.chave);
      if(!a){a={k:sub.chave,p:sub.p,d:sub.d,extra:sub.extra,geral:sub.geral,tipos:new Set(),grupos:new Set(),lancs:[]};apps.set(sub.chave,a)}
      if(!a.extra&&sub.extra)a.extra=sub.extra;
      a.tipos.add(etp.tipo);a.grupos.add(etp.grupo);
      const l={a,obra:o.obra,obraNome:o.obra_nome,uni:D.u[r[0]],cel:D.c[r[1]],tipo:etp.tipo,grupo:etp.grupo,sub:D.s[r[3]],
        cod:r[4],ins:r[5],det:r[6],un:r[7],qO:r[8],qA:r[9],qC:r[10],vO:r[11],vA:r[12],vC:r[13]};
      const td=tipoDespesa(l.ins,l.det);l.td=td[0];l.tdSub=td[1];
      l._txt=up(l.cod+' '+l.ins+' '+l.det+' '+TD_NOME[l.td]+' '+l.tdSub);
      a.lancs.push(l);lancs.push(l);
    });
  });
  apps.forEach(a=>{a.tipo=[...a.tipos][0]||'';a.grupo=[...a.grupos][0]||'';a._txt=up([a.p,a.d,a.extra,...a.tipos].join(' '));a._flat=up(a.p).replace(/[^A-Z0-9]/g,'')});
  apps.forEach(a=>{a.aApropriar=[];a.agrupados=[]});
  const val={apps:[...apps.values()],lancs,cruzado:false};
  if(SCX&&SCX.dados)cruzar(val,apps,rowsPainel);
  baseCache={v:versao,rows:rowsPainel,val};
  return val;
}
// pedido/NF do item da SC no relatório principal do painel
// (no relatório principal o insumo vem como "12638 - FILTRO AR MOTOR": compara pelo código)
function itemPainel(rs,cod,ins,det){
  if(!rs||!rs.length)return null;
  const kc=String(cod||''),ki=normKey(ins),kd=normKey(det);let best=null,bn=-1;
  rs.forEach(r=>{const pi=partesInsumo(r.descricaoInsumo),rd=normKey(r.detalhe);
    const mesmo=(kc&&pi.codigo===kc)||(!pi.codigo&&normKey(pi.resto)===ki);
    const n=(mesmo?2:0)+(rd&&kd&&(rd===kd||rd.startsWith(kd)||kd.startsWith(rd))?1:0)+(r.temPedido?0.5:0);
    if(n>bn){bn=n;best=r}});
  if(bn<2&&rs.length>1)return null;
  const r=best;
  const nfs=(Array.isArray(r.nfsAgrupadas)&&r.nfsAgrupadas.length?r.nfsAgrupadas:[{n:r.numNotaFiscal,d:r.dataNotaFiscal}]).map(n=>({n:normLabel(n.n),d:n.d?fmtDate(parseDateBR(n.d)):''})).filter(n=>n.n);
  return {ped:r.temPedido?r.numPedido:'',forn:normLabel(r.fornecedor),sit:normLabel(r.situacaoPedido),qe:r.qtdEntregueNum||0,
    ent:!r.temPedido?'sem pedido':r.pedidoCancelado?'cancelado':r.pedidoPendente?'entrega pendente':'entregue',nfs};
}
function cruzar(val,apps,rowsPainel){
  const X=SCX.dados,scs=new Map(),porIns=new Map();
  X.scs.forEach(([n,dt,sol,obra,obs,pre])=>scs.set(String(n),{n:String(n),dt,sol,obra:String(obra),obs,pre:new Set(pre)}));
  const itens=[];
  X.itens.forEach(([n,cod,ins,det,qa,un,sit])=>{const s=scs.get(String(n));if(!s)return;
    const it={s,cod,ins,det,kd:normKey(det),qa,un,sit,usado:false};itens.push(it);
    const k=s.obra+'§'+cod;let l=porIns.get(k);if(!l){l=[];porIns.set(k,l)}l.push(it)});
  const porSc=new Map();
  rowsPainel.forEach(r=>{const k=String(normKey(r.numSolicitacao)).replace(/^0+(?=\d)/,'');if(!k)return;let l=porSc.get(k);if(!l){l=[];porSc.set(k,l)}l.push(r)});
  // quantidade apropriada por aplicação + obra + insumo: a apropriação costuma somar
  // vários itens de SC numa linha só
  const grupos=new Map(),gk=(k,obra,cod)=>k+'§'+obra+'§'+cod;
  val.lancs.forEach(l=>{if(l.a.geral)return;const k=gk(l.a.k,l.obra,l.cod);let g=grupos.get(k);if(!g){g={q:0,v:0,vc:0,usado:0,lancs:[],un:l.un};grupos.set(k,g)}g.q+=l.qA;g.v+=l.vA;g.vc+=l.vC;g.lancs.push(l)});
  val.lancs.forEach(l=>{
    if(l.a.geral)return;
    const cand=(porIns.get(l.obra+'§'+l.cod)||[]).filter(it=>it.s.pre.has(l.a.k));
    if(!cand.length)return;
    const fd=normKey(l.det);
    const nota=it=>((it.kd&&(fd.startsWith(it.kd)||it.kd.startsWith(fd)))||it.kd===fd?4:0)+(Math.abs((it.qa||0)-l.qA)<1e-6?2:0);
    let best=null,bn=-1;
    cand.forEach(it=>{const n=nota(it)-(it.usado?1:0);if(!best||n>bn||(n===bn&&it.s.dt>best.s.dt)){best=it;bn=n}});
    if(!best.usado){const g=grupos.get(gk(l.a.k,l.obra,l.cod));if(g)g.usado+=best.qa||0}
    best.usado=true;
    const nScs=new Set(cand.map(it=>it.s.n)).size;
    l.sc=best.s;l.scItem=best;l.scProv=nScs>1&&bn<4;l.scDetOk=bn>=4;l.nCand=nScs;
    l.ped=itemPainel(porSc.get(best.s.n),best.cod||l.cod,best.ins||l.ins,best.det);
    if(porSc.has(best.s.n))l.scNoPainel=true;
  });
  // itens das SCs que citam o prefixo e ainda não foram encontrados nas apropriações
  // (só SCs a partir do início do período: as anteriores podem ter sido apropriadas antes dele)
  let ini='';OBRAS.forEach(o=>{const m=String(o.periodo||'').match(/(\d{2})\/(\d{2})\/(\d{4})/);if(m){const d=m[3]+'-'+m[2]+'-'+m[1];if(!ini||d<ini)ini=d}});
  val.iniPeriodo=ini;
  // item sem lançamento próprio: se a quantidade apropriada do mesmo insumo na aplicação
  // ainda cobre a quantidade atendida dele, já foi apropriado (lançamento agrupado)
  itens.filter(it=>!it.usado&&!(ini&&it.s.dt&&it.s.dt<ini)).sort((x,y)=>(x.s.dt||'').localeCompare(y.s.dt||'')).forEach(it=>{
    const p=itemPainel(porSc.get(it.s.n),it.cod,it.ins,it.det);
    it.s.pre.forEach(k=>{const a=apps.get(k);if(!a)return;
      const g=grupos.get(gk(k,it.s.obra,it.cod));
      if(g&&it.qa>0&&it.qa<=g.q-g.usado+1e-6){g.usado+=it.qa;a.agrupados.push({it,p,g,compartilhada:it.s.pre.size>1});return}
      a.aApropriar.push({it,p,compartilhada:it.s.pre.size>1})})});
  val.cruzado=true;val.temPainel=rowsPainel.length>0;
}
// percentuais do valor apropriado (com prefixo) ligados a SC e a pedido
function cobertura(){
  const B=base();if(!B.cruzado)return null;
  let v=0,vs=0,vp=0;const scs=new Set(),noPainel=new Set();
  B.lancs.forEach(l=>{if(l.a.geral)return;v+=l.vA;if(l.sc){vs+=l.vA;scs.add(l.sc.n);if(l.scNoPainel)noPainel.add(l.sc.n);if(l.ped&&l.ped.ped)vp+=l.vA}});
  return {pSc:v?Math.round(vs/v*100):0,pPed:v?Math.round(vp/v*100):0,scs:scs.size,noPainel:noPainel.size,temPainel:B.temPainel};
}

/* ---------- filtros e agregação ---------- */
// obra, uni, grupo, tp e td são listas (vazia = todos); per = período pela data da SC ou da NF
const st={q:'',obra:[],uni:[],grupo:[],tp:[],td:[],per:{ref:'sc',de:'',ate:''},naoEnt:false,met:'a',sort:'v',gerais:false,sel:null,tab:'sc',limite:60,limiteSel:null};
try{const s=JSON.parse(localStorage.getItem('cpa-ui2')||'{}');if(s.sort)st.sort=s.sort;if(s.met)st.met=s.met;if(s.gerais!=null)st.gerais=s.gerais}catch(e){}
const salvarUi=()=>{try{localStorage.setItem('cpa-ui2',JSON.stringify({sort:st.sort,met:st.met,gerais:st.gerais}))}catch(e){}};
const V=l=>st.met==='c'?l.vC:l.vA;
const MULTI=['obra','uni','grupo','tp','td'];
const lista=v=>Array.isArray(v)?v.filter(x=>x!==''&&x!=null):v?[v]:[];
const tem=(arr,v)=>!arr.length||arr.includes(v);
const perAtivo=()=>!!(st.per&&(st.per.de||st.per.ate)&&base().cruzado);
const naData=iso=>{const P=st.per;return !!iso&&(!P.de||iso>=P.de)&&(!P.ate||iso<=P.ate)};
const noFiltro=l=>tem(st.obra,l.obra)&&tem(st.uni,l.uni)&&tem(st.grupo,l.grupo)&&tem(st.tp,l.tipo)&&tem(st.td,l.td);
// período: o lançamento entra pela SC ligada (ou pela NF do pedido); itens de SC pela data da SC ou da NF
const noPerL=l=>!perAtivo()||naData(st.per.ref==='nf'?dataNf(l.ped):l.sc?l.sc.dt:'');
const noPerI=x=>!perAtivo()||naData(st.per.ref==='nf'?dataNf(x.p):x.it.s.dt);
function agg(a){
  const q=up(st.q.trim()),qf=q.replace(/[^A-Z0-9]/g,'');
  const appHit=!q||a._txt.includes(q)||(qf.length>=2&&a._flat&&a._flat.includes(qf));
  let L=a.lancs.filter(l=>noFiltro(l)&&noPerL(l));
  if(!appHit)L=L.filter(l=>l._txt.includes(q));
  let vA=0,vC=0,vO=0,vSc=0,vPed=0;const unis=new Set(),ins=new Set();
  L.forEach(l=>{vA+=l.vA;vC+=l.vC;vO+=l.vO;unis.add(l.obra+'§'+l.uni);ins.add(l.cod);if(l.sc){vSc+=l.vA;if(l.ped&&l.ped.ped)vPed+=l.vA}});
  const pt={};TDESP.forEach(([k])=>pt[k]={vA:0,vC:0,n:0});
  L.forEach(l=>{const o=pt[l.td];o.vA+=l.vA;o.vC+=l.vC;o.n++});
  const apr=st.uni.length?[]:(a.aApropriar||[]).filter(x=>tem(st.td,tipoDespesa(x.it.ins,x.it.det)[0])&&tem(st.obra,x.it.s.obra)&&noPerI(x)&&(appHit||up(x.it.s.n+' '+x.it.cod+' '+x.it.ins+' '+x.it.det).includes(q)));
  // solicitações da aplicação: as ligadas a lançamentos + as que têm itens a apropriar
  const scs=new Map(),semSc=[];
  const grp=s=>{let g=scs.get(s.n);if(!g){g={s,itens:new Map()};scs.set(s.n,g)}return g};
  L.forEach(l=>{if(!l.sc){semSc.push(l);return}const g=grp(l.sc);let e=g.itens.get(l.scItem);if(!e){e={it:l.scItem,p:l.ped,lancs:[]};g.itens.set(l.scItem,e)}e.lancs.push(l)});
  const agr=st.uni.length?[]:(a.agrupados||[]).filter(x=>tem(st.td,tipoDespesa(x.it.ins,x.it.det)[0])&&tem(st.obra,x.it.s.obra)&&noPerI(x)&&(appHit||up(x.it.s.n+' '+x.it.cod+' '+x.it.ins+' '+x.it.det).includes(q)));
  agr.forEach(({it,p,g:ga})=>{const g=grp(it.s);if(!g.itens.has(it))g.itens.set(it,{it,p,lancs:[],agrup:ga})});
  apr.forEach(({it,p})=>{const g=grp(it.s);if(!g.itens.has(it))g.itens.set(it,{it,p,lancs:[],apr:true})});
  let nItens=semSc.length,nEnt=semSc.length;const peds=new Set(),nfs=new Map();
  scs.forEach(g=>g.itens.forEach(e=>{nItens++;e.ent=entregaItem(e);if(e.ent.ok)nEnt++;const p=e.p;if(!p)return;if(p.ped)peds.add(p.ped);
    p.nfs.forEach(n=>{const k=normKey(p.forn)+'|'+normKey(n.n);let x=nfs.get(k);if(!x){x={nf:n.n,d:n.d,forn:p.forn,peds:new Set(),scs:new Set(),vA:0,vC:0};nfs.set(k,x)}
      if(p.ped)x.peds.add(p.ped);x.scs.add(e.it.s.n);const q=p.nfs.length;if(e.lancs.length)x.lanc=true;if(e.agrup)x.agr=true;e.lancs.forEach(l=>{x.vA+=l.vA/q;x.vC+=l.vC/q})})}));
  const shared=[...scs.values()].filter(g=>g.s.pre.size>1).length;
  return {a,L,vA,vC,vO,vSc,vPed,v:st.met==='c'?vC:vA,unis,ins,apr,scs,semSc,nItens,nEnt,peds,nfs,shared,pt};
}
let linhas=[];
function calcular(){
  const B=base();
  linhas=B.apps.filter(a=>st.gerais||!a.geral).map(agg).filter(r=>r.L.length);
  const ord={v:(x,y)=>y.v-x.v,ne:(x,y)=>(y.nItens-y.nEnt)-(x.nItens-x.nEnt),s:(x,y)=>y.scs.size-x.scs.size,i:(x,y)=>y.nItens-x.nItens,n:(x,y)=>y.nItens-x.nItens,p:(x,y)=>(x.a.p||'~'+x.a.d).localeCompare(y.a.p||'~'+y.a.d,'pt-BR',{numeric:true})}[st.sort]||((x,y)=>y.v-x.v);
  linhas.sort((x,y)=>ord(x,y)||(x.a.p||x.a.d).localeCompare(y.a.p||y.a.d,'pt-BR',{numeric:true}));
  return B;
}

/* ---------- desenho ---------- */
function bases(){
  const L=[...OBRAS.values()].sort((a,b)=>String(a.obra).localeCompare(String(b.obra),'pt-BR',{numeric:true}));
  if(SCX)L.push(Object.assign({},SCX,{periodo:SCX.periodo,total_linhas:SCX.total_linhas}));
  $('cpaBases').innerHTML=L.length?L.map(x=>`<span class="cpa-base" title="${esc(x.nome_arquivo||'')}"><b>${esc(x.obra_nome)}</b> · ${esc(x.periodo||'')} · ${int(x.total_linhas)} ${x.obra===SC_KEY?'itens de SC':'lançamentos'} · importado em ${x.importado_em?new Date(x.importado_em).toLocaleDateString('pt-BR'):'—'} · ${x.fonte==='nuvem'?'gravado para todos':'só neste navegador'}<button type="button" class="cpa-base-x" data-rm="${esc(x.obra)}" title="Remover a base desta obra" aria-label="Remover a base da obra ${esc(x.obra_nome)}">×</button></span>`).join(''):'';
}
function enche(id,ops,todos,chave){
  const el=$(id);
  // mantém só as escolhas que ainda existem com os demais filtros
  st[chave]=st[chave].filter(v=>ops.some(([x])=>x===v));
  el.innerHTML=`<option value="">${todos}</option>`+ops.map(([v,t])=>`<option value="${esc(v)}"${st[chave].includes(v)?' selected':''}>${esc(t)}</option>`).join('');
  el.dispatchEvent(new Event('ms-sync'));
}
function opcoes(B){
  const ord=(a,b)=>a[1].localeCompare(b[1],'pt-BR',{numeric:true});
  enche('cpaObra',[...OBRAS.values()].map(x=>[x.obra,x.obra_nome]).sort(ord),'Todas','obra');
  const L=B.lancs.filter(l=>tem(st.obra,l.obra));
  enche('cpaUni',[...new Set(L.map(l=>l.uni))].map(u=>[u,u]).sort(ord),'Todas','uni');
  enche('cpaGrupo',[...new Set(L.map(l=>l.grupo))].map(u=>[u,u]).sort(ord),'Todos','grupo');
  enche('cpaTp',[...new Set(L.filter(l=>tem(st.grupo,l.grupo)).map(l=>l.tipo))].map(u=>[u,u]).sort(ord),'Todos','tp');
  const td=$('cpaTd');[...td.options].forEach(o=>o.selected=o.value!==''&&st.td.includes(o.value));td.dispatchEvent(new Event('ms-sync'));
  perUi(B);
}
// atalhos de período (datas em ISO local)
const isoLocal=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
function atalhoPer(k){
  const h=new Date(),y=h.getFullYear(),m=h.getMonth(),D=(a,b,c)=>isoLocal(new Date(a,b,c));
  return {mes:[D(y,m,1),D(y,m+1,0)],mesAnt:[D(y,m-1,1),D(y,m,0)],'3m':[D(y,m-2,1),isoLocal(h)],'6m':[D(y,m-5,1),isoLocal(h)],ano:[D(y,0,1),D(y,11,31)],anoAnt:[D(y-1,0,1),D(y-1,11,31)]}[k]||null;
}
function perUi(B){
  const cruz=B.cruzado,P=st.per;
  ['cpaPerRef','cpaPerAt','cpaDe','cpaAte'].forEach(id=>{$(id).disabled=!cruz;$(id).title=cruz?'':'Disponível depois de importar o relatório de solicitações: a apropriação não traz data'});
  $('cpaPerRef').value=P.ref;$('cpaDe').value=P.de;$('cpaAte').value=P.ate;
  const at=Object.keys({mes:1,mesAnt:1,'3m':1,'6m':1,ano:1,anoAnt:1}).find(k=>{const r=atalhoPer(k);return r[0]===P.de&&r[1]===P.ate});
  $('cpaPerAt').value=!P.de&&!P.ate?'':at||'custom';
  const aj=$('cpaPerAj'),inv=P.de&&P.ate&&P.de>P.ate;
  aj.hidden=!(P.de||P.ate);
  if(!aj.hidden)aj.innerHTML=!cruz?'O filtro de período usa a data da solicitação ou da nota fiscal: importe o relatório de solicitações em <b>Importar solicitações</b>.'
    :inv?'<b>A data inicial é maior que a final</b> — nenhum lançamento entra no período.'
    :`<b>${esc(perNome(P))}</b> · entram só os lançamentos ligados a uma ${P.ref==='nf'?'nota fiscal':'solicitação'} dentro do período; os sem ${P.ref==='nf'?'nota':'SC'} ligada ficam de fora.`;
  $('cpaLimpar').hidden=!(st.q.trim()||MULTI.some(k=>st[k].length)||P.de||P.ate);
}
function vazio(html){$('cpaCorpo').style.display='none';let e=$('cpaVazio');if(!e){e=document.createElement('div');e.id='cpaVazio';e.className='empty-state';$('cpaCorpo').before(e)}e.style.display='';e.innerHTML=html}
// Frotas segue a regra do Controle de CAP: admin, supervisor ou operador avançado
// Frotas: módulo frotas (ver); importar = frotas · editar
const temAcesso=()=>(typeof window.moduloPode==='function'&&window.moduloPode('frotas'));
const podeImportar=()=>(typeof window.moduloPode==='function'&&window.moduloPode('frotas',true));
const SEM_ACESSO='<div class="es-icon">🔒</div><h3>Acesso restrito</h3><p>Frotas (Apropriação e Aplicação) é liberado para administradores, supervisores e operadores avançados — a mesma regra do Controle de CAP. Entre com um usuário com esse perfil.</p>';
function render(){
  if(!$('tab-consumo').classList.contains('active'))return;
  if(!temAcesso()){vazio(SEM_ACESSO);$('cpaBases').innerHTML='';$('cpaMsg').className='ctr-msg';return}
  if(!carregado){if(!carregando)carregando=carregar().catch(e=>{console.error(e);carregado=true}).then(()=>{carregando=null;render()});
    vazio('<div class="es-icon">⏳</div><h3>Carregando…</h3><p>Buscando as apropriações importadas.</p>');return}
  bases();
  if(!OBRAS.size){vazio('<div class="es-icon">🚜</div><h3>Importe o relatório de apropriações</h3><p>Exporte do Sienge o relatório <b>Apropriações de Insumos</b> (.xlsx) de cada obra de equipamentos e frotas e use <b>Importar apropriações</b> acima. Pode escolher vários arquivos de uma vez.</p>');return}
  const e=$('cpaVazio');if(e)e.style.display='none';$('cpaCorpo').style.display='';
  const B=base();opcoes(B);calcular();
  let vA=0,vC=0,vO=0,n=0;const ins=new Set(),unis=new Set();
  linhas.forEach(r=>{vA+=r.vA;vC+=r.vC;vO+=r.vO;n+=r.L.length;r.L.forEach(l=>{ins.add(l.cod);unis.add(l.obra+'§'+l.uni)})});
  const card=(cls,l,v,f,valor)=>`<div class="kpi-card ${cls}"><p class="kpi-label">${l}</p><div class="kpi-value${valor?' cpa-valor':''}"${valor?` title="${brl(valor)}"`:''}>${v}</div><p class="kpi-foot">${f}</p></div>`;
  $('cpaKpis').innerHTML=card('c-solic','Aplicações',int(linhas.filter(r=>!r.a.geral).length),linhas.some(r=>r.a.geral)?`+ ${int(linhas.filter(r=>r.a.geral).length)} subetapas gerais`:'equipamentos e veículos')+
    card('c-total','Valor apropriado',brl0(vA),'insumos apropriados',vA||1)+card('c-crit','Valor consumido',brl0(vC),vA?Math.round(vC/vA*100)+'% do apropriado':'—',vC||1)+
    (vO?card('c-ped','Valor orçado',brl0(vO),'',vO):'')+(()=>{const B=base();if(!B.cruzado)return card('c-late','Ligado a solicitação','—','importe as solicitações para cruzar');
      let v=0,vs=0,vp=0;linhas.forEach(r=>{if(r.a.geral)return;v+=r.vA;vs+=r.vSc;vp+=r.vPed});
      return card('c-late','Ligado a solicitação',(v?Math.round(vs/v*100):0)+'%',brl0(vs)+' do valor com prefixo')+card('c-late','Com pedido de compra',(v?Math.round(vp/v*100):0)+'%',B.temPainel?brl0(vp)+' com pedido e NF no painel':'relatório do Sienge não carregado no painel')})()
    +card('c-ped','Lançamentos',int(n),int(ins.size)+' insumos distintos')+card('c-ped','Unidades construtivas',int(unis.size),'onde houve apropriação');
  // por tipo de despesa (com o filtro de tipo desligado, para mostrar todos os tipos)
  {const td=st.td;st.td=[];const tl=B.apps.filter(a=>st.gerais||!a.geral).map(agg);st.td=td;
   const T={};TDESP.forEach(([k])=>T[k]={v:0,n:0,apps:0,sub:new Map()});
   tl.forEach(r=>{TDESP.forEach(([k])=>{const v=st.met==='c'?r.pt[k].vC:r.pt[k].vA;T[k].v+=v;T[k].n+=r.pt[k].n;if(r.pt[k].n)T[k].apps++});
     r.L.forEach(l=>{if(l.td==='outros'){const o=T.outros.sub;o.set(l.tdSub,(o.get(l.tdSub)||0)+(st.met==='c'?l.vC:l.vA))}})});
   const tot=TDESP.reduce((t,[k])=>t+T[k].v,0)||1;
   $('cpaTdBar').innerHTML=TDESP.filter(([k])=>T[k].v>0).map(([k,n,c])=>`<i style="width:${(T[k].v/tot*100).toFixed(2)}%;background:${c}" title="${esc(n)}: ${brl(T[k].v)} (${(T[k].v/tot*100).toFixed(1).replace('.',',')}%)"></i>`).join('');
   const tdOn=k=>st.td.includes(k);
   $('cpaTdGrid').innerHTML=TDESP.map(([k,n,c])=>`<button type="button" class="cpa-tdc${tdOn(k)?' on':''}${st.td.length&&!tdOn(k)?' off':''}" data-td="${k}" style="--c:${c}" aria-pressed="${tdOn(k)}">
     <span class="l">${esc(n)}</span><b>${brl0(T[k].v)}</b><span class="f">${(T[k].v/tot*100).toFixed(1).replace('.',',')}% · ${int(T[k].n)} lanç. · ${int(T[k].apps)} aplicaç${T[k].apps===1?'ão':'ões'}</span>
     ${k==='outros'&&T[k].sub.size?`<span class="f">${[...T[k].sub].sort((x,y)=>y[1]-x[1]).map(([s,v])=>esc(s)+' '+brl0(v)).join(' · ')}</span>`:''}</button>`).join('');
   $('cpaTdSub').textContent=st.td.length?`filtrando: ${st.td.map(k=>TD_NOME[k]).join(', ')} — clique para marcar ou desmarcar outros tipos`:'clique num ou mais tipos para filtrar';}
  $('cpaLh').textContent=`Aplicações (${linhas.length})`;
  if(st.limiteSel!==st.sel){st.limite=60;st.limiteSel=st.sel}
  const max=Math.max(1,...linhas.map(r=>Math.abs(r.v)));
  $('cpaLista').innerHTML=linhas.length?linhas.map(r=>`<div class="cpa-row" tabindex="0" role="button" data-k="${esc(r.a.k)}">
    <span class="cpa-plate${r.a.geral?' geral':''}">${r.a.geral?'geral':esc(r.a.p)}</span><span class="d" title="${esc(r.a.d)}">${esc(r.a.d)}</span><span class="v">${brl(r.v)}</span>
    <span class="m">${base().cruzado?`${int(r.scs.size)} SC · ${int(r.nItens)} itens · ${int(r.nfs.size)} NF${r.shared?` · ${r.shared} compartilhada${r.shared>1?'s':''}`:''}`:`${int(r.L.length)} lançamentos · ${r.unis.size} unidade${r.unis.size===1?'':'s'}`}</span>
    <span class="b">${TDESP.map(([k,n,c])=>{const v=st.met==='c'?r.pt[k].vC:r.pt[k].vA;return v>0?`<i style="width:${(v/max*100).toFixed(2)}%;background:${c}" title="${esc(n)}: ${brl(v)}"></i>`:''}).join('')}</span></div>`).join('')
    :'<div class="cpa-vazio">Nenhuma aplicação com esses filtros.</div>';
  if(st.sel==null||!linhas.some(r=>r.a.k===st.sel))st.sel=linhas.length?linhas[0].a.k:null;
  $('cpaLista').querySelectorAll('.cpa-row').forEach(el=>el.classList.toggle('on',el.dataset.k===st.sel));
  detalhe();
}
const TABS=[['sc','Solicitações'],['nf','Notas fiscais'],['it','Todos os itens']];
const pill=(c,t,title)=>`<span class="cpa-pill ${c}"${title?` title="${esc(title)}"`:''}>${esc(t)}</span>`;
const brDt=iso=>iso?iso.split('-').reverse().join('/'):'';
function sitClasse(s){s=up(s);if(s.includes('CANCEL')||s.includes('REPROV'))return 'bad';if(s.includes('TOTAL')||s.includes('INTEGRAL'))return 'ok';if(s.includes('PARCIAL')||s.includes('PENDENTE')||s.includes('ABERT'))return 'warn';return ''}
function sitSc(g){const L=[...g.itens.values()].map(e=>e.it.sit).filter(Boolean);if(!L.length)return '';const nt=L.find(x=>!/total/i.test(x));return nt||L[0]}
// situação de entrega de um item da SC: apropriado = já chegou (a apropriação é feita na entrada da nota)
function entregaItem(e){
  const p=e.p,ap=(e.lancs&&e.lancs.length)||!!e.agrup;
  if(p&&p.ped){
    if(p.ent==='entrega pendente')return {ok:false,k:'warn',t:'entrega pendente',d:'Pedido '+p.ped+' com saldo a entregar'};
    // pedido "Cancelado" com entrega ou nota: só o saldo restante foi cancelado
    if(p.ent==='cancelado'&&(p.qe>0||p.nfs.length))return {ok:true,k:'ok',t:'entregue',d:'Entregue'+(p.nfs.length?' (NF '+p.nfs.map(n=>n.n).join(', ')+')':'')+'; o saldo restante do pedido '+p.ped+' foi cancelado',saldoCanc:true};
    if(p.ent==='cancelado')return ap?{ok:true,k:'ok',t:'apropriado'}:{ok:false,k:'bad',t:'pedido cancelado',d:'Pedido '+p.ped+' cancelado, sem entrega e item não apropriado'};
    return {ok:true,k:'ok',t:'entregue'};
  }
  if(ap)return {ok:true,k:'ok',t:'apropriado',d:'Apropriado (sem pedido no relatório do painel)'};
  if(e.it&&e.it.qa>0)return {ok:true,k:'ok',t:'atendido sem pedido',d:'Quantidade atendida na SC sem pedido de compra: saiu do estoque'};
  if(p)return {ok:false,k:'warn',t:'sem pedido',d:'Item da SC ainda sem pedido de compra'};
  return {ok:false,k:'bad',t:'não atendido',d:'Sem quantidade atendida na SC e fora do relatório do painel'};
}
const entPill=x=>pill(x.k,x.t,x.d||'')+(x.saldoCanc?'<br><span class="cpa-sub">saldo cancelado</span>':'');
// valor do item: o dos lançamentos ligados a ele, ou a marca de apropriado em lançamento agrupado
const valCel=e=>e.lancs.length?brl(valE(e)):e.agrup?pill('ok','apropriado',`Incluído na apropriação agrupada do insumo nesta aplicação: ${nf(e.agrup.q)} ${e.agrup.un||''} · ${brl(st.met==='c'?e.agrup.vc:e.agrup.v)} (o valor já está somado nos lançamentos do insumo)`):pill('warn','a apropriar','Ainda não aparece nas apropriações desta aplicação');
const pedCel=p=>p&&p.ped?`<b>${esc(p.ped)}</b>${p.sit?`<br><span class="cpa-sub">${esc(p.sit)}</span>`:''}`:'<span class="cpa-sub">sem pedido</span>';
const nfCel=p=>p&&p.nfs.length?p.nfs.map(n=>esc(n.n)+(n.d?`<br><span class="cpa-sub">${n.d}</span>`:'')).join('<br>'):'';
const valE=e=>e.lancs.reduce((t,l)=>t+V(l),0);
function nomesPre(s){const B=base();const m=new Map(B.apps.map(a=>[a.k,a.p]));return [...s.pre].map(k=>m.get(k)||k)}
function detalhe(){
  const r=linhas.find(x=>x.a.k===st.sel),box=$('cpaDet');
  if(!r){box.innerHTML='<div class="cpa-vazio">Selecione uma aplicação na lista.</div>';return}
  const a=r.a,cruz=base().cruzado,rot=st.met==='c'?'Valor consumido':'Valor apropriado';
  let corpo='';
  const semScTab=L=>`<div class="table-scroll"><table class="data"><thead><tr><th>Insumo</th><th>Detalhe</th><th>Unidade construtiva</th><th class="n">Qtd</th><th class="n">${rot}</th></tr></thead><tbody>
    ${L.map(l=>`<tr><td><span class="cpa-cod">${l.cod}</span> ${esc(l.ins)}<br>${tdTag(l.td,l.tdSub)}</td><td>${esc(l.det)}</td><td class="cpa-sub">${esc(l.uni)}</td><td class="n">${nf(st.met==='c'?l.qC:l.qA)} ${esc(l.un)}</td><td class="n">${brl(V(l))}</td></tr>`).join('')}</tbody></table></div>`;
  if(st.tab==='sc'){
    const G=[...r.scs.values()].filter(g=>!st.naoEnt||[...g.itens.values()].some(e=>!e.ent.ok)).sort((x,y)=>(y.s.dt||'').localeCompare(x.s.dt||'')||(+y.s.n)-(+x.s.n));
    corpo=(cruz?'':'<div class="cpa-vazio">Importe o relatório de solicitações do Sienge em <b>Importar solicitações</b> para ver as solicitações, pedidos e notas de cada aplicação.</div>')+
    (st.naoEnt?`<p class="cpa-filtro">Mostrando só os itens não entregues (${int(r.nItens-r.nEnt)}). <button type="button" class="btn small" data-naoent="0">Mostrar todos</button></p>`:'')+
    G.slice(0,st.limite).map(g=>{const T=[...g.itens.values()],nNe=T.filter(e=>!e.ent.ok).length,E=st.naoEnt?T.filter(e=>!e.ent.ok):T,s=g.s,sit=sitSc(g),prov=E.some(e=>e.lancs.some(l=>l.scProv)),pre=nomesPre(s);
      return `<details class="cpa-sc"><summary>
      <span class="n">SC ${esc(s.n)}</span><span>${brDt(s.dt)}</span>${sit?pill(sitClasse(sit),sit):''}
      <span class="cpa-sub">${T.length} ite${T.length>1?'ns':'m'} · ${esc(s.sol)}</span>${nNe?pill('bad',`${nNe} não entregue${nNe>1?'s':''}`):''}
      ${pre.length>1?pill('share',`compartilhada · ${pre.length} aplicações`,pre.join(', ')):''}${prov?pill('warn','provável','Mais de uma solicitação possível e o detalhe não confere'):''}</summary>
      <div class="cpa-sc-body"><div class="table-scroll"><table class="data"><thead><tr><th>Insumo</th><th>Detalhe</th><th class="n">Qtd</th><th class="n">Entregue</th><th>Entrega</th><th>Pedido</th><th>Fornecedor</th><th>NF</th><th class="n">${rot}</th></tr></thead><tbody>
      ${E.map(e=>`<tr${e.ent.ok?'':' class="cpa-ne"'}><td><span class="cpa-cod">${e.it.cod}</span> ${esc(e.it.ins)}<br>${(t=>tdTag(t[0],t[1]))(e.lancs.length?[e.lancs[0].td,e.lancs[0].tdSub]:tipoDespesa(e.it.ins,e.it.det))}</td><td>${esc(e.it.det)}</td><td class="n">${nf(e.it.qa)} ${esc(e.it.un)}</td><td class="n">${e.p?nf(e.p.qe):''}</td><td>${entPill(e.ent)}</td>
        <td class="nw">${pedCel(e.p)}</td><td>${esc(e.p?e.p.forn:'')}</td><td class="nw">${nfCel(e.p)}</td>
        <td class="n">${valCel(e)}</td></tr>`).join('')}
      </tbody></table></div>
      ${pre.length>1?`<div class="cpa-sub">Prefixos citados nesta SC: ${pre.map(esc).join(', ')}</div>`:''}
      ${s.obs?`<pre class="cpa-obs">${esc(s.obs.replace(/\n[ \t\u00a0]*(?=\n)/g,'\n').replace(/\n{2,}/g,'\n'))}</pre>`:''}</div></details>`}).join('')+
    (G.length>st.limite?`<button class="btn small cpa-mais" type="button" data-mais="1">Mostrar mais ${int(Math.min(60,G.length-st.limite))} de ${int(G.length-st.limite)} restantes</button>`:'')+
    (r.semSc.length&&!st.naoEnt?`<details class="cpa-sc cpa-sem"${cruz?'':' open'}><summary><span class="n">Sem solicitação ligada</span><span class="cpa-sub">${int(r.semSc.length)} lançamento${r.semSc.length>1?'s':''} apropriado${r.semSc.length>1?'s':''} · ${brl(r.semSc.reduce((t,l)=>t+V(l),0))}</span></summary>
      <div class="cpa-sc-body">${semScTab(r.semSc)}</div></details>`:'');
    if(st.naoEnt&&!G.length)corpo='<div class="cpa-vazio">Todos os itens desta aplicação foram entregues. <button type="button" class="btn small" data-naoent="0">Mostrar todos</button></div>';
    else if(!G.length&&!r.semSc.length)corpo='<div class="cpa-vazio">Nada com esses filtros.</div>';
  }else if(st.tab==='nf'){
    if(!cruz)corpo='<div class="cpa-vazio">As notas fiscais vêm do cruzamento com as solicitações: importe o relatório de solicitações em <b>Importar solicitações</b>.</div>';
    else{const L=[...r.nfs.values()].sort((x,y)=>{const d=s=>s?s.split('/').reverse().join(''):'';return d(y.d).localeCompare(d(x.d))});
      const t=L.reduce((s,x)=>s+(st.met==='c'?x.vC:x.vA),0);
      corpo=L.length?`<div class="table-scroll alto"><table class="data"><thead><tr><th>NF</th><th>Data</th><th>Fornecedor</th><th>Pedido</th><th>SC</th><th class="n">${rot} dos itens</th></tr></thead><tbody>
      ${L.map(x=>`<tr><td class="nw">${esc(x.nf)}</td><td class="nw">${esc(x.d)}</td><td>${esc(x.forn)}</td><td>${[...x.peds].map(esc).join(', ')}</td><td>${[...x.scs].map(esc).join(', ')}</td><td class="n">${x.lanc?brl(st.met==='c'?x.vC:x.vA):x.agr?pill('ok','apropriado','Itens desta nota estão numa apropriação agrupada do insumo (valor somado nos lançamentos)'):pill('warn','a apropriar','Itens desta nota ainda não aparecem nas apropriações desta aplicação')}</td></tr>`).join('')}
      <tr class="cpa-tot"><td colspan="5"><b>Total (${L.length} nota${L.length===1?'':'s'})</b></td><td class="n"><b>${brl(t)}</b></td></tr></tbody></table></div>
      <p class="cpa-sub" style="margin:8px 0 0">Valor dos itens desta aplicação ligados a cada nota (pelo relatório de apropriações), não o valor total da nota.</p>`:'<div class="cpa-vazio">Nenhuma nota fiscal ligada a esta aplicação.</div>'}
  }else{
    const L=[];r.scs.forEach(g=>g.itens.forEach(e=>{if(!st.naoEnt||!e.ent.ok)L.push(e)}));
    L.sort((x,y)=>(y.it.s.dt||'').localeCompare(x.it.s.dt||''));
    corpo=(st.naoEnt?`<p class="cpa-filtro">Mostrando só os itens não entregues (${int(L.length)}). <button type="button" class="btn small" data-naoent="0">Mostrar todos</button></p>`:'')+`<div class="table-scroll alto"><table class="data"><thead><tr><th>SC</th><th>Data</th><th>Insumo</th><th>Detalhe</th><th>Tipo</th><th class="n">Qtd</th><th class="n">Entregue</th><th>Entrega</th><th>Pedido</th><th>Fornecedor</th><th>NF</th><th class="n">${rot}</th></tr></thead><tbody>
      ${L.map(e=>`<tr${e.ent.ok?'':' class="cpa-ne"'}><td class="nw">${esc(e.it.s.n)}</td><td class="nw">${brDt(e.it.s.dt)}</td><td><span class="cpa-cod">${e.it.cod}</span> ${esc(e.it.ins)}</td><td>${esc(e.it.det)}</td><td>${(t=>tdTag(t[0],t[1]))(e.lancs.length?[e.lancs[0].td,e.lancs[0].tdSub]:tipoDespesa(e.it.ins,e.it.det))}</td><td class="n">${nf(e.it.qa)} ${esc(e.it.un)}</td><td class="n">${e.p?nf(e.p.qe):''}</td><td>${entPill(e.ent)}</td><td class="nw">${esc(e.p?e.p.ped:'')}</td><td>${esc(e.p?e.p.forn:'')}</td><td class="nw">${e.p?e.p.nfs.map(n=>esc(n.n)).join('<br>'):''}</td><td class="n">${valCel(e)}</td></tr>`).join('')}
      ${st.naoEnt?'':r.semSc.map(l=>`<tr><td class="cpa-sub">—</td><td></td><td><span class="cpa-cod">${l.cod}</span> ${esc(l.ins)}</td><td>${esc(l.det)}</td><td>${tdTag(l.td,l.tdSub)}</td><td class="n">${nf(l.qA)} ${esc(l.un)}</td><td></td><td>${pill('ok','apropriado','Apropriado sem solicitação ligada')}</td><td></td><td></td><td></td><td class="n">${brl(V(l))}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  const ds=[...r.scs.values()].map(g=>g.s.dt).filter(Boolean).sort();
  box.innerHTML=`<div class="cpa-det-top"><span class="cpa-plate${a.geral?' geral':''}">${a.geral?'geral':esc(a.p)}</span><div><div class="cpa-tp">${esc(a.grupo.replace(/^EQUIPAMENTOS.*/,'EQUIPAMENTO').replace(/^VEICULOS.*/,'VEÍCULO'))} · ${esc(a.tipo.replace(/^.*? - /,''))}</div><h3>${esc(a.d)}</h3>
      <div class="cpa-sub">${ds.length?`SCs de ${brDt(ds[0])} a ${brDt(ds[ds.length-1])}`:esc(a.extra||'')}</div></div></div>
    <div class="cpa-stats"><div><span>Solicitações</span><b>${int(r.scs.size)}</b></div><div><span>Itens</span><b>${int(r.nItens)}</b></div><div><span>Itens entregues</span><b>${int(r.nEnt)}</b></div><button type="button" class="cpa-ne-btn${st.naoEnt?' on':''}${r.nItens-r.nEnt?' tem':''}" data-naoent="${st.naoEnt?0:1}" title="${st.naoEnt?'Mostrar todos os itens':'Mostrar só os itens não entregues'}"><span>Não entregues</span><b>${int(r.nItens-r.nEnt)}</b></button><div><span>Pedidos</span><b>${int(r.peds.size)}</b></div><div><span>Notas fiscais</span><b>${int(r.nfs.size)}</b></div><div><span>${st.met==='c'?'Valor consumido':'Valor apropriado'}</span><b>${brl(r.v)}</b></div></div>
    <div class="cpa-tdlin">${TDESP.map(([k,n,c])=>{const v=st.met==='c'?r.pt[k].vC:r.pt[k].vA;return v?`<span style="--c:${c}"><i></i>${esc(n)} <b>${brl(v)}</b> <em>${(x=>x>0&&x<1?'<1':Math.round(x))(r.v?v/r.v*100:0)}%</em></span>`:''}).join('')}</div>
    <div class="cpa-tabs" role="tablist">${TABS.map(([k,l])=>`<button type="button" role="tab" data-t="${k}" aria-selected="${st.tab===k}">${l}</button>`).join('')}</div>
    <div>${corpo}</div>`;
}

/* ---------- exportar ---------- */
async function exportar(){
  try{await garantirXLSX()}catch(e){msg(esc(e.message),false);return}
  if(!OBRAS.size){msg('Importe o relatório de apropriações antes de exportar.',false);return}
  calcular();
  const resumo=linhas.map(r=>({'Prefixo':r.a.geral?'':r.a.p,'Aplicação':r.a.d,'Identificação':r.a.extra,'Tipo':r.a.tipo,'Grupo':r.a.grupo,'Lançamentos':r.L.length,'Insumos':r.ins.size,'Unidades construtivas':r.unis.size,'Valor apropriado':r2(r.vA),'Valor consumido':r2(r.vC),'Valor orçado':r2(r.vO),
    ...Object.fromEntries(TDESP.map(([k,n])=>[n+' (apropriado)',r2(r.pt[k].vA)]))}));
  const lanc=[];linhas.forEach(r=>r.L.forEach(l=>lanc.push({'Prefixo':r.a.geral?'':r.a.p,'Aplicação':r.a.d,'Obra':l.obraNome,'Unidade construtiva':l.uni,'Célula construtiva':l.cel,'Etapa':l.tipo,'Subetapa':l.sub,'Cód. insumo':l.cod,'Insumo':l.ins,'Detalhe':l.det,'Tipo de despesa':TD_NOME[l.td]+(l.tdSub?' ('+l.tdSub+')':''),'Un.':l.un,'Qtd. orçada':l.qO,'Qtd. apropriada':l.qA,'Qtd. consumida':l.qC,'Valor orçado':l.vO,'Valor apropriado':l.vA,'Valor consumido':l.vC,
    'SC':l.sc?+l.sc.n:'','Data SC':l.sc?brDt(l.sc.dt):'','Solicitante':l.sc?l.sc.sol:'','Ligação':l.sc?(l.scProv?'Provável':'Confere'):'','Pedido':l.ped?l.ped.ped:'','Fornecedor':l.ped?l.ped.forn:'','NF':l.ped?l.ped.nfs.map(n=>n.n).join(', '):'','Entrega':l.ped?l.ped.ent:''})));
  const apr=[];linhas.forEach(r=>r.apr.forEach(({it,p})=>apr.push({'Prefixo':r.a.p,'Aplicação':r.a.d,'SC':+it.s.n,'Data SC':brDt(it.s.dt),'Solicitante':it.s.sol,'Cód. insumo':it.cod,'Insumo':it.ins,'Detalhe':it.det,'Qtd. atendida':it.qa,'Un.':it.un,'Pedido':p?p.ped:'','Fornecedor':p?p.forn:'','NF':p?p.nfs.map(n=>n.n).join(', '):'','Entrega':p?p.ent:''})));
  const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(resumo),'Aplicações');
  XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(lanc.length?lanc:[{'Prefixo':''}]),'Lançamentos');
  if(apr.length)XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(apr),'A apropriar');
  XLSX.writeFile(wb,'consumo_por_aplicacao_'+new Date().toISOString().slice(0,10)+'.xlsx');
}

/* ---------- relatório analítico (impressão e Excel) ---------- */
// cores fixas (tema claro) para o papel e para a legenda
const TD_HEX={lic:'#2a78d6',seg:'#eb6834',plano:'#1baf7a',pecas:'#eda100',serv:'#e87ba4',outros:'#9aa3ad'};
// período: {ref:'sc'|'nf',de,ate} em ISO (aaaa-mm-dd); só alcança o que tem SC ligada (ou NF, na data da nota)
const isoNf=d=>{const m=/^(\d{2})\/(\d{2})\/(\d{4})/.exec(d||'');return m?m[3]+'-'+m[2]+'-'+m[1]:''};
const dataNf=p=>p&&p.nfs?p.nfs.map(n=>isoNf(n.d)).filter(Boolean).sort().pop()||'':'';
function relPer(){const de=$('cpaRelDe').value,ate=$('cpaRelAte').value;return de||ate?{ref:$('cpaRelRef').value,de,ate}:null}
const perNome=P=>(P.ref==='nf'?'Data da NF':'Data da SC')+': '+(P.de&&P.ate?`${brDt(P.de)} a ${brDt(P.ate)}`:P.de?`a partir de ${brDt(P.de)}`:`até ${brDt(P.ate)}`);
function relDados(tds,pfs,per){
  const sel=new Set(tds),td=st.td,pe=st.per;st.td=[];st.per={ref:'sc',de:'',ate:''};
  const noPer=iso=>!per||(!!iso&&(!per.de||iso>=per.de)&&(!per.ate||iso<=per.ate));
  const dtL=l=>per&&per.ref==='nf'?dataNf(l.ped):l.sc?l.sc.dt:'';
  const dtE=e=>per&&per.ref==='nf'?dataNf(e.p):e.it.s.dt;
  let R;try{R=base().apps.filter(a=>st.gerais||!a.geral).map(agg)}finally{st.td=td;st.per=pe}
  R=R.map(r=>{const L=r.L.filter(l=>sel.has(l.td)&&noPer(dtL(l))),LS=new Set(L);const pt={},pn={};TDESP.forEach(([k])=>{pt[k]=0;pn[k]=0});let v=0;
      L.forEach(l=>{const x=V(l);pt[l.td]+=x;pn[l.td]++;v+=x});
      // itens das solicitações, como na aba "Todos os itens": o tipo vem do lançamento ligado ou do próprio insumo
      const I=[];r.scs.forEach(g=>g.itens.forEach(e=>{if(!noPer(dtE(e)))return;const ls=e.lancs.filter(l=>LS.has(l)),t=ls.length?[ls[0].td,ls[0].tdSub]:e.lancs.length?[e.lancs[0].td,e.lancs[0].tdSub]:tipoDespesa(e.it.ins,e.it.det);
        if(!ls.length&&!sel.has(t[0]))return;I.push({e,ls,td:t[0],tdSub:t[1],v:ls.reduce((s,l)=>s+V(l),0)})}));
      I.sort((x,y)=>(y.e.it.s.dt||'').localeCompare(x.e.it.s.dt||'')||(+y.e.it.s.n)-(+x.e.it.s.n));
      const S=r.semSc.filter(l=>LS.has(l)),nEnt=I.filter(x=>x.e.ent&&x.e.ent.ok).length;
      return {a:r.a,L,v,pt,pn,I,S,nEnt}}).filter(r=>r.L.length&&(!pfs||pfs.has(r.a.k)));
  const ap=(x,y)=>(x.a.p||'~'+x.a.d).localeCompare(y.a.p||'~'+y.a.d,'pt-BR',{numeric:true});
  R.sort(st.sort==='p'?ap:(x,y)=>y.v-x.v||ap(x,y));
  const ordTd=Object.fromEntries(TDESP.map(([k],i)=>[k,i]));
  R.forEach(r=>r.L=[...r.L].sort((x,y)=>ordTd[x.td]-ordTd[y.td]||V(y)-V(x)||String(x.ins).localeCompare(String(y.ins),'pt-BR')));
  const T={};TDESP.forEach(([k])=>T[k]={v:0,n:0,apps:0});
  let tot=0,nL=0;const ins=new Set();
  R.forEach(r=>{tot+=r.v;nL+=r.L.length;r.L.forEach(l=>ins.add(l.cod));TDESP.forEach(([k])=>{T[k].v+=r.pt[k];T[k].n+=r.pn[k];if(r.pn[k])T[k].apps++})});
  return {R,T,tot,nL,ins:ins.size,tds:TDESP.filter(([k])=>sel.has(k)),cruz:base().cruzado};
}
function relFiltros(tds){
  const f=[];
  if(st.obra.length)f.push(['Obra',st.obra.map(k=>{const o=OBRAS.get(k);return o?o.obra_nome:k}).join(', ')]);
  if(st.uni.length)f.push(['Unidade construtiva',st.uni.join(', ')]);
  if(st.grupo.length)f.push(['Grupo',st.grupo.join(', ')]);
  if(st.tp.length)f.push(['Tipo',st.tp.join(', ')]);
  if(st.q.trim())f.push(['Busca',st.q.trim()]);
  const P=relPer();if(P)f.push(['Período',perNome(P)]);
  const pf=relPfs();
  if(pf){const B=new Map(base().apps.map(a=>[a.k,a]));f.push(['Prefixos',[...pf].map(k=>{const a=B.get(k);return a?(a.geral?a.d:a.p):k}).join(', ')])}
  f.push(['Tipos de despesa',tds.length===TDESP.length?'Todos':tds.map(k=>TD_NOME[k]).join(', ')]);
  f.push(['Valor',st.met==='c'?'Consumido':'Apropriado']);
  f.push(['Subetapas gerais',st.gerais?'Incluídas':'Não incluídas']);
  const per=[...OBRAS.values()].map(o=>o.periodo).filter(Boolean);
  if(per.length)f.push(['Período das apropriações',[...new Set(per)].join(' · ')]);
  return f;
}
// prefixos marcados; null = todos (sem filtro)
const relPfs=()=>{const I=[...$('cpaRelPf').querySelectorAll('input')],M=I.filter(i=>i.checked);return M.length===I.length?null:new Set(M.map(i=>i.value))};
function relPfConta(){const I=[...$('cpaRelPf').querySelectorAll('input')],n=I.filter(i=>i.checked).length;$('cpaRelPfN').textContent=n===I.length?`todos (${int(n)})`:`${int(n)} de ${int(I.length)} marcados`}
function relPerAj(){
  const cruz=base().cruzado;['cpaRelRef','cpaRelDe','cpaRelAte','cpaRelPerX'].forEach(id=>$(id).disabled=!cruz);
  if(!cruz){$('cpaRelPerAj').textContent='Disponível depois de importar o relatório de solicitações (a apropriação não traz data).';$('cpaRelPerN').textContent='';return}
  const P=relPer();$('cpaRelPerN').textContent=P?perNome(P):'sem filtro';
  $('cpaRelPerAj').textContent=P?'Entram só os lançamentos ligados a uma '+(P.ref==='nf'?'nota fiscal':'solicitação')+' dentro do período; os sem '+(P.ref==='nf'?'nota':'SC')+' ligada ficam de fora.':'Deixe em branco para todo o período importado.';
}
const relTds=()=>[...$('cpaRelTd').querySelectorAll('input:checked')].map(i=>i.value);
function relAbrir(){
  if(!temAcesso()){msg('Sem acesso a Frotas.',false);return}
  if(!OBRAS.size){msg('Importe o relatório de apropriações antes de gerar o relatório.',false);return}
  const D=relDados(TDESP.map(([k])=>k));
  $('cpaRelTd').innerHTML=TDESP.map(([k,n])=>`<label style="--c:${TD_HEX[k]}"><input type="checkbox" value="${k}"${tem(st.td,k)?' checked':''}> ${esc(n)}<span>${brl0(D.T[k].v)}</span></label>`).join('');
  const P=relDados(TDESP.map(([k])=>k)).R;
  $('cpaRelPf').innerHTML=P.map(r=>`<label data-q="${esc(up(r.a.p+' '+r.a.d+' '+(r.a.extra||'')))}"><input type="checkbox" value="${esc(r.a.k)}" checked><span class="cpa-plate${r.a.geral?' geral':''}">${r.a.geral?'geral':esc(r.a.p)}</span><span class="d" title="${esc(r.a.d)}">${esc(r.a.d)}</span><span class="v">${brl0(r.v)}</span></label>`).join('')||'<div class="cpa-vazio">Nenhuma aplicação com os filtros atuais.</div>';
  // o período da tela vem preenchido no relatório
  if(perAtivo()){$('cpaRelRef').value=st.per.ref;$('cpaRelDe').value=st.per.de;$('cpaRelAte').value=st.per.ate}
  $('cpaRelPfQ').value='';relPfConta();relPerAj();
  $('cpaRelTodos').checked=!st.td.length||st.td.length===TDESP.length;$('cpaRelMsg').textContent='';$('cpaRelMsg').className='ctr-msg';
  $('cpaRelModal').classList.add('open');
}
const relFechar=()=>$('cpaRelModal').classList.remove('open');
function relValida(){
  const tds=relTds();
  if(!tds.length){$('cpaRelMsg').className='ctr-msg on err';$('cpaRelMsg').textContent='Escolha ao menos um tipo de despesa.';return null}
  const pfs=relPfs();
  if(pfs&&!pfs.size){$('cpaRelMsg').className='ctr-msg on err';$('cpaRelMsg').textContent='Marque ao menos um prefixo.';return null}
  const per=relPer();
  if(per){
    if(!base().cruzado){$('cpaRelMsg').className='ctr-msg on err';$('cpaRelMsg').textContent='O filtro de período usa a data da solicitação ou da nota fiscal: importe o relatório de solicitações em "Importar solicitações".';return null}
    if(per.de&&per.ate&&per.de>per.ate){$('cpaRelMsg').className='ctr-msg on err';$('cpaRelMsg').textContent='A data inicial do período é maior que a final.';return null}
  }
  const D=relDados(tds,pfs,per);
  if(!D.R.length){$('cpaRelMsg').className='ctr-msg on err';$('cpaRelMsg').textContent='Nenhum lançamento com esses tipos de despesa, prefixos, período e filtros atuais.';return null}
  return {tds,D};
}
const pct=(v,t)=>t?(v/t*100).toFixed(1).replace('.',',')+'%':'—';
function relImprimir(){
  const x=relValida();if(!x)return;const {tds,D}=x;
  const anal=$('cpaRelNivel').value==='a',quebra=$('cpaRelQuebra').checked,agora=new Date();
  const rot=st.met==='c'?'Valor consumido':'Valor apropriado',qtdRot=st.met==='c'?'Qtd. consumida':'Qtd. apropriada';
  const cols=D.tds,multi=cols.length>1,sw=k=>`<i class="dot" style="background:${TD_HEX[k]}"></i>`;
  const pl=a=>a.geral?'GERAL':esc(a.p);
  const titulo=`Relatório ${anal?'analítico':'resumido'} por aplicação`;
  const emitido=`${agora.toLocaleDateString('pt-BR')} às ${agora.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}`;
  const logo=new URL('marca/raf.png',location.href).href;
  const pill=(k,t)=>`<span class="pill ${k||''}">${esc(t)}</span>`;
  const meter=(v,c)=>`<span class="meter"><i style="width:${Math.max(0,Math.min(100,v)).toFixed(1)}%;background:${c}"></i></span>`;
  let sec=0;const h2=(t,extra)=>`<h2${extra||''}><b>${++sec}</b>${esc(t)}</h2>`;
  // 1. por tipo de despesa
  const resTd=`<table class="t"><colgroup><col><col style="width:34%"><col style="width:17%"><col style="width:12%"><col style="width:12%"></colgroup>
    <thead><tr><th>Tipo de despesa</th><th>Participação</th><th class="n">${rot}</th><th class="n">Lançamentos</th><th class="n">Aplicações</th></tr></thead><tbody>
    ${cols.map(([k,n])=>{const pc=D.tot?D.T[k].v/D.tot*100:0;return `<tr${D.T[k].n?'':' class="zero"'}><td>${sw(k)}${esc(n)}</td><td><div class="part">${meter(pc,TD_HEX[k])}<span>${pct(D.T[k].v,D.tot)}</span></div></td><td class="n">${brl(D.T[k].v)}</td><td class="n">${int(D.T[k].n)}</td><td class="n">${int(D.T[k].apps)}</td></tr>`}).join('')}
    </tbody><tfoot><tr><td>Total</td><td><div class="part"><span class="meter"><i style="width:100%;background:#1b2430"></i></span><span>100%</span></div></td><td class="n">${brl(D.tot)}</td><td class="n">${int(D.nL)}</td><td class="n">${int(D.R.length)}</td></tr></tfoot></table>`;
  const barra=`<div class="bar">${cols.filter(([k])=>D.T[k].v>0).map(([k])=>`<i style="width:${(D.T[k].v/(D.tot||1)*100).toFixed(2)}%;background:${TD_HEX[k]}"></i>`).join('')}</div>`;
  // 2. por aplicação
  const resApp=`<table class="t zebra"><thead><tr><th style="width:74px">Prefixo</th><th>Aplicação</th><th class="n" style="width:44px">Lanç.</th>${multi?cols.map(([k,n])=>`<th class="n">${sw(k)}${esc(n)}</th>`).join(''):''}<th class="n" style="width:84px">${multi?'Total':rot}</th><th class="n" style="width:44px">%</th></tr></thead><tbody>
    ${D.R.map(r=>`<tr><td><span class="pf">${pl(r.a)}</span></td><td>${esc(r.a.d)}${r.a.extra?`<div class="mut">${esc(r.a.extra)}</div>`:''}</td><td class="n">${int(r.L.length)}</td>${multi?cols.map(([k])=>`<td class="n${r.pt[k]?'':' vz'}">${r.pt[k]?brl(r.pt[k]):'—'}</td>`).join(''):''}<td class="n strong">${brl(r.v)}</td><td class="n">${pct(r.v,D.tot)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td colspan="2">Total · ${int(D.R.length)} aplicaç${D.R.length===1?'ão':'ões'}</td><td class="n">${int(D.nL)}</td>${multi?cols.map(([k])=>`<td class="n">${brl(D.T[k].v)}</td>`).join(''):''}<td class="n">${brl(D.tot)}</td><td class="n">100%</td></tr></tfoot></table>`;
  // 3. itens / lançamentos de cada aplicação
  const entPl=x=>x?pill(x.k,x.t)+(x.saldoCanc?'<div class="mut">saldo cancelado</div>':''):'';
  const valItem=x=>x.ls.length?brl(x.v):`<span class="obs">${x.e.agrup?'apropriado (agrupado)':'a apropriar'}</span>`;
  const tdCel=(k,sub)=>`<td class="nw">${sw(k)}${esc(TD_NOME[k])}${sub?`<div class="mut">${esc(sub)}</div>`:''}</td>`;
  const ins=(cod,n)=>`<span class="cod">${esc(cod)}</span>${esc(n)}`;
  const itensTab=r=>`<table class="t det"><thead><tr><th style="width:46px">SC</th><th style="width:66px">Data</th><th style="width:18%">Insumo</th><th>Detalhe</th>${multi?'<th style="width:116px">Tipo</th>':''}<th class="n" style="width:50px">Qtd</th><th class="n" style="width:58px">Entregue</th><th style="width:94px">Entrega</th><th style="width:52px">Pedido</th><th style="width:13%">Fornecedor</th><th style="width:64px">NF</th><th class="n" style="width:84px">${rot}</th></tr></thead><tbody>
      ${r.I.map(x=>{const e=x.e,p=e.p;return `<tr><td class="nw strong">${esc(e.it.s.n)}</td><td class="nw">${brDt(e.it.s.dt)}</td><td>${ins(e.it.cod,e.it.ins)}</td><td>${esc(e.it.det)}</td>${multi?tdCel(x.td,x.tdSub):''}<td class="n">${nf(e.it.qa)} ${esc(e.it.un)}</td><td class="n">${p?nf(p.qe):''}</td><td>${entPl(e.ent)}</td><td class="nw">${p&&p.ped?esc(p.ped):''}</td><td>${p?esc(p.forn||''):''}</td><td class="nw">${p?p.nfs.map(n=>esc(n.n)+(n.d?`<div class="mut">${esc(n.d)}</div>`:'')).join(''):''}</td><td class="n">${valItem(x)}</td></tr>`}).join('')}
      ${r.S.map(l=>`<tr><td class="mut">—</td><td></td><td>${ins(l.cod,l.ins)}</td><td>${esc(l.det)}</td>${multi?tdCel(l.td,l.tdSub):''}<td class="n">${nf(st.met==='c'?l.qC:l.qA)} ${esc(l.un)}</td><td></td><td>${pill('ok','apropriado')}<div class="mut">sem SC ligada</div></td><td></td><td></td><td></td><td class="n">${brl(V(l))}</td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="${multi?11:10}">Total da aplicação</td><td class="n">${brl(r.v)}</td></tr></tfoot></table>`;
  const lancTab=r=>`<table class="t det"><thead><tr><th style="width:27%">Insumo</th><th>Detalhe</th>${multi?'<th style="width:104px">Tipo de despesa</th>':''}<th style="width:15%">Unidade construtiva</th><th class="n" style="width:70px">${qtdRot}</th><th class="n" style="width:84px">${rot}</th></tr></thead><tbody>
      ${r.L.map(l=>`<tr><td>${ins(l.cod,l.ins)}</td><td>${esc(l.det)}</td>${multi?tdCel(l.td,l.tdSub):''}<td class="mut">${esc(l.uni)}</td><td class="n">${nf(st.met==='c'?l.qC:l.qA)} ${esc(l.un)}</td><td class="n">${brl(V(l))}</td></tr>`).join('')}
      </tbody><tfoot><tr><td colspan="${multi?5:4}">Total da aplicação</td><td class="n">${brl(r.v)}</td></tr></tfoot></table>`;
  const det=!anal?'':D.R.map((r,i)=>{
    const nI=r.I.length+r.S.length,nNe=r.I.length-r.nEnt;
    const meta=D.cruz?`${int(nI)} ite${nI===1?'m':'ns'}${nNe?` · <span class="ne">${int(nNe)} não entregue${nNe===1?'':'s'}</span>`:' · todos entregues'}`:`${int(r.L.length)} lançamento${r.L.length===1?'':'s'}`;
    const sub=multi?cols.filter(([k])=>r.pn[k]).map(([k,n])=>`<span>${sw(k)}${esc(n)} <b>${brl(r.pt[k])}</b> <em>${pct(r.pt[k],r.v)}</em></span>`).join(''):'';
    return `<section class="app${quebra&&i?' qb':''}"><div class="ah"><span class="plate">${pl(r.a)}</span><div class="an"><div class="nm">${esc(r.a.d)}</div><div class="mut">${esc(r.a.tipo)}${r.a.extra?' · '+esc(r.a.extra):''}</div></div><div class="av"><div class="vl">${brl(r.v)}</div><div class="mut">${meta}</div></div></div>
      ${sub?`<div class="eq">${sub}</div>`:''}${D.cruz?itensTab(r):lancTab(r)}</section>`}).join('');
  const ficha=relFiltros(tds).map(([k,v])=>`<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
  const doc=`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>
    @page{size:A4 ${anal&&D.cruz||cols.length>3?'landscape':'portrait'};margin:12mm 11mm 14mm;
      @bottom-left{content:"RAF · ${esc(titulo)} · emitido em ${emitido}";font:7pt Inter,"Segoe UI",Arial,sans-serif;color:#7b8594;}
      @bottom-right{content:"Página " counter(page) " de " counter(pages);font:7pt Inter,"Segoe UI",Arial,sans-serif;color:#7b8594;}}
    *{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
    :root{--ink:#1b2430;--ink2:#465162;--mut:#7b8594;--line:#e3e7ec;--line2:#c4ccd5;--band:#f4f6f8;--acc:#c58a00;}
    body{font-family:Inter,"Segoe UI",Roboto,Arial,sans-serif;font-size:8pt;line-height:1.38;color:var(--ink);margin:0;}
    .top{display:flex;align-items:center;gap:14px;padding-bottom:8px;border-bottom:1.5pt solid var(--ink);}
    .top img{height:30px;width:auto;}
    .top .sep{width:1px;align-self:stretch;background:var(--line2);}
    .top .ti{flex:1;min-width:0;}
    .top .ey{font-size:6.8pt;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--acc);}
    .top h1{font-size:15pt;line-height:1.15;margin:1px 0 0;font-weight:700;letter-spacing:-.01em;}
    .top .em{text-align:right;font-size:7pt;color:var(--mut);line-height:1.5;}
    .top .em b{display:block;color:var(--ink2);font-size:7.6pt;}
    .ficha{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px 18px;padding:8px 0 9px;border-bottom:1px solid var(--line);margin-bottom:10px;}
    .ficha span{display:block;font-size:6.3pt;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);}
    .ficha b{display:block;font-weight:500;font-size:7.8pt;color:var(--ink);}
    .kp{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr;border:1px solid var(--line2);border-radius:5px;margin:0 0 4px;overflow:hidden;}
    .kp div{padding:7px 12px;}
    .kp div+div{border-left:1px solid var(--line);}
    .kp span{display:block;font-size:6.4pt;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);}
    .kp b{display:block;font-size:12pt;font-weight:700;font-variant-numeric:tabular-nums;margin-top:1px;}
    .kp div:first-child{background:var(--band);} .kp div:first-child b{font-size:14pt;}
    h2{display:flex;align-items:center;gap:8px;font-size:8.6pt;font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin:16px 0 7px;color:var(--ink);break-after:avoid;}
    h2 b{display:inline-grid;place-items:center;width:16px;height:16px;border-radius:50%;background:var(--ink);color:#fff;font-size:7.4pt;letter-spacing:0;}
    h2::after{content:"";flex:1;height:1px;background:var(--line2);}
    .mut{color:var(--mut);font-size:6.9pt;line-height:1.35;}
    .dot{display:inline-block;width:7px;height:7px;border-radius:2px;margin-right:5px;vertical-align:.5px;}
    .bar{display:flex;height:6px;border-radius:3px;overflow:hidden;margin:0 0 6px;background:var(--line);}
    .bar i{display:block;height:100%;}
    .bar i+i{border-left:1.5px solid #fff;}
    .part{display:flex;align-items:center;gap:8px;}
    .part span:last-child{width:38px;text-align:right;font-variant-numeric:tabular-nums;color:var(--ink2);}
    .meter{flex:1;height:5px;border-radius:3px;background:var(--line);overflow:hidden;display:block;}
    .meter i{display:block;height:100%;border-radius:3px;}
    table.t{width:100%;border-collapse:collapse;font-size:inherit;}
    th{font-size:6.3pt;font-weight:600;text-transform:uppercase;letter-spacing:.07em;color:var(--ink2);text-align:left;background:var(--band);border-top:1px solid var(--line2);border-bottom:1px solid var(--line2);padding:4px 5px;vertical-align:bottom;}
    td{padding:4px 5px;border-bottom:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere;}
    table.zebra tbody tr:nth-child(even) td{background:#fafbfc;}
    tr{break-inside:avoid;}
    thead{display:table-header-group;} tfoot{display:table-row-group;}
    tfoot td{font-weight:700;background:var(--band);border-top:1px solid var(--ink);border-bottom:1px solid var(--line2);}
    tr.zero td{color:var(--mut);}
    .n{text-align:right;} td.n{white-space:nowrap;font-variant-numeric:tabular-nums;}
    td.vz{color:#b6bdc6;}
    .nw{white-space:nowrap;overflow-wrap:normal;}
    .strong{font-weight:600;}
    .pf{display:inline-block;font:600 7.2pt Consolas,"Courier New",monospace;border:1px solid var(--line2);border-radius:3px;padding:0 4px;color:var(--ink);white-space:nowrap;}
    .cod{font:6.8pt Consolas,"Courier New",monospace;color:var(--mut);margin-right:4px;}
    .obs{font-style:italic;color:var(--mut);}
    .pill{display:inline-block;font-size:6.5pt;font-weight:600;padding:1px 6px;border-radius:8px;white-space:nowrap;background:#eef0f3;color:var(--ink2);}
    .pill.ok{background:#e5f3ea;color:#1f7a4d;} .pill.warn{background:#fdf0d3;color:#8a5a00;} .pill.bad{background:#fbe6e3;color:#a1261b;}
    .app{margin:0 0 14px;}
    .app.qb{break-before:page;}
    .ah{display:flex;gap:12px;align-items:center;background:var(--band);border:1px solid var(--line2);border-left:3px solid var(--acc);border-radius:4px;padding:7px 10px;margin-bottom:5px;break-after:avoid;}
    .plate{font:700 8.4pt Consolas,"Courier New",monospace;letter-spacing:.04em;background:var(--ink);color:#fff;border-radius:3px;padding:3px 8px;white-space:nowrap;}
    .an{flex:1;min-width:0;} .nm{font-size:9.4pt;font-weight:700;line-height:1.25;}
    .av{text-align:right;white-space:nowrap;} .vl{font-size:11pt;font-weight:700;font-variant-numeric:tabular-nums;}
    .av .ne{color:#a1261b;font-weight:600;}
    .eq{display:flex;flex-wrap:wrap;gap:2px 16px;font-size:7.2pt;color:var(--ink2);margin:0 2px 5px;break-after:avoid;}
    .eq em{font-style:normal;color:var(--mut);}
    table.det{table-layout:fixed;}
    table.det th{background:#fff;border-top:0;}
    .foot{margin-top:14px;padding-top:6px;border-top:1px solid var(--line);font-size:6.8pt;color:var(--mut);}
  </style></head><body>
    <header class="top"><img src="${logo}" alt="RAF" onerror="this.remove();document.querySelector('.sep').remove()"><span class="sep"></span>
      <div class="ti"><div class="ey">Frotas · Consumo por aplicação</div><h1>${esc(titulo)}</h1></div>
      <div class="em"><b>Emitido em ${emitido}</b>${int(D.R.length)} aplicaç${D.R.length===1?'ão':'ões'} · ${int(D.nL)} lançamento${D.nL===1?'':'s'}</div></header>
    <div class="ficha">${ficha}</div>
    <div class="kp"><div><span>${rot}</span><b>${brl(D.tot)}</b></div><div><span>Aplicações</span><b>${int(D.R.length)}</b></div><div><span>Lançamentos</span><b>${int(D.nL)}</b></div><div><span>Insumos distintos</span><b>${int(D.ins)}</b></div></div>
    ${h2('Resumo por tipo de despesa')}${barra}${resTd}
    ${h2('Resumo por aplicação')}${resApp}
    ${anal?h2(D.cruz?'Itens por aplicação — solicitação, pedido e nota fiscal':'Lançamentos por aplicação',quebra?' style="break-before:page"':'')+det:''}
    <div class="foot">Fonte: relatório Apropriações de Insumos do Sienge${D.cruz?', cruzado com o relatório de solicitações e com os pedidos e notas fiscais do painel':''}. O tipo de despesa é classificado pelo nome e pelo detalhe do insumo.</div>
  </body></html>`;
  const fr=document.createElement('iframe');
  fr.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(fr);
  const d=fr.contentWindow.document;d.open();d.write(doc);d.close();
  relFechar();
  setTimeout(()=>{fr.contentWindow.focus();fr.contentWindow.print();setTimeout(()=>fr.remove(),1500)},350);
}
async function relExcel(){
  const x=relValida();if(!x)return;const {tds,D}=x;
  try{await garantirXLSX()}catch(e){$('cpaRelMsg').className='ctr-msg on err';$('cpaRelMsg').textContent=e.message;return}
  const anal=$('cpaRelNivel').value==='a',rot=st.met==='c'?'Valor consumido':'Valor apropriado',multi=D.tds.length>1;
  const filtros=[['Relatório',(anal?'Analítico':'Resumido')+' por aplicação'],['Emitido em',new Date().toLocaleString('pt-BR')],...relFiltros(tds),['Aplicações',D.R.length],['Lançamentos',D.nL],[rot,r2(D.tot)]].map(([k,v])=>({'Campo':k,'Valor':v}));
  const porTd=D.tds.map(([k,n])=>({'Tipo de despesa':n,[rot]:r2(D.T[k].v),'%':D.tot?r2(D.T[k].v/D.tot*100):0,'Lançamentos':D.T[k].n,'Aplicações':D.T[k].apps}));
  porTd.push({'Tipo de despesa':'Total',[rot]:r2(D.tot),'%':100,'Lançamentos':D.nL,'Aplicações':D.R.length});
  const apps=D.R.map(r=>Object.assign({'Prefixo':r.a.geral?'':r.a.p,'Aplicação':r.a.d,'Identificação':r.a.extra||'','Grupo':r.a.grupo,'Tipo':r.a.tipo,'Lançamentos':r.L.length},
    multi?Object.fromEntries(D.tds.map(([k,n])=>[n,r2(r.pt[k])])):{},{[multi?'Total':rot]:r2(r.v),'%':D.tot?r2(r.v/D.tot*100):0}));
  const wb=XLSX.utils.book_new();
  const ws=(rows,w)=>{const s=XLSX.utils.json_to_sheet(rows);if(w)s['!cols']=w.map(c=>({wch:c}));return s};
  XLSX.utils.book_append_sheet(wb,ws(filtros,[26,70]),'Filtros');
  XLSX.utils.book_append_sheet(wb,ws(porTd,[24,18,8,13,12]),'Por tipo de despesa');
  XLSX.utils.book_append_sheet(wb,ws(apps,[11,48,28,22,40,12]),'Por aplicação');
  if(anal){
    const L=[];D.R.forEach(r=>r.L.forEach(l=>L.push(Object.assign({'Prefixo':r.a.geral?'':r.a.p,'Aplicação':r.a.d,'Obra':l.obraNome,'Unidade construtiva':l.uni,'Cód. insumo':l.cod,'Insumo':l.ins,'Detalhe':l.det,'Tipo de despesa':TD_NOME[l.td],'Subtipo':l.tdSub||'','Un.':l.un,
      [st.met==='c'?'Qtd. consumida':'Qtd. apropriada']:st.met==='c'?l.qC:l.qA,[rot]:r2(V(l))},
      D.cruz?{'SC':l.sc?+l.sc.n:'','Data SC':l.sc?brDt(l.sc.dt):'','Ligação':l.sc?(l.scProv?'Provável':'Confere'):'','Pedido':l.ped&&l.ped.ped?l.ped.ped:'','Fornecedor':l.ped?l.ped.forn||'':'','NF':l.ped?l.ped.nfs.map(n=>n.n).join(', '):'','Entrega':l.ped?l.ped.ent||'':''}:{}))));
    if(D.cruz){
      const I=[];D.R.forEach(r=>{
        r.I.forEach(x=>{const e=x.e,p=e.p;I.push({'Prefixo':r.a.geral?'':r.a.p,'Aplicação':r.a.d,'SC':+e.it.s.n,'Data SC':brDt(e.it.s.dt),'Solicitante':e.it.s.sol||'','Cód. insumo':e.it.cod,'Insumo':e.it.ins,'Detalhe':e.it.det,'Tipo de despesa':TD_NOME[x.td],'Subtipo':x.tdSub||'',
          'Qtd.':e.it.qa,'Un.':e.it.un,'Entregue':p?p.qe:'','Entrega':e.ent?e.ent.t+(e.ent.saldoCanc?' (saldo cancelado)':''):'','Pedido':p&&p.ped?p.ped:'','Fornecedor':p?p.forn||'':'','NF':p?p.nfs.map(n=>n.n).join(', '):'','Data NF':p?p.nfs.map(n=>n.d).filter(Boolean).join(', '):'',
          [rot]:x.ls.length?r2(x.v):'','Situação do valor':x.ls.length?'':x.e.agrup?'Apropriado (agrupado)':'A apropriar'})});
        r.S.forEach(l=>I.push({'Prefixo':r.a.geral?'':r.a.p,'Aplicação':r.a.d,'SC':'','Data SC':'','Solicitante':'','Cód. insumo':l.cod,'Insumo':l.ins,'Detalhe':l.det,'Tipo de despesa':TD_NOME[l.td],'Subtipo':l.tdSub||'',
          'Qtd.':st.met==='c'?l.qC:l.qA,'Un.':l.un,'Entregue':'','Entrega':'apropriado (sem SC ligada)','Pedido':'','Fornecedor':'','NF':'','Data NF':'',[rot]:r2(V(l)),'Situação do valor':''}))});
      XLSX.utils.book_append_sheet(wb,ws(I,[11,40,9,11,18,11,36,36,20,14,8,6,9,22,10,30,14,12,15,22]),'Itens');
    }
    XLSX.utils.book_append_sheet(wb,ws(L,[11,40,22,26,11,36,36,20,14,6,13,15,9,11,9,10,30,14,16]),'Lançamentos');
  }
  const nomeTd=tds.length===TDESP.length?'todos':tds.join('-');
  XLSX.writeFile(wb,`relatorio_aplicacao_${nomeTd}_${new Date().toISOString().slice(0,10)}.xlsx`);
  relFechar();
}

/* ---------- eventos ---------- */
let tm;
$('cpaQ').addEventListener('input',e=>{clearTimeout(tm);tm=setTimeout(()=>{st.q=e.target.value;render()},200)});
[['cpaObra','obra'],['cpaUni','uni'],['cpaGrupo','grupo'],['cpaTp','tp'],['cpaTd','td']].forEach(([id,k])=>{
  if(window.msMontar)window.msMontar($(id));
  $(id).addEventListener('change',e=>{st[k]=[...e.target.selectedOptions].map(o=>o.value).filter(Boolean);render()})});
$('cpaTdGrid').addEventListener('click',e=>{const b=e.target.closest('[data-td]');if(!b)return;const k=b.dataset.td;st.td=st.td.includes(k)?st.td.filter(x=>x!==k):[...st.td,k];if(st.td.length===TDESP.length)st.td=[];render()});
const setPer=o=>{st.per=Object.assign({},st.per,o);render()};
$('cpaPerRef').addEventListener('change',e=>setPer({ref:e.target.value}));
$('cpaPerAt').addEventListener('change',e=>{const v=e.target.value;if(v==='custom'){$('cpaDe').focus();return}const r=atalhoPer(v);setPer(r?{de:r[0],ate:r[1]}:{de:'',ate:''})});
$('cpaDe').addEventListener('change',e=>setPer({de:e.target.value}));
$('cpaAte').addEventListener('change',e=>setPer({ate:e.target.value}));
$('cpaLimpar').addEventListener('click',()=>{st.q='';$('cpaQ').value='';MULTI.forEach(k=>st[k]=[]);st.per={ref:st.per.ref,de:'',ate:''};render()});
const setMet=m=>{st.met=m;document.querySelectorAll('#cpaMet button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.m===m)))};
setMet(st.met);
$('cpaMet').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;setMet(b.dataset.m);salvarUi();render()});
$('cpaSort').value=st.sort;$('cpaGerais').checked=st.gerais;
$('cpaSort').addEventListener('change',e=>{st.sort=e.target.value;salvarUi();render()});
$('cpaGerais').addEventListener('change',e=>{st.gerais=e.target.checked;salvarUi();render()});
const escolher=el=>{st.sel=el.dataset.k;st.limite=60;st.limiteSel=st.sel;$('cpaLista').querySelectorAll('.cpa-row').forEach(x=>x.classList.toggle('on',x===el));detalhe();if(innerWidth<1100)$('cpaDet').scrollIntoView({behavior:'smooth',block:'start'})};
$('cpaLista').addEventListener('click',e=>{const el=e.target.closest('.cpa-row');if(el)escolher(el)});
$('cpaLista').addEventListener('keydown',e=>{const el=e.target.closest('.cpa-row');if(el&&(e.key==='Enter'||e.key===' ')){e.preventDefault();escolher(el)}});
$('cpaDet').addEventListener('click',e=>{const n=e.target.closest('[data-naoent]');if(n){st.naoEnt=n.dataset.naoent==='1';if(st.naoEnt&&st.tab==='nf')st.tab='sc';detalhe();return}
  const b=e.target.closest('[data-t]');if(b){st.tab=b.dataset.t;detalhe();return}if(e.target.closest('[data-mais]')){st.limite+=60;detalhe()}});
$('cpaBases').addEventListener('click',e=>{const b=e.target.closest('[data-rm]');if(b)remover(b.dataset.rm)});
$('cpaArq').onchange=e=>{const f=[...e.target.files];e.target.value='';if(f.length)importar(f)};
$('cpaArqSc').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)importarSolicitacoes(f)};
$('cpaExp').onclick=exportar;
$('cpaRel').onclick=relAbrir;
$('cpaRelImp').onclick=relImprimir;
$('cpaRelXls').onclick=relExcel;
$('cpaRelModal').addEventListener('click',e=>{if(e.target===e.currentTarget||e.target.closest('[data-relx]'))relFechar()});
$('cpaRelModal').addEventListener('keydown',e=>{if(e.key==='Escape')relFechar()});
$('cpaRelPf').addEventListener('change',relPfConta);
['cpaRelRef','cpaRelDe','cpaRelAte'].forEach(id=>$(id).addEventListener('change',relPerAj));
$('cpaRelPerX').addEventListener('click',()=>{$('cpaRelDe').value='';$('cpaRelAte').value='';relPerAj()});
$('cpaRelPfQ').addEventListener('input',e=>{const q=up(e.target.value.trim()),qf=q.replace(/[^A-Z0-9]/g,'');$('cpaRelPf').querySelectorAll('label').forEach(l=>{const t=l.dataset.q;l.hidden=!!q&&!t.includes(q)&&!(qf.length>=2&&t.replace(/[^A-Z0-9]/g,'').includes(qf))})});
$('cpaRelModal').addEventListener('click',e=>{const b=e.target.closest('[data-pf]');if(!b)return;const on=b.dataset.pf==='1';$('cpaRelPf').querySelectorAll('label').forEach(l=>{if(!l.hidden)l.querySelector('input').checked=on});relPfConta()});
$('cpaRelTodos').addEventListener('change',e=>$('cpaRelTd').querySelectorAll('input').forEach(i=>i.checked=e.target.checked));
$('cpaRelTd').addEventListener('change',()=>{const I=[...$('cpaRelTd').querySelectorAll('input')];$('cpaRelTodos').checked=I.every(i=>i.checked)});
document.addEventListener('perfil-atualizado',()=>{geracao++;carregado=false;carregando=null;OBRAS.clear();SCX=null;versao++;
  if(!temAcesso()&&['tab-frotas','tab-consumo'].some(id=>$(id).classList.contains('active'))){const ini=window.primeiraAbaLiberada&&window.primeiraAbaLiberada();if(ini)ini.click();return}
  render();renderDash()});


/* ---------- dashboard de apropriação (abertura do menu Frotas) ---------- */
const DS={obra:'',met:'a',gerais:false};
try{const s=JSON.parse(localStorage.getItem('cpa-dash')||'{}');if(s.met)DS.met=s.met;if(s.gerais!=null)DS.gerais=s.gerais}catch(e){}
const salvarDash=()=>{try{localStorage.setItem('cpa-dash',JSON.stringify({met:DS.met,gerais:DS.gerais}))}catch(e){}};
const dCharts={};
const corVar=n=>getComputedStyle($('tab-frotas')).getPropertyValue(n).trim()||'#888';
const brlK=v=>{const a=Math.abs(v||0);if(a>=1e6)return 'R$ '+(v/1e6).toLocaleString('pt-BR',{maximumFractionDigits:1})+' mi';if(a>=1e3)return 'R$ '+(v/1e3).toLocaleString('pt-BR',{maximumFractionDigits:0})+' mil';return brl0(v)};
function irAplicacao(o){
  Object.assign(st,{q:'',uni:[],grupo:[],tp:[],td:[],per:{ref:st.per.ref,de:'',ate:''},naoEnt:false,obra:lista(DS.obra),met:DS.met,gerais:DS.gerais},o||{});
  MULTI.forEach(k=>st[k]=lista(st[k]));
  if(o&&o.sel)st.tab='sc';
  $('cpaQ').value=st.q;setMet(st.met);$('cpaGerais').checked=st.gerais;$('cpaSort').value=st.sort;
  const b=document.querySelector('.tab-btn[data-tab="consumo"]');if(b)b.click();
  window.scrollTo({top:0,behavior:'smooth'});
}
// agrega com os filtros do dashboard (sem mexer nos filtros da aba Aplicação)
function linhasDash(){
  const guarda=Object.assign({},st);
  Object.assign(st,{q:'',obra:lista(DS.obra),uni:[],grupo:[],tp:[],td:[],per:{ref:'sc',de:'',ate:''},met:DS.met});
  const B=base(),L=B.apps.filter(a=>DS.gerais||!a.geral).map(agg).filter(r=>r.L.length);
  Object.keys(st).forEach(k=>delete st[k]);Object.assign(st,guarda);
  return {B,L};
}
function graficoBarras(key,canvasId,labels,datasets,o){
  if(dCharts[key]){dCharts[key].destroy();delete dCharts[key]}
  const el=$(canvasId);if(!el)return;
  el.parentElement.style.height=Math.max(160,labels.length*(o.alt||30)+40)+'px';
  const empilhado=datasets.length>1;
  dCharts[key]=new Chart(el,{type:'bar',data:{labels,datasets:datasets.map(d=>Object.assign({borderRadius:4,borderSkipped:false,maxBarThickness:22,borderColor:corVar('--cpa-surface'),borderWidth:empilhado?{right:2}:0},d))},
    options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,layout:{padding:{right:empilhado?8:70}},
      onClick:(e,els)=>{if(els.length&&o.clique)o.clique(els[0].index,els[0].datasetIndex)},
      onHover:(e,els)=>{e.native.target.style.cursor=els.length&&o.clique?'pointer':'default'},
      plugins:{legend:{display:empilhado,position:'bottom'},
        tooltip:{callbacks:{label:c=>` ${c.dataset.label?c.dataset.label+': ':''}${brl(c.parsed.x)}`,footer:o.rodape||undefined}},
        datalabels:empilhado?{display:false}:{display:true,anchor:'end',align:'end',offset:4,clamp:true,clip:false,color:corVar('--cpa-ink'),font:{weight:'600',size:11},formatter:v=>brlK(v)}},
      scales:{x:{stacked:empilhado,grid:{color:corVar('--cpa-grid')},border:{display:false},ticks:{callback:v=>brlK(v),maxTicksLimit:6}},
        y:{stacked:empilhado,grid:{display:false},border:{display:false},ticks:{color:corVar('--cpa-ink'),font:{size:11.5},autoSkip:false}}}}});
}
function renderDash(){
  if(!$('tab-frotas').classList.contains('active'))return;
  if(!temAcesso()){$('fdCorpo').style.display='none';$('fdFontes').innerHTML='';$('fdVazio').style.display='';$('fdVazio').innerHTML=SEM_ACESSO;return}
  if(typeof Chart==='undefined'){setTimeout(renderDash,800);return}
  prepararGraficos();
  if(!carregado){if(!carregando)carregando=carregar().catch(e=>{console.error(e);carregado=true}).then(()=>{carregando=null;renderDash();render()});
    $('fdCorpo').style.display='none';$('fdVazio').style.display='';$('fdVazio').innerHTML='<div class="es-icon">⏳</div><h3>Carregando…</h3><p>Buscando as apropriações importadas.</p>';return}
  if(!OBRAS.size){$('fdCorpo').style.display='none';$('fdVazio').style.display='';
    $('fdVazio').innerHTML='<div class="es-icon">🚜</div><h3>Nenhuma apropriação importada</h3><p>Importe o relatório <b>Apropriações de Insumos</b> do Sienge na aba <b>Aplicação</b> (menu Frotas). O dashboard é montado com essas apropriações e, se houver, com as solicitações e os pedidos do painel.</p><p><button type="button" class="btn small primary" id="fdIrImp">Ir para Aplicação</button></p>';
    $('fdIrImp').onclick=()=>irAplicacao();return}
  $('fdVazio').style.display='none';$('fdCorpo').style.display='';
  // filtros
  const obras=[...OBRAS.values()].map(x=>[x.obra,x.obra_nome]).sort((a,b)=>a[1].localeCompare(b[1],'pt-BR',{numeric:true}));
  if(DS.obra&&!OBRAS.has(DS.obra))DS.obra='';
  $('fdObra').innerHTML='<option value="">Todas as obras</option>'+obras.map(([v,t])=>`<option value="${esc(v)}"${v===DS.obra?' selected':''}>${esc(t)}</option>`).join('');
  document.querySelectorAll('#fdMet button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.m===DS.met)));
  $('fdGerais').checked=DS.gerais;
  $('fdFontes').innerHTML=[...OBRAS.values()].map(x=>`<b>${esc(x.obra_nome)}</b> · ${esc(x.periodo||'')}`).join(' · ')+(SCX?` · solicitações ${esc(SCX.periodo||'')}`:' · sem relatório de solicitações (importe na aba Aplicação para ligar SC, pedido e NF)');
  const {B,L}=linhasDash(),met=DS.met,V2=x=>met==='c'?x.vC:x.vA,rot=met==='c'?'consumido':'apropriado';
  // indicadores
  let vA=0,vC=0,vSc=0,vPref=0,nIt=0,nEnt=0,nApr=0;const unis=new Set();
  L.forEach(r=>{vA+=r.vA;vC+=r.vC;r.L.forEach(l=>unis.add(l.obra+'§'+l.uni));if(!r.a.geral){vPref+=r.vA;vSc+=r.vSc}nIt+=r.nItens;nEnt+=r.nEnt;nApr+=r.apr.length});
  const card=(cls,l,v,f,attrs)=>`<div class="kpi-card ${cls}${attrs?' fd-clk':''}"${attrs||''}><p class="kpi-label">${l}</p><div class="kpi-value">${v}</div><p class="kpi-foot">${f}</p></div>`;
  $('fdKpis').innerHTML=card('c-total','Valor apropriado',brlK(vA),brl(vA))+card('c-crit','Valor consumido',brlK(vC),vA?Math.round(vC/vA*100)+'% do apropriado':'—')+
    card('c-solic','Aplicações',int(L.filter(r=>!r.a.geral).length),'equipamentos e veículos com apropriação')+card('c-ped','Unidades construtivas',int(unis.size),'onde houve apropriação')+
    (B.cruzado?card('c-late','Ligado a solicitação',(vPref?Math.round(vSc/vPref*100):0)+'%','do valor com prefixo')+
      card('c-late','Itens não entregues',int(nIt-nEnt),'de '+int(nIt)+' itens das SCs · clique para ver',' data-fd="naoent" title="Ver as aplicações com itens não entregues"')+
      card('c-ped','A apropriar',int(nApr),'itens de SC ainda sem apropriação'):card('c-late','Solicitações','—','importe as solicitações na aba Aplicação'));
  // por tipo de despesa
  const TT=TDESP.map(([k,n])=>({k,n,v:L.reduce((t,r)=>t+V2(r.pt[k]),0),c:corVar('--td-'+k)})).filter(x=>x.v);
  const totT=TT.reduce((t,x)=>t+x.v,0)||1;
  graficoBarras('tipo','fdChTipo',TT.map(x=>x.n),[{label:'',data:TT.map(x=>x.v),backgroundColor:TT.map(x=>x.c)}],
    {alt:34,clique:i=>irAplicacao({td:TT[i].k}),rodape:its=>((its[0].parsed.x/totT)*100).toFixed(1).replace('.',',')+'% do total · clique para ver as aplicações'});
  // maiores aplicações, por tipo
  const top=L.filter(r=>!r.a.geral).sort((x,y)=>y.v-x.v).slice(0,12);
  graficoBarras('apps','fdChApps',top.map(r=>r.a.p+' · '+r.a.d.slice(0,28)+(r.a.d.length>28?'…':'')),
    TDESP.filter(([k])=>top.some(r=>V2(r.pt[k]))).map(([k,n])=>({label:n,data:top.map(r=>V2(r.pt[k])),backgroundColor:corVar('--td-'+k)})),
    {alt:28,clique:i=>irAplicacao({sel:top[i].a.k,q:top[i].a.p}),rodape:its=>'Total da aplicação: '+brl(top[its[0].dataIndex].v)+' · clique para abrir'});
  $('fdAppsSub').textContent=`as ${top.length} de maior valor ${rot}, divididas por tipo de despesa`;
  // por grupo de equipamento
  const mg=new Map();L.forEach(r=>r.L.forEach(l=>{const k=l.a.geral?'Subetapas gerais':l.grupo;mg.set(k,(mg.get(k)||0)+(met==='c'?l.vC:l.vA))}));
  const G=[...mg].filter(x=>x[1]).sort((a,b)=>b[1]-a[1]);
  graficoBarras('grupo','fdChGrupo',G.map(x=>x[0].length>34?x[0].slice(0,33)+'…':x[0]),[{label:'',data:G.map(x=>x[1]),backgroundColor:corVar('--cpa-viz')}],{alt:32,clique:i=>{if(G[i][0]!=='Subetapas gerais')irAplicacao({grupo:G[i][0]})}});
  // por unidade construtiva
  const mu=new Map();L.forEach(r=>r.L.forEach(l=>{mu.set(l.uni,(mu.get(l.uni)||0)+(met==='c'?l.vC:l.vA))}));
  const U2=[...mu].filter(x=>x[1]).sort((a,b)=>b[1]-a[1]).slice(0,10);
  graficoBarras('uni','fdChUni',U2.map(x=>x[0].length>34?x[0].slice(0,33)+'…':x[0]),[{label:'',data:U2.map(x=>x[1]),backgroundColor:corVar('--cpa-viz')}],{alt:28,clique:i=>irAplicacao({uni:U2[i][0]})});
  // maiores insumos
  const mi=new Map();L.forEach(r=>r.L.forEach(l=>{const k=l.cod;let x=mi.get(k);if(!x){x={cod:l.cod,ins:l.ins,td:l.td,tdSub:l.tdSub,v:0,q:0,un:l.un,apps:new Set()};mi.set(k,x)}x.v+=met==='c'?l.vC:l.vA;x.q+=met==='c'?l.qC:l.qA;x.apps.add(r.a.k)}));
  const I=[...mi.values()].filter(x=>x.v).sort((a,b)=>b.v-a.v).slice(0,15);
  $('fdInsumos').innerHTML=`<thead><tr><th>Insumo</th><th>Tipo</th><th class="num">Aplicações</th><th class="num">Valor ${rot}</th><th class="num">%</th></tr></thead><tbody>
    ${I.map(x=>`<tr data-ins="${esc(String(x.cod))}" title="Ver as aplicações com este insumo"><td><span class="cpa-cod">${x.cod}</span> ${esc(x.ins)}</td><td>${tdTag(x.td,x.tdSub)}</td><td class="num">${int(x.apps.size)}</td><td class="num">${brl(x.v)}</td><td class="num">${(x.v/(totT)*100).toFixed(1).replace('.',',')}%</td></tr>`).join('')}</tbody>`;
}
$('fdObra').addEventListener('change',e=>{DS.obra=e.target.value;renderDash()});
$('fdMet').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;DS.met=b.dataset.m;salvarDash();renderDash()});
$('fdGerais').addEventListener('change',e=>{DS.gerais=e.target.checked;salvarDash();renderDash()});
$('fdKpis').addEventListener('click',e=>{if(e.target.closest('[data-fd="naoent"]'))irAplicacao({sort:'ne'})});
$('fdInsumos').addEventListener('click',e=>{const tr=e.target.closest('[data-ins]');if(tr)irAplicacao({q:tr.dataset.ins})});
$('fdIrApl').onclick=()=>irAplicacao();

window.CPA={show:render,dash:renderDash,refresh:()=>{render();renderDash()}};   // refresh: o relatório do painel mudou (render só desenha com a aba aberta)
})();
