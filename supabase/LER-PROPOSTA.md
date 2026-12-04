# Leitor universal de propostas (certame)

Quando o fornecedor **não preenche o link** do certame e manda a **própria proposta** (PDF do ERP dele, PDF escaneado, foto do celular, planilha), o comprador abre **Lançar resposta** (ou **✎ Editar resposta**) no certame e escolhe o arquivo em **📄 Ler proposta do fornecedor**.

**Sem custo e sem servidor.** Tudo roda no navegador do comprador. Não há chave de API, Edge Function nem cobrança por leitura, e a proposta não sai do computador.

## Como lê

| Arquivo | Leitura | Tempo típico |
|---|---|---|
| PDF com texto (gerado pelo ERP) | pdf.js: texto e posição de cada palavra | menos de 1 s |
| PDF escaneado, foto (JPG/PNG/WEBP) | OCR Tesseract.js em português, depois de apagar as linhas da tabela e ampliar a imagem | 3 a 6 s por página |
| XLSX, XLS, CSV, ODS | XLSX (planilha vira linhas e colunas) | instantâneo |

Na primeira leitura por OCR o navegador baixa o Tesseract e o idioma português (cerca de 6 MB, CDN jsdelivr). Depois fica em cache.

O interpretador (`leitor-proposta-nucleo.js`) não depende do layout do fornecedor:

1. **Linha de item = três números em que qtd × unitário = total.** Quando o OCR troca vírgula por ponto, perde o separador ou erra um dígito (6↔8, 3↔8, 1↔4…), a conta decide qual leitura vale.
2. **Colunas do cabeçalho** (Item, Qtd, Código, Descrição, Marca, Unitário, Total, NCM, IPI, ICMS…): cada número fica na sua coluna. Se um dos três números ficou ilegível, é calculado pelos outros dois, com aviso na linha.
3. **Soma das linhas × total impresso.** Se não fecha e há uma única linha com correção de dígito duvidosa cuja outra leitura fecha, ela é trocada, com aviso.
4. Lê também: emitente e CNPJ, cliente, número e data, condição de pagamento, prazo de entrega (por item e geral), validade (texto e data), frete CIF/FOB, totais, IPI, ST, partilha ICMS/DIFAL, "não dispomos", observações e mensagens fixas (base de troca, faturamento por outro CNPJ…).
5. **Vínculo** de cada linha com um item do certame: código (mesmo truncado ou com dígito trocado), descrição, quantidade e ordem, com confiança alta/média/baixa. O comprador pode trocar o vínculo na lista.

## Na tela

- Avisos por linha: conta que não fecha, número calculado, dígito corrigido, quantidade diferente da pedida.
- Conferência da soma com o total impresso e do CNPJ com o cadastro do fornecedor.
- **Aplicar no lançamento** preenche preço, marca, "não fornece", observação do item (com os avisos), prazo, pagamento, validade, frete e observação geral. Opção **Somar IPI e ST ao preço unitário**, para o mapa comparar pelo custo real.
- Nada é gravado pelo leitor. O comprador confere, informa o regime tributário e clica em **Salvar resposta** (`respondido_via = 'manual'`).

## Limites

- OCR depende da imagem: foto torta, borrada ou com sombra lê pior. Toda linha lida por OCR passa pela conta qtd × unitário = total; o que não fecha aparece com aviso para conferir.
- Testado com: EQUIMAQ (PDF com texto, 49 itens), REALPAV e INNOVA (Sisrev escaneado, 34 e 104 itens). Nos três, a soma lida bateu com o total impresso.
