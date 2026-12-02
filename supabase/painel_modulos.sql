-- =====================================================================
--  PAINEL DE SUPRIMENTOS — ACESSO POR MÓDULO
--  Cada pessoa tem uma lista de módulos do menu, cada um com "ver" e,
--  quando o módulo tem o que lançar, "editar":
--     suprimentos  Solicitações / pedidos / centros de custo / sem NF
--     fluxo        Conformidade do fluxo
--     cotacoes     Cotação de preços (certames)            + .editar
--     criticos     Insumos críticos (entrega e cotação)    + .editar
--     cap          Controle de CAP                          + .editar
--     creditos     Crédito entre obras                      + .editar
--     frotas       Frotas (aplicação)                       + .editar
--     contratos    Contratos                                + .editar
--     financeiro   Previsto × Realizado e Contas a pagar    + .editar
--  "editar" já inclui "ver". Ex.: {'suprimentos','cap','cap.editar'}.
--
--  perfis.modulos = null → vale o papel de sempre (admin, supervisor,
--  operador…), exatamente como era antes deste script. A Central de
--  acessos grava a lista quando o perfil da pessoa tem permissões
--  painel.mod.*. Administrador vê e edita tudo.
--
--  Crédito entre obras: quem só vê continua limitado às obras liberadas
--  (perfis.creditos_obras); quem edita vê todas.
--
--  Também fecha as leituras abertas a qualquer logado que ainda existiam
--  em CAP, contratos, notas de crédito e contas a pagar.
--  Rodar depois de central_acessos.sql e creditos_consulta_obras.sql.
--  Pode rodar de novo (idempotente).
-- =====================================================================

alter table public.perfis add column if not exists modulos text[];

-- conta nova criada pelo próprio usuário não escolhe módulos
drop policy if exists "usuario cria seu proprio perfil" on public.perfis;
create policy "usuario cria seu proprio perfil" on public.perfis for insert
  with check (auth.uid() = id and not is_admin and not is_supervisor and not is_operador
              and not is_operador_avancado and is_convidado and not jarvis_liberado and not creditos_consulta
              and creditos_obras is null and modulos is null);

-- ---------------------------------------------------------------------
-- 1. Módulos de cada pessoa
-- ---------------------------------------------------------------------
create or replace function private.modulos_todos() returns text[]
language sql immutable as $$
  select array['suprimentos','fluxo','cotacoes','cotacoes.editar','criticos','criticos.editar',
               'cap','cap.editar','creditos','creditos.editar','frotas','frotas.editar',
               'contratos','contratos.editar','financeiro','financeiro.editar'];
$$;

-- o que o papel antigo dava (mesma regra de antes, módulo a módulo)
create or replace function private.modulos_do_papel(p_admin boolean, p_sup boolean, p_op boolean, p_opav boolean,
                                                    p_conv boolean, p_cred boolean) returns text[]
language plpgsql immutable as $$
declare m text[] := array['suprimentos','fluxo','cotacoes','criticos'];
  gestor boolean := coalesce(p_admin, false) or coalesce(p_sup, false);
begin
  if coalesce(p_admin, false) then return private.modulos_todos(); end if;
  if gestor or coalesce(p_op, false) or coalesce(p_opav, false) then m := m || array['cotacoes.editar','criticos.editar']; end if;
  if gestor or coalesce(p_opav, false) then m := m || array['cap','cap.editar','frotas','frotas.editar']; end if;
  if gestor then m := m || array['creditos','creditos.editar','financeiro','financeiro.editar','contratos.editar'];
  elsif coalesce(p_cred, false) then m := m || array['creditos']; end if;
  -- convidado: sem papel de gestão e marcado como tal
  if gestor or not coalesce(p_conv, true) then m := m || array['contratos']; end if;
  return m;
end $$;

create or replace function private.modulos_efetivos(uid uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select case
    when uid is null then '{}'::text[]
    when p.id is null then array['suprimentos','fluxo','cotacoes','criticos']
    when p.is_admin then private.modulos_todos()
    when p.modulos is not null then p.modulos
    else private.modulos_do_papel(p.is_admin, p.is_supervisor, p.is_operador, p.is_operador_avancado,
                                  p.is_convidado, p.creditos_consulta)
  end
  from (select 1) x left join public.perfis p on p.id = uid;
$$;

-- a pessoa pode ver (editar = false) ou lançar/editar (editar = true) no módulo?
create or replace function private.modulo_pode(uid uuid, p_modulo text, p_editar boolean default false) returns boolean
language sql stable security definer set search_path = public as $$
  select uid is not null and case
    when p_editar then (p_modulo || '.editar') = any(m)
    else p_modulo = any(m) or (p_modulo || '.editar') = any(m)
  end
  from (select private.modulos_efetivos(uid) m) x;
$$;
revoke all on function private.modulos_efetivos(uuid) from public, anon;
grant execute on function private.modulos_efetivos(uuid) to authenticated;
revoke all on function private.modulo_pode(uuid, text, boolean) from public, anon;
grant execute on function private.modulo_pode(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Assuntos (chat, Jarvis) e funções usadas pelas regras antigas
-- ---------------------------------------------------------------------
create or replace function private.tema_liberado(uid uuid, tema text) returns boolean
language sql stable security definer set search_path = public as $$
  select uid is not null and case
    when tema = 'geral' then true
    when tema in ('suprimentos','fluxo','criticos','cotacoes','contratos','cap','creditos','frotas','financeiro')
      then private.modulo_pode(uid, tema, false)
    else false
  end;
$$;

create or replace function private.pode_ver_creditos(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select private.modulo_pode(uid, 'creditos', false);
$$;

-- certames (cotacao_*): abrir e conduzir = Cotação de preços · editar
create or replace function private.pode_lancar_cotacao(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select private.modulo_pode(uid, 'cotacoes', true);
$$;

-- Crédito entre obras: quem edita vê tudo; quem só vê, as obras liberadas
create or replace function private.credito_obra_liberada(uid uuid, p_obra text) returns boolean
language sql stable security definer set search_path = public as $$
  select private.modulo_pode(uid, 'creditos', true)
      or (private.modulo_pode(uid, 'creditos', false)
          and coalesce((select p.creditos_obras is null or private.obra_codigo(p_obra) = any(p.creditos_obras)
                          from public.perfis p where p.id = uid), true));
$$;

create or replace function private.credito_visivel(uid uuid, p_credito bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when uid is null then false
    when private.modulo_pode(uid, 'creditos', true) then true
    when not private.modulo_pode(uid, 'creditos', false) then false
    when coalesce((select p.creditos_obras is null from public.perfis p where p.id = uid), true) then true
    else exists (select 1 from public.creditos_obra c
                  where c.id = p_credito and private.credito_obra_liberada(uid, c.obra))
      or exists (select 1 from public.creditos_vinculos v
                  where v.credito_id = p_credito and private.credito_obra_liberada(uid, v.obra_pedido))
  end;
$$;

-- ---------------------------------------------------------------------
-- 3. Regras das tabelas de cada módulo
--    (refeitas do zero: apaga as regras atuais da tabela e cria as novas)
-- ---------------------------------------------------------------------
create or replace function private.modulos_refaz_regras(p_tabela text, p_modulo text,
    p_ler text, p_inserir text, p_alterar text, p_excluir text) returns void
language plpgsql as $$
declare r record;
begin
  if to_regclass('public.' || p_tabela) is null then return; end if;
  for r in select policyname from pg_policies where schemaname = 'public' and tablename = p_tabela loop
    execute format('drop policy %I on public.%I', r.policyname, p_tabela);
  end loop;
  execute format('alter table public.%I enable row level security', p_tabela);
  if p_ler is not null then
    execute format('create policy %I on public.%I for select using (%s)', 'modulo ' || p_modulo || ' le', p_tabela, p_ler);
  end if;
  if p_inserir is not null then
    execute format('create policy %I on public.%I for insert with check (%s)', 'modulo ' || p_modulo || ' insere', p_tabela, p_inserir);
  end if;
  if p_alterar is not null then
    execute format('create policy %I on public.%I for update using (%s) with check (%s)', 'modulo ' || p_modulo || ' altera', p_tabela, p_alterar, p_alterar);
  end if;
  if p_excluir is not null then
    execute format('create policy %I on public.%I for delete using (%s)', 'modulo ' || p_modulo || ' exclui', p_tabela, p_excluir);
  end if;
end $$;

do $$
declare
  ver  text := 'private.modulo_pode((select auth.uid()), %L, false)';
  edit text := 'private.modulo_pode((select auth.uid()), %L, true)';
  adm  text := 'private.is_admin_only((select auth.uid()))';
  logado text := '(select auth.uid()) is not null';
  t text;
begin
  -- CAP
  foreach t in array array['cap_pedidos','cap_entregas','cap_devolucoes'] loop
    perform private.modulos_refaz_regras(t, 'cap', format(ver,'cap'), format(edit,'cap'), format(edit,'cap'), format(edit,'cap'));
  end loop;

  -- Frotas: a leitura continua para qualquer logado (outras telas cruzam estes dados)
  perform private.modulos_refaz_regras('consumo_apropriacoes', 'frotas', logado, format(edit,'frotas'), format(edit,'frotas'), format(edit,'frotas'));

  -- Insumos críticos: cotação de preço e entrega em outro centro (leitura aberta, como antes)
  perform private.modulos_refaz_regras('cotacoes', 'criticos', 'true', format(edit,'criticos'), format(edit,'criticos'), adm);
  perform private.modulos_refaz_regras('entregas_outro_centro', 'criticos', 'true', format(edit,'criticos'), format(edit,'criticos'), format(edit,'criticos'));

  -- Crédito entre obras
  perform private.modulos_refaz_regras('creditos_obra', 'creditos', 'private.credito_visivel((select auth.uid()), id)',
    format(edit,'creditos'), format(edit,'creditos'), format(edit,'creditos'));
  perform private.modulos_refaz_regras('creditos_vinculos', 'creditos', 'private.credito_visivel((select auth.uid()), credito_id)',
    format(edit,'creditos'), format(edit,'creditos'), format(edit,'creditos'));
  perform private.modulos_refaz_regras('creditos_anexos', 'creditos', 'private.credito_visivel((select auth.uid()), credito_id::bigint)',
    format(edit,'creditos'), null, format(edit,'creditos'));
  perform private.modulos_refaz_regras('creditos_notas', 'creditos', format(ver,'creditos'), format(edit,'creditos'), format(edit,'creditos'), format(edit,'creditos'));
  perform private.modulos_refaz_regras('creditos_pedidos_totais', 'creditos', format(ver,'creditos'), format(edit,'creditos'), format(edit,'creditos'), format(edit,'creditos'));
  -- centros de custo: leitura aberta (como antes), só o crédito grava
  perform private.modulos_refaz_regras('creditos_centros_custo', 'creditos', 'true', format(edit,'creditos'), format(edit,'creditos'), format(edit,'creditos'));

  -- Contratos (excluir posições e aditivos continua só do administrador)
  perform private.modulos_refaz_regras('contratos_posicoes', 'contratos', format(ver,'contratos'), format(edit,'contratos'), format(edit,'contratos'), adm);
  perform private.modulos_refaz_regras('contratos_aditivos', 'contratos', format(ver,'contratos'), format(edit,'contratos'), format(edit,'contratos'), adm);
  perform private.modulos_refaz_regras('contratos_criterios', 'contratos', format(ver,'contratos'), format(edit,'contratos'), format(edit,'contratos'), format(edit,'contratos'));
  perform private.modulos_refaz_regras('contratos_regras', 'contratos', format(ver,'contratos'), null, adm, null);

  -- Financeiro
  perform private.modulos_refaz_regras('contas_pagar_posicoes', 'financeiro', format(ver,'financeiro'), format(edit,'financeiro'), format(edit,'financeiro'), format(edit,'financeiro'));
  perform private.modulos_refaz_regras('contas_pagar_titulos', 'financeiro', format(ver,'financeiro'), format(edit,'financeiro'), format(edit,'financeiro'), format(edit,'financeiro'));
end $$;

-- anexos do crédito no Storage: quem vê crédito lê, quem edita grava
drop policy if exists "creditos-anexos leitura" on storage.objects;
create policy "creditos-anexos leitura" on storage.objects for select
  using (bucket_id = 'creditos-anexos' and private.modulo_pode((select auth.uid()), 'creditos', false));

-- ---------------------------------------------------------------------
-- 4. Central de acessos: permissões por módulo
-- ---------------------------------------------------------------------
insert into public.acesso_permissoes (app_id, codigo, nome, grupo, ordem) values
  ('suprimentos','painel.mod.suprimentos','Suprimentos — solicitações, pedidos por centro de custo e pedidos sem NF','Módulos',20),
  ('suprimentos','painel.mod.fluxo','Conformidade do fluxo','Módulos',21),
  ('suprimentos','painel.mod.cotacoes','Cotação de preços (certames) — ver','Módulos',22),
  ('suprimentos','painel.mod.cotacoes.editar','Cotação de preços — abrir e conduzir certames','Módulos',23),
  ('suprimentos','painel.mod.criticos','Insumos críticos (entrega e cotação) — ver','Módulos',24),
  ('suprimentos','painel.mod.criticos.editar','Insumos críticos — lançar preços, unificar nomes e entrega em outro centro','Módulos',25),
  ('suprimentos','painel.mod.cap','Controle de CAP — ver','Módulos',26),
  ('suprimentos','painel.mod.cap.editar','Controle de CAP — lançar, editar e excluir pedidos, entregas e devoluções','Módulos',27),
  ('suprimentos','painel.mod.creditos','Crédito entre obras — ver (só das obras liberadas, se não for "todas as obras")','Módulos',28),
  ('suprimentos','painel.mod.creditos.editar','Crédito entre obras — lançar, vincular pedidos, editar e excluir (todas as obras)','Módulos',29),
  ('suprimentos','painel.mod.frotas','Frotas (aplicação) — ver','Módulos',30),
  ('suprimentos','painel.mod.frotas.editar','Frotas — importar apropriações e solicitações','Módulos',31),
  ('suprimentos','painel.mod.contratos','Contratos — ver lista, agenda, aditivos e medições','Módulos',32),
  ('suprimentos','painel.mod.contratos.editar','Contratos — importar posições, critérios e aditivos','Módulos',33),
  ('suprimentos','painel.mod.financeiro','Financeiro (Previsto × Realizado e Contas a pagar) — ver','Módulos',34),
  ('suprimentos','painel.mod.financeiro.editar','Financeiro — importar contas a pagar e títulos','Módulos',35)
on conflict (app_id, codigo) do update set nome = excluded.nome, grupo = excluded.grupo, ordem = excluded.ordem;

-- as permissões de papel continuam (administração, Jarvis, papel no Painel)
update public.acesso_permissoes set grupo = 'Papel', nome = v.nome
  from (values
    ('painel.contratos','Papel Operador (sem isto e sem outro papel a pessoa é Convidado)'),
    ('painel.cap','Papel Operador avançado'),
    ('painel.creditos','Papel Supervisor'),
    ('painel.creditos.consulta','Consulta de créditos (papel antigo; use o módulo Crédito entre obras)')
  ) v(codigo, nome)
 where app_id = 'suprimentos' and acesso_permissoes.codigo = v.codigo;

-- Perfis da Central: ganham os módulos que o papel deles já dava, e saem as
-- 4 permissões de "Consulta" que nunca restringiram nada. Sem ressincronizar
-- ninguém agora (o Painel de cada pessoa fica como está até a Central salvar).
do $$
declare r record; perms text[]; v_admin boolean; v_sup boolean; v_opav boolean; v_op boolean; v_cred boolean;
begin
  perform set_config('central.importando', '1', true);
  for r in select id, permissoes from public.acesso_perfis where app_id = 'suprimentos' loop
    perms := array(select x from unnest(r.permissoes) x
                    where x not in ('painel.suprimentos','painel.fluxo','painel.criticos','painel.cotacoes'));
    if not exists (select 1 from unnest(perms) x where x like 'painel.mod.%') then
      v_admin := 'painel.usuarios' = any(perms) or 'painel.importar' = any(perms);
      v_sup   := not v_admin and 'painel.creditos' = any(perms);
      v_opav  := not (v_admin or v_sup) and 'painel.cap' = any(perms);
      v_op    := not (v_admin or v_sup or v_opav) and 'painel.contratos' = any(perms);
      v_cred  := not (v_admin or v_sup) and 'painel.creditos.consulta' = any(perms);
      perms := perms || array(select 'painel.mod.' || m from unnest(private.modulos_do_papel(
                 v_admin, v_sup, v_op, v_opav, not (v_admin or v_sup or v_opav or v_op), v_cred)) m);
    end if;
    update public.acesso_perfis set permissoes = perms where id = r.id and permissoes is distinct from perms;
  end loop;
  perform set_config('central.importando', '', true);
end $$;
delete from public.acesso_permissoes
 where app_id = 'suprimentos' and codigo in ('painel.suprimentos','painel.fluxo','painel.criticos','painel.cotacoes');

-- sincronização: o perfil com permissões painel.mod.* grava a lista de módulos
create or replace function private.acesso_sincronizar(p_usuario uuid, p_app text) returns text
language plpgsql security definer set search_path = public as $$
declare
  ua record; u record; ef jsonb; perms text[]; ok boolean;
  v_admin boolean; v_sup boolean; v_opav boolean; v_op boolean; v_conv boolean; v_jarvis boolean; v_cred boolean;
  v_cred_obras text[]; v_modulos text[];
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
    -- módulos: os painel.mod.* do perfil; perfil sem nenhum = vale o papel (null)
    v_modulos := case when exists (select 1 from unnest(perms) x where x like 'painel.mod.%')
                      then array(select substr(x, 12) from unnest(perms) x where x like 'painel.mod.%')
                      when not ok then '{}'::text[]
                      else null end;
    -- obras da consulta de créditos: código da obra (ou o vínculo no Suprimentos); null = todas
    v_cred_obras := case when ua.todas_obras then null else
      array(select distinct coalesce(nullif(btrim(o->>'ref'), ''), nullif(btrim(o->>'codigo'), ''))
              from jsonb_array_elements(ef->'obras') o
             where coalesce(nullif(btrim(o->>'ref'), ''), nullif(btrim(o->>'codigo'), '')) is not null) end;
    insert into public.perfis as p (id, nome, is_admin, is_supervisor, is_operador, is_operador_avancado, is_convidado, jarvis_liberado, creditos_consulta, creditos_obras, modulos)
    values (ua.conta_id, u.nome, v_admin, v_sup, v_op, v_opav, v_conv, v_jarvis, v_cred, v_cred_obras, v_modulos)
    on conflict (id) do update set nome = excluded.nome, is_admin = excluded.is_admin, is_supervisor = excluded.is_supervisor,
      is_operador = excluded.is_operador, is_operador_avancado = excluded.is_operador_avancado,
      is_convidado = excluded.is_convidado, jarvis_liberado = excluded.jarvis_liberado, creditos_consulta = excluded.creditos_consulta,
      creditos_obras = excluded.creditos_obras, modulos = excluded.modulos;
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

create or replace function private.acesso_revogar(p_app text, p_conta uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_app = 'suprimentos' then
    update public.perfis set is_admin = false, is_supervisor = false, is_operador = false, is_operador_avancado = false,
      is_convidado = true, jarvis_liberado = false, creditos_consulta = false, creditos_obras = null,
      modulos = '{}'::text[] where id = p_conta;
  elsif p_app = 'validador-email' then
    delete from public.validador_email_acesso where user_id = p_conta;
  elsif p_app = 'refeicoes' and to_regclass('medicoes.usuarios') is not null then
    update medicoes.usuarios set data = data || jsonb_build_object('ativo', false, 'perms', jsonb_build_array('acessos.v283')), updated_at = now()
     where id = p_conta;
  end if;
end $$;
revoke all on function private.acesso_revogar(text, uuid) from public, anon, authenticated;
