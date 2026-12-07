// Integração Sienge → Painel de Suprimentos (Fase 1): lê a API REST do Sienge (só GET) e guarda os
// registros na área de preparo (esquema "sienge", ver supabase/sienge_integracao.sql). Não altera nenhuma
// tabela que as telas do painel leem.
//
// Chamada: POST com cabeçalho x-sync-token (segredo SIENGE_SYNC_TOKEN) e corpo JSON:
//   { "acao": "status" }
//   { "acao": "inspecionar", "recurso": "purchase-orders" }      → nomes e tipos dos campos, sem valores
//   { "acao": "testar", "recurso": "purchase-orders" }           → lê 1 página sem gravar (chaves, repetições)
//   { "acao": "sincronizar", "recurso": "purchase-orders", "paginas": 5 }
//   { "acao": "sincronizar", "recurso": "fase1" }                → todos os recursos da fase 1, em sequência
//     (recurso com passada completa recente fica "em_dia"; "forcar": true começa outra mesmo assim)
//   { "acao": "reiniciar", "recurso": "bills", "parametros": { "startDate": "2026-01-01", "endDate": "2026-12-31" } }
//
// Segredos (Edge Function Secrets): SIENGE_USERNAME, SIENGE_PASSWORD, SIENGE_SYNC_TOKEN (>= 32 caracteres),
// SIENGE_ALLOW_PERSIST ("true" para gravar). Opcionais: SIENGE_BASE_URL, SIENGE_PAGE_LIMIT (padrão 200),
// SIENGE_MIN_INTERVAL_MS (padrão 500), SIENGE_TIME_BUDGET_MS (padrão 50000).
// verify_jwt = false de propósito: a autenticação é o x-sync-token, conferido aqui (como no status-solicitacoes).
import { createClient } from "jsr:@supabase/supabase-js@2";

type Registro = Record<string, unknown>;
type Recurso = {
  caminho: string;
  chave: (r: Registro) => string | null;
  // filtros obrigatórios vindos do cursor (ex.: janela de datas)
  exige?: string[];
  // depois de uma passada completa, espera este tempo antes de começar outra (padrão 1 h)
  intervaloHoras?: number;
};

const BASE = (Deno.env.get("SIENGE_BASE_URL") || "https://api.sienge.com.br/ameta/public/api/v1").replace(/\/+$/, "");
const LIMITE = Math.min(Math.max(Number(Deno.env.get("SIENGE_PAGE_LIMIT")) || 200, 1), 200);
const INTERVALO_MS = Math.max(Number(Deno.env.get("SIENGE_MIN_INTERVAL_MS")) || 500, 100);
const ORCAMENTO_MS = Math.min(Math.max(Number(Deno.env.get("SIENGE_TIME_BUDGET_MS")) || 50000, 5000), 130000);
const PERSISTIR = Deno.env.get("SIENGE_ALLOW_PERSIST") === "true";

// Chave = campos observados nas respostas de 04/12/2026 (Mapeamento_8_relatorios.csv). Se um registro não
// tiver esses campos, a página não é gravada: rode "inspecionar" e ajuste aqui.
const campo = (r: Registro, k: string) => {
  const v = r[k];
  return v === null || v === undefined || v === "" ? null : String(v);
};
const junta = (...ks: string[]) => (r: Registro) => {
  const partes = ks.map((k) => campo(r, k));
  return partes.some((p) => p === null) ? null : partes.join("|");
};

const RECURSOS: Record<string, Recurso> = {
  // cadastros (nomes de obra, empresa e fornecedor)
  "companies": { caminho: "/companies", chave: junta("id"), intervaloHoras: 24 },
  "enterprises": { caminho: "/enterprises", chave: junta("id"), intervaloHoras: 24 },
  "cost-centers": { caminho: "/cost-centers", chave: junta("id"), intervaloHoras: 24 },
  "creditors": { caminho: "/creditors", chave: junta("id"), intervaloHoras: 24 },
  // relatório 1 (principal) e 8 (solicitações Frotas)
  "purchase-requests-items": { caminho: "/purchase-requests/all/items", chave: junta("purchaseRequestId", "itemNumber") },
  "purchase-orders": { caminho: "/purchase-orders", chave: junta("id") },
  "purchase-invoices": { caminho: "/purchase-invoices", chave: junta("sequentialNumber") },
  // relatório 4 (contratos)
  "supply-contracts": { caminho: "/supply-contracts/all", chave: junta("documentId", "contractNumber") },
  "supply-contracts-measurements": {
    caminho: "/supply-contracts/measurements/all",
    chave: junta("documentId", "contractNumber", "buildingId", "measurementNumber"),
  },
  // relatório 6 (títulos): a API exige janela de datas (sem ela respondeu 400 no teste)
  "bills": { caminho: "/bills", chave: junta("id"), exige: ["startDate", "endDate"] },
};
const FASE1 = [
  "companies", "enterprises", "cost-centers", "creditors",
  "purchase-requests-items", "purchase-orders", "purchase-invoices",
  "supply-contracts", "supply-contracts-measurements", "bills",
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function tokenConfere(recebido: string, esperado: string): boolean {
  const a = new TextEncoder().encode(recebido), b = new TextEncoder().encode(esperado);
  let dif = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) dif |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return dif === 0;
}

// ---------- cliente Sienge ----------
class SiengeErro extends Error {
  constructor(msg: string, public status = 0, public esperarSegundos = 0) { super(msg); }
}
let ultimaChamada = 0;
let requisicoes = 0;
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function siengeGet(caminho: string, params: Record<string, string>) {
  const falta = INTERVALO_MS - (Date.now() - ultimaChamada);
  if (falta > 0) await espera(falta);
  ultimaChamada = Date.now();
  requisicoes++;
  const url = new URL(BASE + caminho);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const auth = btoa(`${Deno.env.get("SIENGE_USERNAME")}:${Deno.env.get("SIENGE_PASSWORD")}`);
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    throw new SiengeErro(`Falha de rede ao consultar ${caminho}: ${(e as Error).message}`);
  }
  if (res.status === 429) {
    const ra = Number(res.headers.get("retry-after")) || 60;
    await res.body?.cancel();
    throw new SiengeErro(`Limite de requisições do Sienge atingido em ${caminho}; tentar de novo em ${ra}s.`, 429, ra);
  }
  if (!res.ok) {
    // só o início da mensagem de erro (sem dados de registros)
    const txt = (await res.text()).slice(0, 300);
    throw new SiengeErro(`Sienge respondeu ${res.status} em ${caminho}: ${txt}`, res.status);
  }
  const corpo = await res.json();
  const results: Registro[] = Array.isArray(corpo?.results) ? corpo.results : Array.isArray(corpo) ? corpo : [];
  const count = Number(corpo?.resultSetMetadata?.count);
  return { results, count: Number.isFinite(count) ? count : null, corpo };
}

// Estrutura (caminhos e tipos) sem valores — para conferir nomes de campos com segurança.
function esquema(v: unknown, pref = "", out: Record<string, string> = {}, nivel = 0): Record<string, string> {
  if (Array.isArray(v)) {
    out[pref || "(raiz)"] = `array(${v.length})`;
    if (v.length && nivel < 4) esquema(v[0], pref + "[]", out, nivel + 1);
  } else if (v && typeof v === "object") {
    if (pref) out[pref] = "object";
    for (const [k, x] of Object.entries(v)) esquema(x, pref ? `${pref}.${k}` : k, out, nivel + 1);
  } else {
    out[pref || "(raiz)"] = v === null ? "null" : typeof v;
  }
  return out;
}

function chavesDaPagina(rec: Recurso, results: Registro[]) {
  const porChave = new Map<string, Registro>();
  let semChave = 0, repetidas = 0;
  for (const r of results) {
    const c = rec.chave(r);
    if (c === null) { semChave++; continue; }
    if (porChave.has(c)) repetidas++;
    porChave.set(c, r);
  }
  return { porChave, semChave, repetidas };
}

// ---------- ações ----------
// deno-lint-ignore no-explicit-any
type SB = any;

async function sincronizar(sb: SB, nome: string, maxPaginas: number, prazo: number, forcar: boolean) {
  const rec = RECURSOS[nome];
  const { data: cur, error: eRes } = await sb.rpc("sienge_reservar", { p_recurso: nome, p_segundos: Math.ceil(ORCAMENTO_MS / 1000) + 60 });
  if (eRes) throw eRes;
  if (!cur || !cur.recurso) return { recurso: nome, situacao: "ocupado" };

  // passada completa recente: não começa outra antes do intervalo do recurso
  const intervaloMs = (rec.intervaloHoras ?? 1) * 3600e3;
  if (!forcar && cur.proximo_offset === 0 && cur.ultimo_ciclo_fim &&
      Date.now() - new Date(cur.ultimo_ciclo_fim).getTime() < intervaloMs) {
    await sb.rpc("sienge_liberar", { p_recurso: nome, p_erro: null });
    return { recurso: nome, situacao: "em_dia", ultimoCicloFim: cur.ultimo_ciclo_fim };
  }

  const parametros: Record<string, string> = cur.parametros || {};
  const faltam = (rec.exige || []).filter((k) => !parametros[k]);
  if (faltam.length) {
    await sb.rpc("sienge_liberar", { p_recurso: nome, p_erro: null });
    return { recurso: nome, situacao: "sem_parametros", faltam, dica: `use acao "reiniciar" com parametros ${faltam.join(", ")}` };
  }

  let offset: number = cur.proximo_offset, paginas = 0, lidos = 0, novos = 0, alterados = 0, repetidas = 0;
  let fim = false, total: number | null = cur.total_informado;
  try {
    while (paginas < maxPaginas && Date.now() < prazo && !fim) {
      const { results, count } = await siengeGet(rec.caminho, { ...parametros, limit: String(LIMITE), offset: String(offset) });
      total = count ?? total;
      const pg = chavesDaPagina(rec, results);
      if (pg.semChave) {
        throw new SiengeErro(`${pg.semChave} registro(s) de ${nome} sem os campos da chave; rode "inspecionar" e ajuste a chave.`);
      }
      if (pg.porChave.size) {
        const registros = [...pg.porChave].map(([chave, dados]) => ({ chave, dados }));
        const { data: g, error: eG } = await sb.rpc("sienge_gravar", { p_recurso: nome, p_registros: registros });
        if (eG) throw eG;
        novos += g.novos; alterados += g.alterados;
      }
      const novoOffset = offset + results.length;
      fim = results.length < LIMITE || (total !== null && novoOffset >= total);
      const { data: ok, error: eA } = await sb.rpc("sienge_avancar", {
        p_recurso: nome, p_offset_esperado: offset, p_novo_offset: novoOffset, p_total: total,
        p_repetidas: pg.repetidas, p_fim: fim,
      });
      if (eA) throw eA;
      if (!ok) throw new Error(`O checkpoint de ${nome} mudou durante a leitura (outra execução?); nada mais foi gravado.`);
      offset = fim ? 0 : novoOffset;
      paginas++; lidos += results.length; repetidas += pg.repetidas;
    }
    await sb.rpc("sienge_liberar", { p_recurso: nome, p_erro: null });
    return { recurso: nome, situacao: fim ? "ciclo_concluido" : "parcial", paginas, lidos, novos, alterados, repetidas, proximoOffset: offset, total };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
    await sb.rpc("sienge_liberar", { p_recurso: nome, p_erro: msg });
    return {
      recurso: nome, situacao: "erro", erro: msg, esperarSegundos: e instanceof SiengeErro ? e.esperarSegundos : 0,
      paginas, lidos, novos, alterados, repetidas, proximoOffset: offset, total,
    };
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  const esperado = Deno.env.get("SIENGE_SYNC_TOKEN") || "";
  if (esperado.length < 32) return json({ error: "SIENGE_SYNC_TOKEN não configurado (mínimo 32 caracteres)." }, 500);
  if (!tokenConfere(req.headers.get("x-sync-token") || "", esperado)) return json({ error: "Não autorizado." }, 401);
  if (!Deno.env.get("SIENGE_USERNAME") || !Deno.env.get("SIENGE_PASSWORD")) {
    return json({ error: "SIENGE_USERNAME/SIENGE_PASSWORD não configurados." }, 500);
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "JSON inválido." }, 400); }
  requisicoes = 0;
  const acao = String(body.acao || "");
  const recurso = String(body.recurso || "");
  const inicio = new Date();
  const prazo = Date.now() + ORCAMENTO_MS;
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const registrar = async (resumo: unknown) => {
    try { await sb.rpc("sienge_registrar_execucao", { p_iniciado_em: inicio.toISOString(), p_acao: acao, p_resumo: resumo }); }
    catch { /* log não é crítico */ }
  };

  if (acao === "status") {
    const { data, error } = await sb.rpc("sienge_status");
    if (error) return json({ error: error.message }, 500);
    return json({ persistir: PERSISTIR, recursos: data, disponiveis: Object.keys(RECURSOS) });
  }

  const lista = recurso === "fase1" ? FASE1 : [recurso];
  for (const r of lista) if (!RECURSOS[r]) return json({ error: `Recurso desconhecido: ${r}`, disponiveis: Object.keys(RECURSOS) }, 400);

  if (acao === "inspecionar" || acao === "testar") {
    const rec = RECURSOS[recurso];
    if (!rec || recurso === "fase1") return json({ error: "Informe um recurso só." }, 400);
    const params: Record<string, string> = {};
    for (const k of rec.exige || []) {
      const v = (body.parametros as Record<string, unknown> | undefined)?.[k];
      if (!v) return json({ error: `Informe parametros.${k}.` }, 400);
      params[k] = String(v);
    }
    try {
      if (acao === "inspecionar") {
        const { corpo, count } = await siengeGet(rec.caminho, { ...params, limit: "1", offset: "0" });
        const resumo = { recurso, totalInformado: count, campos: esquema(corpo) };
        await registrar({ recurso, totalInformado: count });
        return json(resumo);
      }
      const { results, count } = await siengeGet(rec.caminho, { ...params, limit: String(LIMITE), offset: "0" });
      const pg = chavesDaPagina(rec, results);
      const resumo = { recurso, totalInformado: count, lidos: results.length, chavesDistintas: pg.porChave.size, semChave: pg.semChave, repetidas: pg.repetidas, requisicoes };
      await registrar(resumo);
      return json(resumo);
    } catch (e) {
      return json({ recurso, erro: (e as Error).message }, e instanceof SiengeErro && e.status === 429 ? 429 : 502);
    }
  }

  if (acao === "reiniciar") {
    if (recurso === "fase1") return json({ error: "Reinicie um recurso por vez." }, 400);
    const p = body.parametros && typeof body.parametros === "object" ? body.parametros : null;
    if (p) {
      for (const [k, v] of Object.entries(p)) {
        if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(k) || typeof v !== "string" || v.length > 60) {
          return json({ error: `Parâmetro inválido: ${k}` }, 400);
        }
      }
    }
    const { data, error } = await sb.rpc("sienge_reiniciar", { p_recurso: recurso, p_parametros: p });
    if (error) return json({ error: error.message }, 500);
    if (!data || !data.recurso) return json({ error: "Recurso ocupado por outra execução; tente depois." }, 409);
    await registrar({ recurso, parametros: p });
    return json({ recurso, reiniciado: true, parametros: data.parametros });
  }

  if (acao === "sincronizar") {
    if (!PERSISTIR) return json({ error: 'Gravação desligada (SIENGE_ALLOW_PERSIST != "true"). Use "testar".' }, 403);
    const maxPaginas = Math.min(Math.max(Number(body.paginas) || 50, 1), 500);
    const resultados = [];
    for (const r of lista) {
      if (Date.now() >= prazo) { resultados.push({ recurso: r, situacao: "sem_tempo" }); continue; }
      const res = await sincronizar(sb, r, maxPaginas, prazo, body.forcar === true);
      resultados.push(res);
      // limite de requisições do Sienge: para tudo e espera a próxima chamada
      if ((res as { esperarSegundos?: number }).esperarSegundos) break;
    }
    const resumo = { resultados, requisicoes, duracaoMs: Date.now() - inicio.getTime() };
    await registrar(resumo);
    return json(resumo);
  }

  return json({ error: "acao deve ser status, inspecionar, testar, sincronizar ou reiniciar." }, 400);
});
