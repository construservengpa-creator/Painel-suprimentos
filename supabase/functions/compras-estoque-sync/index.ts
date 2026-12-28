// API: o sistema de Estoque (almoxarifado) atualiza no Painel a foto das compras feitas lá (módulo Compras · novo fluxo).
// O Estoque chama esta função com o token de login do usuário DELE; a função confere o login no Supabase do estoque,
// lê as compras pela função compras_relatorio do estoque COM ESSE MESMO TOKEN (vale a permissão do usuário lá: só
// quem lê o módulo de compras consegue) e troca a foto em compras_estoque_linhas (supabase/compras_estoque.sql).
// As linhas vêm nas mesmas chaves do relatório do Sienge e o Painel as junta ao relatório ao carregar.
// Também leva os fornecedores cadastrados no Estoque (compras_fornecedores, mesma ficha de IBS/CBS) para
// cotacao_fornecedores, sem duplicar (supabase/fornecedores_estoque.sql), e devolve os do Painel ao Estoque pela
// função compras_fornecedores_do_painel de lá, COM O MESMO LOGIN (scripts/compras_fornecedores_painel.sql do Estoque).
// Se a parte dos fornecedores falhar, as compras seguem.
// verify_jwt fica desligado de propósito: o token é do outro projeto e é conferido aqui (mesmo esquema da status-solicitacoes).
// Publicada no projeto Supabase qjmqburjyqlgwjihvlgp (Estoque; o Painel fica no schema painel), verify_jwt = false.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ESTOQUE_URL = "https://qjmqburjyqlgwjihvlgp.supabase.co";
// chave pública (anon) do projeto do estoque — a mesma que já está no index.html dele
const ESTOQUE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFqbXFidXJqeXFsZ3dqaWh2bGdwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4NzU0NzIsImV4cCI6MjEwNDQ1MTQ3Mn0.cOdmVw3W0HCilACqZIVFMCwsr6zxA0g_3CreKIuk9kw";
const MAX_LINHAS = 50000;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Login do estoque ausente." }, 401);
  const hEstoque = { apikey: ESTOQUE_ANON, Authorization: `Bearer ${token}` };

  // 1) confere o login no Supabase do estoque
  const uRes = await fetch(`${ESTOQUE_URL}/auth/v1/user`, { headers: hEstoque });
  if (!uRes.ok) return json({ error: "Login do estoque inválido ou expirado." }, 401);
  const user = await uRes.json();
  // 2) perfil precisa estar ativo no estoque
  const pRes = await fetch(`${ESTOQUE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=ativo,nome,email`, { headers: hEstoque });
  const perfis = pRes.ok ? await pRes.json() : [];
  if (!perfis || !perfis[0] || !perfis[0].ativo) return json({ error: "Usuário do estoque inativo." }, 403);

  // 3) compras do estoque, com a permissão do próprio usuário
  const rRes = await fetch(`${ESTOQUE_URL}/rest/v1/rpc/compras_relatorio`, {
    method: "POST", headers: { ...hEstoque, "Content-Type": "application/json" }, body: JSON.stringify({ p_desde: null }),
  });
  const linhas = await rRes.json().catch(() => null);
  if (!rRes.ok) return json({ error: (linhas && (linhas.message || linhas.hint)) || "O estoque recusou a leitura das compras." }, rRes.status === 400 ? 403 : 502);
  if (!Array.isArray(linhas)) return json({ error: "Resposta inesperada do estoque." }, 502);
  if (linhas.length > MAX_LINHAS) return json({ error: "Compras demais para uma foto só." }, 413);

  // 4) troca a foto no Painel
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { db: { schema: "painel" } });
  const por = String(perfis[0].nome || perfis[0].email || user.email || user.id);
  const { data, error } = await admin.rpc("compras_estoque_substituir", { p_linhas: linhas, p_por: por });
  if (error) { console.error("compras_estoque_substituir", error); return json({ error: "Erro ao gravar no Painel de Suprimentos." }, 500); }

  // 5) fornecedores do estoque (com a permissão do próprio usuário) → cadastro de fornecedores do Painel
  let fornecedores: unknown = null;
  try {
    const fRes = await fetch(`${ESTOQUE_URL}/rest/v1/compras_fornecedores?select=*&order=id`, { headers: hEstoque });
    const lista = await fRes.json().catch(() => null);
    if (!fRes.ok || !Array.isArray(lista)) fornecedores = { erro: "O estoque não liberou a leitura dos fornecedores." };
    else if (lista.length > MAX_LINHAS) fornecedores = { erro: "Fornecedores demais." };
    else {
      const m = await admin.rpc("fornecedores_estoque_mesclar", { p_fornecedores: lista, p_por: por });
      if (m.error) { console.error("fornecedores_estoque_mesclar", m.error); fornecedores = { erro: "Erro ao gravar os fornecedores no Painel." }; }
      else fornecedores = m.data;
    }
  } catch (e) { console.error("fornecedores", e); fornecedores = { erro: "Falha ao levar os fornecedores." }; }

  // 6) fornecedores do Painel → Estoque (a função de lá confere se o usuário pode cadastrar fornecedores)
  let doPainel: unknown = null;
  try {
    const { data: lista, error: eL } = await admin.from("cotacao_fornecedores").select("*").order("id");
    if (eL || !Array.isArray(lista)) doPainel = { erro: "Não foi possível ler os fornecedores do Painel." };
    else {
      const dRes = await fetch(`${ESTOQUE_URL}/rest/v1/rpc/compras_fornecedores_do_painel`, {
        method: "POST", headers: { ...hEstoque, "Content-Type": "application/json" }, body: JSON.stringify({ p_fornecedores: lista }),
      });
      const d = await dRes.json().catch(() => null);
      doPainel = dRes.ok ? d : { erro: (d && (d.message || d.hint)) || "O estoque recusou os fornecedores do Painel." };
    }
  } catch (e) { console.error("do_painel", e); doPainel = { erro: "Falha ao trazer os fornecedores do Painel." }; }
  return json({ linhas: data, fornecedores, fornecedoresDoPainel: doPainel, sincronizadoEm: new Date().toISOString() });
});
