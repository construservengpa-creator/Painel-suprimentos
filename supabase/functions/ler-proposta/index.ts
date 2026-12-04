// Leitor universal de propostas de fornecedor (certame de cotação).
//
// Quando o fornecedor não preenche o link e manda a PRÓPRIA proposta (PDF do ERP dele,
// PDF escaneado/imagem, foto, planilha), o comprador envia o arquivo aqui pela tela
// "Lançar resposta" do certame. A função lê o documento com o Claude (visão + PDF),
// extrai TUDO o que compõe a proposta — itens, preços, impostos (ICMS, IPI, ST, DIFAL,
// CBS/IBS), NCM/CST/CFOP, marca, prazo por item, condição de pagamento, validade,
// frete, observações e cláusulas — e vincula cada linha da proposta a um item do
// certame. Nada é gravado aqui: o resultado volta para a tela, o comprador confere e
// só então salva a resposta (mesmo caminho do lançamento manual).
//
// Por que IA e não leitura de texto: os modelos de proposta não são universais e boa
// parte chega como IMAGEM (ex.: PDFs do Sisrev são páginas escaneadas, sem texto).
//
// Entrada (POST JSON): { convite_id, arquivo: { nome, tipo, base64 } }   — PDF ou imagem
//                   ou { convite_id, arquivo: { nome, texto } }          — planilha/CSV já convertida em texto no navegador
// Saída: { leitura: {...}, itens_certame: [...], uso: {...} }
//
// Segurança: verify_jwt = true. Os itens do certame são lidos com o login de quem chamou
// (RLS do painel); quem não enxerga o convite não consegue usar a leitura.
// Secret necessário: ANTHROPIC_API_KEY (Project Settings → Edge Functions → Secrets).
// Publicar no projeto xuukjnpkltvgzjfgivnd (painel_suprimentos). Ver supabase/LER-PROPOSTA.md.
import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@1";

const MODELO = Deno.env.get("LER_PROPOSTA_MODELO") || "claude-opus-5-5";
const MAX_BYTES = 25 * 1024 * 1024; // limite do arquivo (a API aceita até 32 MB por requisição)
const TIPOS_IMG = ["image/png", "image/jpeg", "image/webp", "image/gif"];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// ------------------------------------------------------------------ formato da resposta (structured output)
const S = (desc: string) => ({ type: ["string", "null"], description: desc });
const N = (desc: string) => ({ type: ["number", "null"], description: desc });
const ESQUEMA = {
  type: "object",
  additionalProperties: false,
  required: ["fornecedor", "cliente", "proposta", "condicoes", "totais", "itens", "observacoes", "alertas"],
  properties: {
    fornecedor: {
      type: "object", additionalProperties: false,
      required: ["nome", "cnpj", "inscricao_estadual", "uf", "contato", "telefone", "email"],
      properties: {
        nome: S("Razão social do emitente da proposta"), cnpj: S("CNPJ do emitente, só dígitos"),
        inscricao_estadual: S("IE do emitente"), uf: S("UF do emitente (2 letras)"),
        contato: S("Vendedor / 'Atendido por'"), telefone: S("Telefone do vendedor ou da empresa"), email: S("E-mail"),
      },
    },
    cliente: {
      type: "object", additionalProperties: false, required: ["nome", "cnpj", "uf"],
      properties: { nome: S("Cliente a quem a proposta foi feita"), cnpj: S("CNPJ do cliente, só dígitos"), uf: S("UF do cliente") },
    },
    proposta: {
      type: "object", additionalProperties: false, required: ["numero", "data", "paginas_lidas"],
      properties: {
        numero: S("Número do orçamento/proposta/cotação"),
        data: S("Data de emissão no formato AAAA-MM-DD"),
        paginas_lidas: N("Quantas páginas o documento tem"),
      },
    },
    condicoes: {
      type: "object", additionalProperties: false,
      required: ["condicao_pagamento", "prazo_entrega", "validade_texto", "validade_data", "frete_tipo", "frete_valor", "transportadora", "faturamento"],
      properties: {
        condicao_pagamento: S("Ex.: '30/60/90/120 dias', '30 dias', 'à vista'"),
        prazo_entrega: S("Prazo geral. Se o prazo é por item, resuma (ex.: 'Por item: imediato a 7 dias')"),
        validade_texto: S("Validade como escrita (ex.: '5 dias'). null se em branco"),
        validade_data: S("Validade como data AAAA-MM-DD: data da proposta + dias de validade. null se não houver"),
        frete_tipo: { type: "string", enum: ["CIF", "FOB", "nao_informado"], description: "CIF = frete por conta do fornecedor (incluso); FOB = por conta do comprador" },
        frete_valor: N("Valor do frete em R$ quando informado"),
        transportadora: S("Transportadora indicada"),
        faturamento: S("Se a proposta diz que pode faturar por outro CNPJ/empresa, quais (razão e CNPJ)"),
      },
    },
    totais: {
      type: "object", additionalProperties: false,
      required: ["total_produtos", "total_ipi", "total_st", "desconto", "total_geral", "difal_partilha_icms"],
      properties: {
        total_produtos: N("Total dos produtos"), total_ipi: N("Total do IPI"), total_st: N("Total da ST/FCP ST"),
        desconto: N("Desconto em R$"), total_geral: N("Total da cotação/proposta"),
        difal_partilha_icms: N("Valor de 'Partilha ICMS' / DIFAL quando o documento informa"),
      },
    },
    itens: {
      type: "array",
      description: "UMA entrada por linha de item da proposta, na ordem do documento, inclusive as linhas sem preço",
      items: {
        type: "object", additionalProperties: false,
        required: ["linha", "codigo", "descricao", "marca", "unidade", "quantidade", "preco_unitario", "preco_total", "situacao",
          "prazo_entrega", "ncm", "cst", "cfop", "aliq_icms", "aliq_ipi", "valor_ipi", "valor_st", "aliq_cbs", "aliq_ibs",
          "observacao", "item_certame_id", "vinculo_confianca", "vinculo_motivo"],
        properties: {
          linha: S("Número/sequência do item na proposta (ex.: '0001')"),
          codigo: S("Código/referência da peça como escrito"),
          descricao: S("Descrição como escrita"),
          marca: S("Marca/fabricante/procedência (ORIGINAL, IMPORTADO, SAE 1045...)"),
          unidade: S("Unidade (UN, PC, KG, M...)"),
          quantidade: N("Quantidade cotada"),
          preco_unitario: N("Preço unitário como impresso (sem somar IPI/ST)"),
          preco_total: N("Preço total da linha como impresso"),
          situacao: { type: "string", enum: ["cotado", "nao_fornece", "sem_preco"],
            description: "cotado = tem preço; nao_fornece = o fornecedor diz que não tem/não dispõe; sem_preco = linha listada sem preço e sem justificativa" },
          prazo_entrega: S("Prazo desta linha (IMED = 'Imediato', '5 dias', '30 dias'...)"),
          ncm: S("NCM"), cst: S("CST/CSOSN"), cfop: S("CFOP"),
          aliq_icms: N("Alíquota de ICMS em %"), aliq_ipi: N("Alíquota de IPI em % (0 se zerado)"),
          valor_ipi: N("Valor do IPI da linha em R$, se informado"), valor_st: N("Valor de ST/FCP ST da linha em R$, se informado"),
          aliq_cbs: N("Alíquota de CBS em %, só se o documento informar"), aliq_ibs: N("Alíquota de IBS em %, só se o documento informar"),
          observacao: S("Algo específico desta linha: similar, importado, código diferente, quantidade diferente, peso, crédito (CC/SC)..."),
          item_certame_id: { type: ["integer", "null"], description: "id do item do certame a que esta linha corresponde; null se nenhum" },
          vinculo_confianca: { type: "string", enum: ["alta", "media", "baixa", "nenhuma"] },
          vinculo_motivo: S("Por que vinculou (código, descrição, quantidade, ordem) ou por que ficou sem vínculo"),
        },
      },
    },
    observacoes: { type: "array", items: { type: "string" }, description: "Observações, mensagens fixas e cláusulas do documento, transcritas de forma resumida" },
    alertas: { type: "array", items: { type: "string" }, description: "Pontos que mudam custo, risco ou comparação de preços e que o comprador precisa ver" },
  },
};

const SISTEMA = `Você lê propostas comerciais de fornecedores de peças, materiais e serviços para uma construtora de pavimentação no Brasil e transcreve o conteúdo para o mapa de cotação do comprador.

Os documentos vêm em qualquer layout: PDF gerado pelo ERP do fornecedor, PDF escaneado (páginas que são imagens), foto, planilha. Leia TODAS as páginas, inclusive a última, onde costumam ficar totais, condições, observações e mensagens fixas.

Regras de transcrição:
- Números brasileiros: "1.234,5600" = 1234.56. Devolva números JSON com ponto decimal. Nunca arredonde o preço unitário.
- Uma entrada em "itens" para cada linha de item da proposta, na ordem, inclusive linhas sem preço. "não dispomos", "sem estoque", "não trabalhamos" = situacao "nao_fornece". Linha listada sem preço e sem justificativa = "sem_preco".
- preco_unitario e preco_total exatamente como impressos (sem somar IPI ou ST). Impostos vão nos campos próprios. Quando a coluna de IPI estiver vazia ou zerada e a de ICMS tiver um valor, não confunda uma com a outra: veja o cabeçalho.
- Não invente: o que não estiver no documento fica null. Não copie dados do cliente para o fornecedor nem o contrário.
- "IMED" = "Imediato". Se o prazo é por linha, preencha prazo_entrega de cada item e resuma em condicoes.prazo_entrega.
- validade_data = data da proposta + dias de validade (se a validade estiver em dias).

Vínculo com os itens do certame (lista enviada pelo comprador):
- Para cada linha da proposta, indique em item_certame_id o id do item do certame que ela atende, ou null.
- Use, nesta ordem de força: código/referência da peça (que pode aparecer no detalhe ou no nome do insumo do certame; o fornecedor pode omitir prefixos ou zeros, ex.: "9675" ou "01584" para "7009675" e "7001584"), descrição, quantidade e a ordem dos itens (propostas costumam seguir a ordem do pedido de cotação).
- Um item do certame recebe no máximo uma linha. Se ficar em dúvida, prefira vincular com confiança "baixa" e explique em vinculo_motivo, em vez de deixar sem vínculo.
- Aponte em observacao quando a linha diverge do pedido: quantidade diferente, código diferente, produto similar/importado/paralelo, material diferente.

Alertas para o comprador (em "alertas", frases curtas em português), sempre que houver:
- faturamento por outro CNPJ/empresa; produtos à base de troca (exige devolução da peça usada) e prazo de devolução; frete FOB ou frete a cobrar; DIFAL/partilha de ICMS informada; IPI ou ST que somam ao preço; validade curta ou ausente; proposta feita para outro cliente/CNPJ diferente do esperado; itens sem preço ou não fornecidos; diferenças de quantidade; divergência entre soma das linhas e total impresso; páginas ilegíveis.`;

// ------------------------------------------------------------------ handler
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "A leitura automática ainda não está configurada: falta o secret ANTHROPIC_API_KEY na função ler-proposta (veja supabase/LER-PROPOSTA.md)." }, 412);

  let corpo: any;
  try { corpo = await req.json(); } catch { return json({ error: "Envie JSON." }, 400); }
  const conviteId = Number(corpo?.convite_id);
  const arq = corpo?.arquivo || {};
  if (!conviteId) return json({ error: "Informe o convite (convite_id)." }, 400);
  if (!arq.base64 && !arq.texto) return json({ error: "Envie o arquivo da proposta." }, 400);

  // 1) itens do certame, com o login de quem chamou (RLS)
  const auth = req.headers.get("authorization") || "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: quem } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ""));
  if (!quem?.user) return json({ error: "Faça login no painel." }, 401);

  const { data: conv, error: e1 } = await sb.from("cotacao_convites")
    .select("id, processo_id, fornecedor_id").eq("id", conviteId).maybeSingle();
  if (e1) return json({ error: "Não consegui ler o convite: " + e1.message }, 400);
  if (!conv) return json({ error: "Convite não encontrado (ou sem acesso)." }, 404);
  const [{ data: proc }, { data: forn }, { data: itens, error: e2 }] = await Promise.all([
    sb.from("cotacao_processos").select("id, titulo, localidade_entrega").eq("id", conv.processo_id).maybeSingle(),
    sb.from("cotacao_fornecedores").select("nome, cnpj").eq("id", conv.fornecedor_id).maybeSingle(),
    sb.from("cotacao_itens").select("id, ordem, insumo, detalhe, unidade, quantidade").eq("processo_id", conv.processo_id).order("ordem"),
  ]);
  if (e2) return json({ error: "Não consegui ler os itens do certame: " + e2.message }, 400);
  if (!itens?.length) return json({ error: "O certame não tem itens." }, 400);

  // 2) bloco do documento
  let doc: any;
  if (arq.texto) {
    const t = String(arq.texto);
    if (t.length > 400_000) return json({ error: "Planilha grande demais para ler de uma vez." }, 413);
    doc = { type: "text", text: `Conteúdo da planilha/arquivo "${arq.nome || "proposta"}" (uma linha por linha da planilha, colunas separadas por " | "):\n\n${t}` };
  } else {
    const b64 = String(arq.base64).replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    if (b64.length * 0.75 > MAX_BYTES) return json({ error: "Arquivo maior que 25 MB." }, 413);
    const tipo = String(arq.tipo || "").toLowerCase();
    if (tipo === "application/pdf" || /\.pdf$/i.test(arq.nome || "")) {
      doc = { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 }, title: arq.nome || "proposta.pdf" };
    } else if (TIPOS_IMG.includes(tipo)) {
      doc = { type: "image", source: { type: "base64", media_type: tipo, data: b64 } };
    } else {
      return json({ error: "Formato não suportado. Envie PDF, foto (JPG/PNG/WEBP) ou planilha." }, 415);
    }
  }

  const listaCertame = itens.map((i: any) => ({
    id: i.id, ordem: i.ordem, insumo: i.insumo, detalhe: i.detalhe || null, unidade: i.unidade || null, quantidade: Number(i.quantidade),
  }));
  const pedido = `Certame: ${proc?.titulo || "—"} (entrega em ${proc?.localidade_entrega || "—"}).
Fornecedor convidado (cadastro do comprador): ${forn?.nome || "—"}${forn?.cnpj ? ", CNPJ " + forn.cnpj : ""}.

Itens do certame (vincule cada linha da proposta a um destes ids):
${JSON.stringify(listaCertame)}

Transcreva a proposta anexa no formato pedido.`;

  // 3) leitura pelo Claude
  const client = new Anthropic({ apiKey });
  let msg: any;
  try {
    const stream = client.beta.messages.stream({
      model: MODELO,
      max_tokens: 64000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "high", format: { type: "json_schema", schema: ESQUEMA } },
      system: SISTEMA,
      messages: [{ role: "user", content: [doc, { type: "text", text: pedido }] }],
    } as any);
    msg = await stream.finalMessage();
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ error: "Muitas leituras ao mesmo tempo. Tente de novo em 1 minuto." }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "A chave ANTHROPIC_API_KEY da função ler-proposta é inválida." }, 412);
    if (e instanceof Anthropic.BadRequestError) return json({ error: "O arquivo não pôde ser lido: " + (e as Error).message }, 400);
    if (e instanceof Anthropic.APIError) return json({ error: "Falha no serviço de leitura: " + (e as Error).message }, 502);
    return json({ error: "Falha ao ler a proposta: " + String((e as Error)?.message || e) }, 502);
  }

  if (msg.stop_reason === "refusal") return json({ error: "O serviço de leitura recusou este documento." }, 422);
  if (msg.stop_reason === "max_tokens") return json({ error: "A proposta é grande demais para ler de uma vez. Divida o arquivo em partes." }, 413);
  const texto = (msg.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  let leitura: any;
  try { leitura = JSON.parse(texto); } catch { return json({ error: "A leitura voltou incompleta. Tente de novo." }, 502); }

  // vínculos só com ids que existem no certame
  const ids = new Set(listaCertame.map((i) => i.id));
  for (const l of leitura.itens || []) if (l.item_certame_id != null && !ids.has(l.item_certame_id)) { l.item_certame_id = null; l.vinculo_confianca = "nenhuma"; }

  return json({
    leitura,
    itens_certame: listaCertame,
    uso: { modelo: msg.model, entrada: msg.usage?.input_tokens, saida: msg.usage?.output_tokens },
  });
});
