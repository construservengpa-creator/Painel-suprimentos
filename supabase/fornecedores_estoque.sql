-- Fornecedores do sistema de Estoque dentro do Painel (cotacao_fornecedores).
-- Projeto painel_suprimentos (xuukjnpkltvgzjfgivnd). Rodar DEPOIS de cotacao_certame.sql e fornecedores_ficha_ibs_cbs.sql.
-- Pode rodar de novo.
--
-- O Estoque também cadastra fornecedores (Compras › Fornecedores) com a MESMA ficha cadastral de IBS/CBS
-- (fornecedor-ficha.js). A função compras-estoque-sync, chamada pelo Estoque com o login do usuário de lá, lê os
-- fornecedores do Estoque e chama fornecedores_estoque_mesclar, que os leva para cá sem cadastrar duas vezes:
--   • acha o fornecedor pelo vínculo (estoque_id), senão pelo CNPJ/CPF, senão pelo nome (quando não há CNPJ);
--   • não achou → cadastra aqui (precisa de WhatsApp, obrigatório no Painel);
--   • achou → se a ficha do Estoque é mais nova, os dados da ficha passam a ser os dele; senão só completa o que
--     aqui está vazio. Situação (ativo) e observação interna do Painel não mudam.

alter table public.cotacao_fornecedores add column if not exists estoque_id bigint;   -- id em compras_fornecedores do Estoque
create unique index if not exists cotacao_fornecedores_estoque_id_uk on public.cotacao_fornecedores(estoque_id) where estoque_id is not null;

create or replace function public.fornecedores_estoque_mesclar(p_fornecedores jsonb, p_por text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  e jsonb; r public.cotacao_fornecedores%rowtype; v_id bigint; v_doc text; v_atual timestamptz; v_mais_nova boolean;
  v_novos int := 0; v_atual_n int := 0; v_sem_fone int := 0; v_erros int := 0; v_ign int := 0;
begin
  if jsonb_typeof(p_fornecedores) is distinct from 'array' then raise exception 'p_fornecedores precisa ser uma lista'; end if;
  for e in select x from jsonb_array_elements(p_fornecedores) x where jsonb_typeof(x) = 'object' loop
    begin
      if nullif(btrim(e->>'nome'), '') is null or nullif(e->>'id', '') is null then v_ign := v_ign + 1; continue; end if;
      -- registro tipado com as colunas daqui (as chaves da ficha são as mesmas nos dois sistemas)
      r := jsonb_populate_record(null::public.cotacao_fornecedores, e - 'id' - 'ficha_token' - 'criado_por' - 'criado_em' - 'estoque_id');
      v_doc := nullif(regexp_replace(coalesce(r.cnpj, ''), '\D', '', 'g'), '');
      if v_doc is not null and length(v_doc) not in (11, 14) then v_doc := null; end if;
      r.cnpj := coalesce(v_doc, r.cnpj);
      r.telefone := nullif(regexp_replace(coalesce(r.telefone, ''), '\D', '', 'g'), '');
      if length(r.telefone) in (10, 11) then r.telefone := '55' || r.telefone; end if;
      r.uf := nullif(upper(btrim(coalesce(r.uf, ''))), '');
      if r.uf !~ '^[A-Z]{2}$' then r.uf := null; end if;
      if r.municipio_ibge !~ '^[0-9]{7}$' then r.municipio_ibge := null; end if;
      if r.regime_ibs_cbs not in ('regular','simples','simples_por_fora','nao_contribuinte') then r.regime_ibs_cbs := null; end if;
      if r.ficha_atualizada_via not in ('link','painel') then r.ficha_atualizada_via := null; end if;
      r.tipo_pessoa := case when length(v_doc) = 11 then 'pf' else coalesce(nullif(r.tipo_pessoa, ''), 'pj') end;
      r.declaracao_aceita := coalesce(r.declaracao_aceita, false);

      v_id := null;
      select id into v_id from public.cotacao_fornecedores where estoque_id = (e->>'id')::bigint;
      if v_id is null and v_doc is not null then
        select id into v_id from public.cotacao_fornecedores
         where regexp_replace(coalesce(cnpj, ''), '\D', '', 'g') = v_doc and estoque_id is null order by id limit 1;
      end if;
      if v_id is null and v_doc is null then
        select id into v_id from public.cotacao_fornecedores
         where upper(btrim(nome)) = upper(btrim(r.nome)) and nullif(regexp_replace(coalesce(cnpj, ''), '\D', '', 'g'), '') is null
           and estoque_id is null order by id limit 1;
      end if;

      if v_id is null then
        if r.telefone is null or length(r.telefone) < 12 then v_sem_fone := v_sem_fone + 1; continue; end if;
        insert into public.cotacao_fornecedores (nome, cnpj, contato, telefone, email, cidade, insumos, observacao, ativo, criado_por,
          tipo_pessoa, nome_fantasia, inscricao_estadual, inscricao_municipal, cnae_principal, cep, logradouro, numero, complemento,
          bairro, uf, municipio_ibge, email_nfe, contador_nome, contador_contato, regime_federal, regime_ibs_cbs, opcao_regular_periodo,
          tratamento_ibs_cbs, aliq_cbs_padrao, aliq_ibs_padrao, cst_ibs_cbs, cclasstrib, ncm_nbs, documento_fiscal, obs_tributaria,
          banco, agencia, conta, pix_chave, declarante_nome, declarante_cargo, declaracao_aceita,
          ficha_atualizada_em, ficha_atualizada_via, ficha_atualizada_por_nome, estoque_id)
        values (r.nome, r.cnpj, r.contato, r.telefone, r.email, r.cidade, r.insumos, r.observacao, coalesce(r.ativo, true), null,
          r.tipo_pessoa, r.nome_fantasia, r.inscricao_estadual, r.inscricao_municipal, r.cnae_principal, r.cep, r.logradouro, r.numero, r.complemento,
          r.bairro, r.uf, r.municipio_ibge, r.email_nfe, r.contador_nome, r.contador_contato, r.regime_federal, r.regime_ibs_cbs, r.opcao_regular_periodo,
          r.tratamento_ibs_cbs, r.aliq_cbs_padrao, r.aliq_ibs_padrao, r.cst_ibs_cbs, r.cclasstrib, r.ncm_nbs, r.documento_fiscal, r.obs_tributaria,
          r.banco, r.agencia, r.conta, r.pix_chave, r.declarante_nome, r.declarante_cargo, r.declaracao_aceita,
          r.ficha_atualizada_em, r.ficha_atualizada_via, r.ficha_atualizada_por_nome, (e->>'id')::bigint);
        v_novos := v_novos + 1;
        continue;
      end if;

      select ficha_atualizada_em into v_atual from public.cotacao_fornecedores where id = v_id for update;
      v_mais_nova := r.ficha_atualizada_em is not null and (v_atual is null or r.ficha_atualizada_em > v_atual);
      if v_mais_nova then
        -- ficha do Estoque mais nova: os dados da ficha passam a ser os dele (o que ele não tem fica como está)
        update public.cotacao_fornecedores set
          nome = r.nome, cnpj = coalesce(r.cnpj, cnpj), contato = coalesce(r.contato, contato),
          telefone = case when length(r.telefone) >= 12 then r.telefone else telefone end,
          email = coalesce(r.email, email), cidade = coalesce(r.cidade, cidade), insumos = coalesce(insumos, r.insumos),
          tipo_pessoa = r.tipo_pessoa, nome_fantasia = r.nome_fantasia, inscricao_estadual = r.inscricao_estadual,
          inscricao_municipal = r.inscricao_municipal, cnae_principal = r.cnae_principal, cep = r.cep, logradouro = r.logradouro,
          numero = r.numero, complemento = r.complemento, bairro = r.bairro, uf = coalesce(r.uf, uf), municipio_ibge = coalesce(r.municipio_ibge, municipio_ibge),
          email_nfe = r.email_nfe, contador_nome = r.contador_nome, contador_contato = r.contador_contato,
          regime_federal = r.regime_federal, regime_ibs_cbs = r.regime_ibs_cbs, opcao_regular_periodo = r.opcao_regular_periodo,
          tratamento_ibs_cbs = r.tratamento_ibs_cbs, aliq_cbs_padrao = r.aliq_cbs_padrao, aliq_ibs_padrao = r.aliq_ibs_padrao,
          cst_ibs_cbs = r.cst_ibs_cbs, cclasstrib = r.cclasstrib, ncm_nbs = r.ncm_nbs, documento_fiscal = r.documento_fiscal,
          obs_tributaria = r.obs_tributaria, banco = r.banco, agencia = r.agencia, conta = r.conta, pix_chave = r.pix_chave,
          declarante_nome = r.declarante_nome, declarante_cargo = r.declarante_cargo, declaracao_aceita = r.declaracao_aceita,
          ficha_atualizada_em = r.ficha_atualizada_em, ficha_atualizada_via = coalesce(r.ficha_atualizada_via, 'painel'),
          ficha_atualizada_por_nome = coalesce(r.ficha_atualizada_por_nome, left(p_por, 120)) || ' (Estoque)',
          estoque_id = (e->>'id')::bigint
        where id = v_id;
      else
        -- ficha daqui igual ou mais nova: só completa o que está vazio
        update public.cotacao_fornecedores set
          cnpj = coalesce(nullif(cnpj, ''), r.cnpj), contato = coalesce(contato, r.contato), email = coalesce(email, r.email),
          cidade = coalesce(cidade, r.cidade), insumos = coalesce(insumos, r.insumos), nome_fantasia = coalesce(nome_fantasia, r.nome_fantasia),
          inscricao_estadual = coalesce(inscricao_estadual, r.inscricao_estadual), inscricao_municipal = coalesce(inscricao_municipal, r.inscricao_municipal),
          cnae_principal = coalesce(cnae_principal, r.cnae_principal), cep = coalesce(cep, r.cep), logradouro = coalesce(logradouro, r.logradouro),
          numero = coalesce(numero, r.numero), complemento = coalesce(complemento, r.complemento), bairro = coalesce(bairro, r.bairro),
          uf = coalesce(uf, r.uf), municipio_ibge = coalesce(municipio_ibge, r.municipio_ibge), email_nfe = coalesce(email_nfe, r.email_nfe),
          contador_nome = coalesce(contador_nome, r.contador_nome), contador_contato = coalesce(contador_contato, r.contador_contato),
          regime_federal = coalesce(regime_federal, r.regime_federal), regime_ibs_cbs = coalesce(regime_ibs_cbs, r.regime_ibs_cbs),
          tratamento_ibs_cbs = coalesce(tratamento_ibs_cbs, r.tratamento_ibs_cbs), aliq_cbs_padrao = coalesce(aliq_cbs_padrao, r.aliq_cbs_padrao),
          aliq_ibs_padrao = coalesce(aliq_ibs_padrao, r.aliq_ibs_padrao), cst_ibs_cbs = coalesce(cst_ibs_cbs, r.cst_ibs_cbs),
          cclasstrib = coalesce(cclasstrib, r.cclasstrib), ncm_nbs = coalesce(ncm_nbs, r.ncm_nbs), documento_fiscal = coalesce(documento_fiscal, r.documento_fiscal),
          banco = coalesce(banco, r.banco), agencia = coalesce(agencia, r.agencia), conta = coalesce(conta, r.conta), pix_chave = coalesce(pix_chave, r.pix_chave),
          estoque_id = (e->>'id')::bigint
        where id = v_id;
      end if;
      v_atual_n := v_atual_n + 1;
    exception when others then
      v_erros := v_erros + 1;
      raise warning 'fornecedores_estoque_mesclar: estoque id % — %', e->>'id', sqlerrm;
    end;
  end loop;
  return jsonb_build_object('novos', v_novos, 'atualizados', v_atual_n, 'sem_whatsapp', v_sem_fone, 'ignorados', v_ign, 'erros', v_erros);
end $$;
revoke all on function public.fornecedores_estoque_mesclar(jsonb, text) from public, anon, authenticated;
grant execute on function public.fornecedores_estoque_mesclar(jsonb, text) to service_role;
