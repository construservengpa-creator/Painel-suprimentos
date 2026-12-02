/* ============================================================
   ÍCONES E TRILHA DE NAVEGAÇÃO
   Troca os emojis do início de botões, abas e estados vazios por
   ícones de traço (SVG) — o emoji muda de desenho em cada sistema e
   destoa do resto da interface. Vale também para o que é desenhado
   depois (tabelas, modais): um MutationObserver revisa só os nós novos.
   Só o emoji é trocado; o texto do botão fica como está.
   ============================================================ */
(function(){
  const P = {
    box:'<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
    truck:'<path d="M2 5h12v11H2z"/><path d="M14 9h4l3 3.5V16h-7"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
    dollar:'<path d="M12 2v20"/><path d="M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    tractor:'<circle cx="7" cy="16" r="4"/><circle cx="18" cy="18" r="2"/><path d="M4 12V5h6l2 7h8v5"/><path d="M11 18h5"/>',
    barrel:'<ellipse cx="12" cy="5" rx="7" ry="2.5"/><path d="M5 5v14c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V5"/><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/>',
    card:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
    file:'<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M8 13h8M8 17h6"/>',
    clipboard:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6M9 18h3"/>',
    money:'<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>',
    lock:'<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    printer:'<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    chat:'<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/>',
    user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    send:'<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>',
    trophy:'<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
    trend:'<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    kanban:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 7v7M12 7v4M16 7v9"/>',
    calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    bars:'<path d="M4 20V11M10 20V5M16 20v-6M21 20H3"/>',
    monitor:'<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
    expand:'<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
    collapse:'<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
    columns:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
    download:'<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
    upload:'<path d="M12 16V4M7 9l5-5 5 5M4 21h16"/>',
    trash:'<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15M10 11v6M14 11v6"/>',
    pencil:'<path d="M17 3l4 4L8 20H4v-4z"/><path d="M14 6l4 4"/>',
    refresh:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    bell:'<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10 21h4"/>',
    mic:'<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/>',
    home:'<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    chevron:'<path d="M9 6l6 6-6 6"/>'
  };
  const E = {
    '📦':'box','🚚':'truck','💲':'dollar','🚜':'tractor','🛢':'barrel','💳':'card','📑':'file','📄':'file','📋':'clipboard',
    '💰':'money','🔐':'lock','🔒':'lock','🖨':'printer','💬':'chat','👤':'user','📲':'send','🏆':'trophy','📈':'trend',
    '🗂':'kanban','📅':'calendar','📆':'calendar','📊':'bars','🖥':'monitor','⤢':'expand','⤡':'collapse','▦':'columns',
    '⬇':'download','⬆':'upload','🗑':'trash','✎':'pencil','✏':'pencil','🔄':'refresh','🔔':'bell','🎤':'mic','⌂':'home','🔍':'search','🔎':'search'
  };
  const NS = 'http://www.w3.org/2000/svg';
  function svg(nome, extra){
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'ui-ico' + (extra ? ' ' + extra : ''));
    s.innerHTML = P[nome];
    return s;
  }
  window.uiIcone = svg;
  const ALVO = 'button, a.btn, a.tema-btn, .tab-icon, .es-icon, [role="tab"], .cot-tab-btn';
  // emoji no começo do texto (com o seletor de variação opcional)
  const RE = new RegExp('^(\\s*)(' + Object.keys(E).map(k=>k.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|') + ')\\uFE0F?\\s*');

  function trocar(el){
    if(!el || el.nodeType !== 1 || el.closest('svg')) return;
    // primeiro nó de texto não vazio, filho direto ou dentro de um <span> sem classe
    let tn = null;
    for(const n of el.childNodes){
      if(n.nodeType === 3){ if(n.nodeValue.trim()){ tn = n; break; } continue; }
      if(n.nodeType === 1 && n.tagName === 'SPAN' && !n.className && n.childNodes.length === 1 && n.firstChild.nodeType === 3){ tn = n.firstChild; break; }
      if(n.nodeType === 1 && n.tagName.toLowerCase() === 'svg') return; // já tem ícone
      if(n.nodeType === 1) break;
    }
    if(!tn) return;
    const v = tn.nodeValue;
    if(v.charCodeAt(v.search(/\S/)) < 0x2000) return;
    const m = RE.exec(v);
    if(!m) return;
    const resto = v.slice(m[0].length);
    const temTexto = !!resto.trim() || !!tn.nextSibling || tn.parentNode !== el && !!tn.parentNode.nextSibling;
    tn.parentNode.insertBefore(svg(E[m[2]], temTexto ? 'ui-ico-txt' : ''), tn);
    tn.nodeValue = resto;
  }
  function varrer(raiz){
    if(raiz.nodeType !== 1) return;
    if(raiz.matches(ALVO)) trocar(raiz);
    else { const pai = raiz.parentElement && raiz.parentElement.closest(ALVO); if(pai) trocar(pai); }
    raiz.querySelectorAll(ALVO).forEach(trocar);
  }
  varrer(document.body);
  const pend = new Set(); let agendado = false;
  new MutationObserver(ms=>{
    ms.forEach(m=>{
      if(m.type === 'characterData'){ if(m.target.parentElement) pend.add(m.target.parentElement); return; }
      m.addedNodes.forEach(n=>{ if(n.nodeType === 1) pend.add(n); else if(n.nodeType === 3 && n.parentElement) pend.add(n.parentElement); });
    });
    if(!agendado && pend.size){
      agendado = true;
      requestAnimationFrame(()=>{ agendado = false; const l = [...pend]; pend.clear(); l.forEach(n=>{ if(n.isConnected) varrer(n); }); });
    }
  }).observe(document.body, { childList:true, subtree:true, characterData:true });

  /* ---- seções do menu (Solicitações / Pedidos, Insumos críticos…): clicar no título recolhe/expande ---- */
  (function(){
    const KEY = 'painelMenuSecoesFechadas';
    let fechadas = [];
    try{ fechadas = JSON.parse(localStorage.getItem(KEY) || '[]') || []; }catch(e){}
    document.querySelectorAll('nav.tabs .nav-sec').forEach(sec=>{
      const t = sec.querySelector('.nav-sub-title');
      const aplicar = f => { sec.classList.toggle('fechada', f); t.setAttribute('aria-expanded', f ? 'false' : 'true'); t.title = f ? 'Expandir' : 'Recolher'; };
      aplicar(fechadas.includes(sec.dataset.sec));
      t.addEventListener('click', ev=>{
        ev.stopPropagation();
        const f = !sec.classList.contains('fechada');
        aplicar(f);
        fechadas = fechadas.filter(k=>k !== sec.dataset.sec); if(f) fechadas.push(sec.dataset.sec);
        try{ localStorage.setItem(KEY, JSON.stringify(fechadas)); }catch(e){}
      });
    });
  })();

  /* ---- trilha de navegação: "Seção › Tela" no topo do conteúdo ---- */
  const crumb = document.getElementById('pageCrumb');
  const BASE = document.title;
  const rotulo = b => { const l = b && b.querySelector('.tab-label'); return (l ? l.textContent : (b ? b.textContent : '')).trim(); };
  function atualizarTrilha(){
    if(!crumb) return;
    const btn = [...document.querySelectorAll('nav.tabs .tab-btn.active')].find(b=>b.offsetParent) || document.querySelector('nav.tabs .tab-btn.active');
    if(!btn){ crumb.innerHTML = ''; return; }
    const grupo = btn.closest('.nav-group');
    const gBtn = grupo && grupo.querySelector('.nav-group-btn');
    const partes = [];   // { t: texto, alvo: botão do menu a acionar ao clicar (seções pai) }
    if(gBtn && gBtn !== btn) partes.push({ t: rotulo(gBtn), alvo: gBtn });
    partes.push({ t: gBtn === btn && grupo.querySelector('.nav-submenu') ? rotulo(btn) + ' — visão geral' : rotulo(btn) });
    crumb.innerHTML = '';
    partes.forEach((p,i)=>{
      if(i){ const s = document.createElement('span'); s.className = 'pc-sep'; s.appendChild(svg('chevron')); crumb.appendChild(s); }
      let e;
      if(p.alvo && i < partes.length-1){
        // seção pai clicável: volta para a tela inicial da seção (ex.: Suprimentos)
        e = document.createElement('button'); e.type = 'button'; e.className = 'pc-sec pc-link';
        e.title = 'Voltar para ' + p.t;
        e.addEventListener('click', ev=>{ ev.stopPropagation(); p.alvo.click(); if(p.alvo.closest('.nav-group')) p.alvo.closest('.nav-group').classList.remove('open'); setTimeout(atualizarTrilha, 0); });
      } else {
        e = document.createElement('span'); e.className = i === partes.length-1 ? 'pc-atual' : 'pc-sec';
      }
      e.textContent = p.t;
      crumb.appendChild(e);
    });
    document.title = partes[partes.length-1].t + ' · ' + BASE;
  }
  document.addEventListener('click', e=>{ if(e.target.closest('nav.tabs .tab-btn')) setTimeout(atualizarTrilha, 0); });
  // trocas de aba feitas por código (atalhos, voltar ao início) também atualizam
  const nav = document.querySelector('nav.tabs');
  if(nav) new MutationObserver(()=>atualizarTrilha()).observe(nav, { subtree:true, attributes:true, attributeFilter:['class'] });
  atualizarTrilha();
})();
