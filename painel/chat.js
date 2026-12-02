/* ============================================================
   CHAT DO PAINEL (no jeito do WhatsApp)
   À esquerda a lista de conversas: o "Grupo do painel" (mensagens para
   todos) e uma conversa particular com cada usuário. À direita a conversa
   aberta. Cada mensagem leva o assunto (aba) do painel a que se refere.
   Tabela chat_mensagens no Supabase: o servidor grava autor, nome e data,
   e só entrega a cada usuário os assuntos que o perfil dele alcança
   (private.tema_liberado) — convidado não lê nem escreve em Contratos,
   CAP ou Crédito. Mensagem com destinatario_id é particular: só o autor e
   o destinatário a leem, e o servidor recusa enviar para quem não alcança
   o assunto. A lista de pessoas vem da função chat_destinatarios().
   Mensagens novas chegam em tempo real (Realtime); uma checagem a cada
   45 s cobre o caso de o tempo real estar indisponível.
   ============================================================ */
(function(){
  const SB = window.SB;
  const $ = (id)=>document.getElementById(id);
  const drawer = $('chatDrawer'), log = $('chatLog'), form = $('chatForm'), texto = $('chatTexto');
  const lista = $('chatLista'), conv = $('chatConv'), selAssunto = $('chatAssunto'), busca = $('chatBusca');
  const aviso = $('chatAviso'), btn = $('chatToggle'), badge = $('chatBadge');
  const CORES = { geral:'#8696A0', suprimentos:'#F5C433', fluxo:'#25D366', criticos:'#FF8A3D', cotacoes:'#53BDEB', contratos:'#A78BFA', cap:'#2FBF9F', creditos:'#F15C6D' };
  const CORES_AV = ['#F5C433','#53BDEB','#2FBF9F','#FF8A3D','#A78BFA','#F15C6D','#6CC24A','#5BC0EB','#F07167','#C9A227'];
  const PAGINA = 100, COLS = 'id,criado_em,autor_id,autor_nome,assunto,texto,destinatario_id,destinatario_nome';
  const GRUPO = 'grupo';
  let msgs = [];            // em ordem crescente de id
  let usuarios = [];        // [{id, nome, temas:[...]}] — todos menos eu
  let atual = null;         // conversa aberta: GRUPO, id de um usuário ou null
  let uid = null, canal = null, timer = null, temMais = false, indisponivel = false, enviando = false, assuntoManual = false;
  let lidos = {};           // { conversa: último id lido }

  const esc = (s)=>String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const aberto = ()=>document.body.classList.contains('chat-aberto');
  const estreito = ()=>window.matchMedia('(max-width:760px)').matches;
  const tabelaAusente = (err)=> !!err && (err.code === '42P01' || err.code === 'PGRST205' || /chat_mensagens/.test(err.message || '') && /not find|does not exist|schema cache/i.test(err.message || ''));
  const usuario = (id)=>usuarios.find(u=>u.id === id);
  const nomeTema = (t)=>window.TEMAS_PAINEL[t] || t;
  // Mensagem visível para mim (o servidor já filtra; isto cobre o Realtime e a troca de usuário)
  const minhaConversa = (m)=>!m.destinatario_id || m.autor_id === uid || m.destinatario_id === uid;
  // Conversa a que a mensagem pertence: o grupo ou a pessoa do outro lado
  const chave = (m)=>!m.destinatario_id ? GRUPO : (m.autor_id === uid ? m.destinatario_id : m.autor_id);
  function nomeDe(c){
    if(c === GRUPO) return 'Grupo do painel';
    const u = usuario(c); if(u) return u.nome;
    const m = msgs.slice().reverse().find(x=>chave(x) === c);
    return m ? (m.autor_id === c ? m.autor_nome : m.destinatario_nome) || 'Usuário' : 'Usuário';
  }

  function iniciais(nome){
    const p = String(nome || '?').trim().split(/\s+/).filter(Boolean);
    return ((p[0] || '?')[0] + (p.length > 1 ? p[p.length-1][0] : '')).toUpperCase();
  }
  function corDe(id){
    let h = 0; const s = String(id || '');
    for(let i=0;i<s.length;i++) h = (h*31 + s.charCodeAt(i)) >>> 0;
    return CORES_AV[h % CORES_AV.length];
  }
  const avatar = (c, cls)=> c === GRUPO
    ? `<div class="chat-av grupo ${cls||''}">👥</div>`
    : `<div class="chat-av ${cls||''}" style="--av:${corDe(c)}">${esc(iniciais(nomeDe(c)))}</div>`;

  function avisar(t){ aviso.textContent = t || ''; aviso.classList.toggle('on', !!t); }

  /* ---- lidas / não lidas, por conversa ---- */
  const chaveLidos = ()=>'painelChat.lidos.' + uid;
  function lerLidos(){
    try{
      const salvo = JSON.parse(localStorage.getItem(chaveLidos()) || 'null');
      if(salvo && typeof salvo === 'object') return salvo;
      const antigo = Number(localStorage.getItem('painelChat.lido.' + uid)) || 0;  // versão anterior: um só marcador
      return { _base: antigo };
    }catch(e){ return {}; }
  }
  function gravarLidos(){ try{ localStorage.setItem(chaveLidos(), JSON.stringify(lidos)); }catch(e){ /* sem armazenamento: vale só nesta sessão */ } }
  const lidoDe = (c)=>lidos[c] != null ? lidos[c] : (lidos._base || 0);
  const naoLidas = (c)=>msgs.filter(m=>m.autor_id !== uid && chave(m) === c && m.id > lidoDe(c));
  function todasNaoLidas(){ return msgs.filter(m=>m.autor_id !== uid && m.id > lidoDe(chave(m))); }
  function marcarLida(c){
    const ult = msgs.filter(m=>chave(m) === c).pop();
    if(ult && ult.id > lidoDe(c)){ lidos[c] = ult.id; gravarLidos(); }
  }
  // A conversa aberta conta como lida enquanto está na tela.
  function lendo(){ return atual && aberto() && !document.hidden && !(estreito() && !drawer.classList.contains('em-conversa')); }

  function pintarBadge(){
    const nl = uid ? todasNaoLidas() : [];
    const n = nl.length, particulares = nl.filter(m=>m.destinatario_id === uid).length;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.classList.toggle('on', n > 0);
    badge.classList.toggle('direta', particulares > 0);
    btn.title = n ? `${n} mensagem(ns) nova(s)${particulares ? ` — ${particulares} só para você` : ''}` : 'Abrir o chat do painel';
    document.title = n ? `(${n > 99 ? '99+' : n}) ${TITULO}` : TITULO;
  }

  /* ---- lista de conversas ---- */
  const horaCurta = (d)=>{
    const hoje = new Date(), ontem = new Date(); ontem.setDate(hoje.getDate()-1);
    if(d.toDateString() === hoje.toDateString()) return d.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' });
    if(d.toDateString() === ontem.toDateString()) return 'Ontem';
    return d.toLocaleDateString('pt-BR', { day:'2-digit', month:'2-digit' });
  };
  function renderLista(){
    if(indisponivel){ lista.innerHTML = '<div class="chat-lista-vazia">O chat ainda não foi ativado no servidor deste painel. Fale com um administrador.</div>'; return; }
    const termo = busca.value.trim().toLowerCase();
    const ultima = {};
    msgs.forEach(m=>{ ultima[chave(m)] = m; });
    const comMsg = Object.keys(ultima).filter(c=>c !== GRUPO).sort((a,b)=>ultima[b].id - ultima[a].id);
    const conversas = [GRUPO].concat(comMsg);
    const outros = usuarios.filter(u=>!ultima[u.id]).map(u=>u.id);
    const bate = (c)=>!termo || nomeDe(c).toLowerCase().includes(termo);
    const item = (c)=>{
      const m = ultima[c], n = naoLidas(c).length;
      let previa = c === GRUPO ? 'Mensagens para todos os usuários' : 'Conversa particular';
      if(m){
        const quem = m.autor_id === uid ? 'Você: ' : (c === GRUPO ? (m.autor_nome || 'Usuário').split(' ')[0] + ': ' : '');
        previa = quem + String(m.texto || '').replace(/\s+/g, ' ');
      }
      return `<button type="button" class="chat-it${c === atual ? ' ativa' : ''}${n ? ' nao-lida' : ''}" data-conv="${esc(c)}">
        ${avatar(c)}
        <div class="chat-it-corpo">
          <div class="chat-it-l1"><b>${esc(nomeDe(c))}</b>${m ? `<time>${esc(horaCurta(new Date(m.criado_em)))}</time>` : ''}</div>
          <div class="chat-it-l2"><span>${esc(previa)}</span>${n ? `<em class="chat-it-n">${n > 99 ? '99+' : n}</em>` : ''}</div>
        </div>
      </button>`;
    };
    const a = conversas.filter(bate), b = outros.filter(bate);
    let html = a.map(item).join('');
    if(b.length) html += `<div class="chat-secao">${a.length > 1 || termo ? 'Outros contatos' : 'Contatos'}</div>` + b.map(item).join('');
    if(!html) html = '<div class="chat-lista-vazia">Ninguém encontrado com esse nome.</div>';
    lista.innerHTML = html;
  }

  /* ---- conversa aberta ---- */
  // Assuntos possíveis na conversa: os meus e, se for particular, também os da outra pessoa.
  function assuntosDaConversa(){
    const meus = window.temasLiberados();
    if(!atual || atual === GRUPO) return meus;
    const u = usuario(atual);
    return u ? meus.filter(t=>u.temas.includes(t)) : meus;
  }
  function opcoesDeAssunto(){
    const temas = assuntosDaConversa(), antes = selAssunto.value;
    selAssunto.innerHTML = temas.map(t=>`<option value="${t}"># ${esc(nomeTema(t))}</option>`).join('');
    if(assuntoManual && temas.includes(antes)) selAssunto.value = antes;
    else {
      const t = window.temaDaAbaAtiva();
      selAssunto.value = temas.includes(t) ? t : (temas.includes('geral') ? 'geral' : temas[0] || '');
      assuntoManual = false;
    }
  }

  function cabecalho(){
    $('chatConvAv').outerHTML = avatar(atual).replace('class="chat-av', 'id="chatConvAv" class="chat-av');
    $('chatConvNome').textContent = nomeDe(atual);
    $('chatConvSub').textContent = atual === GRUPO
      ? 'Todos os usuários do painel' + (usuarios.length ? ` · ${usuarios.length + 1} pessoas` : '')
      : '🔒 Particular — só vocês dois veem';
    texto.placeholder = atual === GRUPO ? 'Mensagem para todos' : `Mensagem para ${nomeDe(atual).split(' ')[0]}`;
  }

  const diaDe = (d)=>{
    const hoje = new Date(), ontem = new Date(); ontem.setDate(hoje.getDate()-1);
    if(d.toDateString() === hoje.toDateString()) return 'Hoje';
    if(d.toDateString() === ontem.toDateString()) return 'Ontem';
    return d.toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long' });
  };
  function renderConversa(manterPosicao){
    if(!atual) return;
    const itens = msgs.filter(m=>chave(m) === atual);
    const noFim = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
    const alturaAntes = log.scrollHeight, topoAntes = log.scrollTop;
    let html = temMais ? '<button type="button" class="chat-mais" id="chatMais">Carregar mensagens anteriores</button>' : '';
    if(!itens.length){
      html += atual === GRUPO
        ? '<div class="chat-vazio">Nenhuma mensagem no grupo ainda.<br>O que você escrever aqui todos os usuários do painel leem.</div>'
        : `<div class="chat-vazio">Nenhuma mensagem com ${esc(nomeDe(atual))} ainda.<br><span class="chat-cadeado">🔒 Só vocês dois veem esta conversa.</span></div>`;
      log.innerHTML = html;
      return;
    }
    const admin = window.PERFIL.isAdmin;
    let ultimoDia = '', anterior = null;
    itens.forEach(m=>{
      const d = new Date(m.criado_em), dia = d.toDateString();
      if(dia !== ultimoDia){ html += `<div class="chat-dia">${esc(diaDe(d))}</div>`; ultimoDia = dia; anterior = null; }
      const minha = m.autor_id === uid;
      const seguida = anterior && anterior.autor_id === m.autor_id && (d - new Date(anterior.criado_em)) < 5*60000;
      const autor = (atual === GRUPO && !minha && !seguida)
        ? `<button type="button" class="chat-autor" style="--av:${corDe(m.autor_id)}" data-pv="${esc(m.autor_id)}" title="Conversar em particular com ${esc(m.autor_nome || 'Usuário')}">${esc(m.autor_nome || 'Usuário')}</button>` : '';
      const tema = m.assunto && m.assunto !== 'geral' ? `<span class="chat-tema" style="--chat-cor:${CORES[m.assunto]||CORES.geral}">${esc(nomeTema(m.assunto))}</span>` : '';
      html += `<div class="chat-bolha${minha ? ' minha' : ''}${seguida ? ' seguida' : ''}" data-id="${m.id}">
        ${autor}${(minha || admin) ? `<button type="button" class="chat-del" data-del="${m.id}" title="Apagar mensagem" aria-label="Apagar mensagem">🗑</button>` : ''}
        <span class="chat-txt">${esc(m.texto)}</span><span class="chat-meta">${tema}<time datetime="${esc(m.criado_em)}" title="${esc(d.toLocaleString('pt-BR'))}">${d.toLocaleTimeString('pt-BR', { hour:'2-digit', minute:'2-digit' })}</time>${minha ? '<span class="ok">✓✓</span>' : ''}</span>
      </div>`;
      anterior = m;
    });
    log.innerHTML = html;
    if(manterPosicao) log.scrollTop = log.scrollHeight - alturaAntes + topoAntes;
    else if(noFim || !renderConversa.jaRolou){ log.scrollTop = log.scrollHeight; renderConversa.jaRolou = true; }
  }

  function render(manterPosicao){
    if(lendo()) marcarLida(atual);
    renderLista();
    renderConversa(manterPosicao);
    pintarBadge();
  }

  function abrirConversa(c){
    atual = c;
    conv.classList.toggle('sem-conversa', !c);
    drawer.classList.toggle('em-conversa', !!c);
    avisar('');
    if(c){ cabecalho(); assuntoManual = false; opcoesDeAssunto(); }
    renderConversa.jaRolou = false;
    render();
    if(c && window.matchMedia('(pointer:fine)').matches) texto.focus();
  }

  /* ---- dados ---- */
  async function carregarUsuarios(){
    const { data, error } = await SB.rpc('chat_destinatarios');
    usuarios = error ? [] : (data || []).map(u=>({ id:u.id, nome:u.nome || 'Usuário', temas:u.temas || [] }));
    if(atual){ cabecalho(); opcoesDeAssunto(); }
    renderLista();
  }

  function juntar(novas){
    if(!novas || !novas.length) return false;
    const tenho = new Set(msgs.map(m=>m.id));
    const add = novas.filter(m=>m && !tenho.has(m.id) && minhaConversa(m));
    if(!add.length) return false;
    msgs = msgs.concat(add).sort((a,b)=>a.id-b.id);
    return add;
  }
  function chegaram(novas){ render(); avisarChegada(novas); }

  async function carregar(){
    const { data, error } = await SB.from('chat_mensagens').select(COLS).order('id', { ascending:false }).limit(PAGINA);
    if(error){
      if(tabelaAusente(error)){ indisponivel = true; render(); pararTudo(); return; }
      avisar('Não consegui carregar as mensagens. Verifique a conexão.');
      return;
    }
    indisponivel = false;
    avisar('');
    msgs = (data || []).slice().reverse().filter(minhaConversa);
    temMais = (data || []).length === PAGINA;
    renderConversa.jaRolou = false;
    render();
  }
  async function carregarAnteriores(){
    if(!msgs.length) return;
    const { data, error } = await SB.from('chat_mensagens').select(COLS).lt('id', msgs[0].id).order('id', { ascending:false }).limit(PAGINA);
    if(error){ avisar('Não consegui carregar as mensagens anteriores.'); return; }
    temMais = (data || []).length === PAGINA;
    juntar(data || []);
    render(true);
  }
  // Busca só o que chegou depois da última mensagem conhecida.
  async function buscarNovas(){
    if(!uid || indisponivel) return;
    const ultimo = msgs.length ? msgs[msgs.length-1].id : 0;
    const { data, error } = await SB.from('chat_mensagens').select(COLS).gt('id', ultimo).order('id', { ascending:true }).limit(PAGINA);
    if(error || !data) return;
    const add = juntar(data);
    if(add) chegaram(add);
  }

  function ligarTempoReal(){
    desligarTempoReal();
    try{
      canal = SB.channel('chat-painel-' + uid)
        .on('postgres_changes', { event:'INSERT', schema:'public', table:'chat_mensagens' }, (p)=>{
          const add = p && p.new && window.temaLiberado(p.new.assunto) && juntar([p.new]);
          if(add) chegaram(add);
        })
        .on('postgres_changes', { event:'DELETE', schema:'public', table:'chat_mensagens' }, (p)=>{
          const id = p && p.old && p.old.id;
          if(id == null) return;
          const antes = msgs.length;
          msgs = msgs.filter(m=>m.id !== id);
          if(msgs.length !== antes) render(true);
        })
        .subscribe();
    }catch(e){ canal = null; /* sem tempo real: a checagem periódica cobre */ }
    timer = setInterval(buscarNovas, 45000);
  }
  function desligarTempoReal(){
    if(canal){ try{ SB.removeChannel(canal); }catch(e){ /* já removido */ } canal = null; }
    if(timer){ clearInterval(timer); timer = null; }
  }
  function pararTudo(){ desligarTempoReal(); pintarBadge(); }

  /* ---- abrir / fechar a gaveta ---- */
  function abrir(conversa){
    if(!uid) return;
    document.body.classList.add('chat-aberto');
    drawer.setAttribute('aria-hidden', 'false');
    let c = conversa;
    if(c === undefined){
      // vai direto para a conversa com mensagem nova; sem nenhuma, a tela larga abre o grupo
      const convs = [...new Set(todasNaoLidas().map(chave))];
      c = convs.length === 1 ? convs[0] : (estreito() ? null : (atual || GRUPO));
    }
    abrirConversa(c);
    buscarNovas();
    if(!usuarios.length) carregarUsuarios();
  }
  function fechar(){
    document.body.classList.remove('chat-aberto');
    drawer.setAttribute('aria-hidden', 'true');
    pintarBadge();
  }

  function ajustarAltura(){
    texto.style.height = 'auto';
    texto.style.height = Math.min(texto.scrollHeight, 140) + 'px';
  }

  async function enviar(){
    const t = texto.value.trim();
    if(!t || enviando || !uid || indisponivel || !atual) return;
    const assunto = selAssunto.value || 'geral';
    if(!window.temaLiberado(assunto)){ avisar('Esse assunto não está liberado para o seu perfil.'); return; }
    const row = { assunto, texto: t.slice(0, 2000) };
    if(atual !== GRUPO){
      const u = usuario(atual);
      if(u && !u.temas.includes(assunto)){ avisar(`${u.nome} não tem acesso ao assunto ${nomeTema(assunto)}.`); return; }
      row.destinatario_id = atual;
    }
    enviando = true; $('chatEnviar').disabled = true; avisar('');
    const { data, error } = await SB.from('chat_mensagens').insert(row).select(COLS).single();
    enviando = false; $('chatEnviar').disabled = false;
    if(error){
      const msg = error.message || '';
      avisar(/destinat|si mesmo/i.test(msg) ? msg
        : /row-level security|violates/i.test(msg) ? 'Esse assunto não está liberado para o seu perfil.'
        : 'Não foi possível enviar. Verifique a conexão e tente de novo.');
      return;
    }
    texto.value = ''; ajustarAltura();
    juntar([data]);
    renderConversa.jaRolou = false;
    render();
    texto.focus();
  }

  async function apagar(id){
    if(!confirm('Apagar esta mensagem? Ela some para todos.')) return;
    const { error } = await SB.from('chat_mensagens').delete().eq('id', id);
    if(error){ avisar('Não foi possível apagar a mensagem.'); return; }
    msgs = msgs.filter(m=>m.id !== id);
    render(true);
  }

  function exportar(){
    const itens = msgs.filter(m=>chave(m) === atual);
    if(!itens.length){ alert('Não há mensagens para exportar.'); return; }
    const q = (v)=>`"${String(v==null?'':v).replace(/"/g,'""')}"`;
    const linhas = [['Data','Hora','Autor','Para','Assunto','Mensagem'].map(q).join(';')].concat(itens.map(m=>{
      const d = new Date(m.criado_em);
      return [d.toLocaleDateString('pt-BR'), d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}), m.autor_nome,
              m.destinatario_id ? (m.destinatario_nome || 'Usuário') : 'Todos', nomeTema(m.assunto), m.texto].map(q).join(';');
    }));
    const blob = new Blob(['﻿' + linhas.join('\r\n')], { type:'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    const nome = atual === GRUPO ? 'grupo' : nomeDe(atual).normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^\w]+/g,'_').toLowerCase();
    a.href = url; a.download = `chat_${nome}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 4000);
  }

  /* ---- avisos de mensagem nova: título da aba, som, notificação do navegador e aviso flutuante ---- */
  const TITULO = document.title;
  const PREF = 'painelChat.avisos';
  function lerPref(){ try{ return Object.assign({ nivel:'todas', som:true }, JSON.parse(localStorage.getItem(PREF) || '{}')); }catch(e){ return { nivel:'todas', som:true }; } }
  function gravarPref(p){ try{ localStorage.setItem(PREF, JSON.stringify(p)); }catch(e){ /* sem armazenamento: vale só nesta sessão */ } }
  let pref = lerPref();
  const temNotif = 'Notification' in window;

  function pintarPrefs(){
    $('chatAvisoNivel').value = pref.nivel;
    $('chatSom').checked = !!pref.som;
    const b = $('chatNotifBtn'), st = $('chatNotifSt');
    if(!temNotif){ b.hidden = true; st.textContent = ''; return; }
    const perm = Notification.permission;
    b.hidden = perm !== 'default' || pref.nivel === 'nada';
    st.textContent = pref.nivel === 'nada' ? '' : perm === 'granted' ? '✓ Notificações do navegador ativas' : perm === 'denied' ? 'Notificações bloqueadas — libere no cadeado ao lado do endereço do site.' : '';
  }

  let audio = null;
  function tocar(particular){
    if(!pref.som) return;
    try{
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      if(audio.state === 'suspended') audio.resume();
      const notas = particular ? [880, 1175] : [660];
      notas.forEach((f, i)=>{
        const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.14;
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.25);
      });
    }catch(e){ /* navegador sem áudio: segue sem som */ }
  }

  function irPara(m){
    window.focus();
    if(!aberto()) abrir(chave(m)); else abrirConversa(chave(m));
  }

  function notificarNavegador(m, total){
    if(!temNotif || Notification.permission !== 'granted') return;
    const particular = !!m.destinatario_id;
    try{
      const n = new Notification(total > 1 ? `${total} mensagens novas no chat do painel` : (particular ? (m.autor_nome || 'Usuário') : `${m.autor_nome || 'Usuário'} · Grupo do painel`), {
        body: (total > 1 ? `${m.autor_nome || 'Usuário'}: ` : '') + String(m.texto || '').slice(0, 140),
        tag: 'painel-chat-' + m.id
      });
      n.onclick = ()=>{ irPara(m); n.close(); };
    }catch(e){ /* alguns celulares só aceitam notificação via service worker */ }
  }

  function mostrarToast(m, total){
    const pilha = $('chatToasts');
    const particular = !!m.destinatario_id;
    const el = document.createElement('div');
    el.className = 'chat-toast' + (particular ? ' direta' : '');
    el.innerHTML = `<div class="chat-av" style="--av:${corDe(m.autor_id)}">${esc(iniciais(m.autor_nome))}</div>
      <div class="chat-toast-txt">
        <small>${particular ? '🔒 Conversa particular' : '👥 Grupo do painel'}</small>
        <b>${esc(m.autor_nome || 'Usuário')}${total > 1 ? ` <span style="color:#8696A0;font-weight:400">+${total-1}</span>` : ''}</b>
        <p>${esc(m.texto)}</p>
      </div>
      <button type="button" class="chat-toast-x" aria-label="Fechar aviso">×</button>`;
    const tirar = ()=>{ el.remove(); };
    el.addEventListener('click', (e)=>{ tirar(); if(!e.target.closest('.chat-toast-x')) irPara(m); });
    pilha.appendChild(el);
    while(pilha.children.length > 3) pilha.firstElementChild.remove();
    setTimeout(tirar, particular ? 12000 : 7000);
  }

  function avisarChegada(novas){
    if(!novas || !novas.length || pref.nivel === 'nada') return;
    const deOutros = novas.filter(m=>m.autor_id !== uid);
    let relevantes = pref.nivel === 'diretas' ? deOutros.filter(m=>m.destinatario_id) : deOutros;
    // a conversa que está aberta na tela não precisa de aviso
    if(lendo()) relevantes = relevantes.filter(m=>chave(m) !== atual);
    if(!relevantes.length) return;
    const ultima = relevantes[relevantes.length-1];
    tocar(relevantes.some(m=>m.destinatario_id));
    if(document.hidden) notificarNavegador(ultima, relevantes.length);
    else if(!aberto()) mostrarToast(ultima, relevantes.length);
  }

  /* ---- eventos ---- */
  btn.addEventListener('click', ()=>{ aberto() ? fechar() : abrir(); });
  drawer.querySelectorAll('[data-fechar]').forEach(b=>b.addEventListener('click', fechar));
  $('chatScrim').addEventListener('click', fechar);
  document.addEventListener('keydown', (e)=>{ if(e.key === 'Escape' && aberto()) fechar(); });
  $('chatVoltar').addEventListener('click', ()=>{ abrirConversa(null); });
  lista.addEventListener('click', (e)=>{
    const it = e.target.closest('[data-conv]');
    if(it){ busca.value = ''; abrirConversa(it.getAttribute('data-conv')); }
  });
  busca.addEventListener('input', renderLista);
  form.addEventListener('submit', (e)=>{ e.preventDefault(); enviar(); });
  texto.addEventListener('keydown', (e)=>{ if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); enviar(); } });
  texto.addEventListener('input', ajustarAltura);
  selAssunto.addEventListener('change', ()=>{ assuntoManual = true; texto.focus(); });
  $('chatExportar').addEventListener('click', exportar);
  log.addEventListener('click', (e)=>{
    const del = e.target.closest('[data-del]');
    if(del){ apagar(Number(del.getAttribute('data-del'))); return; }
    const pv = e.target.closest('[data-pv]');
    if(pv){ abrirConversa(pv.getAttribute('data-pv')); return; }
    if(e.target.closest('#chatMais')) carregarAnteriores();
  });
  $('chatAvisosBtn').addEventListener('click', (e)=>{
    const on = $('chatAvisos').classList.toggle('on');
    e.currentTarget.setAttribute('aria-pressed', String(on));
  });
  $('chatAvisoNivel').addEventListener('change', (e)=>{ pref.nivel = e.target.value; gravarPref(pref); pintarPrefs(); });
  $('chatSom').addEventListener('change', (e)=>{ pref.som = e.target.checked; gravarPref(pref); if(pref.som) tocar(false); });
  $('chatNotifBtn').addEventListener('click', ()=>{
    if(!temNotif) return;
    Promise.resolve(Notification.requestPermission()).then(pintarPrefs, pintarPrefs);
  });
  // o navegador só libera áudio depois de um clique na página
  document.addEventListener('pointerdown', function liberarAudio(){
    try{ audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if(audio.state === 'suspended') audio.resume(); }catch(e){ /* sem áudio */ }
    document.removeEventListener('pointerdown', liberarAudio);
  });
  pintarPrefs();
  // trocar de aba do painel com o chat aberto atualiza a sugestão de assunto
  document.querySelectorAll('.tab-btn').forEach(b=>b.addEventListener('click', ()=>{ if(aberto() && atual && !texto.value.trim()) setTimeout(()=>{ assuntoManual = false; opcoesDeAssunto(); }, 0); }));
  document.addEventListener('visibilitychange', ()=>{ if(!document.hidden){ buscarNovas(); if(lendo()) render(true); } });

  // Login, logout ou mudança de papel: recomeça com o que o novo perfil pode ver.
  document.addEventListener('perfil-atualizado', ()=>{
    const P = window.PERFIL;
    const novoUid = P.logado ? P.id : null;
    const temasAgora = P.logado ? window.temasLiberados().join(',') : '';
    if(novoUid === uid && temasAgora === (opcoesDeAssunto.ultimo || '')){ pintarBadge(); return; }
    opcoesDeAssunto.ultimo = temasAgora;
    uid = novoUid;
    msgs = []; usuarios = []; temMais = false; indisponivel = false; atual = null;
    conv.classList.add('sem-conversa'); drawer.classList.remove('em-conversa');
    desligarTempoReal();
    if(!uid){ fechar(); log.innerHTML = ''; lista.innerHTML = ''; pintarBadge(); return; }
    lidos = lerLidos();
    carregarUsuarios();
    carregar().then(()=>{ if(uid && !indisponivel) ligarTempoReal(); });
  });
})();
