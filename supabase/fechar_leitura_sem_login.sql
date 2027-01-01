-- =====================================================================
--  PAINEL DE SUPRIMENTOS: FECHAR A LEITURA SEM LOGIN
--  Projeto: Estoque (schema painel). Pode rodar de novo (idempotente).
--
--  Antes: relatório de compras, cotações e tabelas de apoio podiam ser
--  lidos por qualquer pessoa na internet, só com a chave pública do site.
--  Depois: só quem está logado e tem algum módulo do Painel liberado.
--
--  ORDEM: publicar ANTES a versão do Painel que recarrega os dados depois
--  do login (recarregarDadosAposLogin, em painel/base.js). Sem ela, quem
--  entra com a página aberta vê tudo vazio até atualizar a página.
--
--  As visões sienge_itens, relatorio_linhas_estado, fluxo_processos e
--  contratos_itens seguem a regra das tabelas (security_invoker).
--  Continua aberto, de propósito: portal de cotação e ficha do fornecedor,
--  que usam funções com token. Gravações não mudam.
-- =====================================================================
begin;
set local lock_timeout = '5s';   -- banco ocupado: desiste sem travar ninguém

-- logado e com pelo menos um módulo do Painel (ver ou editar)
create or replace function private.painel_le_compras() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null
     and coalesce(cardinality(private.modulos_efetivos((select auth.uid()))), 0) > 0;
$$;
revoke all on function private.painel_le_compras() from public, anon;
grant execute on function private.painel_le_compras() to authenticated;

do $$
declare r record;
begin
  for r in select * from (values
    ('relatorio_linhas',                 'qualquer um le relatorio'),
    ('relatorio_versoes',                'qualquer um le relatorio'),
    ('relatorio_remocoes',               'qualquer um le relatorio'),
    ('relatorio_importacoes',            'qualquer um le relatorio'),
    ('compras_estoque_linhas',           'qualquer um le relatorio'),
    ('compras_estoque_sync',             'qualquer um le relatorio'),
    ('cotacoes',                         'modulo criticos le'),
    ('entregas_outro_centro',            'modulo criticos le'),
    ('insumos_criticos',                 'insumos_criticos_select_publico'),
    ('solicitacoes_atendimento_estoque', 'leitura atendimento estoque'),
    ('creditos_centros_custo',           'modulo creditos le')
  ) v(tabela, antiga) loop
    execute format('drop policy if exists %I on painel.%I', r.antiga, r.tabela);
    execute format('drop policy if exists "leitura aberta" on painel.%I', r.tabela);   -- deixada pelo desfazer
    execute format('drop policy if exists "logado com modulo le" on painel.%I', r.tabela);
    execute format('create policy "logado com modulo le" on painel.%I for select to authenticated
                    using ((select private.painel_le_compras()))', r.tabela);
  end loop;
end $$;

-- confere: não pode sobrar leitura aberta a quem não fez login
do $$
declare sobra text;
begin
  select string_agg(tablename || ': ' || policyname, ', ') into sobra
    from pg_policies
   where schemaname = 'painel' and cmd in ('SELECT','ALL') and qual = 'true'
     and roles && array['public','anon']::name[];
  if sobra is not null then raise exception 'Ainda há leitura aberta: %', sobra; end if;
end $$;
commit;

-- DESFAZER (volta a leitura aberta, igual a antes), se algo der errado:
-- do $$ declare t text; begin
--   foreach t in array array['relatorio_linhas','relatorio_versoes','relatorio_remocoes','relatorio_importacoes',
--     'compras_estoque_linhas','compras_estoque_sync','cotacoes','entregas_outro_centro','insumos_criticos',
--     'solicitacoes_atendimento_estoque','creditos_centros_custo'] loop
--     execute format('drop policy if exists "logado com modulo le" on painel.%I', t);
--     execute format('create policy "leitura aberta" on painel.%I for select using (true)', t);
--   end loop; end $$;
