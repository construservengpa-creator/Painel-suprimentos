# Leitor universal de propostas (certame)

Quando o fornecedor **não preenche o link** do certame e manda a **própria proposta** (PDF do ERP dele, PDF escaneado, foto do celular, planilha), o comprador abre **Lançar resposta** (ou **✎ Editar resposta**) no certame e clica em **📄 Ler proposta do fornecedor**.

1. O arquivo vai para a Edge Function `ler-proposta`, que lê o documento com o Claude (lê texto **e imagem**: os PDFs do Sisrev, por exemplo, são páginas escaneadas, sem texto).
2. A tela mostra o que foi lido, para conferir:
   - emitente, CNPJ, nº e data da proposta, cliente a quem foi feita;
   - por linha: código, descrição, marca, quantidade, preço unitário e total, prazo, NCM, CST, CFOP, ICMS, IPI, ST, CBS/IBS (se houver), "não dispomos";
   - condição de pagamento, prazo de entrega, validade (texto e data), frete CIF/FOB, totais impressos, partilha ICMS/DIFAL, faturamento por outro CNPJ;
   - observações, mensagens fixas e **alertas** (base de troca, frete FOB, validade curta, IPI/ST por fora, quantidade diferente…);
   - **conferência das contas**: qtd × unitário = total da linha, soma das linhas = total impresso, CNPJ da proposta = cadastro;
   - **vínculo** de cada linha com um item do certame (por código, mesmo truncado, descrição, quantidade e ordem), com confiança alta/média/baixa. O comprador pode trocar o vínculo na lista.
3. **Aplicar no lançamento** preenche o formulário de resposta (preço, marca, não fornece, CBS/IBS, observação do item, prazo, pagamento, validade, frete e observação geral). Opção **Somar IPI e ST ao preço unitário** (marcada quando a proposta tem IPI/ST): o mapa compara pelo custo real de compra.
4. Nada é gravado pelo leitor. O comprador confere, informa o regime tributário e clica em **Salvar resposta** (o registro fica como `respondido_via = 'manual'`).

Formatos: PDF (com texto ou escaneado), JPG/PNG/WEBP, XLSX/XLS/CSV (a planilha vira texto no navegador). Fotos grandes são reduzidas para 2400 px antes do envio. Limite: 25 MB.

## Publicar

1. Chave da API da Anthropic (console.anthropic.com → API Keys) no projeto `xuukjnpkltvgzjfgivnd` (painel_suprimentos):
   **Project Settings → Edge Functions → Secrets** → `ANTHROPIC_API_KEY`.
2. Publicar a função com **verify_jwt = true**:
   ```bash
   supabase functions deploy ler-proposta --project-ref xuukjnpkltvgzjfgivnd
   ```
3. Opcional: `LER_PROPOSTA_MODELO` para trocar o modelo (padrão `claude-opus-5-5`).

Sem o secret, o botão responde "falta o secret ANTHROPIC_API_KEY". Sem a função publicada, "a função ler-proposta ainda não foi publicada".

## Segurança e custo

- A função só lê os itens do certame com o login de quem chamou (RLS do painel). Quem não enxerga o convite não usa a leitura.
- A chave da Anthropic fica só no secret da função; o navegador nunca a vê.
- Custo aproximado por leitura: R$ 1 a R$ 3 (proposta de 4 a 7 páginas, 50 a 70 itens). Esforço de leitura `high`: prioriza acerto nos preços.
- Se o serviço recusar um documento, a função tenta um modelo reserva automaticamente (fallback do servidor).
