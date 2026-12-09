-- Cotação de preços (certame): empresa que está solicitando a cotação.
-- Aplicado no projeto painel_suprimentos (xuukjnpkltvgzjfgivnd) depois de
-- cotacao_quantidade_ofertada.sql.
--
-- O certame passa a dizer qual empresa do grupo está comprando (ex.: RAF,
-- AMETA, um consórcio). O comprador escolhe ao criar o certame (o painel
-- sugere as empresas já usadas) e pode corrigir no detalhe. O fornecedor vê
-- a empresa no link da cotação e na mensagem do WhatsApp.

alter table public.cotacao_processos add column if not exists empresa_solicitante text;

-- ---------- ler o convite: acrescenta a empresa solicitante ----------
create or replace function public.cotacao_portal_obter(p_token uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c  public.cotacao_convites%rowtype;
  p  public.cotacao_processos%rowtype;
  f  public.cotacao_fornecedores%rowtype;
begin
  select * into c from public.cotacao_convites where token = p_token;
  if not found then return jsonb_build_object('erro', 'Convite não encontrado. Confira o link recebido.'); end if;
  select * into p from public.cotacao_processos where id = c.processo_id;
  select * into f from public.cotacao_fornecedores where id = c.fornecedor_id;
  return jsonb_build_object(
    'processo', jsonb_build_object(
      'numero', p.id, 'titulo', p.titulo, 'empresa', p.empresa_solicitante, 'localidade', p.localidade_entrega,
      'prazo', p.prazo_resposta, 'observacao', p.observacao, 'status', p.status,
      'comprador_nome', p.comprador_nome, 'comprador_telefone', p.comprador_telefone,
      'aberto', p.status = 'em_cotacao' and (p.prazo_resposta is null or now() <= p.prazo_resposta)),
    'fornecedor', jsonb_build_object('nome', f.nome, 'regime_ibs_cbs', f.regime_ibs_cbs,
      'aliq_cbs_padrao', f.aliq_cbs_padrao, 'aliq_ibs_padrao', f.aliq_ibs_padrao,
      'declarante_nome', f.declarante_nome, 'declarante_cargo', f.declarante_cargo),
    'convite', jsonb_build_object(
      'status', c.status, 'respondido_em', c.respondido_em,
      'condicao_pagamento', c.condicao_pagamento, 'prazo_entrega', c.prazo_entrega,
      'validade_proposta', c.validade_proposta, 'frete_total', c.frete_total, 'observacao', c.observacao,
      'regime_tributario', c.regime_tributario,
      'termo_aceito_em', c.termo_aceito_em, 'termo_nome', c.termo_nome, 'termo_cargo', c.termo_cargo),
    'termo', jsonb_build_object('versao', private.cotacao_termo_versao(), 'texto', private.cotacao_termo_texto()),
    'itens', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', i.id, 'insumo', i.insumo, 'detalhe', i.detalhe, 'unidade', i.unidade,
               'quantidade', i.quantidade,
               'valor_unitario', r.valor_unitario, 'marca', r.marca,
               'aliq_cbs', r.aliq_cbs, 'aliq_ibs', r.aliq_ibs,
               'quantidade_ofertada', r.quantidade_ofertada, 'quantidade_solicitada', r.quantidade_solicitada,
               'observacao', r.observacao, 'disponivel', coalesce(r.disponivel, true))
             order by i.ordem, i.id)
        from public.cotacao_itens i
        left join public.cotacao_respostas r on r.item_id = i.id and r.convite_id = c.id
       where i.processo_id = p.id), '[]'::jsonb)
  );
end $$;

revoke all on function public.cotacao_portal_obter(uuid) from public;
grant execute on function public.cotacao_portal_obter(uuid) to anon, authenticated;
