window.JARVIS_CONFIG = {
  url: SUPABASE_URL + "/functions/v1/jarvis",
  anonKey: SUPABASE_ANON_KEY,
  getToken: async () => {
    try {
      const { data } = await window.SB.auth.getSession();
      return data?.session?.access_token || null;
    } catch (_) {
      return null;
    }
  },
};

(() => {
  const cfg = window.JARVIS_CONFIG;
  const $ = (id) => document.getElementById(id);
  const orb = $("jarvis-orb"), panel = $("jarvis-panel"), log = $("jarvis-log");
  const input = $("jarvis-input"), form = $("jarvis-form"), micBtn = $("jarvis-mic");
  const wakeChk = $("jarvis-wake"), voiceChk = $("jarvis-voice"), statusEl = $("jarvis-status");
  const stage = $("jarvis-stage"), core = $("jarvis-core"), caption = $("jarvis-caption");
  const stQ = $("jarvis-q"), stKpis = $("jarvis-kpis"), stAns = $("jarvis-answer"), stBoot = $("jarvis-boot");
  const stForm = $("jarvis-stage-form"), stInput = $("jarvis-stage-input"), stMic = $("jarvis-stage-mic"), stWake = $("jarvis-stage-wake");
  const vozSel = $("jarvis-voz"), vozTeste = $("jarvis-voz-teste");

  const history = [];
  let busy = false, speaking = false, listening = false, palco = false, interagiu = false;
  const reduzMovimento = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- reator: o elemento visual do Jarvis ---------- */
  function reactor(id, vb) {
    const ticks = Array.from({ length: 72 }, (_, i) => {
      const a = (i * 5 * Math.PI) / 180, r1 = i % 6 === 0 ? 172 : 179, r2 = 188;
      return `<line x1="${(200 + r1 * Math.cos(a)).toFixed(1)}" y1="${(200 + r1 * Math.sin(a)).toFixed(1)}" x2="${(200 + r2 * Math.cos(a)).toFixed(1)}" y2="${(200 + r2 * Math.sin(a)).toFixed(1)}"/>`;
    }).join("");
    return `<svg class="j-reactor" viewBox="${vb}" aria-hidden="true">
      <defs><radialGradient id="${id}" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#F5C433" stop-opacity=".95"/><stop offset="55%" stop-color="#F5C433" stop-opacity=".32"/><stop offset="100%" stop-color="#F5C433" stop-opacity="0"/>
      </radialGradient></defs>
      <g class="ticks">${ticks}</g>
      <circle class="anel-externo" cx="200" cy="200" r="166"/>
      <circle class="onda" cx="200" cy="200" r="150"/><circle class="onda o2" cx="200" cy="200" r="150"/>
      <circle class="segmentos" cx="200" cy="200" r="140" pathLength="360"/>
      <circle class="anel-fino" cx="200" cy="200" r="112"/>
      <circle class="miolo" cx="200" cy="200" r="88"/>
      <g class="respira"><g class="nucleo"><circle cx="200" cy="200" r="74" fill="url(#${id})"/><circle class="semente" cx="200" cy="200" r="26"/></g></g>
    </svg>`;
  }
  orb.innerHTML = reactor("jg-orb", "40 40 320 320");
  core.innerHTML = reactor("jg-core", "0 0 400 400");

  // amplitude da "voz": sobe a cada palavra falada e decai
  let amp = 0, ampRaf = 0;
  const aplicarAmp = () => { const v = amp.toFixed(3); orb.style.setProperty("--amp", v); core.style.setProperty("--amp", v); };
  function ampLoop(t) {
    if (!speaking) { amp = 0; aplicarAmp(); ampRaf = 0; return; }
    amp = Math.max(amp * 0.9, 0.22 + 0.12 * Math.sin(t / 130));
    aplicarAmp();
    ampRaf = requestAnimationFrame(ampLoop);
  }

  let legendaVoz = ""; // mensagem do teste de voz, mantida na tela enquanto ele fala
  const LEGENDA = {
    idle: () => legendaVoz || (Date.now() < aguardaComando ? "Pois não? Pode falar." : wakeChk.checked ? "Pronto. Diga “Jarvis” ou use um atalho." : "Pronto. Pergunte ou toque em um atalho."),
    listening: () => "Ouvindo…",
    thinking: () => "Consultando os dados…",
    speaking: () => legendaVoz,
  };
  const legenda = (t) => { caption.textContent = t; };
  const setState = (s) => {
    orb.dataset.state = s; core.dataset.state = s;
    if (palco && !(s === "speaking" && Date.now() < aguardaComando)) legenda(LEGENDA[s] ? LEGENDA[s]() : "");
  };

  /* ---------- números grandes (KPIs) ---------- */
  const fmtInt = (n) => Math.round(Number(n) || 0).toLocaleString("pt-BR");
  function formatar(v, f) {
    if (f === "t") return (Number(v) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " t";
    if (f === "r") return v >= 1e6 ? `R$ ${(v / 1e6).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mi` : "R$ " + Math.round(v).toLocaleString("pt-BR");
    return fmtInt(v);
  }
  function contar(el, alvo, f) {
    const t0 = performance.now(), dur = 800;
    const passo = (t) => {
      const x = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - x, 3);
      el.textContent = formatar(alvo * e, f);
      if (x < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }
  function criarKpis(kpis, animar) {
    const box = document.createElement("div");
    box.className = "j-kpis";
    kpis.forEach((k) => {
      const item = document.createElement("div"); item.className = "j-kpi " + (k.tom || "") + (formatar(k.v, k.f).length > 6 ? " longo" : "");
      const num = document.createElement("span"); num.className = "j-kpi-n";
      const lab = document.createElement("span"); lab.className = "j-kpi-l"; lab.textContent = k.l;
      item.append(num, lab); box.append(item);
      if (animar && !reduzMovimento) contar(num, k.v, k.f); else num.textContent = formatar(k.v, k.f);
    });
    return box;
  }

  function addMsg(text, cls, kpis, grafico) {
    log.querySelector(".j-empty")?.remove();
    const el = document.createElement("div");
    el.className = "j-msg " + cls;
    if (kpis && kpis.length) el.append(criarKpis(kpis, false));
    el.append(document.createTextNode(text));
    const g = criarGrafico(grafico);
    if (g) { el.classList.add("com-grafico"); el.append(g); }
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }

  // Gráfico pedido pelo usuário e montado pela IA (usa o Chart.js já carregado no painel)
  function criarGrafico(g, grande = false) {
    if (!g || !Array.isArray(g.rotulos) || !Array.isArray(g.series) || typeof Chart === "undefined") return null;
    const box = document.createElement("div");
    box.className = "j-grafico";
    const cv = document.createElement("canvas");
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", g.titulo || "Gráfico do Jarvis");
    box.append(cv);
    const css = getComputedStyle(panel);
    const cor = (v, alt) => css.getPropertyValue(v).trim() || alt;
    const amarelo = cor("--j-amarelo", "#f5c431"), texto = cor("--j-texto", "#e8e8e8"), linha = cor("--j-linha", "#2c2e33");
    const paleta = [amarelo, "#4fc3f7", "#81c784", "#ff8a65", "#ba68c8", "#90a4ae", "#ffd54f", "#4db6ac"];
    const pizza = g.tipo === "pie";
    const fmt = (v) => Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
    const fonte = { size: grande ? 15 : 11 };
    setTimeout(() => {
      try {
        if (typeof prepararGraficos === "function") prepararGraficos();
        new Chart(cv, {
          type: g.tipo,
          data: {
            labels: g.rotulos,
            datasets: g.series.map((s, i) => ({
              label: s.nome,
              data: s.valores,
              backgroundColor: pizza ? g.rotulos.map((_, j) => paleta[j % paleta.length]) : paleta[i % paleta.length],
              borderColor: pizza ? "transparent" : paleta[i % paleta.length],
              tension: 0.3,
            })),
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              title: { display: !!g.titulo, text: g.titulo, color: texto, font: { size: grande ? 20 : 13, weight: "600" } },
              legend: { display: pizza || g.series.length > 1, labels: { color: texto, font: fonte } },
              tooltip: { callbacks: { label: (c) => (c.dataset.label ? c.dataset.label + ": " : "") + fmt(typeof c.parsed === "number" ? c.parsed : c.parsed.y) } },
            },
            scales: pizza ? {} : {
              x: { ticks: { color: texto, font: fonte }, grid: { color: linha } },
              y: { ticks: { color: texto, font: fonte, callback: fmt }, grid: { color: linha } },
            },
          },
        });
        if (!grande) log.scrollTop = log.scrollHeight;
      } catch (_) { box.remove(); }
    }, 0);
    return box;
  }

  /* ---------- voz de saída, com texto que aparece junto com a fala ---------- */
  const reveal = { texto: "", boundary: 0, t0: 0, raf: 0 };
  function escrever(texto) {
    cancelAnimationFrame(reveal.raf);
    Object.assign(reveal, { texto, boundary: 0, t0: performance.now() });
    stAns.classList.remove("erro");
    if (reduzMovimento) { stAns.textContent = texto; stAns.classList.remove("digitando"); return; }
    stAns.textContent = "";
    stAns.classList.add("digitando");
    const cps = voiceChk.checked ? 12 : 90;
    const passo = (agora) => {
      const n = Math.min(texto.length, Math.max(reveal.boundary, Math.floor(((agora - reveal.t0) / 1000) * cps)));
      stAns.textContent = texto.slice(0, n);
      if (n < texto.length) reveal.raf = requestAnimationFrame(passo);
      else stAns.classList.remove("digitando");
    };
    reveal.raf = requestAnimationFrame(passo);
  }

  // Voz: procura sozinho a mais parecida com um assistente masculino, calmo e natural.
  // (No Edge existem vozes naturais em português, como a "Antonio"; no Chrome a voz é mais simples.)
  const VOZ_KEY = "jarvis.voz";
  const lerVozSalva = () => { try { return localStorage.getItem(VOZ_KEY) || "auto"; } catch (_) { return "auto"; } };
  const salvarVoz = (v) => { try { localStorage.setItem(VOZ_KEY, v); } catch (_) { /* sem armazenamento: vale só nesta sessão */ } };
  const vozesPt = () => ("speechSynthesis" in window ? speechSynthesis.getVoices() : []).filter((v) => /^pt/i.test(v.lang));
  function pontuarVoz(v) {
    const n = v.name.toLowerCase();
    let s = /^pt[-_]br/i.test(v.lang) ? 3 : 1;
    if (/natural|online/.test(n)) s += 4;
    if (/antonio|donato|humberto|julio|daniel|felipe|ricardo|jorge/.test(n)) s += 6;
    if (/francisca|maria|luciana|thalita|fernanda|vitoria|leticia|camila|brenda|elza|google/.test(n)) s -= 4;
    return s;
  }
  function melhorVoz() { return [...vozesPt()].sort((x, y) => pontuarVoz(y) - pontuarVoz(x))[0] || null; }
  function vozAtual() {
    const salva = lerVozSalva();
    if (salva !== "auto") { const v = vozesPt().find((x) => x.name === salva); if (v) return v; }
    return melhorVoz();
  }
  function popularVozes() {
    const vs = vozesPt();
    const salva = lerVozSalva();
    vozSel.replaceChildren();
    const auto = document.createElement("option");
    auto.value = "auto"; auto.textContent = "Automática (masculina)";
    vozSel.append(auto);
    vs.forEach((v) => {
      const o = document.createElement("option");
      o.value = v.name; o.textContent = v.name.replace(/^Microsoft\s+/, "").replace(/\s*-\s*Portuguese.*$/i, "") + (/^pt[-_]pt/i.test(v.lang) ? " (Portugal)" : "");
      vozSel.append(o);
    });
    vozSel.value = vs.some((v) => v.name === salva) ? salva : "auto";
  }
  if ("speechSynthesis" in window) {
    popularVozes();
    try { speechSynthesis.onvoiceschanged = popularVozes; } catch (_) {}
  }

  function falar(texto) {
    if (!voiceChk.checked || !("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = "pt-BR";
    const v = vozAtual();
    if (v) u.voice = v;
    u.rate = 0.94;   // um pouco mais pausada
    u.pitch = 0.85;  // um pouco mais grave (nem toda voz aceita)
    u.onstart = () => {
      speaking = true; setState("speaking"); pausarEscuta();
      if (!ampRaf && !reduzMovimento) ampRaf = requestAnimationFrame(ampLoop);
    };
    u.onboundary = (e) => {
      amp = 1;
      if (reveal.texto === texto) { const fim = texto.indexOf(" ", e.charIndex); reveal.boundary = Math.max(reveal.boundary, fim < 0 ? texto.length : fim); }
    };
    u.onend = u.onerror = () => { speaking = false; setState("idle"); retomarEscuta(); };
    speechSynthesis.speak(u);
  }

  /* ---------- modo apresentação ---------- */
  async function nomeUsuario() {
    try {
      const { data: s } = await window.SB.auth.getSession();
      const id = s?.session?.user?.id;
      if (!id) return "";
      const { data } = await window.SB.from("perfis").select("nome").eq("id", id).maybeSingle();
      return String(data?.nome || "").trim().split(" ")[0];
    } catch (_) { return ""; }
  }
  function limparPalco() {
    cancelAnimationFrame(reveal.raf);
    stQ.textContent = ""; stKpis.replaceChildren(); stAns.textContent = "";
    stAns.classList.remove("digitando", "erro"); stBoot.replaceChildren();
  }
  function mostrarResposta(texto, kpis, grafico) {
    stBoot.replaceChildren(); stKpis.replaceChildren();
    if (kpis && kpis.length) stKpis.append(criarKpis(kpis, true));
    const g = criarGrafico(grafico, true);
    if (g) stKpis.append(g);
    escrever(texto);
  }
  async function iniciarPalco() {
    limparPalco();
    const linha = async (t) => { const p = document.createElement("p"); p.textContent = t; stBoot.append(p); if (!reduzMovimento) await espera(420); };
    const token = await cfg.getToken();
    await linha(token ? "Acesso autenticado" : "Sem login: entre no painel para consultar os dados");
    const n = linhas().length;
    await linha(n ? `Relatório do Sienge carregado: ${fmtInt(n)} registros` : "Relatório do Sienge ainda não carregado");
    await linha("Jarvis pronto");
    if (!palco || !token || interagiu) return;
    await espera(reduzMovimento ? 0 : 500);
    if (!palco || interagiu) return;
    const nome = await nomeUsuario();
    const h = new Date().getHours();
    const saud = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
    const texto = `${saud}${nome ? ", " + nome : ""}. Estou pronto — pode perguntar o que precisar sobre o painel.`;
    mostrarResposta(texto, []);
    falar(texto);
  }
  function abrirPalco() {
    if (palco) return;
    palco = true; interagiu = false;
    stage.hidden = false; orb.hidden = true;
    panel.classList.remove("open");
    document.body.classList.add("jarvis-palco");
    const p = stage.requestFullscreen && stage.requestFullscreen();
    if (p && p.catch) p.catch(() => {});
    legenda(LEGENDA.idle());
    iniciarPalco();
  }
  function fecharPalco() {
    if (!palco) return;
    palco = false;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    stage.hidden = true; orb.hidden = false;
    document.body.classList.remove("jarvis-palco");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  /* ---------- Respostas locais (regras: sem IA e sem custo) ---------- */
  const norm = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(capim|capi|kap|cape|c\s?a\s?p)\b/g, "cap")
    .replace(/[?!,;:()"']/g, " ").replace(/\s+/g, " ").trim();

  const fmtN = (n) => (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtT = (n) => fmtN(n) + " toneladas";
  const fmtR = (n) => (Number(n) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const fmtData = (iso) => (iso ? iso.split("-").reverse().join("/") : "sem data");
  const soma = (arr, k) => arr.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const R = (texto, kpis) => ({ texto, kpis });
  const kpisPrazo = (total, c, rotulo) => [
    { v: total, l: rotulo, tom: "total" },
    { v: c.atrasado, l: "fora do prazo", tom: "ruim" },
    { v: c.hoje + c.dentro, l: "no prazo", tom: "bom" },
    { v: c["sem-data"], l: "sem data", tom: "neutro" },
  ].filter((k) => k.v > 0 || k.tom === "total" || k.tom === "ruim");

  // Lê a tabela inteira (o Supabase devolve no máximo 1000 linhas por vez).
  async function todas(tabela) {
    const out = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await window.SB.from(tabela).select("*").order("id").range(de, de + 999);
      if (error) throw new Error(error.message);
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }

  // ----- período citado na pergunta -----
  const MESES = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
  const MESES_N = ["janeiro","fevereiro","marco","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  function periodo(q) {
    const h = new Date(), y = h.getFullYear(), m = h.getMonth();
    const P = (a, b, rotulo) => ({ de: iso(a), ate: iso(b), rotulo });
    let x;
    if (/\bhoje\b/.test(q)) return P(h, h, "hoje");
    if (/\bontem\b/.test(q)) { const d = new Date(y, m, h.getDate() - 1); return P(d, d, "ontem"); }
    if ((x = q.match(/ultimos? (\d+) dias/))) return P(new Date(y, m, h.getDate() - Number(x[1])), h, `nos últimos ${x[1]} dias`);
    if (/\b(esta|essa|nesta|nessa) semana\b/.test(q)) return P(new Date(y, m, h.getDate() - ((h.getDay() + 6) % 7)), h, "esta semana");
    if (/mes passado|ultimo mes/.test(q)) return P(new Date(y, m - 1, 1), new Date(y, m, 0), "no mês passado");
    if (/\b(este|esse|neste|nesse) mes\b/.test(q)) return P(new Date(y, m, 1), new Date(y, m + 1, 0), "este mês");
    if (/ano passado/.test(q)) return P(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31), "no ano passado");
    if (/\b(este|esse|neste|nesse) ano\b/.test(q)) return P(new Date(y, 0, 1), new Date(y, 11, 31), "este ano");
    for (let i = 0; i < 12; i++) {
      if (new RegExp(`\\b${MESES_N[i]}\\b`).test(q)) {
        const ano = (x = q.match(/\b(20\d\d)\b/)) ? Number(x[1]) : (i > m ? y - 1 : y);
        return P(new Date(ano, i, 1), new Date(ano, i + 1, 0), `em ${MESES[i]} de ${ano}`);
      }
    }
    return null;
  }
  const noPeriodo = (dt, per) => !per || (!!dt && dt >= per.de && dt <= per.ate);

  // ----- CAP -----
  const PEDIDO_RE = /pedido\s*(?:numero\s*|n[o°º.]?\s*)?([a-z]*\d[\w./-]*)/;
  async function capDados() {
    const [p, e, d] = await Promise.all([todas("cap_pedidos"), todas("cap_entregas"), todas("cap_devolucoes")]);
    return { p, e, d };
  }
  function filtrarPedido(q, p) {
    const explicito = /\bcap\b/.test(q);
    const m = q.match(PEDIDO_RE);
    if (!m) return { sel: p, num: null, vazio: false, explicito };
    const n = m[1].toLowerCase();
    const exato = p.filter((x) => String(x.numero).toLowerCase() === n);
    const sel = exato.length ? exato : p.filter((x) => String(x.numero).toLowerCase().includes(n));
    return { sel, num: m[1], vazio: !sel.length, explicito };
  }
  // Pedido que não é de CAP (ex.: pedido do Sienge): sem "CAP" na pergunta, deixa a IA responder.
  const ausente = (f) => (f.explicito ? `Não encontrei o pedido ${f.num} de CAP.` : null);
  const doPedido = (f) => (f.num ? ` no pedido ${f.sel.map((x) => x.numero).join(", ")}` : "");

  async function capEntregue(q) {
    const per = periodo(q);
    const { p, e, d } = await capDados();
    const f = filtrarPedido(q, p);
    if (f.vazio) return ausente(f);
    const ids = f.num ? new Set(f.sel.map((x) => x.id)) : null;
    const es = e.filter((x) => (!ids || ids.has(x.pedido_id)) && noPeriodo(x.data, per));
    const ds = d.filter((x) => (!ids || ids.has(x.pedido_id)) && noPeriodo(x.data, per));
    const quando = per ? " " + per.rotulo : "";
    if (!es.length && !ds.length) return `Não encontrei entregas de CAP${doPedido(f)}${quando}.`;
    const dev = soma(ds, "qtd");
    let r = `Foram entregues ${fmtT(soma(es, "qtd") - dev)} de CAP${doPedido(f)}${quando}`;
    r += dev > 0 ? `, já descontadas ${fmtT(dev)} devolvidas` : "";
    r += `, em ${plural(es.length, "entrega", "entregas")}.`;
    const ks = [{ v: soma(es, "qtd") - dev, l: "entregues", f: "t", tom: "total" }, { v: soma(es, "valor") - soma(ds, "valor"), l: "em valor", f: "r", tom: "neutro" }];
    if (dev > 0) ks.push({ v: dev, l: "devolvidas", f: "t", tom: "ruim" });
    return R(r + ` Isso equivale a ${fmtR(soma(es, "valor") - soma(ds, "valor"))}.`, ks);
  }

  async function capDevolvido(q) {
    const per = periodo(q);
    const { p, d } = await capDados();
    const f = filtrarPedido(q, p);
    if (f.vazio) return ausente(f);
    const ids = f.num ? new Set(f.sel.map((x) => x.id)) : null;
    const ds = d.filter((x) => (!ids || ids.has(x.pedido_id)) && noPeriodo(x.data, per));
    const quando = per ? " " + per.rotulo : "";
    if (!ds.length) return `Não encontrei devoluções de CAP${doPedido(f)}${quando}.`;
    let r = `Foram devolvidas ${fmtT(soma(ds, "qtd"))} de CAP${doPedido(f)}${quando}, em ${plural(ds.length, "devolução", "devoluções")}, no valor de ${fmtR(soma(ds, "valor"))}.`;
    if (ds.length === 1 && ds[0].motivo) r += ` Motivo: ${ds[0].motivo}.`;
    return R(r, [{ v: soma(ds, "qtd"), l: "devolvidas", f: "t", tom: "ruim" }, { v: soma(ds, "valor"), l: "em valor", f: "r", tom: "neutro" }]);
  }

  function saldoDe(p, e, d) {
    const ids = new Set(p.map((x) => x.id));
    const es = e.filter((x) => ids.has(x.pedido_id)), ds = d.filter((x) => ids.has(x.pedido_id));
    const contratado = soma(p, "qtd_contratada");
    const entregue = soma(es, "qtd") - soma(ds, "qtd");
    const valorTotal = p.reduce((s, x) => s + (Number(x.qtd_contratada) || 0) * (Number(x.preco_ton) || 0), 0);
    return { contratado, entregue, saldoQtd: contratado - entregue, saldoValor: valorTotal - (soma(es, "valor") - soma(ds, "valor")) };
  }

  async function capSaldo(q) {
    const { p, e, d } = await capDados();
    const f = filtrarPedido(q, p);
    if (f.vazio) return ausente(f);
    if (!f.sel.length) return "Não há pedidos de CAP cadastrados.";
    const s = saldoDe(f.sel, e, d);
    let r = `O saldo de CAP${doPedido(f)} é de ${fmtT(s.saldoQtd)}: ${fmtT(s.contratado)} contratadas e ${fmtT(s.entregue)} já entregues. Em valor, o saldo é de ${fmtR(s.saldoValor)}.`;
    if (!f.num && f.sel.length > 1 && f.sel.length <= 4) {
      r += " Por pedido: " + f.sel.map((x) => `${x.numero}, saldo de ${fmtT(saldoDe([x], e, d).saldoQtd)}`).join("; ") + ".";
    }
    return R(r, [{ v: s.saldoQtd, l: "saldo", f: "t", tom: "total" }, { v: s.contratado, l: "contratadas", f: "t", tom: "neutro" }, { v: s.entregue, l: "entregues", f: "t", tom: "bom" }]);
  }

  async function capPedidos(q) {
    const { p } = await capDados();
    if (!p.length) return "Não há pedidos de CAP cadastrados.";
    let r = `Há ${plural(p.length, "pedido", "pedidos")} de CAP, somando ${fmtT(soma(p, "qtd_contratada"))} contratadas.`;
    r += " " + p.slice(0, 5).map((x) => `Pedido ${x.numero}${x.fornecedor ? ", " + x.fornecedor : ""}: ${fmtT(x.qtd_contratada)} a ${fmtR(x.preco_ton)} a tonelada`).join(". ") + ".";
    return r;
  }

  async function capResumo() {
    const { p, e, d } = await capDados();
    if (!p.length) return "Não há pedidos de CAP cadastrados.";
    const s = saldoDe(p, e, d);
    return R(`Resumo do CAP: ${plural(p.length, "pedido", "pedidos")}, ${fmtT(s.contratado)} contratadas, ${fmtT(s.entregue)} entregues já descontadas as devoluções, e saldo de ${fmtT(s.saldoQtd)}, equivalente a ${fmtR(s.saldoValor)}.`,
      [{ v: s.saldoQtd, l: "saldo", f: "t", tom: "total" }, { v: s.contratado, l: "contratadas", f: "t", tom: "neutro" }, { v: s.entregue, l: "entregues", f: "t", tom: "bom" }]);
  }

  // ----- Créditos entre obras -----
  async function creditos() {
    const [cr, vi] = await Promise.all([todas("creditos_obra"), todas("creditos_vinculos")]);
    if (!cr.length) return "Não há créditos cadastrados, ou você não tem acesso a eles.";
    const efetivo = (v) => (v.status === "cancelado" ? 0 : v.pago_antecipado ? Number(v.valor_previsto) || 0 : v.status === "realizado" ? Number(v.valor_realizado) || 0 : Math.max(Number(v.valor_previsto) || 0, Number(v.valor_realizado) || 0));
    const usado = (id) => vi.filter((v) => v.credito_id === id).reduce((s, v) => s + efetivo(v), 0);
    const total = soma(cr, "valor_total");
    const abatido = cr.reduce((s, c) => s + usado(c.id), 0);
    let r = `Há ${plural(cr.length, "crédito cadastrado", "créditos cadastrados")}, somando ${fmtR(total)}. Já foram abatidos ${fmtR(abatido)} e o saldo é de ${fmtR(total - abatido)}.`;
    if (cr.length <= 5) {
      r += " " + cr.map((c) => `${c.empresa_beneficiaria} a receber de ${c.empresa_devedora}, obra ${c.obra}, saldo de ${fmtR(Number(c.valor_total) - usado(c.id))}`).join(". ") + ".";
    }
    return R(r, [{ v: total, l: "em créditos", f: "r", tom: "total" }, { v: abatido, l: "abatido", f: "r", tom: "neutro" }, { v: total - abatido, l: "saldo", f: "r", tom: "bom" }]);
  }

  // ----- Cotações -----
  async function cotacao(q) {
    const m = q.match(/cotac\w*\s+(?:(?:mais\s+)?recente\s+|atual\s+|ultima\s+)?(?:de\s+|do\s+|da\s+|dos\s+|das\s+)?(.+)$/);
    const termo = (m ? m[1] : "").replace(/\b(hoje|agora|atual|mais recente|por favor)\b/g, "").replace(/\s+/g, " ").trim();
    if (!termo) return "De qual insumo você quer a cotação? Por exemplo: última cotação de diesel.";
    const todasCot = await todas("cotacoes");
    let achadas = todasCot.filter((c) => norm(c.insumo || "").includes(termo));
    if (!achadas.length) {
      const palavras = termo.split(" ").filter((x) => x.length >= 4);
      achadas = todasCot.filter((c) => palavras.some((pl) => norm(c.insumo || "").includes(pl)));
    }
    if (!achadas.length) return `Não encontrei cotações de ${termo}.`;

    // pega o insumo cotado mais recentemente e, dele, as cotações da data mais recente
    achadas.sort((a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : b.id - a.id));
    const insumo = achadas[0].insumo;
    const doInsumo = achadas.filter((c) => c.insumo === insumo);
    const dataRec = doInsumo[0].data;
    const recentes = doInsumo.filter((c) => c.data === dataRec);
    const total = (x) => (Number(x.valor_unitario) || 0) + (Number(x.frete_unitario) || 0);
    const barata = recentes.reduce((a, b) => (total(b) < total(a) ? b : a));
    const un = barata.unidade_medida || "unidade";
    const comFrete = Number(barata.frete_unitario) > 0;

    let r = `As cotações mais recentes de ${insumo} são de ${fmtData(dataRec)}, ${plural(recentes.length, "cotação", "cotações")}. `;
    r += `O menor preço${comFrete ? " com frete" : ""} é ${fmtR(total(barata))} por ${un}, do fornecedor ${barata.fornecedor}, para ${barata.localidade_entrega || "local não informado"}.`;
    const outros = [...new Set(achadas.map((c) => c.insumo))].filter((i) => i !== insumo);
    if (outros.length) r += ` Também há cotações de ${outros.join(" e ")}. Diga qual você quer para eu detalhar.`;
    return r;
  }

  // ----- Sienge: usa os mesmos dados (e as mesmas regras) que o painel já mostra na tela -----
  const linhas = () => (typeof state !== "undefined" && state && Array.isArray(state.rows) ? state.rows : []);
  const SEM_RELATORIO = "O relatório do Sienge ainda não foi carregado neste painel. Aguarde o carregamento ou peça a um administrador para importar o relatório.";
  const hoje0 = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
  const diasAte = (dt) => { const d = new Date(dt); d.setHours(0, 0, 0, 0); return Math.round((d - hoje0()) / 86400000); };
  const fmtDia = (dt) => (dt ? fmtData(iso(dt)) : "sem data");
  const limpar = (s) => String(s || "").replace(/^\d+\s*-\s*/, "").replace(/\s+/g, " ").trim();
  const juntar = (a) => (a.length <= 1 ? a[0] || "" : a.slice(0, -1).join(", ") + " e " + a[a.length - 1]);
  const UNIDADES = { l: "litros", t: "toneladas", un: "unidades", m3: "metros cúbicos", m: "metros", kg: "quilos", pc: "peças", vb: "verba" };
  const fmtQtd = (n, un) => fmtN(n) + " " + (UNIDADES[String(un || "").toLowerCase()] || un || "");

  function contaPrazo(arr, get) {
    const c = { atrasado: 0, hoje: 0, dentro: 0, "sem-data": 0 };
    arr.forEach((x) => { const k = get(x); if (k in c) c[k]++; });
    return c;
  }
  function textoPrazo(c) {
    const p = [];
    if (c.atrasado) p.push(`${c.atrasado} fora do prazo`);
    if (c.hoje) p.push(`${c.hoje} para hoje`);
    if (c.dentro) p.push(`${c.dentro} dentro do prazo`);
    if (c["sem-data"]) p.push(`${c["sem-data"]} sem data definida`);
    return juntar(p);
  }
  const pctNoPrazo = (c) => { const com = c.atrasado + c.hoje + c.dentro; return com ? Math.round((100 * (c.hoje + c.dentro)) / com) : null; };
  function topN(arr, chave, n = 5) {
    const m = new Map();
    arr.forEach((r) => { const k = chave(r); m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
  }
  const descPrazoItem = (st, dt) =>
    st === "atrasado" ? `atrasado há ${plural(-diasAte(dt), "dia", "dias")}` :
    st === "hoje" ? "previsto para hoje" :
    st === "dentro" ? `previsto para ${fmtDia(dt)}` : "sem data definida";
  const semComprador = (r) => r.compradorDistribuidoLabel === "Nenhum" || r.compradorDistribuidoLabel === "(não atribuído)";
  const nomeComprador = (r) => (semComprador(r) ? "aguardando distribuição" : r.compradorDistribuidoLabel);

  // Reconhece um nome de pessoa citado na pergunta (por qualquer parte do nome).
  const STOP = new Set(["nao", "atribuido", "aguardando", "distribuicao", "nenhum", "de", "da", "do", "dos", "das", "com", "sem", "junior", "jr", "filho", "neto", "ltda", "epp", "eireli", "sa"]);
  function acharPessoa(q, rows, campo) {
    const palavras = new Set(q.split(" "));
    const nomes = [...new Set(rows.map((r) => r[campo]).filter((x) => x && x !== "Nenhum"))];
    let melhor = [], melhorS = 0;
    for (const nome of nomes) {
      const toks = norm(String(nome).split(" - ")[0]).split(" ").filter((t) => t.length >= 3 && !STOP.has(t));
      const s = toks.filter((t) => palavras.has(t)).length;
      if (s > melhorS) { melhor = [nome]; melhorS = s; }
      else if (s === melhorS && s > 0) melhor.push(nome);
    }
    return melhor;
  }

  const FLAG_ATRASO = /atrasad|fora do prazo|vencid|em atraso/;
  const FLAG_SEMDATA = /sem data|sem previsao/;

  // Aplica obra (por código), pessoa e fornecedor citados na pergunta.
  function filtrar(q, rows, { campoPessoa, comSolicitante }) {
    const desc = [];
    let lista = rows;
    const universo = linhas();
    let quem = acharPessoa(q, universo, campoPessoa), campo = campoPessoa;
    if (!quem.length && comSolicitante) { quem = acharPessoa(q, universo, "solicitante"); campo = "solicitante"; }
    const m = q.match(/(?:obra|centro de custo|\bcc)\s*(?:n[o°º.]?\s*)?(\d{1,4})\b/);
    if (m) {
      lista = lista.filter((r) => String(r.obraLabel).split(/[\s-]+/)[0] === m[1]);
      desc.push(`da obra ${m[1]}`);
    }
    if (quem.length) {
      lista = lista.filter((r) => quem.includes(r[campo]));
      desc.push(campo === "solicitante" ? `pedidas por ${juntar(quem.map(limpar))}` : `de ${juntar(quem.map((x) => String(x).split(" - ")[0]))}`);
    }
    const f = q.match(/fornecedor\s+(?:de\s+|do\s+|da\s+)?(.+)$/);
    if (f) {
      const termo = f[1].replace(/\b(pendentes?|atrasad\w*|fora do prazo|hoje|previst\w*)\b.*$/, "").trim();
      if (termo.length >= 3) {
        lista = lista.filter((r) => norm(r.fornecedor || "").includes(termo));
        desc.push(`do fornecedor ${termo}`);
      }
    }
    return { lista, desc: desc.length ? " " + desc.join(" ") : "" };
  }

  function detalheSolicitacao(rows, num) {
    const itens = rows.filter((r) => String(r.numSolicitacao) === num);
    if (!itens.length) return `Não encontrei a solicitação ${num} no relatório carregado.`;
    const s = itens[0];
    const pend = itens.filter((r) => r.solicPendente);
    const comPedido = itens.filter((r) => r.temPedido);
    let r = `A solicitação ${num} é da obra ${s.obraLabel}, feita por ${s.solicitante || "solicitante não informado"} em ${fmtDia(s.dSolicitacao)}, com ${plural(itens.length, "item", "itens")}. Situação: ${s.situacaoSolicitacao || "não informada"}. Comprador: ${nomeComprador(s)}.`;
    if (pend.length) {
      const c = contaPrazo(pend, (x) => x.solicPrazoStatus);
      const datas = pend.map((x) => x.dChegada).filter(Boolean).sort((a, b) => a - b);
      r += ` Ainda sem pedido: ${plural(pend.length, "item", "itens")} (${textoPrazo(c)}), chegada na obra prevista para ${fmtDia(datas[0])}.`;
    }
    if (comPedido.length) r += ` ${plural(comPedido.length, "item já virou", "itens já viraram")} pedido: ${juntar([...new Set(comPedido.map((x) => x.numPedido))])}.`;
    return r;
  }

  function detalhePedido(rows, num) {
    const n = num.toLowerCase();
    const itens = rows.filter((r) => String(r.numPedido).toLowerCase() === n);
    if (!itens.length) return `Não encontrei o pedido ${num} no relatório do Sienge carregado.`;
    const p = itens[0];
    let r = `O pedido ${p.numPedido} é do fornecedor ${limpar(p.fornecedor) || "não informado"}, para a obra ${p.obraLabel}, comprador ${p.compradorLabel}, com ${plural(itens.length, "item", "itens")}. Situação: ${p.situacaoPedido || "não informada"}.`;
    const pend = itens.filter((x) => x.pedidoPendente);
    if (!pend.length) return r + " Não há entrega pendente.";
    const urgente = pend.filter((x) => x.dPrevisao).sort((a, b) => a.dPrevisao - b.dPrevisao)[0];
    r += ` Faltam entregar ${plural(pend.length, "item", "itens")}: ${textoPrazo(contaPrazo(pend, (x) => x.pedidoPrazoStatus))}.`;
    if (urgente) r += ` O mais urgente é ${limpar(urgente.descricaoInsumo)}, ${descPrazoItem(urgente.pedidoPrazoStatus, urgente.dPrevisao)}.`;
    const saldos = new Map();
    pend.forEach((x) => { const k = limpar(x.descricaoInsumo) + "|" + (x.unidadeMovimento || ""); saldos.set(k, (saldos.get(k) || 0) + (Number(x.saldoNum) || 0)); });
    r += " Saldo a entregar: " + [...saldos.entries()].slice(0, 3).map(([k, v]) => { const [nome, un] = k.split("|"); return `${nome}, ${fmtQtd(v, un)}`; }).join("; ") + ".";
    return r;
  }

  function solicitacoes(q) {
    const rows = linhas();
    if (!rows.length) return SEM_RELATORIO;
    const num = (q.match(/solicitacao\s*(?:numero\s*|n[o°º.]?\s*)?(\d{3,})/) || [])[1];
    if (num) return detalheSolicitacao(rows, num);

    const f = filtrar(q, rows.filter((r) => r.solicPendente), { campoPessoa: "compradorDistribuidoLabel", comSolicitante: true });
    let lista = f.lista, desc = f.desc;
    const so = { atraso: FLAG_ATRASO.test(q), semData: FLAG_SEMDATA.test(q) };
    if (/aguardando distribuicao|sem comprador|nao distribuid|nao atribuid|sem distribuicao/.test(q)) { lista = lista.filter(semComprador); desc += " aguardando distribuição"; }
    if (so.atraso) { lista = lista.filter((r) => r.solicPrazoStatus === "atrasado"); desc += " fora do prazo"; }
    else if (so.semData) { lista = lista.filter((r) => r.solicPrazoStatus === "sem-data"); desc += " sem data de chegada definida"; }
    if (!lista.length) return `Não encontrei solicitações pendentes${desc}.`;

    const c = contaPrazo(lista, (r) => r.solicPrazoStatus);
    let r = `Há ${plural(lista.length, "solicitação pendente", "solicitações pendentes")}${desc}`;
    r += so.atraso || so.semData ? "." : `: ${textoPrazo(c)}.`;
    if (!so.atraso && !so.semData) { const pc = pctNoPrazo(c); if (pc !== null) r += ` Entre as que têm data de chegada, ${pc}% estão no prazo.`; }
    if (/por comprador|quem (tem|possui)|mais solicitac|ranking|distribuic/.test(q)) {
      r += " Por comprador: " + topN(lista, nomeComprador).map(([k, n]) => `${k}, ${n}`).join("; ") + ".";
    } else if (/por obra|por centro de custo|qual obra|quais obras/.test(q)) {
      r += " Por obra: " + topN(lista, (x) => x.obraLabel).map(([k, n]) => `${k}, ${n}`).join("; ") + ".";
    }
    return R(r, kpisPrazo(lista.length, c, "pendentes"));
  }

  function pedidos(q) {
    const rows = linhas();
    if (!rows.length) return SEM_RELATORIO;
    const num = (q.match(PEDIDO_RE) || [])[1];
    if (num) return detalhePedido(rows, num);

    const f = filtrar(q, rows.filter((r) => r.pedidoPendente), { campoPessoa: "compradorLabel", comSolicitante: false });
    let lista = f.lista, desc = f.desc;
    const atraso = FLAG_ATRASO.test(q), semData = FLAG_SEMDATA.test(q);
    const per = /previst|chega|entrega|vence/.test(q) ? periodo(q) : null;
    let assunto = ["pedido com entrega pendente", "pedidos com entrega pendente"];
    if (atraso) { lista = lista.filter((r) => r.pedidoPrazoStatus === "atrasado"); desc += " fora do prazo"; }
    else if (semData) { lista = lista.filter((r) => r.pedidoPrazoStatus === "sem-data"); desc += " sem previsão de entrega"; }
    else if (per) {
      lista = lista.filter((r) => r.dPrevisao && noPeriodo(iso(r.dPrevisao), per));
      assunto = ["pedido com entrega prevista", "pedidos com entrega prevista"]; desc += ` ${per.rotulo}`;
    }
    if (!lista.length) return `Não encontrei ${assunto[1]}${desc}.`;

    if (/proxim/.test(q) && !atraso && !semData && !per) {
      const prox = lista.filter((x) => x.dPrevisao && diasAte(x.dPrevisao) >= 0).sort((a, b) => a.dPrevisao - b.dPrevisao).slice(0, 3);
      if (prox.length) return "As próximas entregas previstas são: " + prox.map((x) => `pedido ${x.numPedido}, ${limpar(x.descricaoInsumo)}, ${limpar(x.fornecedor)}, ${descPrazoItem(x.pedidoPrazoStatus, x.dPrevisao)}, obra ${x.obraLabel}`).join("; ") + ".";
    }

    const c = contaPrazo(lista, (r) => r.pedidoPrazoStatus);
    let r = `Há ${plural(lista.length, assunto[0], assunto[1])}${desc}`;
    r += atraso || semData || per ? "." : `: ${textoPrazo(c)}.`;
    if (!atraso && !semData && !per) { const pc = pctNoPrazo(c); if (pc !== null) r += ` Entre os que têm previsão, ${pc}% estão no prazo.`; }
    if (atraso) {
      const piores = lista.filter((x) => x.dPrevisao).sort((a, b) => a.dPrevisao - b.dPrevisao).slice(0, 3);
      if (piores.length) r += " Os mais atrasados: " + piores.map((x) => `pedido ${x.numPedido}, ${limpar(x.descricaoInsumo)}, ${descPrazoItem(x.pedidoPrazoStatus, x.dPrevisao)}`).join("; ") + ".";
    }
    if (/por fornecedor|qual fornecedor|quais fornecedores/.test(q)) {
      r += " Por fornecedor: " + topN(lista, (x) => limpar(x.fornecedor) || "sem fornecedor").map(([k, n]) => `${k}, ${n}`).join("; ") + ".";
    } else if (/por comprador|qual comprador|quem (tem|possui)/.test(q)) {
      r += " Por comprador: " + topN(lista, (x) => x.compradorLabel).map(([k, n]) => `${k}, ${n}`).join("; ") + ".";
    } else if (/por obra|por centro de custo|qual obra|quais obras/.test(q)) {
      r += " Por obra: " + topN(lista, (x) => x.obraLabel).map(([k, n]) => `${k}, ${n}`).join("; ") + ".";
    }
    return R(r, kpisPrazo(lista.length, c, "pendentes"));
  }

  // ----- Insumos críticos (mesma base da aba "Entrega Insumos Críticos") -----
  function materialDaPergunta(q, itens) {
    for (const m of [...new Set(itens.map((i) => i.material))]) if (q.includes(norm(m))) return m;
    if (/combust|diesel|gasolina|etanol/.test(q)) return "COMBUSTÍVEIS";
    if (/betumin|asfalt|emulsa|rr1c|rr2c|\beai\b|\bdop\b/.test(q)) return "BETUMINOSO";
    if (/aglomerante|cimento/.test(q)) return "AGLOMERANTES";
    return null;
  }
  const descItem = (i) => `${limpar(i.insumo)}, ${i.pedido !== "—" ? "pedido " + i.pedido : "solicitação " + i.solicitacao}, obra ${i.obra}`;

  function criticos(q) {
    if (!linhas().length || typeof getCriticalItems !== "function") return SEM_RELATORIO;
    let itens = getCriticalItems();
    const mat = materialDaPergunta(q, itens);
    let desc = mat ? (mat === "COMBUSTÍVEIS" ? "de combustíveis" : `de ${mat.toLowerCase()}`) : "de insumos críticos";
    if (mat) itens = itens.filter((i) => i.material === mat);
    const m = q.match(/(?:obra|centro de custo|\bcc)\s*(?:n[o°º.]?\s*)?(\d{1,4})\b/);
    if (m) { itens = itens.filter((i) => String(i.obra).split(/[\s-]+/)[0] === m[1]); desc += ` na obra ${m[1]}`; }
    if (/solicitac/.test(q) && !/pedido/.test(q)) { itens = itens.filter((i) => i.origem === "solicitacao"); desc += " (solicitações sem pedido)"; }
    else if (/pedido/.test(q) && !/solicitac/.test(q)) { itens = itens.filter((i) => i.origem === "pedido"); desc += " (pedidos de compra)"; }
    const atraso = FLAG_ATRASO.test(q), semData = FLAG_SEMDATA.test(q);
    if (atraso) { itens = itens.filter((i) => i.status === "atrasado"); desc += " fora do prazo"; }
    else if (semData) { itens = itens.filter((i) => i.status === "sem-data"); desc += " sem data definida"; }
    if (!itens.length) return `Não há entregas ${desc} no momento.`;

    const ped = itens.filter((i) => i.origem === "pedido").length;
    const c = contaPrazo(itens, (i) => i.status);
    let r = `Há ${plural(itens.length, "item", "itens")} ${desc} em acompanhamento: ${plural(ped, "pedido de compra com entrega pendente", "pedidos de compra com entrega pendente")} e ${plural(itens.length - ped, "solicitação ainda sem pedido", "solicitações ainda sem pedido")}.`;
    if (!atraso && !semData) r += ` Situação: ${textoPrazo(c)}.`;

    if (!mat) {
      r += " Por material: " + topN(itens, (i) => i.material, 6).map(([k, n]) => `${k.toLowerCase()}, ${n} (${itens.filter((i) => i.material === k && i.status === "atrasado").length} fora do prazo)`).join("; ") + ".";
    } else {
      const soma = new Map();
      itens.forEach((i) => { const k = limpar(i.insumo) + "|" + i.unidade; soma.set(k, (soma.get(k) || 0) + (Number(i.qtd) || 0)); });
      const tops = [...soma.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      if (tops.length) r += " Quantidade pendente: " + tops.map(([k, q2]) => { const [nome, un] = k.split("|"); return `${nome}, ${fmtQtd(q2, un)}`; }).join("; ") + ".";
    }
    const comData = itens.filter((i) => i.data);
    if (atraso) {
      const piores = comData.sort((a, b) => a.data - b.data).slice(0, 3);
      if (piores.length) r += " Os mais atrasados: " + piores.map((i) => `${descItem(i)}, ${descPrazoItem(i.status, i.data)}`).join("; ") + ".";
    } else {
      const futuros = comData.filter((i) => i.status === "hoje" || i.status === "dentro").sort((a, b) => a.data - b.data);
      if (futuros.length) r += ` A próxima entrega prevista é ${descItem(futuros[0])}, ${descPrazoItem(futuros[0].status, futuros[0].data)}.`;
      const vencidos = comData.filter((i) => i.status === "atrasado").sort((a, b) => a.data - b.data);
      if (vencidos.length) r += ` O mais atrasado é ${descItem(vencidos[0])}, ${descPrazoItem(vencidos[0].status, vencidos[0].data)}.`;
    }
    return R(r, kpisPrazo(itens.length, c, "em acompanhamento"));
  }

  // ----- Visões gerais -----
  function foraDoPrazoGeral() {
    const rows = linhas();
    if (!rows.length) return SEM_RELATORIO;
    const sol = rows.filter((r) => r.solicPendente && r.solicPrazoStatus === "atrasado").length;
    const ped = rows.filter((r) => r.pedidoPendente && r.pedidoPrazoStatus === "atrasado").length;
    const crit = typeof getCriticalItems === "function" ? getCriticalItems().filter((i) => i.status === "atrasado").length : 0;
    return R(`Estão fora do prazo ${plural(sol, "solicitação pendente", "solicitações pendentes")} e ${plural(ped, "pedido com entrega pendente", "pedidos com entrega pendente")}. Entre os insumos críticos, ${plural(crit, "item está", "itens estão")} fora do prazo.`,
      [{ v: sol, l: "solicitações", tom: "ruim" }, { v: ped, l: "pedidos", tom: "ruim" }, { v: crit, l: "insumos críticos", tom: "ruim" }]);
  }

  // ----- Pedidos sem Nota Fiscal (aba "Pedidos sem Nota Fiscal") -----
  function semNotaFiscal(q) {
    if (!linhas().length || typeof getPedidoGroupsSemNF !== "function") return SEM_RELATORIO;
    const mDias = q.match(/(\d+)\s*dias?/);
    const minDias = mDias ? Number(mDias[1]) : 60;
    const base = getPedidoGroupsSemNF().filter((g) => !g.temNota && g.dias !== null && g.dias >= minDias);
    if (!base.length) return `Não encontrei pedidos sem nota fiscal há mais de ${minDias} dias.`;

    const f = filtrar(q, base, { campoPessoa: "compradorLabel", comSolicitante: false });
    let lista = f.lista, desc = f.desc;
    if (!lista.length) return `Não encontrei pedidos sem nota fiscal há mais de ${minDias} dias${desc}.`;
    lista = lista.slice().sort((a, b) => b.dias - a.dias);

    let r = `Há ${plural(lista.length, "pedido de compra", "pedidos de compra")} sem nenhuma nota fiscal lançada há mais de ${minDias} dias${desc}, contando a partir da data do pedido.`;
    const piores = lista.slice(0, 3);
    r += " Os mais antigos: " + piores.map((g) => `pedido ${g.key}, ${limpar(g.fornecedor) || "fornecedor não informado"}, ${plural(g.dias, "dia", "dias")} sem NF, obra ${g.obraLabel}`).join("; ") + ".";
    if (/por obra|por centro de custo|qual obra|quais obras/.test(q)) {
      r += " Por obra: " + topN(lista, (g) => g.obraLabel).map(([k, n2]) => `${k}, ${n2}`).join("; ") + ".";
    } else if (/por fornecedor|qual fornecedor|quais fornecedores/.test(q)) {
      r += " Por fornecedor: " + topN(lista, (g) => limpar(g.fornecedor) || "sem fornecedor").map(([k, n2]) => `${k}, ${n2}`).join("; ") + ".";
    } else if (/por comprador|qual comprador|quem (tem|possui)/.test(q)) {
      r += " Por comprador: " + topN(lista, (g) => g.compradorLabel).map(([k, n2]) => `${k}, ${n2}`).join("; ") + ".";
    }
    const semEntrega = lista.filter((g) => g.statusEntregaPed !== "entregue").length;
    if (semEntrega && semEntrega < lista.length) r += ` ${plural(semEntrega, "deles ainda não foi entregue", "deles ainda não foram entregues")}.`;
    return R(r, [
      { v: lista.length, l: `sem NF (+${minDias}d)`, tom: "ruim" },
      { v: Math.max(...lista.map((g) => g.dias)), l: "dias no pior caso", tom: "ruim" },
    ]);
  }

  function resumoSienge() {
    const rows = linhas();
    if (!rows.length) return SEM_RELATORIO;
    const sol = rows.filter((r) => r.solicPendente), ped = rows.filter((r) => r.pedidoPendente);
    const cs = contaPrazo(sol, (r) => r.solicPrazoStatus), cp = contaPrazo(ped, (r) => r.pedidoPrazoStatus);
    const ps = pctNoPrazo(cs), pp = pctNoPrazo(cp);
    let r = `Resumo do painel: ${plural(sol.length, "solicitação pendente", "solicitações pendentes")}, ${cs.atrasado} fora do prazo${ps !== null ? `, ${ps}% no prazo` : ""}. `;
    r += `${plural(ped.length, "pedido com entrega pendente", "pedidos com entrega pendente")}, ${cp.atrasado} fora do prazo${pp !== null ? `, ${pp}% no prazo` : ""}.`;
    if (typeof getCriticalItems === "function") {
      const ci = getCriticalItems();
      r += ` Insumos críticos em acompanhamento: ${ci.length}, com ${ci.filter((i) => i.status === "atrasado").length} fora do prazo.`;
    }
    const kpisExtra = [
      { v: sol.length, l: "solicitações pendentes", tom: "total" }, { v: cs.atrasado, l: "solicitações fora do prazo", tom: "ruim" },
      { v: ped.length, l: "pedidos pendentes", tom: "total" }, { v: cp.atrasado, l: "pedidos fora do prazo", tom: "ruim" },
    ];
    if (typeof getPedidoGroupsSemNF === "function") {
      const semNf = getPedidoGroupsSemNF().filter((g) => !g.temNota && g.dias !== null && g.dias >= 60).length;
      if (semNf) {
        r += ` Também há ${plural(semNf, "pedido sem nota fiscal", "pedidos sem nota fiscal")} há mais de 60 dias — pergunte "pedidos sem nota fiscal" para ver quais são.`;
        kpisExtra.push({ v: semNf, l: "sem NF (+60d)", tom: "ruim" });
      }
    }
    return R(r, kpisExtra);
  }

  // ----- Assuntos liberados por perfil -----
  // A regra é a mesma das abas do painel e do chat (window.temaLiberado, definida
  // no <head>); o servidor repete a checagem na Edge Function e nas políticas do
  // banco, então esconder aqui é só para a resposta sair certa e na hora.
  const temaOk = (t) => !t || (typeof window.temaLiberado === "function" ? window.temaLiberado(t) : true);
  const nomeTema = (t) => (window.TEMAS_PAINEL && window.TEMAS_PAINEL[t]) || t;
  const negado = (t) => ({ texto: `O assunto ${nomeTema(t)} não está liberado para o seu perfil. Se precisar desse acesso, fale com um administrador do painel.` });
  // Palavras que identificam os assuntos fechados, mesmo quando a pergunta iria para a IA.
  const PISTAS_TEMA = [
    ["creditos", /\bcreditos?\b/],
    ["cap", /\bcap\b/],
    ["contratos", /\bcontratos?\b|\baditiv|\bmedic(ao|oes)\b/],
  ];
  const temaBloqueado = (q) => { for (const [t, re] of PISTAS_TEMA) if (re.test(q) && !temaOk(t)) return t; return null; };

  // ----- Conformidade do fluxo (mesma base e mesmas regras da aba "Conformidade do Fluxo") -----
  function fluxo(q) {
    if (!linhas().length || typeof fluxoProcessos !== "function") return SEM_RELATORIO;
    let procs = fluxoProcessos().procs.map((p) => Object.assign({}, p, { cls: fluxoClassificar(p, "emissao") })).filter((p) => p.cls !== "incompleto");
    const desc = [];
    const per = periodo(q);
    if (per) { procs = procs.filter((p) => noPeriodo(iso(p.dn), per)); desc.push(`com nota fiscal emitida ${per.rotulo}`); }
    const m = q.match(/(?:obra|centro de custo|\bcc)\s*(?:n[o°º.]?\s*)?(\d{1,4})\b/);
    if (m) { procs = procs.filter((p) => String(p.obra).split(/[\s-]+/)[0] === m[1]); desc.push(`da obra ${m[1]}`); }
    const quem = acharPessoa(q, procs, "comprador");
    if (quem.length) { procs = procs.filter((p) => quem.includes(p.comprador)); desc.push(`do comprador ${juntar(quem.map((x) => String(x).split(" - ")[0]))}`); }
    const d = desc.length ? " " + desc.join(" ") : "";
    if (!procs.length) return `Não encontrei processos com solicitação, pedido e nota fiscal${d}.`;

    const r = fluxoResumo(procs);
    const pc = (v) => (v == null ? "0" : Math.round(v)) + "%";
    const kp = [
      { v: r.n, l: "processos", tom: "total" },
      { v: Math.round(r.pctNormal || 0), l: "% em fluxo normal", tom: "bom" },
      { v: r.desvio, l: "com desvio", tom: "ruim" },
    ];

    if (/tempo|demora|quantos dias|prazo medio|media de dias/.test(q)) {
      const t = fluxoTempos(procs), dia = (s) => (s.n ? `${s.media.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} ${s.media === 1 ? "dia" : "dias"}` : "sem dados");
      let txt = `Tempos médios${d}: a solicitação leva ${dia(t.aprovSC)} para ser aprovada; o pedido é lançado ${dia(t.lancPed)} depois da aprovação da solicitação; a aprovação do pedido leva ${dia(t.aprovPed)}; e a entrega na obra acontece ${dia(t.nfEntrega)} depois da emissão da nota fiscal.`;
      if (t.pedNF.fora) txt += ` Em ${plural(t.pedNF.fora, "nota", "notas")} a emissão veio antes da aprovação do pedido.`;
      return R(txt, [
        { v: Math.round(t.aprovSC.media || 0), l: "dias p/ aprovar a SC", tom: "neutro" },
        { v: Math.round(t.lancPed.media || 0), l: "dias p/ lançar o pedido", tom: "neutro" },
        { v: Math.round(t.aprovPed.media || 0), l: "dias p/ aprovar o pedido", tom: "neutro" },
        { v: Math.round(t.nfEntrega.media || 0), l: "dias da NF à entrega", tom: "neutro" },
      ]);
    }

    const ranking = (campo, rotulo) => {
      const todos = fluxoAgrupar(procs, campo);
      const minimo = todos.some((g) => g.n >= 20) ? 20 : 1;
      const top = todos.filter((g) => g.n >= minimo).sort((a, b) => b.pct - a.pct || b.n - a.n).slice(0, 5);
      return `${rotulo} com maior índice de desvio${d}${minimo > 1 ? `, entre os que têm pelo menos ${minimo} processos` : ""}: ` +
        top.map((g) => `${String(g.nome).split(" - ").slice(0, campo === "obra" ? 2 : 1).join(" - ")}, ${pc(g.pct)}, ${g.desvio} de ${g.n}`).join("; ") + ".";
    };
    if (/comprador|quem|ranking/.test(q) && !quem.length) return R(ranking("comprador", "Compradores"), kp);
    if (/por obra|por centro de custo|qual obra|quais obras|obras com/.test(q) && !m) return R(ranking("obra", "Obras"), kp);
    if (/por mes|mensal|mes a mes|cada mes/.test(q)) {
      const meses = fluxoAgrupar(procs, "mes").sort((a, b) => a.chave.localeCompare(b.chave)).slice(-6);
      return R(`Índice de desvio por mês de emissão da nota${d}: ` + meses.map((g) => `${g.nome}, ${pc(g.pct)} de ${g.n}`).join("; ") + ".", kp);
    }

    let txt = `${r.n === 1 ? "O único processo" : `Dos ${fmtInt(r.n)} processos`} com solicitação, pedido e nota fiscal${d}, ${pc(r.pctNormal)} seguiram o fluxo normal e ${pc(r.pct)} tiveram desvio`;
    const partes = [];
    if (r.nfAntesSolic) partes.push(`${fmtInt(r.nfAntesSolic)} com nota fiscal antes da solicitação`);
    if (r.nfAntesPedido) partes.push(`${fmtInt(r.nfAntesPedido)} com nota fiscal antes do pedido`);
    if (r.pedidoAntesSolic) partes.push(`${fmtInt(r.pedidoAntesSolic)} com pedido antes da solicitação`);
    txt += partes.length ? `: ${juntar(partes)}.` : ".";
    if (r.aprovAposNF) txt += ` Além disso, em ${fmtInt(r.aprovAposNF)} processos de fluxo normal o pedido só foi aprovado depois da emissão da nota.`;
    return R(txt, kp);
  }

  // ----- Contratos (mesmos dados e a mesma análise do menu "Contratos") -----
  async function contratos(q) {
    if (!window.CTR || typeof window.CTR.dados !== "function") return "Os contratos não estão disponíveis neste painel.";
    let d = window.CTR.dados();
    if (d.estado === "idle" || d.estado === "nologin") { try { await window.CTR.reload(); } catch (_) { /* segue com o estado que ficou */ } d = window.CTR.dados(); }
    if (d.estado === "loading") { await espera(1500); d = window.CTR.dados(); }
    if (d.estado === "empty") return "Ainda não há nenhuma posição de contratos importada no painel.";
    if (d.estado !== "ready") return "Não consegui carregar os contratos agora. Abra o menu Contratos e tente de novo em instantes.";

    const brData = (s) => fmtData(String(s || "").slice(0, 10));
    const ativos = d.lista.filter((c) => c.ativo);
    const necTxt = { prazo: "pede aditivo de prazo", quant: "pede aditivo de quantidade", ambos: "pede aditivo de prazo e de quantidade", encerrar: "precisa ser encerrado ou aditado", ok: "sem necessidade de aditivo", off: "inativo" };
    const descC = (c) => `contrato ${c.contrato}, ${limpar(c.fornecedor) || "fornecedor não informado"}, obra ${c.obra}`;

    // contrato citado pelo número
    const mNum = q.match(/contrato\s*(?:numero\s*|n[o°º.]?\s*)?([a-z]{0,6}\s?[\/-]?\s?\d[\w./-]*)/);
    if (mNum) {
      const alvo = mNum[1].replace(/\s+/g, "");
      const achados = d.lista.filter((c) => norm(String(c.contrato)).replace(/\s+/g, "") === alvo);
      const lista = achados.length ? achados : d.lista.filter((c) => norm(String(c.contrato)).replace(/\s+/g, "").includes(alvo));
      if (!lista.length) return `Não encontrei o contrato ${mNum[1]} na posição de ${brData(d.dataRef)}.`;
      if (lista.length > 3) return `Encontrei ${lista.length} contratos com ${mNum[1]} no número. Diga o número completo, por exemplo: contrato ${lista[0].contrato}.`;
      return lista.map((c) => {
        let t = `O contrato ${c.contrato} é com ${limpar(c.fornecedor) || "fornecedor não informado"}, obra ${c.obra}, vigência de ${brData(c.dtInicio)} a ${brData(c.dtTermino)}. Valor de ${fmtR(c.total)}, ${Math.round((c.pMed || 0) * 100)}% medido e saldo de ${fmtR(c.saldo)}. Situação: ${c.situacao || "não informada"}.`;
        if (c.ativo && c.diasRest != null) t += c.diasRest < 0 ? ` Está vencido há ${plural(-c.diasRest, "dia", "dias")}.` : ` Faltam ${plural(c.diasRest, "dia", "dias")} para o término.`;
        if (c.ativo) t += ` Análise: ${necTxt[c.nec] || c.nec}.`;
        return t;
      }).join(" ");
    }

    // obra citada pelo código
    let base = ativos, desc = "";
    const mObra = q.match(/(?:obra|centro de custo|\bcc)\s*(?:n[o°º.]?\s*)?(\d{1,4})\b/);
    if (mObra) { base = base.filter((c) => String(c.obraCod) === mObra[1] || (c.obras || []).some((o) => String(o).split(/[\s-]+/)[0] === mObra[1])); desc = ` da obra ${mObra[1]}`; }
    if (!base.length) return `Não encontrei contratos ativos${desc}.`;
    const soma2 = (a, k) => a.reduce((s, c) => s + (Number(c[k]) || 0), 0);
    const prazo = base.filter((c) => c.nec === "prazo" || c.nec === "ambos"), quant = base.filter((c) => c.nec === "quant" || c.nec === "ambos");
    const crit = base.filter((c) => c.sev === "crit"), encerrar = base.filter((c) => c.nec === "encerrar");

    if (/medic/.test(q)) {
      const atr = base.filter((c) => c.ag && c.ag.status === "atraso"), sem = base.filter((c) => c.ag && c.ag.status === "semana"), mes = base.filter((c) => c.ag && c.ag.status === "mes");
      let t = `Na agenda de medições${desc}: ${plural(atr.length, "contrato com medição em atraso", "contratos com medição em atraso")}, ${plural(sem.length, "para emitir em até 7 dias", "para emitir em até 7 dias")} e ${plural(mes.length, "nos próximos 30 dias", "nos próximos 30 dias")}.`;
      if (atr.length) t += " Em atraso: " + atr.slice(0, 3).map(descC).join("; ") + ".";
      return R(t, [{ v: atr.length, l: "medições em atraso", tom: "ruim" }, { v: sem.length, l: "em até 7 dias", tom: "neutro" }, { v: mes.length, l: "em 30 dias", tom: "neutro" }]);
    }
    if (/venc/.test(q)) {
      const dias = Number((q.match(/(\d+)\s*dias?/) || [])[1]) || 30;
      const vencidos = base.filter((c) => c.diasRest != null && c.diasRest < 0 && c.nec !== "encerrar" && c.pSaldo > 0.02).sort((a, b) => a.diasRest - b.diasRest);
      const vencendo = base.filter((c) => c.diasRest != null && c.diasRest >= 0 && c.diasRest <= dias).sort((a, b) => a.diasRest - b.diasRest);
      let t = `${plural(vencendo.length, "contrato ativo vence", "contratos ativos vencem")} nos próximos ${dias} dias${desc} e ${plural(vencidos.length, "já está vencido com saldo", "já estão vencidos com saldo")}.`;
      if (vencendo.length) t += " Os próximos: " + vencendo.slice(0, 3).map((c) => `${descC(c)}, em ${plural(c.diasRest, "dia", "dias")}`).join("; ") + ".";
      return R(t, [{ v: vencendo.length, l: `vencem em ${dias} dias`, tom: "neutro" }, { v: vencidos.length, l: "vencidos com saldo", tom: "ruim" }]);
    }
    if (/aditiv|critic/.test(q)) {
      let t = `Entre os ${fmtInt(base.length)} contratos ativos${desc}, ${plural(prazo.length, "pede aditivo de prazo", "pedem aditivo de prazo")} e ${plural(quant.length, "pede aditivo de quantidade", "pedem aditivo de quantidade")}.`;
      if (encerrar.length) t += ` ${plural(encerrar.length, "está vencido há muito tempo e precisa ser encerrado ou aditado", "estão vencidos há muito tempo e precisam ser encerrados ou aditados")}.`;
      t += ` ${plural(crit.length, "é crítico", "são críticos")}.`;
      if (crit.length) t += " Críticos: " + crit.slice().sort((a, b) => (a.diasRest ?? 9e9) - (b.diasRest ?? 9e9)).slice(0, 3).map(descC).join("; ") + ".";
      const andamento = {};
      Object.values(d.aditivos || {}).forEach((a) => { if (a && a.status && a.status !== "A analisar") { const st = a.status === "Assinado" ? (a.automatico ? "a validar" : "Aditado") : a.status; andamento[st] = (andamento[st] || 0) + 1; } });
      const partes = Object.entries(andamento).map(([s, n]) => `${n} ${s.toLowerCase()}`);
      if (partes.length) t += ` Aditivos em andamento: ${juntar(partes)}.`;
      return R(t, [{ v: crit.length, l: "críticos", tom: "ruim" }, { v: prazo.length, l: "aditivo de prazo", tom: "neutro" }, { v: quant.length, l: "aditivo de quantidade", tom: "neutro" }]);
    }

    const tot = soma2(base, "total"), med = soma2(base, "medido");
    return R(`Há ${plural(base.length, "contrato ativo", "contratos ativos")}${desc} na posição de ${brData(d.dataRef)}, somando ${fmtR(tot)}, com ${tot ? Math.round((100 * med) / tot) : 0}% medido e saldo a medir de ${fmtR(soma2(base, "saldo"))}. ${plural(crit.length, "contrato é crítico", "contratos são críticos")}, ${plural(prazo.length, "pede aditivo de prazo", "pedem aditivo de prazo")} e ${plural(quant.length, "pede aditivo de quantidade", "pedem aditivo de quantidade")}.`,
      [{ v: base.length, l: "contratos ativos", tom: "total" }, { v: soma2(base, "saldo"), l: "saldo a medir", f: "r", tom: "neutro" }, { v: crit.length, l: "críticos", tom: "ruim" }]);
  }

  function ajuda() {
    const sei = [];
    if (temaOk("suprimentos")) sei.push("solicitações pendentes, por comprador, obra ou número; pedidos com entrega pendente, atrasados ou previstos; pedidos sem nota fiscal há mais de X dias");
    if (temaOk("fluxo")) sei.push("conformidade do fluxo solicitação, pedido e nota fiscal, com desvios por comprador, obra ou mês e os tempos médios de aprovação e lançamento");
    if (temaOk("criticos")) sei.push("insumos críticos, como combustíveis, betuminosos e cimento");
    if (temaOk("cotacoes")) sei.push("cotações, como a última de diesel");
    if (temaOk("contratos")) sei.push("contratos, por número ou obra, com vencimentos, medições e necessidade de aditivo");
    if (temaOk("cap")) sei.push("CAP (entregas, devoluções, saldo e pedidos)");
    if (temaOk("creditos")) sei.push("créditos entre obras");
    return `Sem usar IA, eu respondo sobre: ${sei.join("; ")}. Para números de solicitação e pedido, diga por exemplo: solicitação 33724. Qualquer outra pergunta eu envio para a IA. Só falo dos assuntos liberados para o seu perfil.`;
  }

  const temCap = (q) => /\bcap\b/.test(q);
  const capCtx = (q) => temCap(q) || PEDIDO_RE.test(q);
  const FLUXO_RE = /\bfluxo\b|\bdesvios?\b|conformidade|(nf|nota fiscal|nota) antes|fora do fluxo|tempo (medio )?(de |para |da )?(aprovac|lancamento)/;
  const CONTRATO_RE = /\bcontratos?\b|\baditiv|\bmedic(ao|oes)\b/;
  // "tema" liga cada resposta pronta ao assunto do painel; "agrupa" marca as que já
  // sabem responder "por obra / por comprador / por mês" sem precisar da IA.
  const INTENCOES = [
    { when: (q) => /(o que (voce|vc) (sabe|faz|pode)|\bajuda\b|\bcomandos\b)/.test(q), fn: ajuda },
    { tema: "fluxo", agrupa: true, when: (q) => FLUXO_RE.test(q), fn: fluxo },
    { tema: "suprimentos", when: (q) => /nota(s)? fiscal|\bnf\b/.test(q), fn: semNotaFiscal },
    { tema: "cap", when: (q) => capCtx(q) && /devol|estorn/.test(q), fn: capDevolvido },
    { tema: "cap", when: (q) => capCtx(q) && /saldo|estoque|\bfalta|\bfaltam|restante|restam|a entregar|pendente/.test(q), fn: capSaldo },
    { tema: "cap", when: (q) => capCtx(q) && /entreg|receb|chegou|chegaram/.test(q), fn: capEntregue },
    { tema: "cap", when: (q) => temCap(q) && /pedido|contratad|contrato|fornecedor/.test(q), fn: capPedidos },
    { tema: "contratos", agrupa: true, when: (q) => CONTRATO_RE.test(q) && !temCap(q), fn: contratos },
    { tema: "creditos", when: (q) => /\bcredito/.test(q), fn: creditos },
    { tema: "cotacoes", when: (q) => /cotac|\bpreco/.test(q), fn: cotacao },
    { tema: "criticos", when: (q) => /critico|combust|diesel|gasolina|etanol|betumin|aglomerante|cimento/.test(q), fn: criticos },
    { tema: "suprimentos", when: (q) => /solicita/.test(q), fn: solicitacoes },
    { tema: "suprimentos", when: (q) => /\bpedido|entrega|fornecedor|previst/.test(q), fn: pedidos },
    { tema: "cap", when: (q) => temCap(q), fn: capResumo },
    { tema: "suprimentos", when: (q) => FLAG_ATRASO.test(q), fn: foraDoPrazoGeral },
    { tema: "suprimentos", when: (q) => /resumo|visao geral|panorama|indicadores|\bkpi|como (esta|estamos|anda)/.test(q), fn: resumoSienge },
  ];

  /* ---------- Envio ---------- */
  async function responder(texto) {
    const token = await cfg.getToken();
    if (!token) throw new Error("Faça login no painel para usar o Jarvis.");
    const P = window.PERFIL || {};
    if (P.schemaNovo && !(P.isAdmin || P.jarvisLiberado)) throw new Error("O Jarvis não está liberado para o seu usuário. Peça a liberação a um administrador do painel.");

    const q = norm(texto);
    // 0) assunto fechado para o perfil: recusa aqui mesmo, sem consultar nada
    const fechado = temaBloqueado(q);
    if (fechado) return negado(fechado);

    // 1) regras locais (grátis), exceto quando o pedido precisa da IA (gráfico, análise, internet...)
    const soIA = /grafico|compar|analis|explic|detalh|pesquis|internet|noticia|clima|previsao do tempo|dolar|cambio|por que|porque|tendencia|evolucao/.test(q);
    const precisaIA = soIA || /ranking|resumo (de|do|da|dos|das|por)|por (obra|mes|fornecedor|comprador)/.test(q);
    for (const it of INTENCOES) {
      if (it.agrupa ? soIA : precisaIA) continue;
      if (!it.when(q)) continue;
      if (!temaOk(it.tema)) return negado(it.tema);
      try {
        const r = await it.fn(q);
        if (r) return typeof r === "string" ? { texto: r } : r;
      } catch (_) { break; /* consulta local falhou: deixa a IA tentar, sem cair em outra regra */ }
    }

    // 2) IA (só quando as regras não entendem a pergunta). O servidor confere de novo
    //    a liberação do usuário e só deixa a IA consultar as tabelas do perfil dele.
    const r = await fetch(cfg.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, apikey: cfg.anonKey },
      body: JSON.stringify({ messages: history }),
    });
    const d = await r.json();
    if (!r.ok) {
      if (/credit balance/i.test(d.error || "")) {
        throw new Error("Essa pergunta não está nas respostas prontas e a IA está sem crédito. Diga “o que você sabe fazer” para ver o que respondo sem IA.");
      }
      throw new Error(d.error || "Erro ao falar com o Jarvis.");
    }
    return { texto: d.reply, grafico: d.grafico || null };
  }

  async function enviar(texto) {
    texto = String(texto || "").trim();
    if (!texto || busy) return;
    busy = true;
    addMsg(texto, "user");
    history.push({ role: "user", content: texto });
    legendaVoz = "";
    if (palco) { interagiu = true; limparPalco(); stQ.textContent = texto; }
    setState("thinking");
    try {
      const res = await responder(texto);
      const limpo = String(res.texto).replace(/[*_#`]/g, "");
      history.push({ role: "assistant", content: limpo });
      addMsg(limpo, "bot", res.kpis, res.grafico);
      if (palco) mostrarResposta(limpo, res.kpis, res.grafico);
      setState("idle");
      falar(limpo);
    } catch (e) {
      history.pop();
      const msg = /failed to fetch|networkerror|load failed/i.test(e.message) ? "Não consegui falar com o servidor do Jarvis. Verifique a conexão e tente de novo." : e.message;
      addMsg(msg, "err");
      if (palco) { stAns.textContent = msg; stAns.classList.add("erro"); }
      setState("idle");
    } finally {
      busy = false;
    }
  }

  /* ---------- Voz de entrada ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null, modo = "off"; // off | ptt | wake
  let aguardaComando = 0;       // até quando a próxima frase conta como comando
  // aceita variações comuns de como o navegador entende "Jarvis" em português
  const WAKE = /\b(jarvis|j[aáe]r?\s?[vw][ie][sz]|gervais|djarvis|jarves|jarvi)\b[\s,.:;!?-]*(.*)$/i;
  const status = (t, on) => { statusEl.textContent = t; statusEl.classList.toggle("on", !!on); if (palco && t) legenda(t); };
  const setWake = (b) => { wakeChk.checked = b; stWake.checked = b; };
  const marcarMic = (b) => { micBtn.classList.toggle("on", b); stMic.classList.toggle("on", b); };

  function criarRec() {
    if (!SR) return null;
    const r = new SR();
    r.lang = "pt-BR";
    r.interimResults = true; // legenda ao vivo enquanto a pessoa fala
    r.onstart = () => {
      listening = true;
      if (!busy && !speaking) setState("listening");
      status(Date.now() < aguardaComando ? "Pois não? Pode falar." : modo === "wake" ? "Ouvindo. Diga “Jarvis” e a pergunta." : "Ouvindo…", true);
    };
    r.onend = () => {
      listening = false;
      if (!busy && !speaking) setState("idle");
      if (modo === "wake") { if (!speaking) setTimeout(() => iniciar("wake"), 300); }
      else { marcarMic(false); status(""); }
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      const msg = {
        "not-allowed": "Microfone bloqueado. Clique no cadeado ao lado do endereço e permita o microfone.",
        "service-not-allowed": "O navegador bloqueou o reconhecimento de voz nesta página.",
        "audio-capture": "Nenhum microfone encontrado.",
        "network": "Sem conexão com o serviço de voz do navegador.",
      }[e.error] || ("Erro de voz: " + e.error);
      if (e.error === "not-allowed" || e.error === "service-not-allowed" || e.error === "audio-capture") { modo = "off"; setWake(false); }
      status(msg);
      addMsg(msg, "err");
    };
    r.onresult = (ev) => {
      let parcial = "", final = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const t = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) final += t; else parcial += t;
      }
      parcial = parcial.trim(); final = final.trim();
      if (!final) {
        // legenda ao vivo (no modo "Jarvis", só depois que a palavra de ativação for ouvida)
        if (parcial && palco && (modo !== "wake" || Date.now() < aguardaComando || WAKE.test(parcial))) legenda(`“${parcial}”`);
        return;
      }
      status("Ouvi: " + final, true);
      if (modo === "wake") {
        if (Date.now() < aguardaComando) { aguardaComando = 0; abrir(); enviar(final); return; }
        const m = final.match(WAKE);
        if (!m) return;
        abrir();
        if (m[2].trim().length > 1) enviar(m[2]);
        else { // só disse "Jarvis": a próxima frase vira o comando
          aguardaComando = Date.now() + 10000;
          status("Pois não? Pode falar.", true);
          falar("Pois não?");
        }
      } else {
        modo = "off";
        enviar(final);
      }
    };
    return r;
  }

  function iniciar(m, tentativa = 0) {
    if (!SR) { addMsg("Este navegador não suporta reconhecimento de voz. Use o Chrome ou o Edge.", "err"); status("Sem suporte a voz neste navegador."); return; }
    if (listening) return;
    modo = m;
    rec = rec || criarRec();
    if (m === "ptt") speechSynthesis.cancel();
    try { rec.continuous = m === "wake"; rec.start(); }
    catch (_) { if (m === "wake" && tentativa < 5) setTimeout(() => iniciar("wake", tentativa + 1), 400); }
  }
  function pausarEscuta() { if (listening && rec) { try { rec.stop(); } catch (_) {} } }
  function retomarEscuta() { if (modo === "wake") setTimeout(() => iniciar("wake"), 300); }
  function alternarMic() {
    if (listening) { modo = "off"; rec.stop(); return; }
    marcarMic(true);
    iniciar("ptt");
  }
  function aplicarWake() {
    if (wakeChk.checked) { status("Pedindo acesso ao microfone…", true); iniciar("wake"); }
    else { modo = "off"; aguardaComando = 0; status(""); if (rec && listening) rec.stop(); setState(orb.dataset.state === "listening" ? "idle" : orb.dataset.state); }
  }

  /* ---------- Painel e eventos ---------- */
  function abrir() { if (!palco) panel.classList.add("open"); }
  orb.addEventListener("click", () => {
    panel.classList.toggle("open");
    if (panel.classList.contains("open")) input.focus();
  });
  form.addEventListener("submit", (e) => { e.preventDefault(); const t = input.value; input.value = ""; enviar(t); });
  stForm.addEventListener("submit", (e) => { e.preventDefault(); const t = stInput.value; stInput.value = ""; enviar(t); });
  micBtn.addEventListener("click", alternarMic);
  stMic.addEventListener("click", alternarMic);
  wakeChk.addEventListener("change", () => { stWake.checked = wakeChk.checked; aplicarWake(); });
  stWake.addEventListener("change", () => { wakeChk.checked = stWake.checked; aplicarWake(); });
  vozSel.addEventListener("change", () => { salvarVoz(vozSel.value); testarVoz(); });
  vozTeste.addEventListener("click", testarVoz);
  function testarVoz() {
    const v = vozAtual();
    const h = new Date().getHours();
    const saud = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
    const texto = `${saud}. Jarvis à disposição.`;
    if (!v) { legendaVoz = "Este navegador não tem voz em português. Use o Edge ou o Chrome."; legenda(legendaVoz); return; }
    const natural = /natural|online/i.test(v.name);
    const nome = v.name.replace(/^Microsoft\s+/, "").replace(/\s*-\s*Portuguese.*$/i, "");
    legendaVoz = natural ? `Voz: ${nome}` : `Voz: ${nome}. No Edge há vozes naturais em português, como a Antonio.`;
    legenda(legendaVoz);
    if (!voiceChk.checked) voiceChk.checked = true;
    falar(texto);
  }
  $("jarvis-present").addEventListener("click", abrirPalco);
  $("jarvis-close").addEventListener("click", fecharPalco);
  stage.querySelectorAll(".j-chip[data-q]").forEach((b) => b.addEventListener("click", () => enviar(b.dataset.q)));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && palco) fecharPalco(); });
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && palco) fecharPalco(); });

  // Perfil mudou (login, logout, troca de usuário ou de papel): os atalhos passam a
  // mostrar só os assuntos liberados e, se for outra pessoa, a conversa anterior some
  // da tela e do histórico enviado à IA.
  const LOG_VAZIO = log.innerHTML;
  let donoDaConversa = null;
  document.addEventListener("perfil-atualizado", () => {
    const P = window.PERFIL || {};
    stage.querySelectorAll(".j-chip[data-tema]").forEach((b) => { b.hidden = !temaOk(b.dataset.tema); });
    const dono = P.logado ? P.id : null;
    if (dono !== donoDaConversa) {
      donoDaConversa = dono;
      history.length = 0;
      log.innerHTML = LOG_VAZIO;
      panel.classList.remove("open");
      if (palco) fecharPalco();
    }
    if (palco && !(P.logado && P.jarvisLiberado)) fecharPalco();
  });
})();
