-- =====================================================================
--  PAINEL DE SUPRIMENTOS: CONTA NOVA COMEÇA SEM ACESSO
--  Projeto: Estoque (schema painel). Rodar DEPOIS de
--  fechar_leitura_sem_login.sql. Pode rodar de novo (idempotente).
--
--  Quem cria a conta entra na Central de acessos como Convidado com a caixa
--  "Liberado" desmarcada, e não vê nenhum módulo. O administrador libera em
--  Central de acessos > Pessoas > Suprimentos > "Liberado" (e escolhe o perfil).
--  Vale também para quem tem conta de outro aplicativo e abre o Painel pela
--  primeira vez. Quem já tem perfil no Painel não muda.
-- =====================================================================
begin;
set local lock_timeout = '5s';

-- 1. sem perfil no Painel = nenhum módulo (antes: os 4 módulos abertos)
create or replace function private.modulos_efetivos(uid uuid) returns text[]
language sql stable security definer set search_path to 'painel' as $$
  select case
    when uid is null then '{}'::text[]
    when p.id is null then '{}'::text[]
    when p.is_admin then private.modulos_todos()
    when p.modulos is not null then p.modulos
    else private.modulos_do_papel(p.is_admin, p.is_supervisor, p.is_operador, p.is_operador_avancado,
                                  p.is_convidado, p.creditos_consulta)
  end
  from (select 1) x left join painel.perfis p on p.id = uid;
$$;

-- 2. entrada na Central: suspenso até o administrador liberar. Quem o
--    administrador já tinha cadastrado com acesso só ganha o login.
create or replace function private.acesso_incluir_painel(p_conta uuid) returns uuid
language plpgsql security definer set search_path to 'painel' as $$
declare a record; v_email text; v_uid uuid; v_pf bigint;
begin
  select id, email, raw_user_meta_data m into a from auth.users where id = p_conta;
  if not found or a.email is null then return null; end if;
  if exists (select 1 from painel.acesso_usuario_apps where conta_id = p_conta and app_id = 'suprimentos') then return null; end if;
  v_email := lower(a.email);
  -- a mesma conta já pode estar na Central por outro aplicativo
  select usuario_id into v_uid from painel.acesso_usuario_apps where conta_id = p_conta limit 1;
  if v_uid is null then
    insert into painel.acesso_usuarios (nome, email)
      values (coalesce(nullif(btrim(coalesce(a.m->>'nome', a.m->>'name')), ''), v_email), v_email)
      on conflict (lower(email)) where email is not null do nothing returning id into v_uid;
  end if;
  if v_uid is null then select id into v_uid from painel.acesso_usuarios where lower(email) = v_email; end if;
  select id into v_pf from painel.acesso_perfis where app_id = 'suprimentos' and nome = 'Convidado';
  insert into painel.acesso_usuario_apps (usuario_id, app_id, perfil_id, ativo, todas_obras, conta_email, conta_id)
    values (v_uid, 'suprimentos', v_pf, false, true, v_email, p_conta)
    on conflict (usuario_id, app_id) do update set conta_id = excluded.conta_id, conta_email = excluded.conta_email
      where painel.acesso_usuario_apps.conta_id is null;
  return v_uid;
end $$;
revoke all on function private.acesso_incluir_painel(uuid) from public, anon, authenticated;

create or replace function private.acesso_incluir_login(p_conta uuid) returns uuid
language plpgsql security definer set search_path to 'painel' as $$
declare m jsonb;
begin
  select coalesce(raw_user_meta_data, '{}'::jsonb) into m from auth.users where id = p_conta;
  if m is null or coalesce(m->>'app', '') <> 'painel' or coalesce(m->>'criado_pela_central', '') = 'true'
     or coalesce(current_setting('sismed.admin_create', true), '') = '1'
     or exists (select 1 from painel.acesso_usuario_apps where conta_id = p_conta) then return null; end if;
  return private.acesso_incluir_painel(p_conta);
end $$;
revoke all on function private.acesso_incluir_login(uuid) from public, anon, authenticated;

-- 3. perfil criado pela própria pessoa (conta de outro aplicativo abrindo o Painel)
create or replace function private.perfis_proprio_antes() returns trigger
language plpgsql set search_path to '' as $$
begin new.modulos := '{}'::text[]; return new; end $$;

create or replace function private.perfis_proprio_depois() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  begin
    perform private.acesso_incluir_painel(new.id);
  exception when others then
    raise warning 'central de acessos: não incluiu %: %', new.id, sqlerrm;
  end;
  return null;
end $$;

-- papel dado pela aba Administração a quem estava sem módulo: vale o papel
create or replace function private.perfis_papel_libera() returns trigger
language plpgsql set search_path to '' as $$
begin new.modulos := null; return new; end $$;

revoke all on function private.perfis_proprio_antes(), private.perfis_proprio_depois(), private.perfis_papel_libera() from public, anon, authenticated;

-- current_user = 'authenticated': só gravação direta da tela (a Central grava como dona do banco)
drop trigger if exists perfis_proprio_antes on painel.perfis;
create trigger perfis_proprio_antes before insert on painel.perfis for each row
  when (current_user = 'authenticated') execute function private.perfis_proprio_antes();
drop trigger if exists perfis_proprio_depois on painel.perfis;
create trigger perfis_proprio_depois after insert on painel.perfis for each row
  when (current_user = 'authenticated') execute function private.perfis_proprio_depois();
drop trigger if exists perfis_papel_libera on painel.perfis;
create trigger perfis_papel_libera before update on painel.perfis for each row
  when (current_user = 'authenticated' and new.modulos = '{}'::text[]
        and (new.is_supervisor or new.is_operador or new.is_operador_avancado))
  execute function private.perfis_papel_libera();

drop policy if exists "usuario cria seu proprio perfil" on painel.perfis;
create policy "usuario cria seu proprio perfil" on painel.perfis for insert
  with check ((select auth.uid()) = id and not is_admin and not is_supervisor and not is_operador
              and not is_operador_avancado and is_convidado and not jarvis_liberado and not creditos_consulta
              and creditos_obras is null and modulos is not null and modulos = '{}'::text[]);

-- 4. o que ainda ficava aberto a qualquer login: chat geral, nomes e Frotas
create or replace function private.tema_liberado(uid uuid, tema text) returns boolean
language sql stable security definer set search_path to 'painel' as $$
  select uid is not null and case
    when tema = 'geral' then coalesce(cardinality(private.modulos_efetivos(uid)), 0) > 0
    when tema in ('suprimentos','fluxo','criticos','cotacoes','contratos','cap','creditos','frotas','financeiro')
      then private.modulo_pode(uid, tema, false)
    else false
  end;
$$;

create or replace function painel.chat_destinatarios() returns table(id uuid, nome text, temas text[])
language sql stable security definer set search_path to 'painel' as $$
  select p.id,
         coalesce(nullif(btrim(p.nome), ''), 'Usuário'),
         array(select t from unnest(array['geral','suprimentos','fluxo','criticos','cotacoes','contratos','cap','creditos']) t
               where private.tema_liberado(p.id, t))
  from painel.perfis p
  where (select private.painel_le_compras()) and p.id <> auth.uid()
  order by 2;
$$;

drop policy if exists "modulo frotas le" on painel.consumo_apropriacoes;
create policy "modulo frotas le" on painel.consumo_apropriacoes for select to authenticated
  using ((select private.painel_le_compras()));
commit;
