# Integração Sienge → Painel de Suprimentos — Fase 1

O objetivo é parar de importar os relatórios do Sienge à mão. A Fase 1 cobre quatro relatórios: **1 (principal)**,
**4 (contratos)**, **6 (títulos)** e **8 (solicitações Frotas)**. Todas as fontes desses relatórios responderam
HTTP 200 nos testes de 04/12/2026.

## O que esta fase faz e o que ainda não faz

- **Faz:** lê a API REST do Sienge, só com GET, página por página e com ponto de retomada. Guarda cada registro
  inteiro na área de preparo `sienge.registros`. Também mostra conferências contra o que está publicado hoje no
  painel.
- **Não faz:** não grava em nenhuma tabela que as telas leem (`relatorio_linhas`, `contratos_posicoes`,
  `contas_pagar_titulos`…). A importação manual continua sendo a fonte do painel. A transformação para o
  formato do painel é a próxima etapa. Ela depende dos nomes reais dos campos, que a etapa 3 abaixo levanta.

Arquivos:

| Arquivo | O que é |
|---|---|
| `supabase/sienge_integracao.sql` | esquema `sienge` (registros, cursores, execuções), funções de gravação (só `service_role`) e visões de conferência |
| `supabase/functions/sienge-sync/index.ts` | Edge Function que consulta o Sienge e grava na área de preparo |

Esta função substitui o piloto `sienge-suprimentos` da entrega de 04/12/2026, cujo código não veio junto. A ideia
é a mesma: Edge Function privada, só GET, token próprio e gravação desligada por padrão. A diferença é que esta
guarda o registro inteiro em vez de uma lista fixa de campos. Ninguém conferiu ainda os nomes reais dos campos, e
uma lista fixa perderia o que não estivesse nela.

## Implantação (projeto `painel_suprimentos`)

1. **Usuário de API dedicado** no Sienge (ex.: `ameta-suprimentos`), só com os GETs necessários. Não use o
   usuário pessoal do administrador.
2. **SQL:** rodar `supabase/sienge_integracao.sql` no SQL Editor. O script cria só objetos novos e pode rodar de novo.
3. **Segredos** (Dashboard → Edge Functions → Secrets):
   - `SIENGE_USERNAME`, `SIENGE_PASSWORD`;
   - `SIENGE_SYNC_TOKEN`: aleatório, com 32 caracteres ou mais (ex.: `openssl rand -base64 48`);
   - `SIENGE_ALLOW_PERSIST=false` por enquanto.
4. **Deploy** sem verificação de JWT, porque a função confere o `x-sync-token`:
   ```bash
   supabase functions deploy sienge-sync --project-ref xuukjnpkltvgzjfgivnd --no-verify-jwt
   ```

## Primeiros testes: nada é gravado

Chamar com `curl`, ou com Postman num ambiente local privado. O token nunca vai para o navegador nem para o Git.

```bash
curl -s -X POST https://xuukjnpkltvgzjfgivnd.supabase.co/functions/v1/sienge-sync \
  -H "x-sync-token: $SIENGE_SYNC_TOKEN" -H "Content-Type: application/json" \
  -d '{"acao":"inspecionar","recurso":"purchase-requests-items"}'
```

- `inspecionar` devolve só os **nomes e tipos** dos campos, sem valores, e o total informado pelo Sienge.
  Rodar para cada recurso:
  `companies`, `enterprises`, `cost-centers`, `creditors`, `purchase-requests-items`, `purchase-orders`,
  `purchase-invoices`, `supply-contracts`, `supply-contracts-measurements` e `bills`.
  Para `bills`, mandar também `"parametros":{"startDate":"2026-01-01","endDate":"2026-12-31"}`.
- `testar` lê uma página de 200 registros sem gravar. Mostra quantos têm a chave completa (`semChave`) e quantas
  chaves se repetem (`repetidas`). Se `repetidas` for maior que 0, a chave escolhida **não é única** e precisa ser
  ajustada em `RECURSOS`, no `index.ts`, antes de gravar.

Chaves usadas, tiradas do levantamento de 04/12/2026:

| Recurso | Chave |
|---|---|
| `purchase-requests-items` | `purchaseRequestId` + `itemNumber` |
| `purchase-orders`, `bills` e cadastros | `id` |
| `purchase-invoices` | `sequentialNumber` |
| `supply-contracts` | `documentId` + `contractNumber` |
| `supply-contracts-measurements` | `documentId` + `contractNumber` + `buildingId` + `measurementNumber` |

## Primeira carga

Depois que `inspecionar` e `testar` estiverem certos:

1. Trocar o segredo para `SIENGE_ALLOW_PERSIST=true`.
2. Definir a janela dos títulos:
   `{"acao":"reiniciar","recurso":"bills","parametros":{"startDate":"AAAA-MM-DD","endDate":"AAAA-MM-DD"}}`
   - A API recusou `/bills` sem datas.
   - Ainda falta confirmar no catálogo se as datas filtram por emissão ou por vencimento.
3. Rodar `{"acao":"sincronizar","recurso":"purchase-orders","paginas":5}` e conferir o resultado.
   - Cada chamada para em ~50 s e guarda a posição.
   - A chamada seguinte continua de onde parou.
4. Para tudo: `{"acao":"sincronizar","recurso":"fase1"}`, repetido até todos os recursos mostrarem
   `ciclo_concluido` ou `em_dia`.
   - São cerca de 57 mil pedidos, 99 mil itens de solicitação e 56 mil notas, a 200 por página.
   - Isso dá umas 1.100 requisições.
   - Há 0,5 s de intervalo entre requisições (`SIENGE_MIN_INTERVAL_MS`).
   - Se o Sienge responder 429, a função para e informa `esperarSegundos`.
5. Acompanhar com `{"acao":"status"}` ou, no SQL Editor, `select * from sienge.resumo;`.

O que a sincronização garante e o que não garante:

- **Trava:** duas execuções não leem o mesmo recurso ao mesmo tempo (`ocupado_ate`).
- **Checkpoint:** só avança depois que a página foi gravada.
- **Passada completa:** depois de uma, o recurso fica `em_dia` por 1 h (cadastros, por 24 h). A próxima passada
  relê tudo e marca o que mudou (`alterado_em`).
- **Remoções:** um registro que não aparece numa passada completa entra em `sienge.possiveis_remocoes`. Pode ter
  sido excluído no Sienge, ou a paginação pode ter pulado o registro porque a origem mudou durante a leitura.
  Não há exclusão automática.
- **Leitura incremental:** ainda não existe. Cada passada lê tudo. Filtros por data de alteração (`modifiedAt`,
  `changedDate`, `/bills/by-change-date`) entram depois de confirmados no catálogo.

## Conferência

Rodar no SQL Editor, como administrador:

```sql
select * from sienge.resumo;                                  -- total do Sienge × guardado, chaves repetidas, erros
select * from sienge.campos order by recurso, campo;          -- campos que chegaram, com frequência
select * from sienge.conferencia_principal order by obra;     -- solicitações e pedidos por obra: relatório × API
select * from sienge.conferencia_contratos where not (no_painel and na_api);  -- contratos só de um lado
select recurso, count(*) from sienge.possiveis_remocoes group by 1;
```

`conferencia_principal` compara o código da obra do relatório (o número antes de " - ") com o `buildingId` da API.
O relatório publicado é um recorte, com cerca de 29 mil linhas. A API traz tudo, inclusive o histórico. Por isso a
API deve ter **mais** registros. O que importa é que tudo o que está no relatório também esteja na API.

## Agendamento (só depois da carga e da conferência)

`pg_cron`, `pg_net` e Vault já estão instalados no projeto. Guardar o token no Vault, nunca no texto do agendamento:

```sql
select vault.create_secret('<SIENGE_SYNC_TOKEN>', 'sienge_sync_token');

select cron.schedule('sienge-sync-fase1', '*/10 * * * *', $$
  select net.http_post(
    url     := 'https://xuukjnpkltvgzjfgivnd.supabase.co/functions/v1/sienge-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
               'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'sienge_sync_token')),
    body    := '{"acao":"sincronizar","recurso":"fase1"}'::jsonb,
    timeout_milliseconds := 120000);
$$);
```

Ajustar a frequência conforme a cota do pacote Sienge da empresa. Para parar: `select cron.unschedule('sienge-sync-fase1');`.

## Próxima etapa: alimentar as telas

Com os campos reais em `sienge.campos` e a conferência batendo:

1. **Relatório 1 e 8:** montar as 35 colunas de `relatorio_linhas` (`numSolicitacao`, `obra`, `descricaoInsumo`,
   … `dataEntregaObra`, ver `FIELD_ORDER` em `painel/base.js`) a partir de itens de solicitação, pedidos, notas e
   cadastros. Publicar pelo mesmo esquema incremental (`relatorio_linhas`, `relatorio_remocoes`,
   `relatorio_versoes`), para que as telas, o Jarvis e o `status-solicitacoes` sigam funcionando sem mudança.
   - As situações chegam como códigos na API e viram os rótulos do relatório ("Totalmente entregue", "Parcialmente pago"…).
   - Alçada, comprador distribuído, qtd. entregue, NF por item e parcelas dependem dos endpoints da Fase 2
     (itens do pedido, entregas atendidas, parcelas).
   - Sem eles, essas colunas ficam vazias.
2. **Relatório 4:** gerar a posição de `contratos_posicoes` (`dados = { fields: FIELDS, rows }`, ver
   `painel/contratos.js`) a partir de contratos e medições.
3. **Relatório 6:** gerar `contas_pagar_titulos` a partir de `bills`.

Até o aceite de Suprimentos e Financeiro, a publicação automática roda **em paralelo** com a importação manual.
