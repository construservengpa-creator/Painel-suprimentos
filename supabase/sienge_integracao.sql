-- Integração Sienge (API REST, só leitura) — Fase 1: área de preparo (staging).
--
-- A função sienge-sync consulta o Sienge página por página e guarda cada registro aqui, inteiro, como veio
-- da API (jsonb). Nada aqui alimenta as telas do painel ainda: as tabelas do painel (relatorio_linhas,
-- contratos_posicoes, contas_pagar_titulos…) continuam recebendo só as importações manuais. A transformação
-- para o formato do painel entra depois que os campos reais forem conferidos (ver SIENGE-INTEGRACAO.md).
--
-- Segurança:
--   • esquema "sienge" sem acesso para anon/authenticated (não é exposto pela API do Supabase);
--   • as funções public.sienge_* são as únicas portas de gravação e só o service_role (a Edge Function)
--     pode executá-las;
--   • os dados são comerciais (fornecedores, valores): leitura só pelo SQL Editor (administrador).
--
-- Pode rodar de novo sem problema.

create schema if not exists sienge;
revoke all on schema sienge from public, anon, authenticated;
grant usage on schema sienge to service_role;

-- Um registro por recurso + chave (ex.: purchase-orders + "12345").
create table if not exists sienge.registros (
  recurso         text not null,
  chave           text not null,
  dados           jsonb not null,
  hash            text not null,                       -- md5 do jsonb (o jsonb já sai com as chaves em ordem)
  primeiro_visto  timestamptz not null default now(),
  ultimo_visto    timestamptz not null default now(),  -- última vez que veio numa página
  alterado_em     timestamptz not null default now(),  -- última vez que o conteúdo mudou
  primary key (recurso, chave)
);
create index if not exists registros_ultimo_visto_idx on sienge.registros (recurso, ultimo_visto);

-- Posição da leitura de cada recurso (checkpoint) e trava contra execuções simultâneas.
-- Um "ciclo" é uma passada completa pelo recurso (offset 0 até o fim).
create table if not exists sienge.cursores (
  recurso              text primary key,
  proximo_offset       integer not null default 0,
  total_informado      integer,                 -- resultSetMetadata.count da última página
  parametros           jsonb not null default '{}'::jsonb,  -- filtros fixos (ex.: janela de datas dos títulos)
  ciclo                integer not null default 1,
  ciclo_iniciado_em    timestamptz not null default now(),
  ultimo_ciclo_inicio  timestamptz,             -- início do último ciclo COMPLETO (base para "possíveis remoções")
  ultimo_ciclo_fim     timestamptz,
  chaves_repetidas     integer not null default 0,  -- no ciclo atual: mesma chave em mais de um registro
  repetidas_ultimo_ciclo integer,                   -- idem, no último ciclo completo (chave não é única se > 0)
  ultimo_ok            timestamptz,
  ultimo_erro          text,
  ultimo_erro_em       timestamptz,
  ocupado_ate          timestamptz              -- trava: outra execução só entra depois disso
);
alter table sienge.cursores add column if not exists repetidas_ultimo_ciclo integer;

-- Uma linha por chamada da função (auditoria e acompanhamento).
create table if not exists sienge.execucoes (
  id            bigint generated always as identity primary key,
  iniciado_em   timestamptz not null,
  concluido_em  timestamptz not null default now(),
  acao          text not null,
  resumo        jsonb not null
);
create index if not exists execucoes_iniciado_idx on sienge.execucoes (iniciado_em desc);

alter table sienge.registros enable row level security;
alter table sienge.cursores enable row level security;
alter table sienge.execucoes enable row level security;
revoke all on all tables in schema sienge from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema sienge to service_role;

-- ---------------------------------------------------------------------------------------------
-- Funções usadas pela Edge Function (só service_role)
-- ---------------------------------------------------------------------------------------------

-- Reserva o recurso por p_segundos. Devolve o cursor (ou null se outra execução está com ele).
create or replace function public.sienge_reservar(p_recurso text, p_segundos integer default 120)
returns sienge.cursores
language plpgsql
security definer
set search_path to ''
as $$
declare
  c sienge.cursores;
begin
  insert into sienge.cursores (recurso) values (p_recurso) on conflict (recurso) do nothing;
  update sienge.cursores
     set ocupado_ate = now() + make_interval(secs => greatest(10, least(p_segundos, 600)))
   where recurso = p_recurso
     and (ocupado_ate is null or ocupado_ate < now())
  returning * into c;
  return c;   -- null = ocupado
end;
$$;

-- Grava uma página de registros: [{ "chave": "...", "dados": {...} }, ...] (chaves já sem repetição).
-- Devolve quantos eram novos e quantos mudaram.
create or replace function public.sienge_gravar(p_recurso text, p_registros jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_novos integer;
  v_alterados integer;
begin
  with ent as (
    select r->>'chave' as chave, r->'dados' as dados, md5((r->'dados')::text) as hash
      from jsonb_array_elements(p_registros) r
  ), cmp as (
    select e.*, g.hash as hash_ant
      from ent e left join sienge.registros g on g.recurso = p_recurso and g.chave = e.chave
  )
  select count(*) filter (where hash_ant is null),
         count(*) filter (where hash_ant is not null and hash_ant <> hash)
    into v_novos, v_alterados
    from cmp;

  insert into sienge.registros as g (recurso, chave, dados, hash)
  select p_recurso, r->>'chave', r->'dados', md5((r->'dados')::text)
    from jsonb_array_elements(p_registros) r
  on conflict (recurso, chave) do update
     set ultimo_visto = now(),
         dados        = case when g.hash <> excluded.hash then excluded.dados else g.dados end,
         alterado_em  = case when g.hash <> excluded.hash then now() else g.alterado_em end,
         hash         = excluded.hash;

  return jsonb_build_object('novos', v_novos, 'alterados', v_alterados);
end;
$$;

-- Avança o checkpoint depois que a página foi gravada. Só avança se o offset ainda for o esperado
-- (proteção contra duas execuções gravando a mesma posição). p_fim = chegou ao fim do recurso.
create or replace function public.sienge_avancar(
  p_recurso text, p_offset_esperado integer, p_novo_offset integer, p_total integer,
  p_repetidas integer, p_fim boolean)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  n integer;
begin
  if p_fim then
    update sienge.cursores
       set proximo_offset = 0, total_informado = p_total,
           ultimo_ciclo_inicio = ciclo_iniciado_em, ultimo_ciclo_fim = now(),
           ciclo = ciclo + 1, ciclo_iniciado_em = now(),
           repetidas_ultimo_ciclo = chaves_repetidas + coalesce(p_repetidas, 0), chaves_repetidas = 0,
           ultimo_ok = now()
     where recurso = p_recurso and proximo_offset = p_offset_esperado;
  else
    update sienge.cursores
       set proximo_offset = p_novo_offset, total_informado = p_total,
           chaves_repetidas = chaves_repetidas + coalesce(p_repetidas, 0),
           ultimo_ok = now()
     where recurso = p_recurso and proximo_offset = p_offset_esperado;
  end if;
  get diagnostics n = row_count;
  return n = 1;
end;
$$;

-- Libera a trava (e registra o erro, se houver).
create or replace function public.sienge_liberar(p_recurso text, p_erro text default null)
returns void
language sql
security definer
set search_path to ''
as $$
  update sienge.cursores
     set ocupado_ate = null,
         ultimo_erro = coalesce(left(p_erro, 1000), ultimo_erro),
         ultimo_erro_em = case when p_erro is not null then now() else ultimo_erro_em end
   where recurso = p_recurso;
$$;

-- Recomeça um recurso do zero (novo ciclo) e, opcionalmente, troca os filtros fixos.
create or replace function public.sienge_reiniciar(p_recurso text, p_parametros jsonb default null)
returns sienge.cursores
language plpgsql
security definer
set search_path to ''
as $$
declare
  c sienge.cursores;
begin
  insert into sienge.cursores (recurso) values (p_recurso) on conflict (recurso) do nothing;
  update sienge.cursores
     set proximo_offset = 0, ciclo = ciclo + 1, ciclo_iniciado_em = now(), chaves_repetidas = 0,
         parametros = coalesce(p_parametros, parametros), ultimo_erro = null, ultimo_erro_em = null
   where recurso = p_recurso and (ocupado_ate is null or ocupado_ate < now())
  returning * into c;
  return c;   -- null = ocupado agora
end;
$$;

create or replace function public.sienge_registrar_execucao(p_iniciado_em timestamptz, p_acao text, p_resumo jsonb)
returns void
language sql
security definer
set search_path to ''
as $$
  insert into sienge.execucoes (iniciado_em, acao, resumo) values (p_iniciado_em, p_acao, p_resumo);
  delete from sienge.execucoes where iniciado_em < now() - interval '90 days';
$$;

create or replace function public.sienge_status()
returns jsonb
language sql
security definer
set search_path to ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'recurso', c.recurso, 'proximoOffset', c.proximo_offset, 'totalInformado', c.total_informado,
           'guardados', (select count(*) from sienge.registros r where r.recurso = c.recurso),
           'ciclo', c.ciclo, 'ultimoCicloFim', c.ultimo_ciclo_fim, 'chavesRepetidas', c.chaves_repetidas, 'repetidasUltimoCiclo', c.repetidas_ultimo_ciclo,
           'parametros', c.parametros, 'ultimoOk', c.ultimo_ok, 'ultimoErro', c.ultimo_erro,
           'ultimoErroEm', c.ultimo_erro_em, 'ocupado', coalesce(c.ocupado_ate > now(), false)
         ) order by c.recurso), '[]'::jsonb)
    from sienge.cursores c;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.sienge_reservar(text, integer)', 'public.sienge_gravar(text, jsonb)',
    'public.sienge_avancar(text, integer, integer, integer, integer, boolean)',
    'public.sienge_liberar(text, text)', 'public.sienge_reiniciar(text, jsonb)',
    'public.sienge_registrar_execucao(timestamptz, text, jsonb)', 'public.sienge_status()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Conferência (consultar no SQL Editor como administrador)
-- ---------------------------------------------------------------------------------------------

-- Campos que de fato chegam em cada recurso, com a frequência — base para o de-para com o painel.
create or replace view sienge.campos as
  select r.recurso, k.campo, jsonb_typeof(r.dados -> k.campo) as tipo, count(*) as registros
    from sienge.registros r
   cross join lateral jsonb_object_keys(r.dados) as k(campo)
   group by 1, 2, 3;

-- Quanto o Sienge diz que tem × quanto já foi guardado.
create or replace view sienge.resumo as
  select c.recurso, c.total_informado, count(r.chave) as guardados, c.proximo_offset, c.ciclo,
         c.ultimo_ciclo_fim, c.repetidas_ultimo_ciclo, c.chaves_repetidas, c.ultimo_ok,
         case when c.ultimo_erro_em > coalesce(c.ultimo_ok, '-infinity') then c.ultimo_erro end as erro_pendente
    from sienge.cursores c
    left join sienge.registros r on r.recurso = c.recurso
   group by c.recurso;

-- Registros que não apareceram na última passada completa: podem ter sido excluídos no Sienge,
-- ou o offset "pulou" por mudança na origem durante a leitura. Conferir antes de tratar como remoção.
create or replace view sienge.possiveis_remocoes as
  select r.recurso, r.chave, r.ultimo_visto, c.ultimo_ciclo_inicio
    from sienge.registros r
    join sienge.cursores c on c.recurso = r.recurso
   where c.ultimo_ciclo_inicio is not null and r.ultimo_visto < c.ultimo_ciclo_inicio;

-- Relatório principal (sienge_itens) × API, por obra: solicitações e pedidos distintos.
-- O código da obra no relatório é o número antes de " - " (ex.: "213 - ..."), que deve ser o
-- buildingId da API. Os nomes de campo da API vêm do levantamento de 04/12/2026; se o
-- sienge.campos mostrar outros nomes, ajustar aqui.
create or replace view sienge.conferencia_principal as
  with rel as (
    select codigo_obra as obra,
           count(distinct num_solicitacao) as solicitacoes_relatorio,
           count(distinct nullif(num_pedido, '')) as pedidos_relatorio
      from public.sienge_itens group by 1
  ), sol as (
    select coalesce(dados->>'buildingId', dados->>'costCenterId') as obra,
           count(distinct dados->>'purchaseRequestId') as solicitacoes_api,
           count(*) as itens_api
      from sienge.registros where recurso = 'purchase-requests-items' group by 1
  ), ped as (
    select coalesce(dados->>'buildingId', dados->>'costCenterId') as obra, count(*) as pedidos_api
      from sienge.registros where recurso = 'purchase-orders' group by 1
  )
  select coalesce(rel.obra, sol.obra, ped.obra) as obra,
         rel.solicitacoes_relatorio, sol.solicitacoes_api, sol.itens_api,
         rel.pedidos_relatorio, ped.pedidos_api
    from rel
    full join sol on sol.obra = rel.obra
    full join ped on ped.obra = coalesce(rel.obra, sol.obra);

-- Contratos: última posição importada no painel × API (pelo número do contrato).
create or replace view sienge.conferencia_contratos as
  with pos as (
    select distinct btrim(r ->> 0) as contrato
      from (select dados from public.contratos_posicoes order by data_ref desc limit 1) p
     cross join lateral jsonb_array_elements(p.dados -> 'rows') r
  ), api as (
    select distinct btrim(dados->>'contractNumber') as contrato
      from sienge.registros where recurso = 'supply-contracts'
  )
  select coalesce(pos.contrato, api.contrato) as contrato,
         pos.contrato is not null as no_painel,
         api.contrato is not null as na_api
    from pos full join api on api.contrato = pos.contrato;

revoke all on all tables in schema sienge from public, anon, authenticated;
grant select on all tables in schema sienge to service_role;
