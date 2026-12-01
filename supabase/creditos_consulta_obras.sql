-- =====================================================================
--  CRÉDITO ENTRE OBRAS — CONSULTA SÓ DAS OBRAS LIBERADAS
--  Quem tem "só consulta" dos créditos (perfis.creditos_consulta) e, na
--  Central de acessos, recebeu obras específicas no Suprimentos passa a
--  ver só os créditos dessas obras:
--    • o crédito lançado numa obra liberada; ou
--    • o crédito que tem algum pedido vinculado de uma obra liberada.
--  O crédito visível aparece inteiro (todos os vínculos e anexos), para o
--  saldo bater com o que o supervisor vê.
--  "Todas as obras" (ou acesso dado fora da Central, pela coluna "Ver
--  créditos" da tabela de usuários do Painel) continua vendo tudo.
--  Administrador e supervisor não mudam: veem e lançam tudo.
--
--  A obra do crédito é comparada pelo código do Sienge (o número antes
--  do " - ", ex.: "211 - Consorcio Infravias Maraba" → 211) com o código
--  da obra no cadastro da Central (ou o vínculo dela no Suprimentos,
--  quando houver).
--
--  Também apaga as leituras abertas a qualquer logado em creditos_obra e
--  creditos_vinculos, que ainda estavam ativas no banco.
--  Rodar depois de central_acessos.sql e creditos_consulta.sql.
--  Pode rodar de novo (idempotente).
-- =====================================================================

-- null = todas as obras; senão, códigos das obras liberadas
alter table public.perfis add column if not exists creditos_obras text[];

-- conta nova criada pelo próprio usuário não escolhe obras
drop policy if exists "usuario cria seu proprio perfil" on public.perfis;
create policy "usuario cria seu proprio perfil" on public.perfis for insert
  with check (auth.uid() = id and not is_admin and not is_supervisor and not is_operador
              and not is_operador_avancado and is_convidado and not jarvis_liberado and not creditos_consulta
              and creditos_obras is null);

-- código da obra no texto do Sienge: "211 - Consorcio ..." → "211"
create or replace function private.obra_codigo(t text) returns text
language sql immutable set search_path = public as $$
  select nullif(btrim(split_part(coalesce(t, ''), '-', 1)), '');
$$;

-- a pessoa pode ver créditos desta obra?
create or replace function private.credito_obra_liberada(uid uuid, p_obra text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.is_admin or p.is_supervisor
        or (p.creditos_consulta and (p.creditos_obras is null or private.obra_codigo(p_obra) = any(p.creditos_obras)))
      from public.perfis p where p.id = uid), false);
$$;

-- a pessoa pode ver este crédito? (obra do crédito ou de algum pedido vinculado)
create or replace function private.credito_visivel(uid uuid, p_credito bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when uid is null then false
    when exists (select 1 from public.perfis p where p.id = uid
                  and (p.is_admin or p.is_supervisor or (p.creditos_consulta and p.creditos_obras is null))) then true
    when not exists (select 1 from public.perfis p where p.id = uid and p.creditos_consulta) then false
    else exists (select 1 from public.creditos_obra c
                  where c.id = p_credito and private.credito_obra_liberada(uid, c.obra))
      or exists (select 1 from public.creditos_vinculos v
                  where v.credito_id = p_credito and private.credito_obra_liberada(uid, v.obra_pedido))
  end;
$$;
revoke all on function private.credito_visivel(uuid, bigint) from public, anon;
grant execute on function private.credito_visivel(uuid, bigint) to authenticated;
revoke all on function private.credito_obra_liberada(uuid, text) from public, anon;
grant execute on function private.credito_obra_liberada(uuid, text) to authenticated;

-- leitura dos créditos, vínculos e anexos: só o que a pessoa pode ver
drop policy if exists "usuario logado le creditos" on public.creditos_obra;
drop policy if exists "usuario logado le vinculos" on public.creditos_vinculos;
drop policy if exists "leitura so para perfil com acesso ao assunto" on public.creditos_obra;
drop policy if exists "leitura so para perfil com acesso ao assunto" on public.creditos_vinculos;
drop policy if exists "leitura de creditos das obras liberadas" on public.creditos_obra;
create policy "leitura de creditos das obras liberadas" on public.creditos_obra for select
  using (private.credito_visivel((select auth.uid()), id));
drop policy if exists "leitura de vinculos das obras liberadas" on public.creditos_vinculos;
create policy "leitura de vinculos das obras liberadas" on public.creditos_vinculos for select
  using (private.credito_visivel((select auth.uid()), credito_id));

do $$ begin
  if to_regclass('public.creditos_anexos') is not null then
    drop policy if exists "leitura anexos de credito" on public.creditos_anexos;
    create policy "leitura anexos de credito" on public.creditos_anexos for select
      using (private.credito_visivel((select auth.uid()), credito_id::bigint));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Central de acessos: o Suprimentos passa a ter obras (limitam só a
-- consulta de créditos). Quem já tinha acesso fica com "todas as obras".
-- ---------------------------------------------------------------------
update public.acesso_aplicacoes set usa_obras = true where id = 'suprimentos';
update public.acesso_permissoes
   set nome = 'Crédito entre obras — só consulta (ver, sem lançar nem editar; só das obras liberadas, se não for "todas as obras")'
 where app_id = 'suprimentos' and codigo = 'painel.creditos.consulta';

create or replace function private.acesso_revogar(p_app text, p_conta uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_app = 'suprimentos' then
    update public.perfis set is_admin = false, is_supervisor = false, is_operador = false, is_operador_avancado = false,
      is_convidado = true, jarvis_liberado = false, creditos_consulta = false, creditos_obras = null where id = p_conta;
  elsif p_app = 'validador-email' then
    delete from public.validador_email_acesso where user_id = p_conta;
  elsif p_app = 'refeicoes' and to_regclass('medicoes.usuarios') is not null then
    update medicoes.usuarios set data = data || jsonb_build_object('ativo', false, 'perms', jsonb_build_array('acessos.v283')), updated_at = now()
     where id = p_conta;
  end if;
end $$;
revoke all on function private.acesso_revogar(text, uuid) from public, anon, authenticated;

create or replace function private.acesso_sincronizar(p_usuario uuid, p_app text) returns text
language plpgsql security definer set search_path = public as $$
declare
  ua record; u record; ef jsonb; perms text[]; ok boolean;
  v_admin boolean; v_sup boolean; v_opav boolean; v_op boolean; v_conv boolean; v_jarvis boolean; v_cred boolean;
  v_cred_obras text[];
  refs jsonb; d jsonb;
begin
  if coalesce(current_setting('central.importando', true), '') = '1' then return 'importando'; end if;
  select * into ua from public.acesso_usuario_apps where usuario_id = p_usuario and app_id = p_app;
  if not found or ua.conta_id is null then return 'sem login vinculado'; end if;
  select * into u from public.acesso_usuarios where id = p_usuario;
  ef := private.acesso_efetivo(p_usuario, p_app);
  ok := coalesce((ef->>'ativo')::boolean, false);
  perms := array(select jsonb_array_elements_text(ef->'permissoes'));
  if not ok then perms := '{}'; end if;

  if p_app = 'suprimentos' then
    -- o Painel trabalha com papéis: o papel sai das permissões do perfil
    v_admin  := 'painel.usuarios' = any(perms) or 'painel.importar' = any(perms);
    v_sup    := not v_admin and 'painel.creditos' = any(perms);
    v_opav   := not (v_admin or v_sup) and 'painel.cap' = any(perms);
    v_op     := not (v_admin or v_sup or v_opav) and 'painel.contratos' = any(perms);
    v_conv   := not (v_admin or v_sup or v_opav or v_op);
    v_jarvis := v_admin or 'painel.jarvis' = any(perms);
    v_cred   := not (v_admin or v_sup) and 'painel.creditos.consulta' = any(perms);
    -- obras da consulta de créditos: código da obra (ou o vínculo no Suprimentos); null = todas
    v_cred_obras := case when ua.todas_obras then null else
      array(select distinct coalesce(nullif(btrim(o->>'ref'), ''), nullif(btrim(o->>'codigo'), ''))
              from jsonb_array_elements(ef->'obras') o
             where coalesce(nullif(btrim(o->>'ref'), ''), nullif(btrim(o->>'codigo'), '')) is not null) end;
    insert into public.perfis as p (id, nome, is_admin, is_supervisor, is_operador, is_operador_avancado, is_convidado, jarvis_liberado, creditos_consulta, creditos_obras)
    values (ua.conta_id, u.nome, v_admin, v_sup, v_op, v_opav, v_conv, v_jarvis, v_cred, v_cred_obras)
    on conflict (id) do update set nome = excluded.nome, is_admin = excluded.is_admin, is_supervisor = excluded.is_supervisor,
      is_operador = excluded.is_operador, is_operador_avancado = excluded.is_operador_avancado,
      is_convidado = excluded.is_convidado, jarvis_liberado = excluded.jarvis_liberado, creditos_consulta = excluded.creditos_consulta,
      creditos_obras = excluded.creditos_obras;
    return 'ok';

  elsif p_app = 'validador-email' then
    if ok and 'validador.usar' = any(perms) then
      insert into public.validador_email_acesso (user_id) values (ua.conta_id) on conflict do nothing;
    else
      delete from public.validador_email_acesso where user_id = ua.conta_id;
    end if;
    return 'ok';

  elsif p_app = 'refeicoes' then
    if to_regclass('medicoes.usuarios') is null then return 'schema medicoes ausente'; end if;
    -- obras: id da obra no CAP-Refeições (vínculo); vazio = todas
    select coalesce(jsonb_agg(o->>'ref') filter (where o->>'ref' is not null), '[]'::jsonb) into refs
      from jsonb_array_elements(ef->'obras') o;
    if ua.todas_obras then refs := '[]'::jsonb; end if;
    d := jsonb_build_object(
      'nome', u.nome,
      'ativo', ok,
      'status', 'aprovado',
      'perfil', coalesce(ef->>'perfil', 'Personalizado'),
      'perfilId', 'central-' || coalesce(ef->>'perfil_id', '0'),
      -- inativo: o app já bloqueia pelo "ativo"; as permissões ficam guardadas para quando voltar
      'perms', to_jsonb(array_append(array(select jsonb_array_elements_text(ef->'permissoes')), 'acessos.v283')),
      'obras', refs,
      'central', true);
    if u.email is not null then d := d || jsonb_build_object('emailContato', lower(u.email)); end if;
    update medicoes.usuarios set data = data || d, updated_at = now() where id = ua.conta_id;
    if not found then
      insert into medicoes.usuarios (id, data) values (ua.conta_id, d || jsonb_build_object(
        'email', lower(coalesce(ua.conta_email, u.email, '')),
        'login', upper(split_part(coalesce(ua.conta_email, u.email, ''), '@', 1)),
        'criadoEm', now()));
    end if;
    return 'ok';
  end if;

  return 'sincronizado pela Edge Function';
end $$;
revoke all on function private.acesso_sincronizar(uuid, text) from public, anon, authenticated;

-- Ninguém muda ao rodar: creditos_obras começa vazio (= todas as obras).
-- A restrição vale quando o administrador marcar obras para a pessoa no
-- Suprimentos, na Central de acessos.
