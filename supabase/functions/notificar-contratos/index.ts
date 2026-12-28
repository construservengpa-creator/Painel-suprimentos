// notificar-contratos — Painel de Suprimentos · Controle de Contratos
// Envia por WhatsApp (CallMeBot) o aviso de contratos vencidos/vencendo.
//   modo "auto"   : chamado pelo pg_cron nos dias úteis; segunda = semanal, demais = diario
//   modo "diario" : só críticos (vencidos recentes com saldo e vencendo em poucos dias); envia se houver novidade
//   modo "semanal": resumo completo
//   modo "teste"  : resumo completo marcado como teste (chamado pelo painel, só admin)
// Autenticação: header x-cron-secret = contratos_notif_config.cron_token (cron)
//               ou JWT de um usuário admin (botão no painel).
import { createClient } from "npm:@supabase/supabase-js@2";

const SB = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  db: { schema: "painel" },
  auth: { persistSession: false },
});
const PAINEL = "https://construservengpa-creator.github.io/Painel-suprimentos/";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DEF = { tolSaldo: 2, saldoRel: 10, janelaCrit: 30, vencAntigo: 120 };
const BLOQ = ["Em elaboração", "Em aprovação", "Assinado", "Dispensado"];
const DAY = 864e5;

const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const norm = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\*/g, "").trim().toLowerCase();
const brl = (v: number) => {
  const a = Math.abs(v || 0);
  if (a >= 1e6) return "R$ " + (v / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " mi";
  if (a >= 1e3) return "R$ " + (v / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + " mil";
  return "R$ " + (v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const toD = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z") : null);
const br = (s: string | null) => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

// data de hoje em Belém (UTC-3)
function hojeBelem() {
  const d = new Date(Date.now() - 3 * 3600e3);
  return { iso: d.toISOString().slice(0, 10), dow: d.getUTCDay() };
}

type C = {
  id: string; contrato: string; fornecedor: string; obra: string; situacao: string; autorizacao: string;
  dtTermino: string | null; total: number; medido: number; saldo: number; hasSaldo: boolean; obras: string[];
  empresaCod: number | null; dr?: number; pSaldo?: number;
};

function build(dados: { fields: string[]; rows: unknown[][] }) {
  const F = dados.fields, map = new Map<string, C>();
  for (const r of dados.rows) {
    const o: Record<string, any> = {};
    F.forEach((k, i) => (o[k] = r[i]));
    const id = (o.empresaCod ?? "x") + "|" + o.contrato;
    let c = map.get(id);
    if (!c) {
      c = { id, contrato: o.contrato, fornecedor: o.fornecedor || "", obra: "", situacao: o.situacao || "",
        autorizacao: o.autorizacao || "", dtTermino: o.dtTermino, total: 0, medido: 0, saldo: 0, hasSaldo: false,
        obras: [], empresaCod: o.empresaCod ?? null };
      map.set(id, c);
    }
    if (o.obra && !c.obras.includes(o.obra)) c.obras.push(o.obra);
    c.total += o.total || 0; c.medido += o.medido || 0;
    if (o.saldo != null) { c.saldo += o.saldo; c.hasSaldo = true; }
    if (o.dtTermino && (!c.dtTermino || o.dtTermino > c.dtTermino)) c.dtTermino = o.dtTermino;
  }
  return [...map.values()].map((c) => {
    c.obra = c.obras.join(" / ");
    if (!c.hasSaldo) c.saldo = Math.max(0, c.total - c.medido);
    return c;
  });
}

const limpa = (b: string) => b.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
// divide em partes de até ~900 caracteres, quebrando em linhas
function partes(texto: string, max = 900) {
  const out: string[] = []; let cur = "";
  for (const ln of texto.split("\n")) {
    if ((cur + "\n" + ln).length > max && cur) { out.push(cur); cur = ln; } else cur = cur ? cur + "\n" + ln : ln;
  }
  if (cur) out.push(cur);
  return out;
}
async function enviar(tel: string, key: string, texto: string) {
  const ps = partes(texto), respostas: string[] = [];
  for (let i = 0; i < ps.length; i++) {
    const txt = ps.length > 1 ? `(${i + 1}/${ps.length}) ` + ps[i] : ps[i];
    const url = "https://api.callmebot.com/whatsapp.php?phone=" + encodeURIComponent(tel) +
      "&text=" + encodeURIComponent(txt) + "&apikey=" + encodeURIComponent(key);
    const r = await fetch(url);
    const full = limpa(await r.text());
    // o CallMeBot repete o texto enviado antes do resultado: guardar só o final da resposta
    const i0 = full.search(/Message queued|APIKey|Error|not allowed|invalid/i);
    const body = (i0 >= 0 ? full.slice(i0) : full.slice(-300)).slice(0, 300);
    respostas.push(`[${i + 1}] ${r.status} ${body}`);
    if (!r.ok || !/message queued|was sent/i.test(full)) {
      const e = new Error(`CallMeBot ${r.status}: ${body.slice(0, 200)}`) as Error & { resp?: string };
      e.resp = respostas.join(" | ");
      throw e;
    }
    if (i < ps.length - 1) await new Promise((res) => setTimeout(res, 4000));
  }
  return respostas.join(" | ");
}

async function log(o: Record<string, unknown>) {
  await SB.from("contratos_notif_log").insert(o);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);

  const body = await req.json().catch(() => ({}));
  const { data: cfg, error: eCfg } = await SB.from("contratos_notif_config").select("*").eq("id", 1).single();
  if (eCfg || !cfg) return json({ erro: "configuração não encontrada" }, 500);

  // ---- autenticação ----
  let origem = "";
  const secret = req.headers.get("x-cron-secret");
  if (secret && secret === cfg.cron_token) origem = "cron";
  else {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (jwt) {
      const { data: u } = await SB.auth.getUser(jwt);
      if (u?.user) {
        const { data: p } = await SB.from("perfis").select("is_admin").eq("id", u.user.id).maybeSingle();
        if (p?.is_admin) origem = "manual";
      }
    }
  }
  if (!origem) return json({ erro: "não autorizado" }, 401);

  // ---- modo ----
  const hoje = hojeBelem();
  let modo: string = body.modo || "auto";
  if (modo === "auto") modo = hoje.dow === 1 && cfg.semanal ? "semanal" : "diario";
  if (!["diario", "semanal", "teste", "ping"].includes(modo)) return json({ erro: "modo inválido" }, 400);

  if (origem === "cron" && (!cfg.ativo || (modo === "diario" && !cfg.diario))) {
    await log({ tipo: modo, origem, status: "desativado" });
    return json({ ok: true, status: "desativado" });
  }
  if (!cfg.telefone || !cfg.apikey) {
    await log({ tipo: modo, origem, status: "erro", erro: "telefone ou apikey não cadastrados" });
    return json({ erro: "Cadastre o telefone e a apikey do CallMeBot." }, 400);
  }
  if (modo === "ping") {
    const m = "Teste de conexao do Painel de Suprimentos: notificacoes de contratos OK.";
    try {
      const resposta = await enviar(cfg.telefone, cfg.apikey, m);
      await log({ tipo: modo, origem, status: "enviado", mensagem: m, resposta });
      return json({ ok: true, status: "enviado", resposta });
    } catch (e) {
      const er = e as Error & { resp?: string };
      await log({ tipo: modo, origem, status: "erro", mensagem: m, erro: er.message, resposta: er.resp });
      return json({ erro: er.message, resposta: er.resp }, 502);
    }
  }

  // ---- dados ----
  const [pos, ads, rg] = await Promise.all([
    SB.from("contratos_posicoes").select("data_ref,dados").order("data_ref", { ascending: false }).limit(1).maybeSingle(),
    SB.from("contratos_aditivos").select("contrato_key,status"),
    SB.from("contratos_regras").select("regras").eq("id", 1).maybeSingle(),
  ]);
  if (pos.error || !pos.data) {
    await log({ tipo: modo, origem, status: "erro", erro: "nenhuma posição importada" });
    return json({ erro: "Nenhuma posição de contratos importada." }, 400);
  }
  const R = { ...DEF, ...((rg.data?.regras as Record<string, number>) || {}) };
  const stAd = new Map((ads.data || []).map((a) => [a.contrato_key, a.status]));
  const ref = toD(hoje.iso)!;

  const ativos = build(pos.data.dados).filter((c) =>
    ["parcialmente medido", "pendente", "totalmente medido"].includes(norm(c.situacao)) &&
    norm(c.autorizacao) !== "reprovada" && c.dtTermino
  );
  for (const c of ativos) {
    c.dr = Math.round((toD(c.dtTermino)!.getTime() - ref.getTime()) / DAY);
    c.pSaldo = c.total > 0 ? c.saldo / c.total : 0;
  }
  const comSaldo = (c: C) => c.pSaldo! > R.tolSaldo / 100;
  const emTrat = (c: C) => BLOQ.includes(stAd.get(c.id) || "");

  const vencidos = ativos.filter((c) => c.dr! < 0 && -c.dr! <= R.vencAntigo && comSaldo(c) && !emTrat(c))
    .sort((a, b) => b.dr! - a.dr!);
  const janelaCrit = Math.round(R.janelaCrit / 2);
  const vencendoCrit = ativos.filter((c) => c.dr! >= 0 && c.dr! <= janelaCrit && c.pSaldo! > R.saldoRel / 100 && !emTrat(c))
    .sort((a, b) => a.dr! - b.dr!);
  const vencendo = ativos.filter((c) => c.dr! >= 0 && c.dr! <= cfg.janela_dias && c.pSaldo! > R.saldoRel / 100 && !emTrat(c))
    .sort((a, b) => a.dr! - b.dr!);
  const antigos = ativos.filter((c) => -c.dr! > R.vencAntigo && comSaldo(c) && !emTrat(c));
  const tratando = ativos.filter((c) => (c.dr! < 0 || c.dr! <= cfg.janela_dias) && comSaldo(c) && emTrat(c));

  const criticos = [...vencidos, ...vencendoCrit];
  const chaves = criticos.map((c) => c.id);

  // novidades desde o último envio
  const { data: ult } = await SB.from("contratos_notif_log").select("chaves").eq("status", "enviado")
    .in("tipo", ["diario", "semanal"]).order("enviado_em", { ascending: false }).limit(1).maybeSingle();
  const antes = new Set<string>((ult?.chaves as string[]) || []);
  const novos = criticos.filter((c) => !antes.has(c.id));

  const posIdade = Math.round((ref.getTime() - toD(pos.data.data_ref)!.getTime()) / DAY);
  const avisoPos = posIdade > 7 ? `\n⚠️ Posição do Sienge com ${posIdade} dias. Importe o relatório atualizado.` : "";
  const linhaV = (c: C) =>
    `• *${c.contrato}* · ${cut(c.fornecedor, 28)}\n   venceu há ${-c.dr!} d · saldo ${brl(c.saldo)} · ${cut(c.obra, 30)}`;
  const linhaF = (c: C) =>
    `• *${c.contrato}* · ${cut(c.fornecedor, 28)}\n   ${c.dr === 0 ? "vence HOJE" : "vence em " + c.dr + " d"} (${br(c.dtTermino)}) · saldo ${brl(c.saldo)}`;
  const lista = (arr: C[], f: (c: C) => string, n: number) =>
    arr.slice(0, n).map(f).join("\n") + (arr.length > n ? `\n   … e mais ${arr.length - n}` : "");
  const soma = (arr: C[]) => arr.reduce((s, c) => s + c.saldo, 0);

  let msg = "";
  if (modo === "diario") {
    if (!criticos.length || (!novos.length && !cfg.diario_repetir)) {
      await log({ tipo: modo, origem, status: "sem_novidade", chaves });
      return json({ ok: true, status: "sem_novidade", criticos: criticos.length });
    }
    const mostrar = cfg.diario_repetir ? criticos : novos;
    const nv = mostrar.filter((c) => c.dr! < 0), nf = mostrar.filter((c) => c.dr! >= 0);
    msg = `🔔 *Contratos críticos* · ${br(hoje.iso)}\n` +
      (cfg.diario_repetir ? "" : `${novos.length} ${novos.length === 1 ? "novo" : "novos"} desde o último aviso (${criticos.length} críticos no total)\n`) +
      (nv.length ? `\n🔴 *Venceram com saldo*\n${lista(nv, linhaV, 8)}\n` : "") +
      (nf.length ? `\n🟠 *Vencem em até ${janelaCrit} dias*\n${lista(nf, linhaF, 8)}\n` : "") +
      avisoPos + `\n${PAINEL}`;
  } else {
    msg = `${modo === "teste" ? "🧪 *[TESTE]* " : ""}📑 *Contratos · resumo semanal*\nPosição do Sienge: ${br(pos.data.data_ref)}\n` +
      `\n🔴 *Vencidos com saldo: ${vencidos.length}* · ${brl(soma(vencidos))}\n` + (vencidos.length ? lista(vencidos, linhaV, 10) + "\n" : "") +
      `\n🟠 *Vencem em até ${cfg.janela_dias} dias: ${vencendo.length}* · ${brl(soma(vencendo))}\n` + (vencendo.length ? lista(vencendo, linhaF, 10) + "\n" : "") +
      `\n⚪ *Vencidos há mais de ${R.vencAntigo} dias (encerrar ou aditar): ${antigos.length}* · ${brl(soma(antigos))}\n` +
      `🟡 *Com aditivo em andamento:* ${tratando.length}\n` + avisoPos + `\n${PAINEL}`;
  }

  try {
    const resposta = await enviar(cfg.telefone, cfg.apikey, msg);
    await log({ tipo: modo, origem, status: "enviado", mensagem: msg, resposta, chaves: modo === "teste" ? null : chaves });
    return json({ ok: true, status: "enviado", modo, criticos: criticos.length, novos: novos.length });
  } catch (e) {
    const er = e as Error & { resp?: string };
    const erro = er.message;
    await log({ tipo: modo, origem, status: "erro", mensagem: msg, erro, resposta: er.resp });
    return json({ erro }, 502);
  }
});
