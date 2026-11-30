-- Cotação de preços (certame): só quem criou o certame ou um administrador pode alterá-lo.
-- Aplicado no projeto painel_suprimentos (xuukjnpkltvgzjfgivnd), depois de cotacao_certame.sql.
--
-- Antes: qualquer perfil que pode lançar cotação (admin, supervisor, operador,
-- operador avançado) alterava qualquer certame.
-- Agora, em cotacao_processos, cotacao_itens, cotacao_convites e cotacao_respostas:
--   ler                 -> continua igual (qualquer logado com o tema "cotacoes")
--   criar certame       -> quem pode lançar cotação, sempre como autor (criado_por = ele)
--   alterar / incluir   -> o autor do certame (se ainda puder lançar cotação) ou um administrador
--   excluir certame     -> administrador, ou o autor enquanto for rascunho
-- O portal do fornecedor (funções cotacao_portal_*) não muda: é security definer.

create or replace function private.pode_editar_certame(uid uuid, p_processo bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select private.is_admin_only(uid)
      or (private.pode_lancar_cotacao(uid)
          and exists (select 1 from public.cotacao_processos where id = p_processo and criado_por = uid));
$$;
revoke all on function private.pode_editar_certame(uuid, bigint) from public;
grant execute on function private.pode_editar_certame(uuid, bigint) to authenticated;

-- processo do convite (para as respostas)
create or replace function private.processo_do_convite(p_convite bigint)
returns bigint
language sql
stable
security definer
set search_path = public
as $$ select processo_id from public.cotacao_convites where id = p_convite; $$;
revoke all on function private.processo_do_convite(bigint) from public;
grant execute on function private.processo_do_convite(bigint) to authenticated;

-- ---------- cotacao_processos ----------
drop policy if exists "lancador insere cotacao_processos" on public.cotacao_processos;
create policy "lancador insere cotacao_processos" on public.cotacao_processos for insert to authenticated
  with check (private.pode_lancar_cotacao(auth.uid()) and criado_por = auth.uid());
drop policy if exists "lancador edita cotacao_processos" on public.cotacao_processos;
drop policy if exists "autor ou admin edita cotacao_processos" on public.cotacao_processos;
create policy "autor ou admin edita cotacao_processos" on public.cotacao_processos for update to authenticated
  using (private.pode_editar_certame(auth.uid(), id))
  with check (private.is_admin_only(auth.uid()) or (criado_por = auth.uid() and private.pode_lancar_cotacao(auth.uid())));
drop policy if exists "gestor ou autor exclui cotacao_processos" on public.cotacao_processos;
drop policy if exists "admin ou autor exclui cotacao_processos" on public.cotacao_processos;
create policy "admin ou autor exclui cotacao_processos" on public.cotacao_processos for delete to authenticated
  using (private.is_admin_only(auth.uid())
         or (criado_por = auth.uid() and status = 'rascunho' and private.pode_lancar_cotacao(auth.uid())));

-- ---------- cotacao_itens / cotacao_convites (ligados ao processo) ----------
do $$
declare t text;
begin
  foreach t in array array['cotacao_itens','cotacao_convites'] loop
    execute format('drop policy if exists "lancador insere %1$s" on public.%1$I', t);
    execute format('drop policy if exists "lancador edita %1$s" on public.%1$I', t);
    execute format('drop policy if exists "lancador exclui %1$s" on public.%1$I', t);
    execute format('drop policy if exists "autor ou admin insere %1$s" on public.%1$I', t);
    execute format('drop policy if exists "autor ou admin edita %1$s" on public.%1$I', t);
    execute format('drop policy if exists "autor ou admin exclui %1$s" on public.%1$I', t);
    execute format('create policy "autor ou admin insere %1$s" on public.%1$I for insert to authenticated with check (private.pode_editar_certame(auth.uid(), processo_id))', t);
    execute format('create policy "autor ou admin edita %1$s" on public.%1$I for update to authenticated using (private.pode_editar_certame(auth.uid(), processo_id)) with check (private.pode_editar_certame(auth.uid(), processo_id))', t);
    execute format('create policy "autor ou admin exclui %1$s" on public.%1$I for delete to authenticated using (private.pode_editar_certame(auth.uid(), processo_id))', t);
  end loop;
end $$;

-- ---------- cotacao_respostas (ligadas ao convite) ----------
drop policy if exists "lancador insere cotacao_respostas" on public.cotacao_respostas;
drop policy if exists "lancador edita cotacao_respostas" on public.cotacao_respostas;
drop policy if exists "lancador exclui cotacao_respostas" on public.cotacao_respostas;
drop policy if exists "autor ou admin insere cotacao_respostas" on public.cotacao_respostas;
drop policy if exists "autor ou admin edita cotacao_respostas" on public.cotacao_respostas;
drop policy if exists "autor ou admin exclui cotacao_respostas" on public.cotacao_respostas;
create policy "autor ou admin insere cotacao_respostas" on public.cotacao_respostas for insert to authenticated
  with check (private.pode_editar_certame(auth.uid(), private.processo_do_convite(convite_id)));
create policy "autor ou admin edita cotacao_respostas" on public.cotacao_respostas for update to authenticated
  using (private.pode_editar_certame(auth.uid(), private.processo_do_convite(convite_id)))
  with check (private.pode_editar_certame(auth.uid(), private.processo_do_convite(convite_id)));
create policy "autor ou admin exclui cotacao_respostas" on public.cotacao_respostas for delete to authenticated
  using (private.pode_editar_certame(auth.uid(), private.processo_do_convite(convite_id)));
