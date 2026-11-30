-- =====================================================================
--  CRÉDITO ENTRE OBRAS — SÓ CONSULTA
--  Libera a leitura do Controle de Crédito (Visão geral do crédito e
--  Crédito entre Obras) para usuários escolhidos, sem torná-los
--  Supervisor: não lançam, não editam, não excluem e não ganham CAP nem
--  Financeiro. Gravar continua só para administrador e supervisor.
--  Quem libera: o administrador, na tabela de usuários do Painel
--  (coluna "Ver créditos") ou na Central de acessos (permissão
--  painel.creditos.consulta).
--  Também fecha a leitura aberta a qualquer logado em creditos_obra e
--  creditos_vinculos. Pode rodar de novo (idempotente).
-- =====================================================================

alter table public.perfis add column if not exists creditos_consulta boolean not null default false;

-- quem vê o assunto "creditos" (abas, chat e Jarvis)
create or replace function private.pode_ver_creditos(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis
                  where id = uid and (is_admin or is_supervisor or creditos_consulta));
$$;

create or replace function private.tema_liberado(uid uuid, tema text) returns boolean
language sql stable security definer set search_path = public as $$
  select uid is not null and case tema
    when 'geral'       then true
    when 'suprimentos' then true
    when 'fluxo'       then true
    when 'criticos'    then true
    when 'cotacoes'    then true
    when 'contratos'   then not private.is_convidado(uid)
    when 'cap'         then private.pode_lancar_cap(uid)
    when 'creditos'    then private.pode_ver_creditos(uid)
    else false
  end;
$$;

-- conta nova criada pelo próprio usuário não pode se dar a consulta de créditos
drop policy if exists "usuario cria seu proprio perfil" on public.perfis;
create policy "usuario cria seu proprio perfil" on public.perfis for insert
  with check (auth.uid() = id and not is_admin and not is_supervisor and not is_operador
              and not is_operador_avancado and is_convidado and not jarvis_liberado and not creditos_consulta);

-- leitura dos créditos só para quem tem o assunto liberado
drop policy if exists "usuario logado le creditos" on public.creditos_obra;
drop policy if exists "usuario logado le vinculos" on public.creditos_vinculos;

-- anexos dos créditos e totais dos pedidos: quem vê créditos também lê
drop policy if exists "leitura anexos de credito" on public.creditos_anexos;
create policy "leitura anexos de credito" on public.creditos_anexos for select
  using (private.tema_liberado((select auth.uid()), 'creditos'));
drop policy if exists "leitura totais de pedido" on public.creditos_pedidos_totais;
create policy "leitura totais de pedido" on public.creditos_pedidos_totais for select
  using (private.tema_liberado((select auth.uid()), 'creditos'));
drop policy if exists "creditos-anexos leitura" on storage.objects;
create policy "creditos-anexos leitura" on storage.objects for select
  using (bucket_id = 'creditos-anexos' and private.tema_liberado((select auth.uid()), 'creditos'));
