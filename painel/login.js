(function(){
  const authToggleBtn = document.getElementById('authToggleBtn');
  const authDropdown = document.getElementById('authDropdown');
  const authEmail = document.getElementById('authEmail');
  const authPassword = document.getElementById('authPassword');
  const authMsg = document.getElementById('authMsg');
  const authLoggedOut = document.getElementById('authLoggedOut');
  const authLoggedIn = document.getElementById('authLoggedIn');
  const authWhoAmI = document.getElementById('authWhoAmI');
  const cadNome = document.getElementById('cadNome');
  const cadEmail = document.getElementById('cadEmail');
  const cadSenha = document.getElementById('cadSenha');
  const cadSenhaConfirma = document.getElementById('cadSenhaConfirma');
  const cadMsg = document.getElementById('cadMsg');
  const recEmail = document.getElementById('recEmail');
  const recMsg = document.getElementById('recMsg');
  const authNovaSenha = document.getElementById('authNovaSenha');
  const novaSenha = document.getElementById('novaSenha');
  const novaSenhaConfirma = document.getElementById('novaSenhaConfirma');
  const novaSenhaMsg = document.getElementById('novaSenhaMsg');
  let currentUserId = null;
  let dadosDoUsuario;   // de quem são os dados na tela (undefined = página abrindo; null = sem login)

  // Quando o problema é o servidor e não a pessoa (projeto do Supabase suspenso
  // por cota, fora do ar ou sem internet), devolve uma frase que diz isso.
  // Assim a tela não manda "Login inválido" para quem digitou a senha certa.
  function erroDeServico(error){
    if(!error) return '';
    const st = Number(error.status) || 0;
    const msg = (error.message||'').toLowerCase();
    if(st === 402 || msg.includes('restricted') || msg.includes('quota') || msg.includes('spend cap')){
      return 'O sistema está temporariamente fora do ar: o servidor do Painel atingiu o limite do plano. Sua senha não é o problema. Avise o administrador.';
    }
    if(st >= 500 || (st === 0 && (msg.includes('fetch') || msg.includes('network')))){
      return 'Não foi possível falar com o servidor do Painel. Verifique sua internet e tente de novo em alguns minutos; se continuar, avise o administrador.';
    }
    return '';
  }

  function closeAuthDropdown(){ authDropdown.classList.remove('open'); }
  function setAuthSubpanel(nome){
    document.querySelectorAll('.auth-subtab-btn').forEach(b=>b.classList.toggle('active', b.getAttribute('data-authpanel')===nome));
    document.querySelectorAll('.auth-subpanel').forEach(p=>p.classList.toggle('active', p.getAttribute('data-authsubpanel')===nome));
    document.querySelector('.auth-subtabs').style.display = (nome==='recuperar') ? 'none' : 'flex';
    authMsg.textContent = '';
    cadMsg.textContent = '';
    recMsg.textContent = '';
  }

  authToggleBtn.addEventListener('click', (ev)=>{
    ev.stopPropagation();
    authDropdown.classList.toggle('open');
  });
  document.addEventListener('click', (ev)=>{
    if(!ev.target.closest('#headerAuth')) closeAuthDropdown();
  });
  document.querySelectorAll('.auth-subtab-btn').forEach(btn=>{
    btn.addEventListener('click', ()=> setAuthSubpanel(btn.getAttribute('data-authpanel')));
  });
  document.getElementById('btnAbrirRecuperar').addEventListener('click', ()=> setAuthSubpanel('recuperar'));
  document.getElementById('btnVoltarLogin').addEventListener('click', ()=> setAuthSubpanel('login'));

  // Recuperação de senha: envia um e-mail com link de redefinição, usando a
  // própria URL da página como retorno (já cadastrada em Authentication →
  // URL Configuration no Supabase). Ao clicar no link, a pessoa volta pra
  // cá com uma sessão temporária de recuperação — o evento
  // PASSWORD_RECOVERY (mais abaixo) detecta isso e abre a tela de nova senha.
  document.getElementById('btnRecuperar').addEventListener('click', async ()=>{
    recMsg.textContent = '';
    recMsg.classList.remove('ok');
    const email = recEmail.value.trim();
    if(!email){ recMsg.textContent = 'Informe seu e-mail.'; return; }
    const { error } = await window.SB.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname
    });
    if(error){ recMsg.textContent = erroDeServico(error) || 'Não foi possível enviar o link. Tente novamente.'; return; }
    recMsg.classList.add('ok');
    recMsg.textContent = 'Link enviado! Verifique seu e-mail (e o spam) para redefinir a senha.';
    recEmail.value = '';
  });

  document.getElementById('btnSalvarNovaSenha').addEventListener('click', async ()=>{
    novaSenhaMsg.textContent = '';
    novaSenhaMsg.classList.remove('ok');
    const senha = novaSenha.value;
    const confirma = novaSenhaConfirma.value;
    if(!senha || !confirma){ novaSenhaMsg.textContent = 'Preencha os dois campos.'; return; }
    if(senha.length < 6){ novaSenhaMsg.textContent = 'A senha precisa ter pelo menos 6 caracteres.'; return; }
    if(senha !== confirma){ novaSenhaMsg.textContent = 'As senhas não coincidem.'; return; }
    const { error } = await window.SB.auth.updateUser({ password: senha });
    if(error){ novaSenhaMsg.textContent = erroDeServico(error) || 'Não foi possível salvar a nova senha. Peça um novo link.'; return; }
    novaSenha.value = ''; novaSenhaConfirma.value = '';
    novaSenhaMsg.classList.add('ok');
    novaSenhaMsg.textContent = 'Senha atualizada! Você já está logado.';
    setTimeout(async ()=>{
      authNovaSenha.style.display = 'none';
      authLoggedOut.style.display = 'block';
      await refreshAuthUI();
    }, 1500);
  });

  // Cria a linha do próprio usuário em "perfis": sempre como Convidado, sem
  // papéis e sem Jarvis (o banco recusa qualquer outra coisa). Se o banco
  // ainda não tiver as colunas novas, grava no formato antigo.
  async function criarPerfilProprio(id, nome){
    const r = await window.SB.from('perfis').insert({ id, nome, is_convidado: true });
    if(r.error && colunaAusente(r.error)){
      await window.SB.from('perfis').insert({ id, nome, is_admin: false, is_supervisor: false, is_operador: false, is_operador_avancado: false });
    }
  }
  const PERFIL_COLS_ANTIGAS = 'nome,is_admin,is_supervisor,is_operador,is_operador_avancado';
  const PERFIL_COLS_NOVAS = PERFIL_COLS_ANTIGAS + ',is_convidado,jarvis_liberado,creditos_consulta';
  const colunaAusente = (err)=> !!err && (err.code === '42703' || err.code === 'PGRST204' || /is_convidado|jarvis_liberado|creditos_consulta/.test(err.message || ''));
  // schemaNovo = false quando o banco ainda não recebeu as colunas de
  // Convidado/Jarvis: o painel segue funcionando como antes (sem convidado
  // e com o Jarvis aberto a quem está logado).
  async function lerPerfil(id){
    let r = await window.SB.from('perfis').select(PERFIL_COLS_NOVAS).eq('id', id).maybeSingle();
    if(!r.error) return { perfil: r.data, schemaNovo: true, falhou: false };
    if(!colunaAusente(r.error)) return { perfil: null, schemaNovo: true, falhou: true };
    r = await window.SB.from('perfis').select(PERFIL_COLS_ANTIGAS).eq('id', id).maybeSingle();
    return { perfil: r.error ? null : r.data, schemaNovo: false, falhou: !!r.error };
  }

  // Liga as classes mod-X / mod-X-editar no body e esconde do menu os módulos
  // não liberados (data-mod: módulos exigidos; data-mod-sem: some se tiver este).
  function aplicarModulos(){
    window.MODULOS_PAINEL.forEach(m=>{
      document.body.classList.toggle('mod-'+m, window.moduloPode(m));
      document.body.classList.toggle('mod-'+m+'-editar', window.moduloPode(m, true));
    });
    document.querySelectorAll('nav.tabs [data-mod]').forEach(el=>{
      const exige = el.dataset.mod.split(/\s+/).every(m=>window.moduloPode(m));
      const sem = el.dataset.modSem && window.moduloPode(el.dataset.modSem);
      el.classList.toggle('mod-off', !exige || !!sem);
    });
    // seções e grupos do menu: somem quando nenhuma aba dentro deles está liberada
    document.querySelectorAll('nav.tabs .nav-sec, nav.tabs .nav-group').forEach(el=>{
      const abas = [...el.querySelectorAll('.tab-btn[data-tab]')].filter(b=>!b.classList.contains('nav-group-btn'));
      const algum = abas.some(b=>!b.classList.contains('mod-off') && window.abaLiberada(b.dataset.tab));
      el.classList.toggle('mod-off', abas.length > 0 && !algum);
    });
  }
  window.aplicarModulos = aplicarModulos;
  // primeira aba liberada do menu (o botão), para quem não alcança a atual
  window.primeiraAbaLiberada = function(dentro){
    const raiz = dentro || document.querySelector('nav.tabs');
    return [...raiz.querySelectorAll('.tab-btn[data-tab]')].find(b=>!b.closest('.mod-off') && window.abaLiberada(b.dataset.tab)) || null;
  };

  async function refreshAuthUI(){
    const { data: { session } } = await window.SB.auth.getSession();
    let isAdmin = false;
    const P = { logado:false, id:null, nome:'', isAdmin:false, isSupervisor:false, isOperador:false,
                isOperadorAvancado:false, isConvidado:false, jarvisLiberado:false, creditosConsulta:false, schemaNovo: window.PERFIL.schemaNovo };
    if(session && session.user){
      document.body.classList.add('is-logged');
      authLoggedOut.style.display = 'none';
      authLoggedIn.style.display = 'block';
      currentUserId = session.user.id;
      let isSupervisor = false;
      let isOperador = false;
      let isOperadorAvancado = false;
      let nome = session.user.email;
      let lido = { perfil:null, schemaNovo:true, falhou:true };
      try{
        lido = await lerPerfil(session.user.id);
        if(!lido.perfil && !lido.falhou){
          await criarPerfilProprio(session.user.id, session.user.email);
          lido = await lerPerfil(session.user.id);
        }
      }catch(e){ /* sem perfil legível: segue com o menor privilégio */ }
      const perfil = lido.perfil;
      if(perfil){
        isAdmin = !!perfil.is_admin;
        isSupervisor = !!perfil.is_supervisor;
        isOperador = !!perfil.is_operador;
        isOperadorAvancado = !!perfil.is_operador_avancado;
        if(perfil.nome) nome = perfil.nome;
      }
      // Convidado: marcado como tal e sem papel de gestão. Sem linha em perfis
      // também vale como convidado (mesma regra de private.is_convidado).
      const isConvidado = lido.schemaNovo ? (perfil ? !!perfil.is_convidado && !(isAdmin || isSupervisor) : true) : false;
      const jarvisLiberado = lido.schemaNovo ? (isAdmin || !!(perfil && perfil.jarvis_liberado)) : true;
      // só consulta do Crédito entre obras (sem lançar): liberada pelo administrador
      const creditosConsulta = !!(perfil && perfil.creditos_consulta) && !(isAdmin || isSupervisor);
      // obras liberadas na consulta de créditos (null = todas). Leitura à parte:
      // sem a coluna (supabase/creditos_consulta_obras.sql) segue como todas.
      // módulos (Central de acessos) e obras da consulta de créditos. Leitura à
      // parte: sem as colunas (painel_modulos.sql) vale o papel, sem restrição de obra.
      let creditosObras = null, modulosPerfil = null;
      if(perfil){
        try{
          const r = await window.SB.from('perfis').select('modulos,creditos_obras').eq('id', session.user.id).maybeSingle();
          if(!r.error && r.data){
            if(Array.isArray(r.data.creditos_obras)) creditosObras = r.data.creditos_obras;
            if(Array.isArray(r.data.modulos)) modulosPerfil = r.data.modulos;
          }
        }catch(e){ /* colunas ausentes */ }
      }
      Object.assign(P, { logado:true, id:session.user.id, nome, isAdmin, isSupervisor, isOperador, isOperadorAvancado,
                         isConvidado, jarvisLiberado, creditosConsulta, creditosObras, schemaNovo: lido.schemaNovo });
      P.modulos = (modulosPerfil && !isAdmin) ? modulosPerfil : window.modulosDoPapel(P);
      document.body.classList.toggle('is-admin', isAdmin);
      document.body.classList.toggle('is-supervisor', isSupervisor);
      document.body.classList.toggle('is-operador', isOperador);
      document.body.classList.toggle('is-operador-avancado', isOperadorAvancado);
      const papel = isAdmin ? ' (admin)' : (isSupervisor ? ' (supervisor)' : (isConvidado ? ' (convidado)' : (isOperadorAvancado ? ' (operador avançado)' : (isOperador ? ' (operador)' : ' (visitante)'))));
      authWhoAmI.textContent = `${nome}${papel}`;
      authToggleBtn.textContent = `👤 ${nome}${papel}`;
    } else {
      document.body.classList.remove('is-logged');
      document.body.classList.remove('is-admin');
      document.body.classList.remove('is-supervisor');
      document.body.classList.remove('is-operador');
      document.body.classList.remove('is-operador-avancado');
      authLoggedOut.style.display = 'block';
      authLoggedIn.style.display = 'none';
      authToggleBtn.textContent = '👤 Entrar';
      currentUserId = null;
    }
    if(!P.logado) P.modulos = window.modulosDoPapel(P);
    window.PERFIL = P;
    document.body.classList.toggle('is-convidado', P.isConvidado);
    document.body.classList.toggle('pode-jarvis', P.logado && P.jarvisLiberado);
    aplicarModulos();
    // conta nova: sem nenhum módulo até o administrador liberar (supabase/contas_novas_sem_acesso.sql)
    document.getElementById('avisoSemAcesso').hidden = !(P.logado && !P.modulos.length);
    // consulta de créditos restrita a obras: o banco já filtra; aqui só avisa
    const soVeCreditos = P.logado && window.moduloPode('creditos') && !window.moduloPode('creditos', true);
    const obrasCred = (soVeCreditos && Array.isArray(P.creditosObras)) ? P.creditosObras : null;
    document.querySelectorAll('.credito-obras-aviso').forEach(el=>{
      el.hidden = !obrasCred;
      el.textContent = !obrasCred ? '' : (obrasCred.length
        ? `Você vê só os créditos das obras liberadas para você (${obrasCred.join(', ')}): os lançados nessas obras e os que têm pedido delas.`
        : 'Nenhuma obra liberada para você na consulta de créditos. Peça ao administrador para liberar as obras na Central de acessos.');
    });
    document.body.classList.toggle('sem-schema-novo', !P.schemaNovo);
    // Quem está parado numa aba que o perfil não alcança (ex.: perdeu o
    // módulo, ou trocou de usuário) vai para a primeira aba liberada.
    const abaAtiva = document.querySelector('.tab-panel.active');
    if(abaAtiva && !window.abaLiberada(abaAtiva.id.replace(/^tab-/, ''))){
      const inicio = window.primeiraAbaLiberada();
      if(inicio) inicio.click();
      document.querySelectorAll('.nav-group').forEach(g=>g.classList.remove('open'));
    }
    if(isAdmin) loadUsuarios(); else { const tb = document.getElementById('usuariosTableBody'); if(tb) tb.innerHTML = ''; }
    if(typeof window.refreshCreditosAposLogin === 'function') window.refreshCreditosAposLogin();
    if(typeof window.refreshContratosAposLogin === 'function') window.refreshContratosAposLogin();
    document.dispatchEvent(new CustomEvent('perfil-atualizado'));
    // O servidor só entrega os dados de compras a quem está logado: quem entra
    // com a página aberta lê tudo de novo; quem sai não deixa os dados na tela.
    const antes = dadosDoUsuario;
    dadosDoUsuario = P.id;
    if(antes === undefined){ if(!P.logado) authDropdown.classList.add('open'); }
    else if(antes && antes !== P.id) window.location.reload();
    else if(!antes && P.logado && window.recarregarDadosAposLogin) window.recarregarDadosAposLogin();
  }

  document.getElementById('btnLogin').addEventListener('click', async ()=>{
    authMsg.textContent = '';
    const email = authEmail.value.trim();
    const password = authPassword.value;
    if(!email || !password){ authMsg.textContent = 'Informe e-mail e senha.'; return; }
    const { error } = await window.SB.auth.signInWithPassword({ email, password });
    if(error){
      const msg = (error.message||'').toLowerCase();
      authMsg.textContent = erroDeServico(error) || (msg.includes('confirm')
        ? 'E-mail ainda não confirmado. Verifique a caixa de entrada (e o spam) do e-mail cadastrado antes de entrar.'
        : 'Login inválido.');
      return;
    }
    authPassword.value = '';
    await refreshAuthUI();
    closeAuthDropdown();
  });

  document.getElementById('btnLogout').addEventListener('click', async ()=>{
    await window.SB.auth.signOut({ scope: 'local' });
    await refreshAuthUI();
    closeAuthDropdown();
  });

  // Cadastro de usuário direto pelo site: cria a conta no Supabase Auth e,
  // se já vier com sessão ativa (confirmação de e-mail desativada neste
  // projeto), a linha em "perfis" também é criada na hora, como usuário
  // comum (sem admin/supervisor — isso continua sendo definido manualmente
  // por um administrador). Se o projeto exigir confirmação por e-mail, o
  // cadastro é criado mas a pessoa só consegue entrar depois de confirmar.
  document.getElementById('btnCadastrar').addEventListener('click', async ()=>{
    cadMsg.textContent = '';
    cadMsg.classList.remove('ok');
    const nome = cadNome.value.trim();
    const email = cadEmail.value.trim();
    const senha = cadSenha.value;
    const confirma = cadSenhaConfirma.value;
    if(!nome || !email || !senha || !confirma){ cadMsg.textContent = 'Preencha todos os campos.'; return; }
    if(senha.length < 6){ cadMsg.textContent = 'A senha precisa ter pelo menos 6 caracteres.'; return; }
    if(senha !== confirma){ cadMsg.textContent = 'As senhas não coincidem.'; return; }

    // o link de confirmação do e-mail volta para este mesmo painel (sem isto o
    // Supabase usa a "Site URL" do projeto, que pode não ser o endereço do painel)
    const { data, error } = await window.SB.auth.signUp({
      email, password: senha, options: { data: { nome, app: 'painel' }, emailRedirectTo: window.location.origin + window.location.pathname }
    });
    if(error){
      cadMsg.textContent = erroDeServico(error) || (error.message && error.message.toLowerCase().includes('already registered')
        ? 'Já existe uma conta com esse e-mail.'
        : 'Não foi possível criar a conta. Tente novamente.');
      return;
    }
    if(data && data.user){
      try{ await criarPerfilProprio(data.user.id, nome); }catch(e){ /* perfil pode já existir ou sessão ainda não ativa */ }
    }
    cadNome.value = ''; cadEmail.value = ''; cadSenha.value = ''; cadSenhaConfirma.value = '';
    if(data && data.session){
      cadMsg.textContent = 'Conta criada! Agora o administrador precisa liberar o seu acesso.';
      cadMsg.classList.add('ok');
      await refreshAuthUI();
      setTimeout(closeAuthDropdown, 1200);
    } else {
      cadMsg.textContent = 'Conta criada! Confirme pelo link enviado ao seu e-mail. O administrador também precisa liberar o seu acesso.';
      const aviso = cadMsg.textContent;
      setAuthSubpanel('login');   // limpa as mensagens; o aviso vai para a aba Entrar
      authMsg.textContent = aviso;
    }
  });

  // Gestão de usuários: só quem já é administrador enxerga esta tabela (o
  // botão "Salvar" some para todos os outros, e o banco também recusa a
  // alteração via RLS mesmo que alguém tente forçar pelo console). Ninguém
  // consegue tirar o próprio acesso de administrador por aqui — evita se
  // trancar fora sem querer.
  async function loadUsuarios(){
    try{
      const cols = 'id,' + (window.PERFIL.schemaNovo ? PERFIL_COLS_NOVAS : PERFIL_COLS_ANTIGAS);
      const { data, error } = await window.SB.from('perfis').select(cols).order('nome');
      if(error) throw error;
      renderUsuarios(data||[]);
    }catch(e){
      console.error('Falha ao carregar usuários:', e);
    }
  }

  function renderUsuarios(lista){
    const tbody = document.getElementById('usuariosTableBody');
    const badge = document.getElementById('usuariosCountBadge');
    if(!tbody) return;
    const novo = window.PERFIL.schemaNovo;
    if(badge) badge.textContent = `${lista.length} usuário(s)`;
    if(!lista.length){
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--text-faint);padding:24px;">Nenhum usuário encontrado.</td></tr>`;
      return;
    }
    tbody.innerHTML = lista.map(u=>{
      const ehVoceMesmo = String(u.id)===String(currentUserId);
      return `<tr data-usuario-row="${u.id}">
        <td class="txt"><input type="text" class="usuario-nome" value="${esc(u.nome||'')}" style="width:100%;"></td>
        <td><input type="checkbox" class="usuario-admin" ${u.is_admin?'checked':''} ${ehVoceMesmo?'disabled title="Você não pode remover seu próprio acesso de administrador."':''}></td>
        <td><input type="checkbox" class="usuario-supervisor" ${u.is_supervisor?'checked':''}></td>
        <td><input type="checkbox" class="usuario-operador" ${u.is_operador?'checked':''}></td>
        <td><input type="checkbox" class="usuario-operador-avancado" ${u.is_operador_avancado?'checked':''}></td>
        <td class="col-perfil-novo"><input type="checkbox" class="usuario-convidado" ${u.is_convidado?'checked':''} ${ehVoceMesmo?'disabled title="Você não pode se tornar convidado."':''}></td>
        <td class="col-perfil-novo"><input type="checkbox" class="usuario-jarvis" ${(u.jarvis_liberado||u.is_admin)?'checked':''}></td>
        <td class="col-perfil-novo"><input type="checkbox" class="usuario-creditos" ${(u.creditos_consulta||u.is_admin||u.is_supervisor)?'checked':''}></td>
        <td><button class="primary" data-salvar-usuario="${u.id}">Salvar</button> <span class="usuario-msg" style="font-size:11px;color:var(--bad);margin-left:6px;"></span></td>
      </tr>`;
    }).join('');

    // Convidado e os demais papéis não se misturam: marcar um desmarca o outro
    // (só na tela; nada é gravado antes do "Salvar"). Administrador sempre tem
    // o Jarvis, então a caixa fica travada para ele.
    tbody.querySelectorAll('tr[data-usuario-row]').forEach(row=>{
      const papeis = ['.usuario-admin','.usuario-supervisor','.usuario-operador','.usuario-operador-avancado'].map(s=>row.querySelector(s));
      const conv = row.querySelector('.usuario-convidado'), jar = row.querySelector('.usuario-jarvis'), adm = row.querySelector('.usuario-admin');
      const cred = row.querySelector('.usuario-creditos'), sup = row.querySelector('.usuario-supervisor');
      const travarJarvis = ()=>{ if(adm.checked){ jar.checked = true; jar.disabled = true; jar.title = 'Administrador sempre tem acesso ao Jarvis.'; } else { jar.disabled = false; jar.title = ''; }
        if(adm.checked || sup.checked){ cred.checked = true; cred.disabled = true; cred.title = 'Administrador e supervisor já veem e lançam créditos.'; } else if(cred.disabled){ cred.disabled = false; cred.checked = false; cred.title = ''; } };
      conv.addEventListener('change', ()=>{ if(conv.checked) papeis.forEach(p=>{ if(!p.disabled) p.checked = false; }); travarJarvis(); });
      papeis.forEach(p=>p.addEventListener('change', ()=>{ if(p.checked && !conv.disabled) conv.checked = false; travarJarvis(); }));
      travarJarvis();
    });

    tbody.querySelectorAll('[data-salvar-usuario]').forEach(btn=>{
      btn.addEventListener('click', async ()=>{
        const id = btn.getAttribute('data-salvar-usuario');
        const row = tbody.querySelector(`tr[data-usuario-row="${id}"]`);
        const nome = row.querySelector('.usuario-nome').value.trim();
        const isAdminChk = row.querySelector('.usuario-admin').checked;
        const isSupervisorChk = row.querySelector('.usuario-supervisor').checked;
        const isOperadorChk = row.querySelector('.usuario-operador').checked;
        const isOperadorAvancadoChk = row.querySelector('.usuario-operador-avancado').checked;
        const msgEl = row.querySelector('.usuario-msg');
        msgEl.textContent = '';
        if(!nome){ msgEl.textContent = 'Informe um nome.'; return; }
        try{
          const dados = { nome, is_admin: isAdminChk, is_supervisor: isSupervisorChk, is_operador: isOperadorChk, is_operador_avancado: isOperadorAvancadoChk };
          if(novo){
            dados.is_convidado = row.querySelector('.usuario-convidado').checked && !isAdminChk && !isSupervisorChk;
            dados.jarvis_liberado = row.querySelector('.usuario-jarvis').checked || isAdminChk;
            dados.creditos_consulta = row.querySelector('.usuario-creditos').checked && !isAdminChk && !isSupervisorChk;
          }
          const { error } = await window.SB.from('perfis').update(dados).eq('id', id);
          if(error) throw error;
          msgEl.style.color = 'var(--good,#0ca30c)';
          msgEl.textContent = 'Salvo!';
          setTimeout(()=>{ msgEl.textContent=''; }, 2000);
          if(String(id)===String(currentUserId)) await refreshAuthUI();
        }catch(e){
          console.error('Falha ao salvar usuário:', e);
          msgEl.style.color = 'var(--bad)';
          msgEl.textContent = 'Não foi possível salvar.';
        }
      });
    });
  }

  window.SB.auth.onAuthStateChange((event, session)=>{
    // Ao voltar para a aba (e a cada renovação do token) o Supabase avisa SIGNED_IN /
    // TOKEN_REFRESHED de novo com o mesmo usuário: recarregar tudo aí só gasta tráfego
    // (perfil, usuários, créditos, contratos e contas a pagar). INITIAL_SESSION já é
    // coberto pelo refreshAuthUI() logo abaixo.
    const uid = session && session.user ? session.user.id : null;
    if(event === 'INITIAL_SESSION') return;
    if((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && window.PERFIL && window.PERFIL.logado && window.PERFIL.id === uid) return;
    if(event === 'PASSWORD_RECOVERY'){
      authDropdown.classList.add('open');
      authLoggedOut.style.display = 'none';
      authLoggedIn.style.display = 'none';
      authNovaSenha.style.display = 'block';
      return;
    }
    refreshAuthUI();
  });
  refreshAuthUI();
})();
