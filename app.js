// ============================================================
// CLÃ DEAD — lógica do site (Supabase Auth + Postgres)
// ============================================================

const CARGOS = ["COMANDO", "SARGENTO", "1º TENENTE", "2º TENENTE", "SUBTENENTE", "LÍDER DO ELITE", "SOLDADO ELITE", "LÍDER DO RECRUTAMENTO", "RECRUTADOR", "SOLDADO", "SOLDADO EM RECRUTAMENTO"];

function patentePorId(id) {
  return estado.patentes.find(p => p.id === id) || null;
}

function nomePatente(perfil) {
  if (!perfil) return "";
  return patentePorId(perfil.patente_id)?.nome || perfil.cargo || (perfil.role === "admin" ? "COMANDO" : "");
}

function codigoMembro(perfil) {
  if (!perfil) return "";
  if (perfil.codigo) return perfil.codigo.replace(/^DEAD-/, "D-");
  return perfil.numero_membro ? `D-${String(perfil.numero_membro).padStart(3, "0")}` : "";
}

function seloPatente(perfil) {
  const patente = nomePatente(perfil);
  return patente ? ` <span class="status status-sem-meta">${escapar(patente)}</span>` : "";
}

function temPermissao(chave) {
  return estado.perfil?.role === "admin" || estado.minhasPermissoes.has(chave);
}

function temAlgumaPermissao(chaves) {
  return chaves.some(c => temPermissao(c));
}

function recalcularMinhasPermissoes() {
  estado.minhasPermissoes = new Set(
    estado.patentePermissoes
      .filter(pp => pp.patente_id === estado.perfil?.patente_id && pp.permitido)
      .map(pp => pp.permissao_chave)
  );
}

function seloCodigo(perfil) {
  const codigo = codigoMembro(perfil);
  return codigo ? ` <span class="codigo-badge">${escapar(codigo)}</span>` : "";
}

function seloCargo(cargo) {
  return cargo ? ` <span class="status status-sem-meta">${escapar(cargo)}</span>` : "";
}

function rotuloComando(e) {
  if (!e.lider) return "";
  return ` · entregue para <strong>${escapar(e.lider)}</strong>${e.cargo ? ` (${escapar(e.cargo)})` : ""}`;
}

const RECURSOS = [
  { chave: "gasolina", rotulo: "Gasolina", emoji: "⛽" },
  { chave: "sulfur",   rotulo: "Sulfur",   emoji: "🧪" },
  { chave: "madeira",  rotulo: "Madeira",  emoji: "🪵" }
];

const configurado =
  typeof SUPABASE_URL === "string" &&
  SUPABASE_URL.startsWith("https://") &&
  typeof SUPABASE_ANON_KEY === "string" &&
  SUPABASE_ANON_KEY.length > 40;

const sb = configurado
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

// Aba aberta no momento: é lembrada pra salvar opções sem voltar
// pra aba inicial (Registrar) a cada salvamento/recarregamento.
function lerGuardado(chave) {
  try { return sessionStorage.getItem(chave) || ""; } catch { return ""; }
}
function guardar(chave, valor) {
  try { sessionStorage.setItem(chave, valor); } catch { /* sem storage, segue só na memória */ }
}

let abaAtiva = lerGuardado("claDeadAba") || "painel-registrar";

function lembrarAba(id) {
  abaAtiva = id;
  guardar("claDeadAba", id);
}

const estado = {
  usuario: null,
  perfil: null,
  metas: null,          // { gasolina, sulfur, madeira } ou null
  minhasEntregas: [],   // entregas do usuário na semana
  todosPerfis: [],      // admin: todos os perfis
  todasEntregas: [],    // admin: entregas da semana de todos
  lideres: [],          // nicks dos líderes que recebem entregas
  patentes: [],         // hierarquia oficial da DEAD
  permissoesCatalogo: [], // catálogo de permissões
  patentePermissoes: [],  // matriz patente x permissão
  minhasPermissoes: new Set(), // permissões da minha patente
  registros: [],        // registro oficial ordenado D-001, D-002...
  codigosEntrada: [],   // códigos que liberam cadastro como membro
  ranking: [],          // totais aprovados por membro (função ranking_semana)
  abasAtuais: [],       // abas montadas (pra mostrarPainel achar o rótulo)
  editandoId: null,     // id da entrega em edição, ou null
  origemEdicao: "painel-historico",
  semanaAnterior: null, // { offset, metas, entregas } da semana escolhida
  diasSemFarm: [],
  rankingErro: false,
  pendentesAntigas: [], // entregas pendentes de semanas anteriores
  metasAnteriores: null, // meta da semana passada { gasolina, sulfur, madeira, week_start }
  renderPendente: false,
  assinaturaDados: ""
};

// ---------- falhas visíveis (nada falha em silêncio) ----------

function erroAmigavel(erro, contexto = "Isso") {
  const original = ((erro && erro.message) || "").trim();
  const m = original.toLowerCase();
  // Guardas do banco levantam mensagens pt-BR prontas: exibe a mensagem como veio.
  const tecnica = /duplicate key|violates|permission denied|row-level security|jwt|failed to fetch|networkerror|invalid input|does not exist|relation .* does not|syntax error|pgrst|fetch/i.test(original);
  if (original && !tecnica && !m.includes("nada foi alterado")) return original;
  const codigo = (erro && erro.code) || "";
  if (codigo === "42501" || m.includes("permission") || m.includes("row-level security") || m.includes("permiss")) return `${contexto}: sem permissão pra isso.`;
  if (m.includes("failed to fetch") || m.includes("network") || m.includes("offline")) return `${contexto}: sem conexão. Confira a internet e tente de novo.`;
  if (codigo === "23505" || m.includes("duplicate") || m.includes("unique")) return `${contexto}: já existe um registro assim.`;
  if (m.includes("nada foi alterado")) return `${contexto}: nada foi alterado — pode ser permissão.`;
  return `${contexto}: não consegui. Tente de novo.`;
}

// Executa update/delete/insert conferindo linhas afetadas (RLS pode filtrar em silêncio).
async function executar(consulta, contexto = "Isso") {
  const { data, error } = await consulta;
  if (error) throw error;
  if (Array.isArray(data) && data.length === 0) throw new Error("nada foi alterado");
  return data;
}

function avisarErro(erro, contexto) {
  console.error(erro);
  mostrarAviso("⚠️ " + erroAmigavel(erro, contexto));
}

function mostrarBannerDados(texto) {
  const banner = el("aviso-dados");
  if (!banner) return;
  const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  el("aviso-dados-texto").textContent = `⚠️ ${texto} — dados de ${hora}.`;
  banner.classList.remove("oculto");
}
function esconderBannerDados() { el("aviso-dados")?.classList.add("oculto"); }

// ---------- utilidades de data/semana ----------

// A semana do clã é ancorada em America/Fortaleza (UTC-3): todo aparelho vira a semana junto.
function partesCla(data = new Date()) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(data);
  const v = {};
  for (const p of partes) v[p.type] = Number(p.value);
  return { ano: v.year, mes: v.month, dia: v.day };
}
function civilISO(ano, mes, dia) {
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}
function domingoCivil({ ano, mes, dia }) {
  const utc = Date.UTC(ano, mes - 1, dia);
  const dom = new Date(utc - new Date(utc).getUTCDay() * 86400000);
  return { ano: dom.getUTCFullYear(), mes: dom.getUTCMonth() + 1, dia: dom.getUTCDate() };
}
function instanteCla({ ano, mes, dia }, diasDepois = 0) {
  // meia-noite de Fortaleza = 03:00 UTC
  return new Date(Date.UTC(ano, mes - 1, dia + diasDepois, 3, 0, 0)).toISOString();
}
function dataISO(d) {
  const p = partesCla(d);
  return civilISO(p.ano, p.mes, p.dia);
}

function semanaAtual() {
  const dom = domingoCivil(partesCla());
  const sab = new Date(Date.UTC(dom.ano, dom.mes - 1, dom.dia + 6));
  const fmt = (a, m, d) => `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${a}`;
  return {
    inicioData: civilISO(dom.ano, dom.mes, dom.dia),
    inicioISO: instanteCla(dom),
    fimISO: instanteCla(dom, 7),
    texto: `${fmt(dom.ano, dom.mes, dom.dia)} a ${fmt(sab.getUTCFullYear(), sab.getUTCMonth() + 1, sab.getUTCDate())}`
  };
}

// ---------- dias sem farm (eventos do clã) ----------

async function carregarDiasSemFarm() {
  const { data, error } = await sb
    .from("dias_sem_farm")
    .select("*")
    .order("data", { ascending: true });
  if (error) {
    console.error(error);
    mostrarBannerDados("Não consegui atualizar os dias de evento");
    return estado.diasSemFarm || [];
  }
  return data || [];
}
function diaSemFarmHoje() {
  const hoje = dataISO(new Date());
  return (estado.diasSemFarm || []).find(d => d.data === hoje) || null;
}
function diasFarmRestantes() {
  const marcados = new Set((estado.diasSemFarm || []).map(d => d.data));
  const hoje = partesCla();
  const utcHoje = Date.UTC(hoje.ano, hoje.mes - 1, hoje.dia);
  const restam = 6 - new Date(utcHoje).getUTCDay();
  let total = 0;
  for (let i = 0; i <= restam; i++) {
    const d = new Date(utcHoje + i * 86400000);
    if (!marcados.has(civilISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()))) total++;
  }
  return total;
}

function formatarDataHora(iso) {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
  });
}

function escapar(texto) {
  return String(texto ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function numeroInteiro(valor) {
  const n = Number.parseInt(valor, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

// ---------- cálculos de progresso ----------

function statusEntrega(e) {
  return e.status || "aprovada";
}

// Só entregas aprovadas contam pra meta.
function somarEntregas(entregas) {
  const total = { gasolina: 0, sulfur: 0, madeira: 0 };
  for (const e of entregas) {
    if (statusEntrega(e) !== "aprovada") continue;
    total.gasolina += e.gasolina || 0;
    total.sulfur += e.sulfur || 0;
    total.madeira += e.madeira || 0;
  }
  return total;
}

function somarPendentes(entregas) {
  const total = { gasolina: 0, sulfur: 0, madeira: 0 };
  for (const e of entregas) {
    if (statusEntrega(e) !== "pendente") continue;
    total.gasolina += e.gasolina || 0;
    total.sulfur += e.sulfur || 0;
    total.madeira += e.madeira || 0;
  }
  return total;
}

function seloStatusEntrega(e) {
  const s = statusEntrega(e);
  if (s === "aprovada") return `<span class="status status-completo">✅ aprovada</span>`;
  if (s === "rejeitada") return `<span class="status status-nao-iniciou">❌ rejeitada</span>`;
  return `<span class="status status-andamento">⏳ aguardando confirmação</span>`;
}

function progressoDe(entregue, metas) {
  if (!metas) return { pct: 0, status: "sem-meta", rotuloStatus: "Sem meta definida" };
  let somaMeta = 0;
  let somaFeito = 0;
  let completo = true;
  let iniciou = false;
  for (const r of RECURSOS) {
    const meta = metas[r.chave] || 0;
    const feito = entregue[r.chave] || 0;
    somaMeta += meta;
    somaFeito += Math.min(feito, meta);
    if (feito > 0) iniciou = true;
    if (feito < meta) completo = false;
  }
  if (somaMeta === 0) return { pct: 100, status: "completo", rotuloStatus: "Completo ✓" };
  const pct = Math.round((somaFeito / somaMeta) * 100);
  if (completo) return { pct: 100, status: "completo", rotuloStatus: "Completo ✓" };
  if (!iniciou) return { pct: 0, status: "nao-iniciou", rotuloStatus: "Não iniciou" };
  return { pct, status: "andamento", rotuloStatus: "Em andamento" };
}

function htmlProgresso(entregue, metas, pendente = { gasolina: 0, sulfur: 0, madeira: 0 }) {
  if (!metas) {
    return `<p class="vazio">O Comando ainda não definiu as metas desta semana.<br>Você já pode registrar entregas — elas contam quando a meta sair.</p>` +
      htmlEntregueSimples(entregue);
  }
  let html = "";
  for (const r of RECURSOS) {
    const meta = metas[r.chave] || 0;
    const feito = entregue[r.chave] || 0;
    const falta = Math.max(meta - feito, 0);
    const pct = meta === 0 ? 100 : Math.min(Math.round((feito / meta) * 100), 100);
    const pend = pendente[r.chave] || 0;
    const pctPend = meta === 0 ? 0 : Math.min(Math.round((pend / meta) * 100), 100 - pct);
    html += `
      <div class="recurso-progresso">
        <div class="recurso-cabecalho">
          <span>${r.emoji} ${r.rotulo}</span>
          <span class="recurso-numeros">${feito} de ${meta} · falta ${falta}${pend ? ` · ⏳ ${pend} aguardando` : ""}</span>
        </div>
        <div class="barra"><div class="barra-preenchida ${pct >= 100 ? "completa" : ""}" style="width:${pct}%"></div>${pctPend > 0 ? `<div class="barra-pendente" style="left:${pct}%;width:${pctPend}%"></div>` : ""}</div>
      </div>`;
  }
  const p = progressoDe(entregue, metas);
  html += `
    <div class="resumo-geral">
      <span class="pct">${p.pct}%</span>
      <span class="status status-${p.status}">${p.rotuloStatus}</span>
    </div>`;
  return html;
}

function htmlEntregueSimples(entregue) {
  const partes = RECURSOS.map(r => `${r.emoji} ${entregue[r.chave] || 0}`).join(" · ");
  return `<p class="vazio">Entregue até agora: ${partes}</p>`;
}

// ---------- elementos ----------

const el = (id) => document.getElementById(id);
const telas = ["tela-auth", "tela-pendente", "tela-app"];

function mostrarTela(id) {
  for (const t of telas) el(t).classList.toggle("oculto", t !== id);
  el("carregando").classList.add("oculto");
  el("btn-sair").classList.toggle("oculto", id === "tela-auth");
  el("btn-menu").classList.toggle("oculto", id !== "tela-app");
  // Fundo borrado com a arte do clã só na tela de login.
  document.body.classList.toggle("login-ativo", id === "tela-auth");
  fecharMenu();
}

function mensagemErroAuth(erro) {
  const m = (erro && erro.message) || "";
  const ml = m.toLowerCase();
  if (m.includes("Invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("User already registered")) return "Esse e-mail já tem conta — sua conta provavelmente já foi criada numa tentativa anterior. Entre com a senha que você definiu.";
  if (m.includes("Password should be at least")) return "A senha precisa ter pelo menos 6 caracteres.";
  if (ml.includes("unable to validate email") || ml.includes("invalid format") || ml.includes("valid email") || ml.includes("email address") && ml.includes("invalid")) return "Esse e-mail não é válido. Confira se digitou certo (ex.: nome@gmail.com).";
  if (m.includes("Email not confirmed")) return "Confirme seu e-mail pelo link que enviamos e tente de novo.";
  if (ml.includes("rate limit") || ml.includes("over_email_send_rate_limit") || ml.includes("too many")) return "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.";
  return "Algo deu errado. Tente de novo em instantes.";
}

// ---------- validação de e-mail ----------
// Domínios comuns digitados errado -> domínio certo
const DOMINIOS_CORRIGIDOS = {
  "gmail.con": "gmail.com", "gmial.com": "gmail.com", "gmal.com": "gmail.com",
  "gmail.com.br": "gmail.com", "googlemail.con": "gmail.com",
  "hotmail.con": "hotmail.com", "hotmial.com": "hotmail.com", "hotmail.com.br": "hotmail.com",
  "outlook.con": "outlook.com", "outlok.com": "outlook.com",
  "yahoo.con": "yahoo.com", "yaho.com": "yahoo.com",
  "icloud.con": "icloud.com", "live.con": "live.com"
};

function analisarEmail(email) {
  const e = (email || "").trim().toLowerCase();
  if (!e) return { ok: false, mensagem: "Digite seu e-mail." };
  const formato = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!formato.test(e)) {
    return { ok: false, mensagem: "Esse e-mail não é válido. Confira se digitou certo (ex.: nome@gmail.com)." };
  }
  const [usuario, dominio] = e.split("@");
  const sugestaoDominio = DOMINIOS_CORRIGIDOS[dominio];
  if (sugestaoDominio) {
    return {
      ok: false,
      mensagem: `Esse e-mail parece errado: o domínio ${dominio} não existe. Você quis dizer ${usuario}@${sugestaoDominio}?`,
      sugestao: `${usuario}@${sugestaoDominio}`
    };
  }
  return { ok: true, email: e, dominio };
}

// Confere se o domínio do e-mail existe (tem MX ou A). Se a consulta
// falhar (sem rede etc.), não bloqueia: retorna true.
async function dominioDeEmailExiste(dominio) {
  const consulta = async (tipo) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3500);
    try {
      const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(dominio)}&type=${tipo}`, {
        headers: { accept: "application/dns-json" }, signal: ctrl.signal
      });
      clearTimeout(t);
      if (!r.ok) return null;
      return await r.json();
    } catch { clearTimeout(t); return null; }
  };
  const mx = await consulta("MX");
  if (!mx) return true;
  if (mx.Status === 3) return false; // NXDOMAIN: domínio não existe
  if (Array.isArray(mx.Answer) && mx.Answer.length) return true;
  const a = await consulta("A");
  if (!a) return true;
  if (a.Status === 3) return false;
  return Array.isArray(a.Answer) && a.Answer.length > 0;
}

// Valida formato + erro de digitação + existência do domínio.
// Retorna { ok, email } ou { ok:false, mensagem, sugestao? }.
async function validarEmail(email) {
  const analise = analisarEmail(email);
  if (!analise.ok) return analise;
  const existe = await dominioDeEmailExiste(analise.dominio);
  if (!existe) {
    return { ok: false, mensagem: `Esse e-mail não existe: o domínio ${analise.dominio} não foi encontrado. Confira se digitou o e-mail certo.` };
  }
  return { ok: true, email: analise.email };
}

// Mostra o erro de e-mail; se houver sugestão, oferece botão pra corrigir.
function mostrarErroEmail(elErro, elCampo, resultado) {
  elErro.textContent = resultado.mensagem;
  if (resultado.sugestao) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-sugestao-email";
    btn.textContent = `Usar ${resultado.sugestao}`;
    btn.addEventListener("click", () => {
      elCampo.value = resultado.sugestao;
      elErro.textContent = "";
      elCampo.focus();
    });
    elErro.appendChild(document.createElement("br"));
    elErro.appendChild(btn);
  }
}

// ---------- autenticação ----------

el("aba-login").addEventListener("click", () => trocarAbaAuth(true));
el("aba-cadastro").addEventListener("click", () => trocarAbaAuth(false));

function trocarAbaAuth(login) {
  el("aba-login").classList.toggle("ativa", login);
  el("aba-cadastro").classList.toggle("ativa", !login);
  mostrarFormAuth(login ? "login" : "cadastro");
}

function mostrarFormAuth(qual) {
  el("form-login").classList.toggle("oculto", qual !== "login");
  el("form-cadastro").classList.toggle("oculto", qual !== "cadastro");
  if (qual === "cadastro") el("cadastro-sucesso")?.classList.add("oculto");
  el("form-recuperar").classList.toggle("oculto", qual !== "recuperar");
  el("form-nova-senha").classList.toggle("oculto", qual !== "nova-senha");
}

// ---------- recuperar senha ----------

el("btn-esqueci").addEventListener("click", () => {
  el("rec-email").value = el("login-email").value.trim();
  mostrarFormAuth("recuperar");
});

el("btn-voltar-login").addEventListener("click", () => mostrarFormAuth("login"));

el("form-recuperar").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-recuperar").textContent = "";
  el("ok-recuperar").textContent = "";
  const validacao = await validarEmail(el("rec-email").value);
  if (!validacao.ok) { mostrarErroEmail(el("erro-recuperar"), el("rec-email"), validacao); return; }
  const email = validacao.email;
  const { error } = await sb.auth.resetPasswordForEmail(email, {
    redirectTo: window.location.origin + window.location.pathname
  });
  if (error) { el("erro-recuperar").textContent = mensagemErroAuth(error); return; }
  el("ok-recuperar").textContent = "Link enviado! Abra seu e-mail, toque no link e crie a senha nova. (Se não achar, veja o spam.)";
});

el("form-nova-senha").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-nova-senha").textContent = "";
  el("ok-nova-senha").textContent = "";
  const senha = el("nova-senha").value;
  if (senha.length < 6) { el("erro-nova-senha").textContent = "A senha precisa ter pelo menos 6 caracteres."; return; }
  const { error } = await sb.auth.updateUser({ password: senha });
  if (error) { el("erro-nova-senha").textContent = mensagemErroAuth(error); return; }
  el("ok-nova-senha").textContent = "Senha alterada! Entrando…";
  history.replaceState(null, "", window.location.pathname);
  await carregarTudo();
});

// Mostrar/ocultar senha (botão de olho)
document.querySelectorAll(".btn-olho").forEach((btn) => {
  btn.addEventListener("click", () => {
    const campo = el(btn.dataset.alvo);
    const mostrar = campo.type === "password";
    campo.type = mostrar ? "text" : "password";
    btn.textContent = mostrar ? "🙈" : "👁️";
    btn.setAttribute("aria-label", mostrar ? "Ocultar senha" : "Mostrar senha");
    campo.focus();
  });
});

el("form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-login").textContent = "";
  const analise = analisarEmail(el("login-email").value);
  if (!analise.ok) { mostrarErroEmail(el("erro-login"), el("login-email"), analise); return; }
  const email = analise.email;
  const senha = el("login-senha").value;
  const { error } = await sb.auth.signInWithPassword({ email, password: senha });
  if (error) el("erro-login").textContent = mensagemErroAuth(error);
});

el("form-cadastro").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-cadastro").textContent = "";
  el("ok-cadastro").textContent = "";
  const nome = el("cad-nome").value.trim();
  const senha = el("cad-senha").value;
  if (!nome) { el("erro-cadastro").textContent = "Digite seu nome no clã."; return; }
  const validacao = await validarEmail(el("cad-email").value);
  if (!validacao.ok) { mostrarErroEmail(el("erro-cadastro"), el("cad-email"), validacao); return; }
  const email = validacao.email;
  const codigoEntrada = el("cad-codigo").value.trim().toUpperCase();
  const { data, error } = await sb.auth.signUp({
    email,
    password: senha,
    options: { data: { display_name: nome, codigo_entrada: codigoEntrada, id_oxide: el("cad-id-oxide").value.trim() } }
  });
  if (error) {
    el("erro-cadastro").textContent = mensagemErroAuth(error);
    if ((error.message || "").includes("User already registered")) {
      // Conta já existe: leva pra aba Entrar com o e-mail preenchido.
      el("login-email").value = email;
      trocarAbaAuth(true);
      el("erro-login").textContent = "Esse e-mail já tem conta. Entre com a senha que você definiu ao criar.";
    }
    return;
  }
  // Proteção anti-enumeração: e-mail repetido pode voltar sem erro,
  // mas com identities vazio. Nesse caso a conta já existia.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    el("login-email").value = email;
    trocarAbaAuth(true);
    el("erro-login").textContent = "Esse e-mail já tem conta. Entre com a senha que você definiu ao criar.";
    return;
  }
  if (!data.session) {
    el("form-cadastro").classList.add("oculto");
    el("cadastro-sucesso")?.classList.remove("oculto");
    el("cadastro-sucesso")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  // Se já veio sessão, o onAuthStateChange leva pra tela de aguardando aprovação.
});

el("btn-ja-confirmei")?.addEventListener("click", () => {
  el("login-email").value = el("cad-email").value.trim().toLowerCase();
  trocarAbaAuth(true);
  el("login-senha").focus();
});

el("btn-sair").addEventListener("click", async () => {
  if (sb) await sb.auth.signOut();
});

el("btn-atualizar-pendente").addEventListener("click", () => carregarTudo());
el("btn-tentar-dados")?.addEventListener("click", () => carregarTudo());

// ---------- carregamento de dados ----------

async function carregarPerfil() {
  const { data, error } = await sb
    .from("profiles")
    .select("*")
    .eq("id", estado.usuario.id)
    .maybeSingle();
  if (error) throw error;
  if (data) return data;
  // Reserva: se o trigger não criou o perfil, cria agora.
  const nome = estado.usuario.user_metadata?.display_name || estado.usuario.email.split("@")[0];
  const { data: novo, error: erroInsert } = await sb
    .from("profiles")
    .insert({ id: estado.usuario.id, display_name: nome })
    .select()
    .single();
  if (erroInsert) throw erroInsert;
  return novo;
}

async function carregarMetas(semana) {
  const { data, error } = await sb
    .from("weekly_goals")
    .select("*")
    .eq("week_start", semana.inicioData)
    .maybeSingle();
  if (error) throw error;
  return data
    ? { gasolina: data.gasolina, sulfur: data.sulfur, madeira: data.madeira }
    : null;
}

async function carregarEntregas(semana, admin) {
  let consulta = sb
    .from("deliveries")
    .select("*")
    .gte("created_at", semana.inicioISO)
    .lt("created_at", semana.fimISO)
    .order("created_at", { ascending: false });
  if (!admin) consulta = consulta.eq("user_id", estado.usuario.id);
  const { data, error } = await consulta;
  if (error) throw error;
  return data || [];
}

async function carregarRegistros() {
  const { data, error } = await sb.rpc("listar_registros");
  if (!error && Array.isArray(data)) return data.sort((a, b) => a.numero - b.numero);
  if (error) console.warn("listar_registros indisponível, usando leitura direta:", error.message);
  const direto = await sb.from("registros_membros").select("*").order("numero", { ascending: true });
  if (direto.error) throw direto.error;
  return direto.data || [];
}

async function carregarMetasAnteriores(semana) {
  const { data, error } = await sb.from("weekly_goals").select("*")
    .lt("week_start", semana.inicioData)
    .order("week_start", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return { gasolina: data.gasolina, sulfur: data.sulfur, madeira: data.madeira, week_start: data.week_start };
}

async function carregarPendentesAntigas(semana) {
  if (!temPermissao("farm_aprovar_entregas")) return [];
  const { data, error } = await sb.from("deliveries").select("*")
    .eq("status", "pendente")
    .lt("created_at", semana.inicioISO)
    .order("created_at", { ascending: false });
  if (error) { console.error(error); return estado.pendentesAntigas || []; }
  return data || [];
}

async function carregarTudo() {
  if (!sb || !estado.usuario) return;
  const rolagemAnterior = window.scrollY;
  const jaEstavaNoApp = !el("tela-app").classList.contains("oculto");
  el("carregando").classList.remove("oculto");
  try {
    estado.perfil = await carregarPerfil();
    const semana = semanaAtual();
    el("texto-semana").textContent = semana.texto;
    el("texto-usuario").textContent = estado.perfil.display_name;

    const ehSeguidor = estado.perfil.tipo_acesso === "seguidor";
    if (!estado.perfil.approved || (ehSeguidor && !estado.perfil.email_confirmado)) {
      el("pendente-nome").textContent = estado.perfil.display_name;
      el("pendente-nome-grupo").textContent = estado.perfil.display_name;
      el("pendente-titulo").textContent = ehSeguidor && !estado.perfil.email_confirmado
        ? "Confirme seu e-mail"
        : "Aguardando aprovação do Comando";
      const emailOk = Boolean(estado.perfil.email_confirmado);
      el("pendente-checklist").innerHTML = `
        <li>✅ Conta criada</li>
        <li>${emailOk ? "✅" : "⏳"} E-mail confirmado${emailOk ? "" : " — abra o link que enviamos"}</li>
        <li>⏳ ${ehSeguidor ? "Entrar e acompanhar o clã" : "Aprovação do Comando"}</li>`;
      el("pendente-texto").innerHTML = ehSeguidor
        ? (estado.perfil.convite_status === "invalido"
          ? `Sua conta foi criada como <strong>seguidor</strong>, <strong>${escapar(estado.perfil.display_name)}</strong> — o código informado não foi reconhecido. Confirme seu e-mail para entrar e acompanhar o clã. Se você é membro, fale com o Comando para liberar seu acesso.`
          : `Sua conta de <strong>seguidor</strong> foi criada, <strong>${escapar(estado.perfil.display_name)}</strong>. Confirme seu e-mail para entrar e acompanhar o clã.`)
        : `Sua conta de <strong>membro</strong> foi criada, <strong>${escapar(estado.perfil.display_name)}</strong>. Assim que o Comando aprovar seu acesso, você recebe sua patente e seu número oficial.`;
      mostrarTela("tela-pendente");
      iniciarAoVivo();
      return;
    }

    const admin = estado.perfil.role === "admin";
    estado.metas = await carregarMetas(semana);
    estado.diasSemFarm = await carregarDiasSemFarm();
    const { data: lideres, error: erroLideres } = await sb
      .from("lideres")
      .select("*")
      .order("nome", { ascending: true });
    if (erroLideres) throw erroLideres;
    estado.lideres = lideres || [];
    const [{ data: patentes, error: erroPatentes }, registros, { data: permissoes, error: erroPermissoes }, { data: matriz, error: erroMatriz }] = await Promise.all([
      sb.from("patentes").select("*").order("ordem", { ascending: true }),
      carregarRegistros(),
      sb.from("permissoes").select("*"),
      sb.from("patente_permissoes").select("*")
    ]);
    if (erroPatentes) throw erroPatentes;
    if (erroPermissoes) throw erroPermissoes;
    if (erroMatriz) throw erroMatriz;
    estado.patentes = patentes || [];
    estado.registros = registros || [];
    estado.permissoesCatalogo = permissoes || [];
    estado.patentePermissoes = matriz || [];
    recalcularMinhasPermissoes();
    if (admin || temPermissao("membros_gerenciar")) {
      const { data: codigosEntrada, error: erroCodigos } = await sb.from("codigos_entrada").select("*").order("created_at", { ascending: false });
      if (erroCodigos) { console.error(erroCodigos); mostrarBannerDados("Não consegui atualizar os códigos de entrada"); }
      else estado.codigosEntrada = codigosEntrada || [];
    } else {
      estado.codigosEntrada = [];
    }
    el("texto-usuario").textContent = estado.perfil.tipo_acesso === "seguidor"
      ? `${estado.perfil.display_name} · Seguidor`
      : admin
        ? `${estado.perfil.display_name} · Conta geral (admin)`
        : [codigoMembro(estado.perfil), estado.perfil.display_name, nomePatente(estado.perfil)].filter(Boolean).join(" · ");
    const podeLerPerfis = admin || temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "membros_patentes"]);
    const podeLerTodasEntregas = admin || temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"]);
    if (podeLerPerfis) {
      const { data: perfis, error } = await sb
        .from("profiles")
        .select("*")
        .order("display_name", { ascending: true });
      if (error) throw error;
      estado.todosPerfis = perfis || [];
    } else {
      estado.todosPerfis = [];
    }
    if (podeLerTodasEntregas) {
      estado.todasEntregas = await carregarEntregas(semana, true);
      estado.minhasEntregas = estado.todasEntregas.filter(e => e.user_id === estado.usuario.id);
    } else {
      estado.todasEntregas = [];
      estado.minhasEntregas = await carregarEntregas(semana, false);
    }

    // Ranking: totais aprovados de todos (sem expor entregas individuais)
    const { data: ranking, error: erroRanking } = await sb.rpc("ranking_semana", {
      inicio: semana.inicioISO, fim: semana.fimISO
    });
    estado.rankingErro = Boolean(erroRanking);
    if (erroRanking) { console.error(erroRanking); mostrarBannerDados("Não consegui atualizar o ranking"); }
    else { estado.ranking = ranking || []; esconderBannerDados(); }
    estado.metasAnteriores = await carregarMetasAnteriores(semana);
    estado.pendentesAntigas = await carregarPendentesAntigas(semana);

    montarAbas(admin);
    renderizarComPreservacao(admin);
    estado.assinaturaDados = assinaturaAtual();
    iniciarAoVivo();
    if (abaAtiva === "painel-semanas") {
      await carregarSemanaAnterior(estado.semanaAnterior?.offset ?? 1, admin || temPermissao("relatorios_ver"));
    }
    mostrarTela("tela-app");
    // Salvar uma opção não joga a pessoa pro topo da página.
    if (jaEstavaNoApp) window.scrollTo(0, rolagemAnterior);
  } catch (erro) {
    console.error(erro);
    el("carregando").innerHTML = `Erro ao carregar. Verifique sua conexão.<br><button type="button" class="btn btn-mini btn-primario" id="btn-tentar-carregar">Tentar de novo</button>`;
    el("btn-tentar-carregar")?.addEventListener("click", () => carregarTudo());
  }
}

// ---------- abas do app ----------

function montarAbas(admin) {
  // O Comando (admin) recebe e aprova — não entrega meta.
  // Por isso Registrar e Meu histórico não aparecem pra conta admin.
  const ehSeguidor = estado.perfil?.tipo_acesso === "seguidor";
  const abas = [
    ...(admin || ehSeguidor ? [] : [{ id: "painel-registrar", rotulo: "Registrar", icone: "📝", grupo: "Farm" }]),
    ...(admin || ehSeguidor ? [] : [{ id: "painel-historico", rotulo: "Meu histórico", icone: "🗂️", grupo: "Farm" }]),
    { id: "painel-ranking", rotulo: "Ranking", icone: "🏆", grupo: "Farm" },
    { id: "painel-semanas", rotulo: "Semanas anteriores", icone: "📅", grupo: "Farm" },
    { id: "painel-registro", rotulo: "Registro oficial", icone: "🎖️", grupo: "Clã" }
  ];
  const pendentes = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length + (estado.pendentesAntigas || []).length;
  if (admin || temPermissao("relatorios_ver")) abas.push({ id: "painel-resumo", rotulo: "Resumo do clã", icone: "💀", grupo: "Comando" });
  if (temPermissao("farm_aprovar_entregas")) abas.push({ id: "painel-aprovar-entregas", rotulo: pendentes ? `Aprovar entregas (${pendentes})` : "Aprovar entregas", icone: "✅", grupo: "Comando" });
  if (temPermissao("aprovacoes_membros")) abas.push({ id: "painel-aprovacoes", rotulo: "Aprovações", icone: "👥", grupo: "Comando" });
  if (temPermissao("farm_metas")) abas.push({ id: "painel-metas", rotulo: "Metas", icone: "🎯", grupo: "Comando" });
  if (temPermissao("farm_oficiais")) abas.push({ id: "painel-lideres", rotulo: "Comando", icone: "👑", grupo: "Comando" });
  if (temAlgumaPermissao(["permissoes_gerenciar", "patentes_gerenciar"])) abas.push({ id: "painel-permissoes", rotulo: "Patentes e permissões", icone: "🎖️", grupo: "Comando" });
  if (admin || temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"])) abas.push({ id: "painel-historico-geral", rotulo: "Entregas da semana", icone: "📦", grupo: "Comando" });
  const nav = el("abas-app");
  nav.innerHTML = "";
  // Reabre na aba onde a pessoa estava (não volta pra inicial ao salvar).
  // O painel que está visível na tela manda: é a prova mais confiável
  // de onde a pessoa está, mesmo se o navegador esqueceu o resto.
  const painelVisivel = document.querySelector(".painel:not(.oculto)")?.id || "";
  const abaInicial = abas.some(a => a.id === painelVisivel)
    ? painelVisivel
    : abas.some(a => a.id === abaAtiva) ? abaAtiva : abas[0].id;
  lembrarAba(abaInicial);
  let grupoAtual = "";
  abas.forEach((aba) => {
    if (aba.grupo !== grupoAtual) {
      grupoAtual = aba.grupo;
      const tituloGrupo = document.createElement("p");
      tituloGrupo.className = "menu-grupo";
      tituloGrupo.textContent = grupoAtual;
      nav.appendChild(tituloGrupo);
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "menu-item" + (aba.id === abaInicial ? " ativa" : "");
    const rotuloItem = document.createElement("span");
    rotuloItem.textContent = `${aba.icone} ${aba.rotulo}`;
    btn.appendChild(rotuloItem);
    const badgeItem = document.createElement("span");
    badgeItem.className = "menu-item-badge oculto";
    badgeItem.dataset.aba = aba.id;
    btn.appendChild(badgeItem);
    btn.addEventListener("click", async () => {
      mostrarPainel(aba.id);
      fecharMenu();
      window.scrollTo(0, 0);
      if (aba.id === "painel-semanas" && !estado.semanaAnterior) {
        await carregarSemanaAnterior(1, admin || temPermissao("relatorios_ver"));
      }
    });
    nav.appendChild(btn);
  });
  estado.abasAtuais = abas;
  document.querySelectorAll(".painel").forEach(p => p.classList.add("oculto"));
  el(abaInicial).classList.remove("oculto");
  const abaAtual = abas.find(a => a.id === abaInicial);
  el("secao-atual").textContent = abaAtual ? `${abaAtual.icone} ${abaAtual.rotulo}` : "";
  atualizarBadge(admin);
}

// Mostra um painel e marca a aba correspondente no menu.
function mostrarPainel(id) {
  lembrarAba(id);
  document.querySelectorAll(".painel").forEach(p => p.classList.add("oculto"));
  el(id).classList.remove("oculto");
  const itens = el("abas-app").querySelectorAll(".menu-item");
  estado.abasAtuais.forEach((aba, i) => {
    if (itens[i]) itens[i].classList.toggle("ativa", aba.id === id);
  });
  const aba = estado.abasAtuais.find(a => a.id === id);
  el("secao-atual").textContent = aba
    ? `${aba.icone} ${aba.rotulo}`
    : id === "painel-registrar" ? "✏️ Editar entrega" : "";
}

// Bolinha no ☰ com o total de pendências do Comando
// (entregas aguardando confirmação + cadastros aguardando aprovação).
function atualizarBadge(admin) {
  const badge = el("menu-badge");
  const entregasPendentes = temPermissao("farm_aprovar_entregas") ? estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length + (estado.pendentesAntigas || []).length : 0;
  // Só conta cadastro que já confirmou o e-mail (antes disso, não aparece pra aprovação).
  const cadastrosPendentes = temPermissao("aprovacoes_membros") ? estado.todosPerfis.filter(p => !p.approved && p.email_confirmado).length : 0;
  const total = entregasPendentes + cadastrosPendentes;
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.classList.toggle("oculto", total === 0);
  el("btn-menu").setAttribute("aria-label", total ? `Abrir menu (${total} pendência(s))` : "Abrir menu");
  // Bolinha em cada aba do menu, pra saber onde está a novidade.
  const porAba = { "painel-aprovacoes": cadastrosPendentes, "painel-aprovar-entregas": entregasPendentes };
  document.querySelectorAll(".menu-item-badge").forEach(b => {
    const n = porAba[b.dataset.aba] || 0;
    b.textContent = n > 99 ? "99+" : String(n);
    b.classList.toggle("oculto", n === 0);
  });
}

// ---------- menu lateral (☰) ----------

function abrirMenu() {
  el("menu-lateral").classList.add("aberto");
  el("menu-fundo").classList.remove("oculto");
  el("btn-menu").setAttribute("aria-expanded", "true");
}

function fecharMenu() {
  el("menu-lateral").classList.remove("aberto");
  el("menu-fundo").classList.add("oculto");
  el("btn-menu").setAttribute("aria-expanded", "false");
}

el("btn-menu").addEventListener("click", abrirMenu);
el("btn-fechar-menu").addEventListener("click", fecharMenu);
el("menu-fundo").addEventListener("click", fecharMenu);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") fecharMenu();
});

// ---------- renderização ----------

function opcoesPatentes(selecionadaId = "", somenteOficiais = false) {
  const lista = estado.patentes.filter(p => p.ativo && (!somenteOficiais || p.ordem <= 8));
  return lista.map(p => `<option value="${p.id}"${p.id === selecionadaId ? " selected" : ""}>${escapar(p.nome)}</option>`).join("");
}

function opcoesPatentesPorNome(selecionada = "COMANDO") {
  return estado.patentes.filter(p => p.ativo && p.ordem <= 8)
    .map(p => `<option value="${escapar(p.nome)}"${p.nome === selecionada ? " selected" : ""}>${escapar(p.nome)}</option>`).join("");
}

function rotuloSemanaDe(iso) {
  const dom = domingoCivil(partesCla(new Date(iso)));
  return `${String(dom.dia).padStart(2, "0")}/${String(dom.mes).padStart(2, "0")}`;
}
function fichaIncompleta(r) {
  if (!["ativo", "aprovado", "em_teste"].includes(r.status)) return false;
  if ((r.nome || "").trim() === "A identificar") return false;
  return !(r.id_oxide || "").trim() || r.idade == null || !(r.nivel_oxide || "").trim();
}
function testeVencendo(r) {
  if (r.status !== "em_teste" || !r.data_registro) return false;
  const inicio = new Date(`${r.data_registro}T12:00:00`);
  if (Number.isNaN(inicio.getTime())) return false;
  const fim = new Date(inicio); fim.setDate(fim.getDate() + 7);
  const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
  return Math.round((fim - hoje) / 86400000) <= 1;
}
function perfilDoOficial(lider) {
  const alvo = normalizarNick(lider.nome);
  return (estado.todosPerfis || []).find(p => normalizarNick(p.display_name) === alvo) || null;
}
function oficialSemConta(lider) {
  const p = perfilDoOficial(lider);
  return !p || p.tipo_acesso === "seguidor";
}
function pendenciasComando() {
  const itens = [];
  const entregas = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length + (estado.pendentesAntigas || []).length;
  if (entregas) itens.push({ texto: `⏳ ${entregas} entrega(s) aguardando confirmação`, painel: "painel-aprovar-entregas" });
  const cadastros = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado && p.tipo_acesso !== "seguidor").length;
  if (cadastros) itens.push({ texto: `👥 ${cadastros} cadastro(s) aguardando aprovação`, painel: "painel-aprovacoes" });
  if (!estado.metas) itens.push({ texto: "🎯 Meta desta semana ainda não definida", painel: "painel-metas" });
  const semId = estado.registros.filter(fichaIncompleta).length;
  if (semId) itens.push({ texto: `🪪 ${semId} ficha(s) incompleta(s) (ID/idade/nível)`, painel: "painel-registro" });
  const testes = estado.registros.filter(testeVencendo).length;
  if (testes) itens.push({ texto: `🟨 ${testes} teste(s) vencendo ou vencido(s)`, painel: "painel-registro" });
  const oficiais = estado.lideres.filter(oficialSemConta).length;
  if (oficiais) itens.push({ texto: `👑 ${oficiais} oficial(is) do Comando sem conta de membro`, painel: "painel-lideres" });
  const seteDias = Date.now() - 7 * 86400000;
  const idsAlterados = estado.todosPerfis.filter(p => p.id_alterado_em && new Date(p.id_alterado_em).getTime() > seteDias).length;
  if (idsAlterados) itens.push({ texto: `🔁 ${idsAlterados} ID(s) no Oxide alterado(s) esta semana`, painel: "painel-registro" });
  return itens;
}
function renderizarPendenciasComando() {
  const caixa = el("pendencias-comando");
  if (!caixa) return;
  const gestao = estado.perfil?.role === "admin" || temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "membros_patentes", "farm_metas", "farm_oficiais"]);
  if (!gestao) { caixa.innerHTML = ""; return; }
  const itens = pendenciasComando();
  if (!itens.length) { caixa.innerHTML = `<p class="dica">✅ Nada pendente pro Comando agora.</p>`; return; }
  const linha = (i) => `<button type="button" class="pendencia-item" data-ir-painel="${i.painel}">${escapar(i.texto)} <span>›</span></button>`;
  caixa.innerHTML = `<h3 class="subtitulo-secao">Pendências do Comando</h3>
    ${itens.slice(0, 3).map(linha).join("")}
    ${itens.length > 3 ? `<div class="pendencias-extras oculto">${itens.slice(3).map(linha).join("")}</div><button type="button" class="btn btn-mini btn-secundario" data-ver-pendencias="1">Ver todas (${itens.length})</button>` : ""}`;
}

function renderizarTudo(admin) {
  el("aviso-convite").classList.toggle("oculto", estado.perfil?.convite_status !== "invalido");
  const eventoHoje = diaSemFarmHoje();
  el("aviso-evento").classList.toggle("oculto", !eventoHoje);
  if (eventoHoje) {
    el("aviso-evento-texto").textContent = eventoHoje.motivo || "evento do clã";
  }
  renderizarDiasSemFarm();
  const selNovoLider = el("novo-lider-cargo");
  if (selNovoLider) selNovoLider.innerHTML = opcoesPatentesPorNome(selNovoLider.value || "COMANDO");
  renderizarRegistro(admin || temAlgumaPermissao(["membros_gerenciar", "membros_patentes"]));
  renderizarPermissoes();

  // Líderes no formulário de entrega
  const seletorLider = el("ent-lider");
  // Lembra o último Comando escolhido, mesmo se a página recarregar.
  const liderSelecionado = seletorLider.value || estado.minhasEntregas[0]?.lider || lerGuardado("claDeadComando") || "";
  seletorLider.innerHTML = estado.lideres.length
    ? `<option value="">Selecione o Comando…</option>` +
      estado.lideres.map(l => `<option value="${escapar(l.nome)}" data-cargo="${escapar(l.cargo || "COMANDO")}">${escapar(l.nome)} — ${escapar(l.cargo || "COMANDO")}</option>`).join("")
    : `<option value="">Nenhum Comando cadastrado ainda</option>`;
  if (liderSelecionado) seletorLider.value = liderSelecionado;

  // Meu progresso (só aprovadas contam; pendentes aparecem à parte)
  const meuTotal = somarEntregas(estado.minhasEntregas);
  const meuPendente = somarPendentes(estado.minhasEntregas);
  const temPendente = meuPendente.gasolina + meuPendente.sulfur + meuPendente.madeira > 0;
  const faltaGasolina = estado.metas ? Math.max((estado.metas.gasolina || 0) - meuTotal.gasolina, 0) : 0;
  const diasFarm = diasFarmRestantes();
  const linhaRitmo = estado.metas && faltaGasolina > 0
    ? (diasFarm > 0
      ? `<p class="dica">📅 Ritmo: ⛽ ${Math.ceil(faltaGasolina / diasFarm)} de Gasolina por dia de farm · ${diasFarm} dia(s) de farm restantes (dias de evento não contam)</p>`
      : `<p class="dica">📅 Não restam dias de farm nesta semana (dias de evento não contam).</p>`)
    : "";
  el("meu-progresso").innerHTML = htmlProgresso(meuTotal, estado.metas, meuPendente) +
    (temPendente
      ? `<p class="dica">⏳ Aguardando confirmação do Comando: ⛽ ${meuPendente.gasolina} · 🧪 ${meuPendente.sulfur} · 🪵 ${meuPendente.madeira} (ainda não conta pra meta)</p>`
      : "") + linhaRitmo;

  // Resumo rápido no topo do Registrar + dica de ID faltando
  const resumoRapido = el("resumo-rapido");
  if (resumoRapido) {
    if (estado.metas) {
      const ritmo = diasFarm > 0 && faltaGasolina > 0 ? ` · ritmo ⛽ ${Math.ceil(faltaGasolina / diasFarm)}/dia` : "";
      const aguardando = temPendente ? ` · ⏳ ${meuPendente.gasolina + meuPendente.sulfur + meuPendente.madeira} aguardando` : "";
      resumoRapido.textContent = `⛽ ${meuTotal.gasolina} de ${estado.metas.gasolina || 0} · falta ${faltaGasolina}${ritmo}${aguardando} — ver progresso ›`;
      resumoRapido.classList.remove("oculto");
    } else resumoRapido.classList.add("oculto");
  }
  const dicaId = el("dica-id-faltando");
  if (dicaId) {
    const faltaId = !admin && estado.perfil?.tipo_acesso !== "seguidor" && !(estado.perfil?.id_oxide || "").trim();
    dicaId.innerHTML = faltaId ? `🪪 Falta seu ID no Oxide pra ver sua carteirinha. <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registro">Completar</button>` : "";
    dicaId.classList.toggle("oculto", !faltaId);
  }
  atualizarConfirmacaoEntrega();

  // Meu histórico
  el("meu-historico").innerHTML = estado.minhasEntregas.length
    ? `<ul class="lista">${estado.minhasEntregas.map(e => `
        <li>
          <div>
            <span class="valores">⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
            <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}${e.observacao ? `<br>📝 ${escapar(e.observacao)}` : ""}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-secundario" data-editar-entrega="${e.id}">Editar</button>
            ${statusEntrega(e) === "aprovada"
              ? `<span class="quando">confirmada — peça correção ao Comando</span>`
              : `<button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>`}
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda. <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registrar">Registrar minha primeira entrega</button></p>`;

  renderizarRanking();
  montarSeletorSemanas();

  const gestao = admin || temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "membros_patentes", "farm_metas", "farm_oficiais"]);
  if (!gestao) return;

  // --- Gestão (admin ou patente com permissão) ---
  const aprovados = estado.todosPerfis.filter(p => p.approved && p.tipo_acesso !== "seguidor");
  const seguidores = estado.todosPerfis.filter(p => p.tipo_acesso === "seguidor");
  // Pra aprovação, só quem já confirmou o e-mail.
  const pendentes = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado && p.tipo_acesso !== "seguidor");
  const aguardandoEmail = estado.todosPerfis.filter(p => !p.approved && !p.email_confirmado).length;

  const entregasPorMembro = new Map();
  for (const p of aprovados) entregasPorMembro.set(p.id, []);
  for (const e of estado.todasEntregas) {
    if (entregasPorMembro.has(e.user_id)) entregasPorMembro.get(e.user_id).push(e);
  }

  // Quem farma são os membros; o Comando recebe e aprova.
  const membrosFarm = aprovados.filter(p => p.role !== "admin" && p.tipo_acesso !== "seguidor");
  const linhasMembros = membrosFarm.map(p => {
    const total = somarEntregas(entregasPorMembro.get(p.id) || []);
    const prog = progressoDe(total, estado.metas);
    return { perfil: p, total, prog };
  });

  const totalCla = somarEntregas(estado.todasEntregas);
  const completos = linhasMembros.filter(l => l.prog.status === "completo").length;

  const entregasPendentes = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente");

  // Total recebido por líder (só entregas aprovadas)
  const porLider = new Map();
  for (const e of estado.todasEntregas) {
    if (statusEntrega(e) !== "aprovada") continue;
    const nome = e.lider ? (e.cargo ? `${e.lider} (${e.cargo})` : e.lider) : "Sem Comando informado";
    if (!porLider.has(nome)) porLider.set(nome, []);
    porLider.get(nome).push(e);
  }

  renderizarPendenciasComando();
  el("resumo-cla").innerHTML = `
    <div class="resumo-numeros">
      ${RECURSOS.map(r => `
        <div class="resumo-numero">
          <span class="valor">${totalCla[r.chave]}</span>
          <span class="legenda">${r.emoji} ${r.rotulo} entregue</span>
        </div>`).join("")}
    </div>
    <p class="resumo-membros">
      <strong>${completos}</strong> de <strong>${membrosFarm.length}</strong> membros completaram a meta da semana.
      <br>👀 <strong>${seguidores.length}</strong> seguidor(es) acompanhando o clã.
      ${entregasPendentes.length ? `<br>⏳ <strong>${entregasPendentes.length}</strong> entrega(s) aguardando sua confirmação (aba Aprovar entregas).` : ""}
      ${pendentes.length ? `<br>⏳ <strong>${pendentes.length}</strong> cadastro(s) aguardando aprovação.` : ""}
      ${estado.metas ? "" : `<br>⚠️ As metas desta semana ainda não foram definidas. <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-metas">Definir metas</button>${estado.metasAnteriores ? ` <button type="button" class="btn btn-mini btn-secundario" data-repetir-meta="1">Repetir meta da semana passada</button>` : ""}`}
    </p>
    ${porLider.size ? `
    <h3 class="subtitulo-secao">Recebido pelo Comando (aprovado)</h3>
    <ul class="lista">${[...porLider.entries()].map(([nome, lista]) => {
      const t = somarEntregas(lista);
      return `<li><div><span class="quem">👑 ${escapar(nome)}</span><br>
        <span class="valores">⛽ ${t.gasolina} · 🧪 ${t.sulfur} · 🪵 ${t.madeira}</span></div></li>`;
    }).join("")}</ul>` : ""}`;

  // Entregas aguardando confirmação
  const nomePorIdPend = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));
  el("lista-entregas-pendentes").innerHTML = entregasPendentes.length
    ? `<ul class="lista">${entregasPendentes.map(e => `
        <li>
          <div>
            <span class="quem">${escapar(nomePorIdPend.get(e.user_id) || "Membro")}</span>
            <span class="valores"> — ⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span><br>
            <span class="quando">${formatarDataHora(e.created_at)}${e.lider ? rotuloComando(e) : " · sem Comando informado"}</span>
          </div>
          <div class="acoes">
            ${e.user_id === estado.usuario.id && !admin
              ? `<button type="button" class="btn btn-mini btn-secundario" disabled title="Você não decide a própria entrega">aguardando outro Comando</button>`
              : `<button type="button" class="btn btn-mini btn-aprovar" data-aprovar-entrega="${e.id}">Aprovar</button>
            <button type="button" class="btn btn-mini btn-reprovar" data-rejeitar-entrega="${e.id}">Rejeitar</button>`}
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega aguardando confirmação. 🎉</p>`;

  const antigas = estado.pendentesAntigas || [];
  el("bloco-entregas-antigas")?.classList.toggle("oculto", !antigas.length);
  el("lista-entregas-antigas").innerHTML = antigas.length
    ? `<ul class="lista">${antigas.map(e => `
        <li>
          <div>
            <span class="quem">${escapar(nomePorIdPend.get(e.user_id) || "Membro")}</span>
            <span class="valores"> — ⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span> <span class="status status-andamento">semana de ${rotuloSemanaDe(e.created_at)}</span><br>
            <span class="quando">${formatarDataHora(e.created_at)}${e.lider ? rotuloComando(e) : " · sem Comando informado"}</span>
          </div>
          <div class="acoes">
            ${e.user_id === estado.usuario.id && !admin
              ? `<button type="button" class="btn btn-mini btn-secundario" disabled>aguardando outro Comando</button>`
              : `<button type="button" class="btn btn-mini btn-aprovar" data-aprovar-entrega="${e.id}">Aprovar</button>
            <button type="button" class="btn btn-mini btn-reprovar" data-rejeitar-entrega="${e.id}">Rejeitar</button>`}
          </div>
        </li>`).join("")}</ul>`
    : "";

  // Líderes cadastrados
  el("lista-lideres").innerHTML = estado.lideres.length
    ? `<ul class="lista">${estado.lideres.map(l => {
      const perfil = perfilDoOficial(l);
      const selo = !perfil
        ? `<span class="status status-andamento">sem conta</span>`
        : perfil.tipo_acesso === "seguidor"
          ? `<span class="status status-andamento">seguidor</span>`
          : perfil.approved
            ? `<span class="status status-completo">ativo${codigoMembro(perfil) ? " · " + codigoMembro(perfil) : ""}</span>`
            : `<span class="status status-andamento">aguardando aprovação</span>`;
      const ficha = estado.registros.find(r => normalizarNick(r.nick_oxide) === normalizarNick(l.nome));
      const podeVincular = perfil && (perfil.id_oxide || "").trim() && ficha && !(ficha.id_oxide || "").trim();
      return `
        <li>
          <div><span class="quem">👑 ${escapar(l.nome)}</span>${seloCargo(l.cargo || "COMANDO")} ${selo}</div>
          <div class="acoes">
            <select class="seletor-cargo" data-patente-lider="${l.id}" aria-label="Patente de ${escapar(l.nome)}">
              ${opcoesPatentesPorNome(l.cargo || "COMANDO")}
            </select>
            ${oficialSemConta(l) ? `<button type="button" class="btn btn-mini btn-secundario" data-copiar-convite="${l.id}">Copiar convite</button>` : ""}
            ${podeVincular ? `<button type="button" class="btn btn-mini btn-aprovar" data-vincular-oficial="${l.id}">Vincular ID à ficha ${escapar(ficha.codigo)}</button>` : ""}
            <button type="button" class="btn btn-mini btn-remover" data-excluir-lider="${l.id}">Remover</button>
          </div>
        </li>`; }).join("")}</ul>`
    : `<p class="vazio">Nenhum Comando cadastrado. Adicione os oficiais acima pra os membros poderem registrar entregas.</p>`;

  el("tabela-membros").innerHTML = membrosFarm.length ? `
    <div class="tabela-wrap"><table>
      <thead><tr>
        <th>Membro</th><th>⛽ Gasolina</th><th>🧪 Sulfur</th><th>🪵 Madeira</th><th>Progresso</th><th>Status</th>
      </tr></thead>
      <tbody>
        ${linhasMembros.map(l => `
          <tr>
            <td data-label="Membro"><strong>${escapar(l.perfil.display_name)}</strong>${seloCodigo(l.perfil)}${seloPatente(l.perfil)}</td>
            ${RECURSOS.map(r => {
              const meta = estado.metas ? estado.metas[r.chave] || 0 : null;
              const feito = l.total[r.chave] || 0;
              if (meta === null) return `<td data-label="${r.emoji} ${r.rotulo}">${feito}</td>`;
              const falta = Math.max(meta - feito, 0);
              return `<td data-label="${r.emoji} ${r.rotulo}">${feito}/${meta} ${falta > 0 ? `<span class="falta">(falta ${falta})</span>` : `<span class="ok">✓</span>`}</td>`;
            }).join("")}
            <td data-label="Progresso">${estado.metas ? l.prog.pct + "%" : "—"}</td>
            <td data-label="Status"><span class="status status-${l.prog.status}">${l.prog.rotuloStatus}</span></td>
          </tr>`).join("")}
      </tbody>
    </table></div>`
    : `<p class="vazio">Nenhum membro aprovado ainda. Aprove os cadastros na aba Aprovações.</p>`;

  el("lista-pendentes").innerHTML = (pendentes.length
    ? `<ul class="lista">${pendentes.map(p => {
      const idInf = (p.id_oxide || "").trim();
      const ficha = idInf ? estado.registros.find(r => normalizarNick(r.id_oxide) === normalizarNick(idInf)) : null;
      const duplicado = estado.todosPerfis.some(o => o.id !== p.id && o.approved && o.tipo_acesso !== "seguidor" &&
        (normalizarNick(o.display_name) === normalizarNick(p.display_name) || (idInf && normalizarNick(o.id_oxide) === normalizarNick(idInf))));
      return `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span><br>
            <span class="quando">cadastro em ${formatarDataHora(p.created_at)} · e-mail confirmado ✓</span><br>
            <span class="quando">${idInf ? `ID no Oxide informado: <strong>${escapar(idInf)}</strong>${ficha ? ` · ficha ${escapar(ficha.codigo)} (${escapar(nomeExibicaoRegistro(ficha))})` : " · sem ficha com esse ID ainda"}` : "sem ID no Oxide informado"}</span>
            ${duplicado ? `<br><span class="status status-andamento">⚠️ já existe membro com esse nome/ID — confira antes de aprovar</span>` : ""}
            ${p.id_conflito ? `<br><span class="status status-andamento">⚠️ ID informado já está em outra conta</span>` : ""}
          </div>
          <div class="acoes">
            <select class="seletor-cargo" data-patente-aprovacao="${p.id}" aria-label="Patente de ${escapar(p.display_name)}">
              ${opcoesPatentes(estado.patentes.find(pa => pa.nome === "SOLDADO")?.id || "")}
            </select>
            <button type="button" class="btn btn-mini btn-aprovar" data-aprovar="${p.id}">Aprovar</button>
            ${admin ? `<button type="button" class="btn btn-mini btn-reprovar" data-reprovar="${p.id}">Reprovar</button>` : ""}
          </div>
        </li>`; }).join("")}</ul>`
    : `<p class="vazio">Nenhum cadastro aguardando. 🎉</p>`)
    + (aguardandoEmail
      ? `<p class="quando">📧 ${aguardandoEmail} cadastro(s) ainda não confirmaram o e-mail — aparecem aqui depois da confirmação.</p>`
      : "");

  el("lista-aprovados").innerHTML = aprovados.length
    ? `<ul class="lista">${aprovados.map(p => `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span>${seloCodigo(p)}${seloPatente(p)}<br>
            <span class="quando">membro desde ${formatarDataHora(p.created_at)}</span>
          </div>
          <div class="acoes">
            ${p.role === "admin" ? `<span class="status status-completo">COMANDO</span>` : temPermissao("membros_patentes") ? (p.id === estado.usuario.id
              ? `<span class="quando" title="Você não altera a própria patente">${seloPatente(p)} (você não altera a própria patente)</span>`
              : `<select class="seletor-cargo" data-patente-membro="${p.id}" aria-label="Patente de ${escapar(p.display_name)}">
              ${opcoesPatentes(p.patente_id || "")}
            </select>`) : seloPatente(p)}
            ${p.id !== estado.usuario.id && temPermissao("membros_gerenciar") ? `<button type="button" class="btn btn-mini btn-remover" data-remover-acesso="${p.id}">Remover acesso</button>` : ""}
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum membro aprovado ainda.</p>`;

  el("lista-seguidores").innerHTML = seguidores.length
    ? `<ul class="lista">${seguidores.map(p => `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span> <span class="status status-sem-meta">Seguidor</span><br>
            <span class="quando">${p.convite_status === "invalido" ? "código informado não reconhecido" : "entrou sem código"} · desde ${formatarDataHora(p.created_at)}${p.email_confirmado ? " · e-mail confirmado ✓" : " · aguardando confirmação de e-mail"}</span>
          </div>
          <div class="acoes">
            <select class="seletor-cargo" data-patente-seguidor="${p.id}" aria-label="Patente de ${escapar(p.display_name)}">
              ${opcoesPatentes(estado.patentes.find(pa => pa.nome === "SOLDADO")?.id || "")}
            </select>
            <button type="button" class="btn btn-mini btn-aprovar" data-tornar-membro="${p.id}">Tornar membro</button>
            ${temPermissao("membros_gerenciar") ? `<button type="button" class="btn btn-mini btn-remover" data-remover-seguidor="${p.id}">Remover</button>` : ""}
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum seguidor ainda.</p>`;

  el("lista-codigos-entrada").innerHTML = estado.codigosEntrada.length
    ? `<ul class="lista">${estado.codigosEntrada.map(c => `
        <li>
          <div>
            <span class="quem">🔑 ${escapar(c.codigo)}</span> <span class="status ${c.ativo ? "status-completo" : "status-rejeitada"}">${c.ativo ? "Ativo" : "Desativado"}</span><br>
            <span class="quando">${escapar(c.descricao || "")} · ${c.usos} uso(s)${c.usos_max ? ` de ${c.usos_max}` : ""}${c.expira_em ? ` · expira em ${formatarDataHora(c.expira_em)}` : ""}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-secundario" data-copiar-codigo="${escapar(c.codigo)}">Copiar</button>
            <button type="button" class="btn btn-mini ${c.ativo ? "btn-remover" : "btn-aprovar"}" data-alternar-codigo="${c.id}">${c.ativo ? "Desativar" : "Ativar"}</button>
            <button type="button" class="btn btn-mini btn-reprovar" data-excluir-codigo="${c.id}">Excluir</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum código criado. Crie um código e passe só para os membros do clã.</p>`;

  // Metas atuais no formulário
  const btnRepetir = el("btn-repetir-meta");
  if (btnRepetir) {
    const mostrarRepetir = !estado.metas && Boolean(estado.metasAnteriores);
    btnRepetir.classList.toggle("oculto", !mostrarRepetir);
    el("meta-origem").textContent = estado.metasAnteriores
      ? `Meta da semana de ${estado.metasAnteriores.week_start.split("-").reverse().join("/")}: ⛽ ${estado.metasAnteriores.gasolina} · 🧪 ${estado.metasAnteriores.sulfur} · 🪵 ${estado.metasAnteriores.madeira}${estado.metas ? "" : " (ainda não salva nesta semana)"}`
      : "";
  }
  el("meta-gasolina").value = estado.metas?.gasolina ?? 0;
  el("meta-sulfur").value = estado.metas?.sulfur ?? 0;
  el("meta-madeira").value = estado.metas?.madeira ?? 0;

  // Histórico geral
  const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));
  el("historico-geral").innerHTML = estado.todasEntregas.length
    ? `<ul class="lista">${estado.todasEntregas.map(e => `
        <li>
          <div>
            <span class="quem">${escapar(nomePorId.get(e.user_id) || "Membro")}</span>
            <span class="valores"> — ⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
            <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}${e.observacao ? `<br>📝 ${escapar(e.observacao)}` : ""}</span>
          </div>
          ${temPermissao("farm_aprovar_entregas") ? `<div class="acoes">
            <button type="button" class="btn btn-mini btn-secundario" data-editar-entrega="${e.id}">Editar</button>
            <button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>
          </div>` : ""}
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda.</p>`;
}

// ---------- registro oficial (patentes + códigos D-001) ----------

function rotuloStatusRegistro(status) {
  return {
    em_teste: "🟨 EM TESTE",
    aguardando: "⏳ AGUARDANDO APROVAÇÃO",
    aprovado: "🟩 APROVADO E REGISTRADO",
    reprovado: "🟥 REPROVADO",
    ativo: "✅ MEMBRO ATIVO",
    saiu: "🚪 SAIU DO CLÃ",
  }[status] || "🚪 SAIU DO CLÃ";
}
function classeStatusRegistro(status) {
  return {
    em_teste: "status-em-teste",
    aguardando: "status-pendente",
    aprovado: "status-completo",
    reprovado: "status-rejeitada",
    ativo: "status-completo",
    saiu: "status-rejeitada",
  }[status] || "status-rejeitada";
}
function formatarDataCurta(data) {
  if (!data) return "—";
  const d = new Date(`${data}T12:00:00`);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("pt-BR");
}
function normalizarNick(texto) {
  return (texto || "").trim().toLowerCase().replace(/\s+/g, " ");
}
function nomeExibicaoRegistro(r) {
  const nome = (r.nome || "").trim();
  const nick = (r.nick_oxide || "").trim();
  return nome || nick || "A identificar";
}
function fichaDoRegistro(r, meu) {
  return `
    <span class="quando">
      Registro: ${String(r.numero).padStart(3, "0")} · Nome: ${escapar(nomeExibicaoRegistro(r))}<br>
      Idade: ${r.idade ?? "—"} · Nick no Oxide: ${escapar(r.nick_oxide || "—")} · ID no Oxide: ${escapar(r.id_oxide || "—")}<br>
      Nível no Oxide: ${escapar(r.nivel_oxide || "—")} · Data de registro: ${formatarDataCurta(r.data_registro)}${r.observacao ? `<br>${escapar(r.observacao)}` : ""}
    </span>`;
}
function prazoTeste(r) {
  if (r.status !== "em_teste" || !r.data_registro) return "";
  const inicio = new Date(`${r.data_registro}T12:00:00`);
  if (Number.isNaN(inicio.getTime())) return "";
  const fim = new Date(inicio); fim.setDate(fim.getDate() + 7);
  const hoje = new Date(); hoje.setHours(12, 0, 0, 0);
  const dias = Math.round((fim - hoje) / 86400000);
  const dataFim = fim.toLocaleDateString("pt-BR");
  if (dias > 1) return `Teste até ${dataFim} · faltam ${dias} dias`;
  if (dias === 1) return `Teste até ${dataFim} · falta 1 dia`;
  if (dias === 0) return `Teste termina hoje (${dataFim})`;
  return `Teste vencido em ${dataFim} · há ${Math.abs(dias)} dia(s)`;
}
function carteirinhaHTML(r) {
  return `<div class="carteirinha" aria-label="Carteirinha ${escapar(r.codigo)}">
    <div class="carteirinha-topo">
      <div><div class="carteirinha-cla">💀 DEAD FARM (DF) · CLÃ DEAD</div><div class="carteirinha-titulo">Carteirinha de membro</div></div>
      <div class="carteirinha-codigo">${escapar(r.codigo)}</div>
    </div>
    <div class="carteirinha-nick">${escapar(nomeExibicaoRegistro(r))}</div>
    <div class="carteirinha-campos">
      <div><span class="rotulo">Registro</span>${String(r.numero).padStart(3, "0")}</div>
      <div><span class="rotulo">Nome</span>${escapar(nomeExibicaoRegistro(r))}</div>
      <div><span class="rotulo">Idade</span>${r.idade ?? "—"}</div>
      <div><span class="rotulo">Nick no Oxide</span>${escapar(r.nick_oxide || "—")}</div>
      <div><span class="rotulo">ID no Oxide</span>${escapar(r.id_oxide || "—")}</div>
      <div><span class="rotulo">Nível no Oxide</span>${escapar(r.nivel_oxide || "—")}</div>
      <div><span class="rotulo">Data de registro</span>${formatarDataCurta(r.data_registro)}</div>
    </div>
    <span class="carteirinha-status st-${escapar(r.status)}">${rotuloStatusRegistro(r.status)}</span>
    ${prazoTeste(r) ? `<div class="carteirinha-teste">⏳ ${escapar(prazoTeste(r))}</div>` : ""}
    <div class="carteirinha-rodape">SKULL OF DEATH · FARM COM DISCIPLINA</div>
  </div>`;
}
function gerarCanvasCarteirinha(r) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200; canvas.height = 760;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 1200, 760);
  grad.addColorStop(0, "#1a0505"); grad.addColorStop(.55, "#2b0a0a"); grad.addColorStop(1, "#12060a");
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.roundRect(6, 6, 1188, 748, 42); ctx.fill();
  ctx.strokeStyle = "#b91c1c"; ctx.lineWidth = 8; ctx.stroke();
  ctx.globalAlpha = .10; ctx.font = "340px serif"; ctx.fillText("💀", 880, 700); ctx.globalAlpha = 1;
  ctx.fillStyle = "#fca5a5"; ctx.font = "700 34px Arial"; ctx.fillText("💀 DEAD FARM (DF) · CLÃ DEAD", 56, 84);
  ctx.fillStyle = "#ffffff"; ctx.font = "800 52px Arial"; ctx.fillText("Carteirinha de membro", 56, 148);
  ctx.fillStyle = "#b91c1c"; ctx.beginPath(); ctx.roundRect(900, 48, 244, 92, 18); ctx.fill();
  ctx.fillStyle = "#ffffff"; ctx.font = "900 58px Arial"; ctx.textAlign = "center"; ctx.fillText(r.codigo, 1022, 112); ctx.textAlign = "left";
  ctx.font = "800 64px Arial"; ctx.fillText(nomeExibicaoRegistro(r), 56, 248);
  const campos = [
    ["Registro", String(r.numero).padStart(3, "0")], ["Nome", nomeExibicaoRegistro(r)],
    ["Idade", r.idade ?? "—"], ["Nick no Oxide", r.nick_oxide || "—"],
    ["ID no Oxide", r.id_oxide || "—"], ["Nível no Oxide", r.nivel_oxide || "—"],
    ["Data de registro", formatarDataCurta(r.data_registro)]
  ];
  campos.forEach(([rotulo, valor], i) => {
    const x = i % 2 === 0 ? 56 : 640;
    const y = 322 + Math.floor(i / 2) * 96;
    ctx.fillStyle = "#fca5a5"; ctx.font = "700 24px Arial"; ctx.fillText(rotulo.toUpperCase(), x, y);
    ctx.fillStyle = "#ffffff"; ctx.font = "700 38px Arial"; ctx.fillText(String(valor), x, y + 44);
  });
  const cores = { em_teste: "#facc15", aguardando: "#fbbf24", aprovado: "#4ade80", ativo: "#4ade80", reprovado: "#f87171", saiu: "#f87171", saiu: "#f87171" };
  const cor = cores[r.status] || "#d4d4d8";
  ctx.save(); ctx.translate(56, 700); ctx.rotate(-.035);
  ctx.strokeStyle = cor; ctx.lineWidth = 5; ctx.strokeRect(0, -46, 520, 64);
  ctx.fillStyle = cor; ctx.font = "800 36px Arial"; ctx.fillText(rotuloStatusRegistro(r.status), 18, 0);
  ctx.restore();
  ctx.fillStyle = "#d4d4d8"; ctx.font = "700 22px Arial"; ctx.fillText("SKULL OF DEATH · FARM COM DISCIPLINA", 700, 716);
  const prazo = prazoTeste(r);
  if (prazo) { ctx.fillStyle = "#facc15"; ctx.font = "700 26px Arial"; ctx.fillText(`⏳ ${prazo}`, 56, 742); }
  return canvas;
}
function nomeArquivoCarteirinha(r) {
  return `carteirinha-${r.codigo.toLowerCase()}-${nomeExibicaoRegistro(r).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`;
}
function baixarCarteirinha(r) {
  const a = document.createElement("a");
  a.href = gerarCanvasCarteirinha(r).toDataURL("image/png");
  a.download = nomeArquivoCarteirinha(r);
  a.click();
}
async function compartilharCarteirinha(r) {
  const canvas = gerarCanvasCarteirinha(r);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  const arquivo = blob ? new File([blob], nomeArquivoCarteirinha(r), { type: "image/png" }) : null;
  if (arquivo && navigator.canShare && navigator.canShare({ files: [arquivo] })) {
    try { await navigator.share({ files: [arquivo], title: `Carteirinha ${r.codigo} — Clã Dead`, text: `💀 Carteirinha de membro ${r.codigo} · ${r.nick_oxide || r.nome} — Clã Dead` }); return; } catch { /* cancelado ou falhou: cai pro download */ }
  }
  baixarCarteirinha(r);
}
function renderizarRegistro(admin) {
  const caixa = el("lista-registros");
  if (!caixa) return;
  const podeGerenciar = admin || temPermissao("membros_gerenciar");
  el("registro-admin")?.classList.toggle("oculto", !podeGerenciar);
  const registros = [...estado.registros].sort((a, b) => a.numero - b.numero);
  const ativos = registros.filter(r => r.status === "ativo" || r.status === "aprovado").length;
  const emTeste = registros.filter(r => r.status === "em_teste").length;
  const anteriores = registros.filter(r => r.numero < 33).length;
  const identificar = registros.filter(r => r.nome === "A identificar").length;
  // Meu registro: a ficha é ligada ao ID no Oxide (única coisa que não muda nunca), não ao nick nem à conta.
  const meuIdOxide = normalizarNick(estado.perfil?.id_oxide);
  const meuRegistro = admin ? null : (registros.find(r => meuIdOxide && normalizarNick(r.id_oxide) === meuIdOxide) || null);
  const minhaPatente = patentePorId(estado.perfil?.patente_id);
  const minhas = admin
    ? ["Acesso total do Comando (conta geral)"]
    : estado.permissoesCatalogo.filter(p => estado.minhasPermissoes.has(p.chave)).map(p => p.rotulo);
  el("minhas-permissoes").innerHTML = `
    <h3 class="subtitulo-secao">Meu registro</h3>
    ${admin
      ? `<p class="quando">Conta geral (admin): não tem ficha pessoal no registro. Use o formulário abaixo para adicionar e editar as fichas dos membros e candidatos.</p>`
      : meuRegistro
        ? `${carteirinhaHTML(meuRegistro)}<button type="button" class="btn btn-mini btn-primario" data-carteirinha="${meuRegistro.id}">🪪 Baixar minha carteirinha</button> <button type="button" class="btn btn-mini btn-secundario" data-compartilhar-carteirinha="${meuRegistro.id}">📤 Compartilhar</button>`
        : meuIdOxide
          ? `<p class="quando">Nenhuma ficha com o ID <strong>${escapar(estado.perfil?.id_oxide || "")}</strong> ainda. Confira os números um a um — se estiverem certos, o Comando ainda não completou sua ficha.</p>
             <button type="button" class="btn btn-mini btn-secundario" data-pedir-ajuda-id="1">Pedir ajuda ao Comando</button>`
          : `<p class="quando">Informe seu ID no Oxide para ligar sua conta à sua ficha — o ID é a única coisa que não muda nunca. Ele fica no seu perfil dentro do jogo (número do jogador).</p>`}
    ${!admin && estado.perfil?.id_conflito ? `<p class="msg-erro">⚠️ Esse ID já está em outra conta. Confira os números ou fale com o Comando.</p>` : ""}
    ${admin ? "" : `<div class="linha-form"><label for="meu-id-oxide">Seu ID no Oxide</label><input id="meu-id-oxide" type="text" autocomplete="off" placeholder="Ex.: 123456789" maxlength="40" value="${escapar(estado.perfil?.id_oxide || "")}"><button type="button" class="btn btn-mini btn-primario" data-salvar-id-oxide="1">Salvar ID</button></div>
    <p class="dica">O ID fica no seu perfil dentro do jogo.</p>
    <p class="msg-ok" id="ok-meu-id" role="status"></p><p class="msg-erro" id="erro-meu-id" role="alert"></p>`}
    <h3 class="subtitulo-secao">Minha patente</h3>
    <p><span class="codigo-badge">${escapar(codigoMembro(estado.perfil) || "—")}</span> <strong>${escapar(nomePatente(estado.perfil) || "Sem patente")}</strong>${minhaPatente?.descricao ? `<br><span class="quando">${escapar(minhaPatente.descricao)}</span>` : ""}</p>
    <p class="quando">${(estado.perfil?.tipo_acesso === "seguidor")
      ? "Você acompanha o clã como seguidor: ranking, semanas anteriores e registro oficial. Pra registrar farm, peça o código de membro ao Comando."
      : minhas.length ? `Permissões da sua patente: ${minhas.map(escapar).join(" · ")}` : "Sua patente não tem permissões administrativas — você registra entregas e acompanha o farm normalmente."}</p>`;
  el("registro-resumo").innerHTML = `
    <div class="resumo-numeros">
      <div class="resumo-numero"><span class="valor">${registros.length}</span><span class="legenda">📋 fichas no registro</span></div>
      <div class="resumo-numero"><span class="valor">${emTeste}</span><span class="legenda">🟨 em teste</span></div>
      <div class="resumo-numero"><span class="valor">${ativos}</span><span class="legenda">✅ ativos/aprovados</span></div>
      <div class="resumo-numero"><span class="valor">${identificar}</span><span class="legenda">🔎 a identificar</span></div>
    </div>
    <p class="quando">As fichas são ligadas ao ID no Oxide do jogador — a única coisa que não muda nunca — sem cargo e sem ligação direta com contas do site. Quem entra com o mesmo ID de uma ficha vê o próprio registro em “Meu registro”.</p>`;
  const filtro = el("registro-filtro")?.value || "todos";
  const busca = normalizarNick(el("registro-busca")?.value || "");
  const filtrados = registros.filter(r => {
    if (filtro === "incompletas") { if (!fichaIncompleta(r)) return false; }
    else if (filtro !== "todos" && (filtro === "identificar" ? r.nome !== "A identificar" : r.status !== filtro)) return false;
    if (!busca) return true;
    const texto = normalizarNick(`${r.codigo} ${r.numero} ${r.nome} ${r.nick_oxide || ""} ${r.id_oxide || ""}`);
    return texto.includes(busca);
  });
  const contador = el("registro-contador");
  if (contador) contador.textContent = `${filtrados.length} ficha(s)`;
  caixa.innerHTML = filtrados.length ? `<ul class="lista registro-lista">${filtrados.map(r => `
    <li>
      <details class="ficha-detalhes">
        <summary>
          <span class="codigo-badge">${escapar(r.codigo)}</span>
          <span class="quem">${escapar(nomeExibicaoRegistro(r))}</span>
          <span class="status ${classeStatusRegistro(r.status)}">${rotuloStatusRegistro(r.status)}</span>
          ${meuRegistro && r.id === meuRegistro.id ? `<span class="status status-completo">Seu registro</span>` : ""}
          ${prazoTeste(r) ? `<span class="quando">⏳ ${escapar(prazoTeste(r))}</span>` : ""}
        </summary>
        <div class="ficha-registro">
          ${carteirinhaHTML(r)}
        </div>
        <div class="acoes">
          ${(podeGerenciar || (meuRegistro && r.id === meuRegistro.id)) ? `<button type="button" class="btn btn-mini btn-primario" data-carteirinha="${r.id}">🪪 Baixar carteirinha</button> <button type="button" class="btn btn-mini btn-secundario" data-compartilhar-carteirinha="${r.id}">📤 Compartilhar</button>` : ""}
          ${podeGerenciar ? `<select class="seletor-cargo" data-status-registro="${r.id}" aria-label="Status de ${escapar(r.nick_oxide || r.nome)}">
            ${["em_teste","aguardando","aprovado","reprovado","ativo","saiu"].map(s => `<option value="${s}"${r.status === s ? " selected" : ""}>${rotuloStatusRegistro(s)}</option>`).join("")}
          </select>
          <button type="button" class="btn btn-mini btn-secundario" data-editar-registro="${r.id}">Editar</button>
          <button type="button" class="btn btn-mini btn-remover" data-excluir-registro="${r.id}">Excluir</button>` : ""}
        </div>
      </details>
    </li>`).join("")}</ul>` : `<p class="vazio">Nenhum registro neste filtro.</p>`;
}
function proximoNumeroLivreAnterior() {
  const usados = new Set(estado.registros.map(r => r.numero));
  for (let n = 1; n < 33; n++) if (!usados.has(n)) return n;
  return Math.max(36, ...estado.registros.map(r => r.numero)) + 1;
}
function limparFormularioRegistro() {
  el("registro-id").value = "";
  el("registro-numero").value = "";
  el("registro-nome").value = "";
  el("registro-idade").value = "";
  el("registro-nick").value = "";
  el("registro-id-oxide").value = "";
  el("registro-nivel").value = "";
  el("registro-data").value = new Date().toISOString().slice(0, 10);
  el("registro-status").value = "em_teste";
  el("registro-observacao").value = "";
  el("registro-form-titulo").textContent = "Adicionar registro";
  el("btn-salvar-registro").textContent = "Adicionar registro";
  el("btn-cancelar-registro").classList.add("oculto");
  el("erro-registro").textContent = "";
}
function preencherFormularioRegistro(registro) {
  el("registro-id").value = registro.id;
  el("registro-numero").value = registro.numero;
  el("registro-nome").value = registro.nome;
  el("registro-idade").value = registro.idade ?? "";
  el("registro-nick").value = registro.nick_oxide || "";
  el("registro-id-oxide").value = registro.id_oxide || "";
  el("registro-nivel").value = registro.nivel_oxide || "";
  el("registro-data").value = registro.data_registro || "";
  el("registro-status").value = registro.status || "saiu";
  el("registro-observacao").value = registro.observacao || "";
  el("registro-form-titulo").textContent = `Editar ${registro.codigo}`;
  el("btn-salvar-registro").textContent = "Salvar registro";
  el("btn-cancelar-registro").classList.remove("oculto");
  el("erro-registro").textContent = "";
  el("ok-registro").textContent = "";
  mostrarPainel("painel-registro");
  el("registro-admin")?.scrollIntoView({ behavior: "smooth", block: "start" });
}
el("registro-filtro")?.addEventListener("change", () => renderizarRegistro(estado.perfil?.role === "admin"));
el("btn-limpar-busca")?.addEventListener("click", () => {
  el("registro-busca").value = "";
  el("registro-filtro").value = "todos";
  renderizarRegistro(estado.perfil?.role === "admin");
});
el("registro-busca")?.addEventListener("input", () => renderizarRegistro(estado.perfil?.role === "admin"));
el("btn-cancelar-registro")?.addEventListener("click", limparFormularioRegistro);
el("btn-criar-anteriores")?.addEventListener("click", async () => {
  if (!sb) return;
  el("erro-registro").textContent = "";
  el("ok-registro").textContent = "";
  const usados = new Set(estado.registros.map(r => r.numero));
  const faltantes = Array.from({ length: 32 }, (_, i) => i + 1).filter(n => !usados.has(n));
  if (!faltantes.length) { el("ok-registro").textContent = "Os lugares D-001 a D-032 já existem. ✅"; return; }
  try {
    await executar(sb.from("registros_membros").insert(faltantes.map(n => ({
      numero: n,
      nome: "A identificar",
      status: "saiu",
      observacao: "Registro anterior criado para manter a ordem. Edite a ficha quando identificar o jogador."
    }))).select(), "Criar lugares anteriores");
  } catch (error) { el("erro-registro").textContent = erroAmigavel(error, "Criar lugares anteriores"); console.error(error); return; }
  await carregarTudo();
  el("ok-registro").textContent = `${faltantes.length} lugar(es) anterior(es) criado(s). ✅`;
});
el("form-registro")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-registro").textContent = "";
  el("ok-registro").textContent = "";
  const id = el("registro-id").value;
  const nome = el("registro-nome").value.trim();
  const status = el("registro-status").value;
  const observacao = el("registro-observacao").value.trim();
  const idadeTexto = el("registro-idade").value.trim();
  const idade = idadeTexto ? Number.parseInt(idadeTexto, 10) : null;
  if (!nome) { el("erro-registro").textContent = "Digite o nome da ficha."; return; }
  if (idadeTexto && (!Number.isInteger(idade) || idade < 5 || idade > 120)) { el("erro-registro").textContent = "Informe uma idade válida ou deixe em branco."; return; }
  let numero = Number.parseInt(el("registro-numero").value, 10);
  if (!Number.isFinite(numero) || numero <= 0) {
    if (id) { el("erro-registro").textContent = "Informe o número do registro."; return; }
    numero = status === "saiu"
      ? proximoNumeroLivreAnterior()
      : Math.max(36, ...estado.registros.map(r => r.numero)) + 1;
  }
  const idOxideInformado = normalizarNick(el("registro-id-oxide").value);
  if (idOxideInformado) {
    const duplicado = estado.registros.find(r => String(r.id) !== id && normalizarNick(r.id_oxide) === idOxideInformado);
    if (duplicado) { el("erro-registro").textContent = `Já existe a ficha ${duplicado.codigo} com o ID no Oxide ${duplicado.id_oxide}. Edite aquela ficha em vez de criar outra.`; return; }
  }
  const dados = {
    numero,
    nome,
    idade,
    nick_oxide: el("registro-nick").value.trim(),
    id_oxide: el("registro-id-oxide").value.trim(),
    nivel_oxide: el("registro-nivel").value.trim(),
    data_registro: el("registro-data").value || null,
    status,
    observacao
  };
  let error;
  if (!id) {
    const ocupante = estado.registros.find(r => r.numero === numero);
    if (ocupante && ocupante.nome === "A identificar") {
      // Adicionar ocupando um lugar ainda não identificado.
      try { await executar(sb.from("registros_membros").update(dados).eq("id", ocupante.id).select(), "Salvar registro"); } catch (e) { error = e; }
    } else if (ocupante) {
      // Inserir empurrando as fichas seguintes, sem mexer no D-033.
      const porNumero = new Map(estado.registros.map(r => [r.numero, r]));
      let livre = numero;
      let placeholderParaRemover = null;
      while (porNumero.has(livre)) {
        const atual = porNumero.get(livre);
        if (atual.nome === "A identificar" && livre !== numero) { placeholderParaRemover = atual; break; }
        if (livre === 33) { livre = null; break; }
        livre += 1;
        if (livre === 33 && porNumero.has(33)) { livre = null; break; }
      }
      if (!livre) {
        el("erro-registro").textContent = `O número D-${String(numero).padStart(3, "0")} já está ocupado e não há lugar livre antes do D-033 para empurrar a ordem. Edite a ficha existente ou exclua uma ficha anterior.`;
        return;
      }
      if (placeholderParaRemover) {
        try {
          await executar(sb.from("registros_membros").delete().eq("id", placeholderParaRemover.id).select(), "Abrir lugar na ordem");
        } catch (e) { el("erro-registro").textContent = erroAmigavel(e, "Abrir lugar na ordem"); return; }
      }
      for (let n = livre - 1; n >= numero; n--) {
        const mover = porNumero.get(n);
        if (!mover) continue;
        try {
          await executar(sb.from("registros_membros").update({ numero: n + 1 }).eq("id", mover.id).select(), "Mover registro");
        } catch (e) { error = e; break; }
      }
      if (!error) { try { await executar(sb.from("registros_membros").insert(dados).select(), "Salvar registro"); } catch (e) { error = e; } }
    } else {
      try { await executar(sb.from("registros_membros").insert(dados).select(), "Salvar registro"); } catch (e) { error = e; }
    }
  } else {
    try { await executar(sb.from("registros_membros").update(dados).eq("id", id).select(), "Salvar registro"); } catch (e) { error = e; }
  }
  if (error) {
    el("erro-registro").textContent = (error.message || "").includes("duplicate") || (error.message || "").includes("unique") ? "Esse número já está ocupado. Escolha outro número." : erroAmigavel(error, "Salvar registro");
    console.error(error);
    return;
  }
  await carregarTudo();
  limparFormularioRegistro();
  el("ok-registro").textContent = id ? `Registro D-${String(numero).padStart(3, "0")} salvo! ✅` : `Registro D-${String(numero).padStart(3, "0")} adicionado! ✅`;
});

// ---------- patentes e permissões (Comando) ----------

let patentePermissoesSelecionada = "";

function renderizarPermissoes() {
  const caixa = el("lista-permissoes");
  if (!caixa) return;
  if (!temAlgumaPermissao(["permissoes_gerenciar", "patentes_gerenciar"])) { caixa.innerHTML = ""; return; }
  const minhaPatenteSel = patentePermissoesSelecionada === estado.perfil?.patente_id && estado.perfil?.role !== "admin";
  const podeEditarPermissoes = temPermissao("permissoes_gerenciar") && !minhaPatenteSel;
  const podeGerenciarPatentes = temPermissao("patentes_gerenciar");
  const seletor = el("permissoes-patente");
  if (!patentePermissoesSelecionada && estado.patentes.length) patentePermissoesSelecionada = estado.patentes[0].id;
  seletor.innerHTML = estado.patentes.map(p => `<option value="${p.id}"${p.id === patentePermissoesSelecionada ? " selected" : ""}>${escapar(p.nome)}${p.ativo ? "" : " (inativa)"}</option>`).join("");
  const grupos = [...new Set(estado.permissoesCatalogo.map(p => p.grupo))];
  caixa.innerHTML = (minhaPatenteSel ? `<p class="dica">🔒 Você não altera as permissões da própria patente.</p>` : "") + grupos.map(grupo => `
    <h3 class="subtitulo-secao">${escapar(grupo)}</h3>
    <ul class="lista">${estado.permissoesCatalogo.filter(p => p.grupo === grupo).map(p => {
      const ligada = estado.patentePermissoes.some(pp => pp.patente_id === patentePermissoesSelecionada && pp.permissao_chave === p.chave && pp.permitido);
      return `<li>
        <div><span class="quem">${escapar(p.rotulo)}</span></div>
        <div class="acoes">
          <label class="interruptor">
            <input type="checkbox" data-permissao-patente="${patentePermissoesSelecionada}" data-permissao-chave="${p.chave}" ${ligada ? "checked" : ""} ${podeEditarPermissoes ? "" : "disabled"}>
            <span>${ligada ? "Permitido" : "Bloqueado"}</span>
          </label>
        </div>
      </li>`;
    }).join("")}</ul>`).join("");
  el("form-nova-patente")?.classList.toggle("oculto", !podeGerenciarPatentes);
  const caixaPatentes = el("lista-patentes");
  if (caixaPatentes) {
    caixaPatentes.innerHTML = `<ul class="lista">${estado.patentes.map(p => {
      const membros = estado.todosPerfis.filter(m => m.patente_id === p.id).length;
      const registros = estado.registros.filter(r => r.patente_id === p.id).length;
      const permissoesLigadas = estado.patentePermissoes.filter(pp => pp.patente_id === p.id && pp.permitido).length;
      return `<li>
        <div>
          <span class="quem">${p.ordem}. ${escapar(p.nome)}</span>${p.ativo ? "" : ` <span class="status status-rejeitada">inativa</span>`}<br>
          <span class="quando">${escapar(p.descricao || "")}</span><br>
          <span class="quando">${membros} membro(s) · ${permissoesLigadas} permissão(ões) ligada(s)</span>
        </div>
        ${podeGerenciarPatentes ? `<div class="acoes">
          <button type="button" class="btn btn-mini btn-secundario" data-editar-patente="${p.id}">Editar</button>
          <button type="button" class="btn btn-mini ${p.ativo ? "btn-remover" : "btn-aprovar"}" data-alternar-patente="${p.id}">${p.ativo ? "Desativar" : "Ativar"}</button>
          ${membros === 0 && registros === 0 ? `<button type="button" class="btn btn-mini btn-reprovar" data-excluir-patente="${p.id}">Excluir</button>` : ""}
        </div>` : ""}
      </li>`;
    }).join("")}</ul>`;
  }
}

el("permissoes-patente")?.addEventListener("change", (ev) => {
  patentePermissoesSelecionada = ev.target.value;
  renderizarPermissoes();
});

function limparFormPatente() {
  el("patente-editando-id").value = "";
  el("nova-patente-nome").value = "";
  el("nova-patente-descricao").value = "";
  el("patente-form-titulo").textContent = "Nova patente";
  el("btn-salvar-patente").textContent = "Criar patente";
  el("btn-cancelar-patente")?.classList.add("oculto");
}
el("btn-cancelar-patente")?.addEventListener("click", limparFormPatente);

el("form-nova-patente")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-patente").textContent = "";
  el("ok-patente").textContent = "";
  const nome = el("nova-patente-nome").value.trim().toUpperCase();
  const descricao = el("nova-patente-descricao").value.trim();
  if (!nome) { el("erro-patente").textContent = "Digite o nome da patente."; return; }
  const editandoId = el("patente-editando-id").value;
  try {
    if (editandoId) {
      await executar(sb.from("patentes").update({ nome, descricao }).eq("id", editandoId).select(), "Editar patente");
    } else {
      const ordem = (estado.patentes.reduce((max, p) => Math.max(max, p.ordem), 0) || 0) + 1;
      await executar(sb.from("patentes").insert({ nome, ordem, descricao }).select(), "Criar patente");
    }
  } catch (erro) {
    el("erro-patente").textContent = erroAmigavel(erro, editandoId ? "Editar patente" : "Criar patente");
    return;
  }
  limparFormPatente();
  await carregarTudo();
  el("ok-patente").textContent = editandoId ? `Patente ${nome} salva! ✅` : `Patente ${nome} criada! ✅ Configure as permissões dela acima.`;
});

// ---------- ranking da semana ----------

function renderizarRanking() {
  const caixa = el("ranking-semana");
  const ehSeguidor = estado.perfil?.tipo_acesso === "seguidor";
  if (estado.rankingErro && !estado.ranking.length) {
    caixa.innerHTML = `<p class="vazio">Não consegui carregar o ranking agora.<br><button type="button" class="btn btn-mini btn-primario" data-tentar-ranking="1">Tentar de novo</button></p>`;
    return;
  }
  if (!estado.ranking.length) {
    caixa.innerHTML = ehSeguidor
      ? `<p class="vazio">Ninguém pontuou ainda nesta semana. Assim que o Comando confirmar entregas, o ranking aparece aqui. 💀</p>`
      : `<p class="vazio">Ninguém pontuou ainda nesta semana — registra a primeira entrega e sai na frente! 💀<br><button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registrar">Registrar entrega</button></p>`;
    return;
  }
  const linhas = estado.ranking
    .filter(r => !(estado.perfil?.role === "admin" && r.user_id === estado.usuario.id))
    .map(r => {
    const total = {
      gasolina: Number(r.gasolina) || 0,
      sulfur: Number(r.sulfur) || 0,
      madeira: Number(r.madeira) || 0
    };
    const soma = total.gasolina + total.sulfur + total.madeira;
    const prog = progressoDe(total, estado.metas);
    return { ...r, total, soma, prog };
  }).sort((a, b) =>
    (estado.metas ? b.prog.pct - a.prog.pct : 0) ||
    b.soma - a.soma ||
    a.display_name.localeCompare(b.display_name)
  );

  const medalhas = ["🥇", "🥈", "🥉"];
  const podio = linhas.slice(0, 3);
  const resto = linhas.slice(3);

  const pendentePorUsuario = new Map();
  for (const e of [...(estado.todasEntregas || []), ...(estado.minhasEntregas || [])]) {
    if (statusEntrega(e) !== "pendente") continue;
    pendentePorUsuario.set(e.user_id, (pendentePorUsuario.get(e.user_id) || 0) + (e.gasolina || 0) + (e.sulfur || 0) + (e.madeira || 0));
  }
  const itemHtml = (l, posicao) => `
    <li class="${l.user_id === estado.usuario.id ? "ranking-voce" : ""}">
      <div>
        <span class="quem">${medalhas[posicao] || `${posicao + 1}º`} ${escapar(l.display_name)}</span>${l.codigo ? ` <span class="codigo-badge">${escapar(String(l.codigo).replace(/^DEAD-/, "D-"))}</span>` : ""}${(l.patente || l.cargo) ? seloCargo(l.patente || l.cargo) : ""}${l.user_id === estado.usuario.id ? ` <span class="status status-completo">Você</span>` : ""}${pendentePorUsuario.get(l.user_id) ? ` <span class="status status-andamento">⏳ ${pendentePorUsuario.get(l.user_id)} aguardando</span>` : ""}<br>
        <span class="valores">⛽ ${l.total.gasolina} · 🧪 ${l.total.sulfur} · 🪵 ${l.total.madeira}</span>
      </div>
      <div class="ranking-pct">
        ${estado.metas ? `<span class="pct">${l.prog.pct}%</span><br><span class="status status-${l.prog.status}">${l.prog.rotuloStatus}</span>` : `<span class="pct">${l.soma}</span>`}
      </div>
    </li>`;

  caixa.innerHTML = `
    ${estado.metas ? "" : `<p class="dica">Sem meta definida nesta semana — o ranking é pelo total entregue.</p>`}
    <ul class="lista ranking-lista">
      ${podio.map((l, i) => itemHtml(l, i)).join("")}
      ${resto.map((l, i) => itemHtml(l, i + 3)).join("")}
    </ul>`;
}

// ---------- semanas anteriores ----------

function semanaComDeslocamento(desloc) {
  const domAtual = domingoCivil(partesCla());
  const domUtc = new Date(Date.UTC(domAtual.ano, domAtual.mes - 1, domAtual.dia - desloc * 7));
  const dom = { ano: domUtc.getUTCFullYear(), mes: domUtc.getUTCMonth() + 1, dia: domUtc.getUTCDate() };
  const sab = new Date(Date.UTC(dom.ano, dom.mes - 1, dom.dia + 6));
  const fmt = (a, m, d) => `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${a}`;
  return {
    inicioData: civilISO(dom.ano, dom.mes, dom.dia),
    inicioISO: instanteCla(dom),
    fimISO: instanteCla(dom, 7),
    texto: `${fmt(dom.ano, dom.mes, dom.dia)} a ${fmt(sab.getUTCFullYear(), sab.getUTCMonth() + 1, sab.getUTCDate())}`
  };
}

function montarSeletorSemanas() {
  const seletor = el("semana-anterior-select");
  const atual = estado.semanaAnterior?.offset ?? 1;
  seletor.innerHTML = Array.from({ length: 8 }, (_, i) => i + 1).map(desloc => {
    const s = semanaComDeslocamento(desloc);
    return `<option value="${desloc}"${desloc === atual ? " selected" : ""}>${desloc === 1 ? "Semana passada" : `${desloc} semanas atrás`} (${s.texto})</option>`;
  }).join("");
}

async function carregarSemanaAnterior(desloc, admin) {
  const caixa = el("semana-anterior-conteudo");
  caixa.innerHTML = `<p class="vazio">Carregando…</p>`;
  try {
    const semana = semanaComDeslocamento(desloc);
    const metas = await carregarMetas(semana);
    let consulta = sb.from("deliveries").select("*")
      .gte("created_at", semana.inicioISO)
      .lt("created_at", semana.fimISO)
      .order("created_at", { ascending: false });
    if (!admin) consulta = consulta.eq("user_id", estado.usuario.id);
    const { data, error } = await consulta;
    if (error) throw error;
    estado.semanaAnterior = { offset: desloc, metas, entregas: data || [], texto: semana.texto };
    renderizarSemanaAnterior(admin);
  } catch (erro) {
    console.error(erro);
    caixa.innerHTML = `<p class="vazio">Não consegui carregar essa semana. Tente de novo.</p>`;
  }
}

function renderizarSemanaAnterior(admin) {
  const caixa = el("semana-anterior-conteudo");
  const dados = estado.semanaAnterior;
  if (!dados) { caixa.innerHTML = ""; return; }
  const { metas, entregas } = dados;

  if (!admin) {
    const meuTotal = somarEntregas(entregas);
    caixa.innerHTML = `
      <h3 class="subtitulo-secao">Meu farm (${dados.texto})</h3>
      ${htmlProgresso(meuTotal, metas, somarPendentes(entregas))}
      <h3 class="subtitulo-secao">Minhas entregas</h3>
      ${entregas.length ? `<ul class="lista">${entregas.map(e => `
        <li><div>
          <span class="valores">⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
          <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}</span>
        </div></li>`).join("")}</ul>`
      : `<p class="vazio">Nenhuma entrega sua nessa semana.</p>`}`;
    return;
  }

  const aprovados = estado.todosPerfis.filter(p => p.approved && p.role !== "admin");
  const porMembro = new Map(aprovados.map(p => [p.id, []]));
  for (const e of entregas) {
    if (porMembro.has(e.user_id)) porMembro.get(e.user_id).push(e);
  }
  const totalCla = somarEntregas(entregas);
  const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));

  caixa.innerHTML = `
    <h3 class="subtitulo-secao">Resumo do clã (${dados.texto})</h3>
    <div class="resumo-numeros">
      ${RECURSOS.map(r => `
        <div class="resumo-numero">
          <span class="valor">${totalCla[r.chave]}</span>
          <span class="legenda">${r.emoji} ${r.rotulo} entregue</span>
        </div>`).join("")}
    </div>
    ${metas ? `<p class="dica">Meta daquela semana: ⛽ ${metas.gasolina} · 🧪 ${metas.sulfur} · 🪵 ${metas.madeira} por membro.</p>` : `<p class="dica">Naquela semana não havia meta definida.</p>`}
    <div class="tabela-wrap"><table>
      <thead><tr><th>Membro</th><th>⛽ Gasolina</th><th>🧪 Sulfur</th><th>🪵 Madeira</th><th>Progresso</th><th>Status</th></tr></thead>
      <tbody>
        ${aprovados.map(p => {
          const total = somarEntregas(porMembro.get(p.id) || []);
          const prog = progressoDe(total, metas);
          return `<tr>
            <td data-label="Membro"><strong>${escapar(p.display_name)}</strong>${seloCodigo(p)}${seloPatente(p)}</td>
            ${RECURSOS.map(r => {
              const meta = metas ? metas[r.chave] || 0 : null;
              const feito = total[r.chave] || 0;
              if (meta === null) return `<td data-label="${r.emoji} ${r.rotulo}">${feito}</td>`;
              const falta = Math.max(meta - feito, 0);
              return `<td data-label="${r.emoji} ${r.rotulo}">${feito}/${meta} ${falta > 0 ? `<span class="falta">(falta ${falta})</span>` : `<span class="ok">✓</span>`}</td>`;
            }).join("")}
            <td data-label="Progresso">${metas ? prog.pct + "%" : "—"}</td>
            <td data-label="Status"><span class="status status-${prog.status}">${prog.rotuloStatus}</span></td>
          </tr>`;
        }).join("")}
      </tbody>
    </table></div>
    <h3 class="subtitulo-secao">Entregas daquela semana</h3>
    ${entregas.length ? `<ul class="lista">${entregas.map(e => `
      <li><div>
        <span class="quem">${escapar(nomePorId.get(e.user_id) || "Membro")}</span>
        <span class="valores"> — ⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
        <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}</span>
      </div></li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nessa semana.</p>`}`;
}

// ---------- ações ----------

function valoresFormEntrega() {
  return {
    gasolina: numeroInteiro(el("ent-gasolina").value),
    sulfur: numeroInteiro(el("ent-sulfur").value),
    madeira: numeroInteiro(el("ent-madeira").value)
  };
}
function somasSemEdicao() {
  const lista = estado.minhasEntregas.filter(e => String(e.id) !== String(estado.editandoId || ""));
  return { aprovado: somarEntregas(lista), pendente: somarPendentes(lista) };
}
function faltaRecurso(chave) {
  if (!estado.metas) return 0;
  const { aprovado, pendente } = somasSemEdicao();
  return Math.max((estado.metas[chave] || 0) - aprovado[chave] - pendente[chave], 0);
}
function atualizarConfirmacaoEntrega() {
  const caixa = el("confirmacao-entrega");
  if (!caixa) return;
  const v = valoresFormEntrega();
  const lider = el("ent-lider")?.value || "";
  const { aprovado, pendente } = somasSemEdicao();
  const faltaDepois = RECURSOS.map(r => estado.metas
    ? `${r.emoji} ${Math.max((estado.metas[r.chave] || 0) - aprovado[r.chave] - pendente[r.chave] - v[r.chave], 0)}`
    : "").filter(Boolean).join(" · ");
  caixa.textContent = `Registrar ⛽ ${v.gasolina} · 🧪 ${v.sulfur} · 🪵 ${v.madeira} para ${lider || "— escolha o Comando —"}${estado.metas ? ` — após confirmação, faltam ${faltaDepois}` : ""}`;
}
function erroEntrega(mensagem, campoId) {
  const erro = el("erro-entrega");
  erro.textContent = mensagem;
  const campo = campoId ? el(campoId) : null;
  if (campo) {
    campo.classList.add("campo-erro");
    campo.scrollIntoView({ behavior: "smooth", block: "center" });
    campo.focus({ preventScroll: true });
    setTimeout(() => campo.classList.remove("campo-erro"), 3000);
  } else {
    erro.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}
["ent-gasolina", "ent-sulfur", "ent-madeira"].forEach(id => {
  el(id)?.addEventListener("focus", (ev) => ev.target.select());
});
el("form-entrega")?.addEventListener("input", atualizarConfirmacaoEntrega);
el("form-entrega")?.addEventListener("change", atualizarConfirmacaoEntrega);
el("resumo-rapido")?.addEventListener("click", () => el("cartao-progresso")?.scrollIntoView({ behavior: "smooth", block: "start" }));

el("form-entrega").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-entrega").textContent = "";
  el("ok-entrega").textContent = "";
  const gasolina = numeroInteiro(el("ent-gasolina").value);
  const sulfur = numeroInteiro(el("ent-sulfur").value);
  const madeira = numeroInteiro(el("ent-madeira").value);
  const lider = el("ent-lider").value;
  const cargo = el("ent-lider").selectedOptions[0]?.dataset.cargo || null;
  const observacao = el("ent-observacao").value.trim() || null;
  if (gasolina + sulfur + madeira === 0) {
    erroEntrega("Informe pelo menos um recurso maior que zero.", "ent-gasolina");
    return;
  }
  if (!lider) {
    erroEntrega(estado.lideres.length
      ? "Selecione pra qual Comando você entregou."
      : "Nenhum Comando cadastrado ainda. Avise o Comando do clã pra cadastrar os oficiais no site.", "ent-lider");
    return;
  }
  const btn = ev.target.querySelector("button[type=submit]");
  btn.disabled = true;
  let error = null;
  try {
    if (estado.editandoId) {
      await executar(sb.from("deliveries")
        .update({ gasolina, sulfur, madeira, lider, cargo, observacao })
        .eq("id", estado.editandoId).select(), "Salvar entrega");
    } else {
      await executar(sb.from("deliveries").insert({
        user_id: estado.usuario.id, gasolina, sulfur, madeira, lider, cargo, observacao
      }).select(), "Registrar entrega");
    }
  } catch (e) { error = e; }
  btn.disabled = false;
  if (error) {
    erroEntrega(erroAmigavel(error, estado.editandoId ? "Salvar alterações" : "Registrar entrega"));
    console.error(error);
    return;
  }
  const eraEdicao = Boolean(estado.editandoId);
  const origem = estado.origemEdicao;
  const admin = estado.perfil?.role === "admin";
  sairModoEdicao();
  el("ent-gasolina").value = "";
  el("ent-sulfur").value = "";
  el("ent-madeira").value = "";
  el("ent-observacao").value = "";
  await carregarTudo();
  const aprovadoAgora = somarEntregas(estado.minhasEntregas);
  const pendenteAgora = somarPendentes(estado.minhasEntregas);
  const projecao = estado.metas
    ? ` Quando confirmar, você chega a ⛽ ${aprovadoAgora.gasolina + pendenteAgora.gasolina} de ${estado.metas.gasolina || 0}.`
    : "";
  const cartao = el("cartao-confirmacao");
  if (eraEdicao) {
    mostrarPainel(origem);
    el("ok-entrega").textContent = admin
      ? "Alterações salvas! ✅"
      : "Alterações salvas! ⏳ A entrega voltou pra confirmação do Comando.";
    if (cartao) cartao.classList.add("oculto");
  } else {
    el("ok-entrega").textContent = "";
    if (cartao) {
      cartao.textContent = `✅ Entrega registrada: ⛽ ${gasolina} · 🧪 ${sulfur} · 🪵 ${madeira} para ${lider} — aguardando confirmação do Comando.${projecao}`;
      cartao.classList.remove("oculto");
      cartao.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }
  atualizarConfirmacaoEntrega();
});

// ---------- editar entrega ----------

function sairModoEdicao() {
  estado.editandoId = null;
  el("btn-enviar-entrega").textContent = "Enviar entrega";
  el("btn-cancelar-edicao").classList.add("oculto");
  el("editando-aviso").classList.add("oculto");
  el("editando-aviso").textContent = "";
}

function entrarModoEdicao(entrega, origem) {
  estado.editandoId = entrega.id;
  estado.origemEdicao = origem;
  el("ent-gasolina").value = entrega.gasolina || "";
  el("ent-sulfur").value = entrega.sulfur || "";
  el("ent-madeira").value = entrega.madeira || "";
  el("ent-observacao").value = entrega.observacao || "";
  const seletor = el("ent-lider");
  if (entrega.lider && ![...seletor.options].some(o => o.value === entrega.lider)) {
    const opcao = document.createElement("option");
    opcao.value = entrega.lider;
    opcao.textContent = entrega.cargo ? `${entrega.lider} — ${entrega.cargo}` : entrega.lider;
    opcao.dataset.cargo = entrega.cargo || "COMANDO";
    seletor.appendChild(opcao);
  }
  seletor.value = entrega.lider || "";
  const admin = estado.perfil?.role === "admin";
  el("editando-aviso").textContent = admin
    ? `✏️ Editando a entrega de ${formatarDataHora(entrega.created_at)}.`
    : `✏️ Editando a entrega de ${formatarDataHora(entrega.created_at)}. Ao salvar, ela volta pra confirmação do Comando.`;
  el("editando-aviso").classList.remove("oculto");
  el("btn-enviar-entrega").textContent = "Salvar alterações";
  el("btn-cancelar-edicao").classList.remove("oculto");
  el("erro-entrega").textContent = "";
  el("ok-entrega").textContent = "";
  el("cartao-confirmacao")?.classList.add("oculto");
  atualizarConfirmacaoEntrega();
  mostrarPainel("painel-registrar");
  window.scrollTo(0, 0);
}

el("btn-cancelar-edicao").addEventListener("click", () => {
  const origem = estado.origemEdicao;
  sairModoEdicao();
  el("ent-gasolina").value = "";
  el("ent-sulfur").value = "";
  el("ent-madeira").value = "";
  el("ent-observacao").value = "";
  el("erro-entrega").textContent = "";
  atualizarConfirmacaoEntrega();
  mostrarPainel(origem);
});

el("form-lider").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-lider").textContent = "";
  el("ok-lider").textContent = "";
  const nome = el("novo-lider").value.trim();
  if (!nome) { el("erro-lider").textContent = "Digite o nick do oficial."; return; }
  const cargo = el("novo-lider-cargo").value;
  try {
    await executar(sb.from("lideres").insert({ nome, cargo }).select(), "Adicionar oficial");
  } catch (error) {
    el("erro-lider").textContent = (error.message || "").includes("duplicate")
      ? "Esse oficial já está cadastrado no Comando."
      : erroAmigavel(error, "Adicionar oficial");
    console.error(error);
    return;
  }
  el("novo-lider").value = "";
  await carregarTudo();
  el("ok-lider").textContent = `${nome} adicionado ao Comando! ✅`;
});

el("form-codigo-entrada").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  el("erro-codigo-entrada").textContent = "";
  el("ok-codigo-entrada").textContent = "";
  let codigo = el("novo-codigo").value.trim().toUpperCase().replace(/\s+/g, "-");
  if (!codigo) {
    const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let sufixo = "";
    for (let i = 0; i < 6; i++) sufixo += alfabeto[Math.floor(Math.random() * alfabeto.length)];
    codigo = `DEAD-${sufixo}`;
  }
  const usosMaxTexto = el("novo-codigo-usos").value.trim();
  const usosMax = usosMaxTexto ? parseInt(usosMaxTexto, 10) : null;
  if (usosMaxTexto && (!Number.isInteger(usosMax) || usosMax < 1)) { el("erro-codigo-entrada").textContent = "O limite de usos precisa ser um número maior que zero."; return; }
  try {
    await executar(sb.from("codigos_entrada").insert({
      codigo,
      descricao: el("novo-codigo-descricao").value.trim(),
      usos_max: usosMax,
      created_by: estado.perfil?.id || null
    }).select(), "Criar código");
  } catch (error) { el("erro-codigo-entrada").textContent = error.code === "23505" ? "Esse código já existe. Escolha outro." : erroAmigavel(error, "Criar código"); return; }
  el("ok-codigo-entrada").textContent = `Código ${codigo} criado! Passe só para os membros do clã.`;
  ev.target.reset();
  await carregarTudo();
});

function renderizarDiasSemFarm() {
  const lista = el("lista-dias-sem-farm");
  if (!lista) return;
  const dias = estado.diasSemFarm || [];
  lista.innerHTML = dias.length
    ? `<ul class="lista">${dias.map(d => `
        <li>
          <div>
            <span class="valores">🎉 ${formatarDataCurta(d.data)}</span><br>
            <span class="quando">${d.motivo ? escapar(d.motivo) : "Dia de evento — farm não obrigatório"}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-remover" data-excluir-dia-sem-farm="${d.data}">Remover</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum dia sem farm marcado.</p>`;
}

el("form-dia-sem-farm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-dia-sem-farm").textContent = "";
  el("ok-dia-sem-farm").textContent = "";
  const data = el("dia-sem-farm-data").value;
  const motivo = el("dia-sem-farm-motivo").value.trim() || null;
  if (!data) { el("erro-dia-sem-farm").textContent = "Escolha o dia do evento."; return; }
  const btn = ev.target.querySelector("button[type=submit]");
  btn.disabled = true;
  let error = null;
  try {
    await executar(sb.from("dias_sem_farm").insert({ data, motivo }).select(), "Marcar dia sem farm");
  } catch (e) { error = e; }
  btn.disabled = false;
  if (error) {
    el("erro-dia-sem-farm").textContent = error.code === "23505"
      ? "Esse dia já está marcado como dia sem farm."
      : erroAmigavel(error, "Marcar dia sem farm");
    console.error(error);
    return;
  }
  el("dia-sem-farm-motivo").value = "";
  await carregarTudo();
  el("ok-dia-sem-farm").textContent = `Dia ${formatarDataCurta(data)} marcado: farm não obrigatório 🎉`;
});

async function repetirMeta() {
  if (!sb || !estado.metasAnteriores) return;
  const semana = semanaAtual();
  try {
    await executar(sb.from("weekly_goals").upsert({
      week_start: semana.inicioData,
      gasolina: estado.metasAnteriores.gasolina || 0,
      sulfur: estado.metasAnteriores.sulfur || 0,
      madeira: estado.metasAnteriores.madeira || 0
    }, { onConflict: "week_start" }).select(), "Repetir meta");
  } catch (erro) { avisarErro(erro, "Repetir meta"); return; }
  await carregarTudo();
  el("ok-metas").textContent = "Meta repetida da semana passada! ✅";
  mostrarAviso("🎯 Meta da semana definida (repetida da semana passada).", "painel-metas");
}
el("btn-repetir-meta")?.addEventListener("click", repetirMeta);

el("form-metas").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-metas").textContent = "";
  el("ok-metas").textContent = "";
  const semana = semanaAtual();
  try {
    await executar(sb.from("weekly_goals").upsert({
      week_start: semana.inicioData,
      gasolina: numeroInteiro(el("meta-gasolina").value),
      sulfur: numeroInteiro(el("meta-sulfur").value),
      madeira: numeroInteiro(el("meta-madeira").value)
    }, { onConflict: "week_start" }).select(), "Salvar metas");
  } catch (error) {
    el("erro-metas").textContent = erroAmigavel(error, "Salvar metas");
    console.error(error);
    return;
  }
  await carregarTudo();
  el("ok-metas").textContent = "Metas salvas! ✅";
});

// Mostra "Salvo ✓" do ladinho do seletor, sem sair da aba.
function mostrarSalvo(seletor) {
  if (!seletor) return;
  const aviso = document.createElement("span");
  aviso.className = "salvo-ok";
  aviso.textContent = "Salvo ✓";
  seletor.insertAdjacentElement("afterend", aviso);
  setTimeout(() => aviso.remove(), 2200);
}

// Seletores de cargo (oficiais do Comando e membros):
// salvam na hora, no lugar, sem recarregar nem voltar pra aba inicial.
document.addEventListener("change", async (ev) => {
  if (!sb) return;
  const sel = ev.target;
  if (sel.id === "ent-lider") {
    guardar("claDeadComando", sel.value);
    return;
  }
  if (sel.id === "semana-anterior-select") {
    await carregarSemanaAnterior(Number.parseInt(sel.value, 10) || 1, estado.perfil?.role === "admin" || temPermissao("relatorios_ver"));
    return;
  }
  if (sel.dataset.permissaoPatente) {
    const patenteId = sel.dataset.permissaoPatente;
    const chave = sel.dataset.permissaoChave;
    const permitido = sel.checked;
    sel.disabled = true;
    try {
      await executar(sb.from("patente_permissoes").upsert({ patente_id: patenteId, permissao_chave: chave, permitido }, { onConflict: "patente_id,permissao_chave" }).select(), "Alterar permissão");
    } catch (erro) { sel.disabled = false; sel.checked = !permitido; avisarErro(erro, "Alterar permissão"); return; }
    sel.disabled = false;
    const existente = estado.patentePermissoes.find(pp => pp.patente_id === patenteId && pp.permissao_chave === chave);
    if (existente) existente.permitido = permitido;
    else estado.patentePermissoes.push({ patente_id: patenteId, permissao_chave: chave, permitido });
    recalcularMinhasPermissoes();
    renderizarPermissoes();
    mostrarSalvo(sel);
    return;
  }
  if (sel.dataset.patenteLider) {
    const id = sel.dataset.patenteLider;
    const novo = sel.value;
    const oficial = estado.lideres.find(l => String(l.id) === id);
    const anterior = oficial?.cargo || "COMANDO";
    sel.disabled = true;
    try {
      await executar(sb.from("lideres").update({ cargo: novo }).eq("id", id).select(), "Alterar patente");
    } catch (erro) { sel.disabled = false; sel.value = anterior; avisarErro(erro, "Alterar patente"); return; }
    sel.disabled = false;
    if (oficial) oficial.cargo = novo;
    renderizarTudo(true);
    mostrarSalvo(document.querySelector(`[data-patente-lider="${id}"]`));
  }
  if (sel.dataset.statusRegistro) {
    const id = sel.dataset.statusRegistro;
    const registro = estado.registros.find(r => String(r.id) === id);
    const anterior = registro?.status || "";
    sel.disabled = true;
    try {
      await executar(sb.from("registros_membros").update({ status: sel.value }).eq("id", id).select(), "Alterar status");
    } catch (erro) { sel.disabled = false; sel.value = anterior; avisarErro(erro, "Alterar status"); return; }
    sel.disabled = false;
    if (registro) registro.status = sel.value;
    renderizarRegistro(estado.perfil?.role === "admin");
    return;
  }
  if (sel.dataset.patenteMembro) {
    const id = sel.dataset.patenteMembro;
    const novo = sel.value || null;
    const membro = estado.todosPerfis.find(p => String(p.id) === id);
    const anterior = membro?.patente_id || "";
    sel.disabled = true;
    const patente = patentePorId(novo);
    try {
      await executar(sb.from("profiles").update({ patente_id: novo, cargo: patente?.nome || null }).eq("id", id).select(), "Alterar patente");
    } catch (erro) { sel.disabled = false; sel.value = anterior; avisarErro(erro, "Alterar patente"); return; }
    sel.disabled = false;
    if (membro) { membro.patente_id = novo; membro.cargo = patente?.nome || null; }
    renderizarTudo(true);
    mostrarSalvo(document.querySelector(`[data-patente-membro="${id}"]`));
  }
});

// Botões dinâmicos (aprovar/reprovar/remover/excluir)
document.addEventListener("click", async (ev) => {
  if (!sb) return;
  const alvo = ev.target.closest("[data-aprovar],[data-reprovar],[data-remover-acesso],[data-excluir-entrega],[data-editar-entrega],[data-aprovar-entrega],[data-rejeitar-entrega],[data-excluir-lider],[data-editar-registro],[data-excluir-registro],[data-editar-patente],[data-alternar-patente],[data-excluir-patente],[data-tornar-membro],[data-remover-seguidor],[data-copiar-codigo],[data-alternar-codigo],[data-excluir-codigo],[data-carteirinha],[data-compartilhar-carteirinha],[data-excluir-dia-sem-farm],[data-salvar-id-oxide],[data-pedir-ajuda-id],[data-ir-painel],[data-ver-pendencias],[data-repetir-meta],[data-tentar-ranking],[data-chip],[data-completar],[data-copiar-convite],[data-vincular-oficial]");
  if (!alvo) return;

  if (alvo.dataset.salvarIdOxide) {
    const novoId = el("meu-id-oxide").value.trim();
    const confirmar = alvo.dataset.confirmarTroca === "1";
    alvo.disabled = true;
    const { error } = await sb.rpc("salvar_meu_id_oxide", { p_id_oxide: novoId, p_confirmar: confirmar });
    alvo.disabled = false;
    if (error) {
      const bruto = (error.message || "").trim();
      const msg = bruto.toLowerCase();
      const prefixo = msg.split(":")[0];
      const detalhe = bruto.includes(":") ? bruto.slice(bruto.indexOf(":") + 1).trim() : "";
      if (prefixo === "id_vinculado" && !confirmar) {
        const fichaAtual = estado.registros.find(r => normalizarNick(r.id_oxide) === normalizarNick(estado.perfil?.id_oxide));
        alvo.dataset.confirmarTroca = "1";
        alvo.textContent = `Sua ficha ${fichaAtual?.codigo || ""} vai desligar desta conta. Toque de novo pra trocar.`;
        alvo.classList.add("btn-confirmar-exclusao");
        setTimeout(() => {
          if (alvo.isConnected) { alvo.dataset.confirmarTroca = ""; alvo.textContent = "Salvar ID"; alvo.classList.remove("btn-confirmar-exclusao"); }
        }, 6000);
        return;
      }
      const texto = prefixo === "id_duplicado" || msg.includes("duplicate") || msg.includes("unique")
        ? (detalhe || "Esse ID já está em outra conta. Confira os números ou fale com o Comando.")
        : prefixo === "formato"
          ? (detalhe || "Formato de ID inválido. Confira o número do seu perfil no jogo.")
          : erroAmigavel(error, "Salvar ID");
      const erroId = el("erro-meu-id");
      if (erroId) erroId.textContent = texto; else mostrarAviso("⚠️ " + texto);
      return;
    }
    alvo.dataset.confirmarTroca = "";
    await carregarTudo();
    const okId = el("ok-meu-id");
    if (okId) okId.textContent = novoId ? `ID salvo ✓ ${novoId}` : "ID removido ✓";
    mostrarAviso(novoId ? `🪪 ID salvo ✓ ${novoId}` : "ID removido ✓", "painel-registro");
    return;
  }
  if (alvo.dataset.pedirAjudaId) {
    const texto = `💀 Comando, meu ID no Oxide é ${estado.perfil?.id_oxide || ""} (nick ${estado.perfil?.display_name || ""}) e minha ficha não apareceu no DEAD FARM. Podem completar minha ficha?`;
    try { await navigator.clipboard.writeText(texto); } catch {
      const area = document.createElement("textarea"); area.value = texto; document.body.appendChild(area); area.select(); document.execCommand("copy"); area.remove();
    }
    mostrarAviso("📋 Pedido copiado! Cola no grupo do clã.", "painel-registro");
    return;
  }
  if (alvo.dataset.irPainel) {
    mostrarPainel(alvo.dataset.irPainel);
    fecharMenu();
    window.scrollTo(0, 0);
    return;
  }
  if (alvo.dataset.verPendencias) {
    document.querySelector(".pendencias-extras")?.classList.remove("oculto");
    alvo.classList.add("oculto");
    return;
  }
  if (alvo.dataset.repetirMeta) { await repetirMeta(); return; }
  if (alvo.dataset.tentarRanking) { await carregarTudo(); return; }
  if (alvo.dataset.chip) {
    const [chave, valor] = alvo.dataset.chip.split(":");
    const campo = el(`ent-${chave}`);
    campo.value = numeroInteiro(campo.value) + Number.parseInt(valor, 10);
    atualizarConfirmacaoEntrega();
    return;
  }
  if (alvo.dataset.completar) {
    const chave = alvo.dataset.completar;
    const campo = el(`ent-${chave}`);
    const atual = numeroInteiro(campo.value);
    campo.value = atual + faltaRecurso(chave);
    atualizarConfirmacaoEntrega();
    return;
  }
  if (alvo.dataset.copiarConvite) {
    const lider = estado.lideres.find(l => String(l.id) === alvo.dataset.copiarConvite);
    const codigo = estado.codigosEntrada.find(c => c.ativo)?.codigo || "";
    const texto = `💀 ${lider?.nome || "Oficial"}, entra no DEAD FARM, o site oficial do farm do Clã Dead: https://deadfarm.vercel.app
Cria sua conta com o código de membro: ${codigo}
No cadastro, preenche seu ID no Oxide (fica no seu perfil dentro do jogo) pra sua carteirinha aparecer. Depois avisa o Comando pra aprovar.`;
    try { await navigator.clipboard.writeText(texto); } catch {
      const area = document.createElement("textarea"); area.value = texto; document.body.appendChild(area); area.select(); document.execCommand("copy"); area.remove();
    }
    alvo.textContent = "Convite copiado ✓";
    return;
  }
  if (alvo.dataset.vincularOficial) {
    const lider = estado.lideres.find(l => String(l.id) === alvo.dataset.vincularOficial);
    const perfil = lider ? perfilDoOficial(lider) : null;
    const ficha = lider ? estado.registros.find(r => normalizarNick(r.nick_oxide) === normalizarNick(lider.nome)) : null;
    if (!perfil || !ficha) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("registros_membros").update({ id_oxide: perfil.id_oxide }).eq("id", ficha.id).select(), "Vincular ID");
    } catch (erro) { avisarErro(erro, "Vincular ID"); alvo.disabled = false; return; }
    await carregarTudo();
    mostrarAviso(`🪪 ID vinculado à ficha ${ficha.codigo} ✓`, "painel-registro");
    return;
  }
  if (alvo.dataset.carteirinha) {
    const registro = estado.registros.find(r => String(r.id) === alvo.dataset.carteirinha);
    if (registro) baixarCarteirinha(registro);
    return;
  }
  if (alvo.dataset.compartilharCarteirinha) {
    const registro = estado.registros.find(r => String(r.id) === alvo.dataset.compartilharCarteirinha);
    if (registro) await compartilharCarteirinha(registro);
    return;
  }
  if (alvo.dataset.tornarMembro) {
    const id = alvo.dataset.tornarMembro;
    const seguidor = estado.todosPerfis.find(p => p.id === id);
    const patenteId = document.querySelector(`[data-patente-seguidor="${id}"]`)?.value || null;
    if (!seguidor) return;
    if (!confirm(`Tornar ${seguidor.display_name} membro do clã? Ele recebe a patente escolhida e o próximo número oficial.`)) return;
    try {
      await executar(sb.from("profiles").update({ tipo_acesso: "membro", approved: true, patente_id: patenteId, convite_status: "valido" }).eq("id", id).select(), "Tornar membro");
    } catch (erro) { avisarErro(erro, "Tornar membro"); return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.removerSeguidor) {
    const id = alvo.dataset.removerSeguidor;
    const seguidor = estado.todosPerfis.find(p => p.id === id);
    if (!seguidor) return;
    if (!confirm(`Remover o acesso de ${seguidor.display_name}? A conta de seguidor será apagada.`)) return;
    try {
      await executar(sb.from("profiles").delete().eq("id", id).select(), "Remover seguidor");
    } catch (erro) { avisarErro(erro, "Remover seguidor"); return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.copiarCodigo) {
    try { await navigator.clipboard.writeText(alvo.dataset.copiarCodigo); alvo.textContent = "Copiado ✓"; } catch { mostrarAviso(alvo.dataset.copiarCodigo); }
    return;
  }
  if (alvo.dataset.alternarCodigo) {
    const codigo = estado.codigosEntrada.find(c => c.id === alvo.dataset.alternarCodigo);
    if (!codigo) return;
    try {
      await executar(sb.from("codigos_entrada").update({ ativo: !codigo.ativo }).eq("id", codigo.id).select(), "Alterar código");
    } catch (erro) { avisarErro(erro, "Alterar código"); return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.excluirCodigo) {
    const codigo = estado.codigosEntrada.find(c => c.id === alvo.dataset.excluirCodigo);
    if (!codigo) return;
    if (!confirm(`Excluir o código ${codigo.codigo}? Quem tiver esse código não entra mais como membro.`)) return;
    try {
      await executar(sb.from("codigos_entrada").delete().eq("id", codigo.id).select(), "Excluir código");
    } catch (erro) { avisarErro(erro, "Excluir código"); return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.aprovar) {
    alvo.disabled = true;
    const selPatente = document.querySelector(`[data-patente-aprovacao="${alvo.dataset.aprovar}"]`);
    const patenteId = selPatente?.value || estado.patentes.find(p => p.nome === "SOLDADO")?.id || null;
    const patente = patentePorId(patenteId);
    try {
      await executar(sb.from("profiles").update({ approved: true, patente_id: patenteId, cargo: patente?.nome || "SOLDADO" }).eq("id", alvo.dataset.aprovar).select(), "Aprovar cadastro");
    } catch (erro) { avisarErro(erro, "Aprovar cadastro"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.reprovar) {
    if (!confirm("Reprovar este cadastro? O perfil será excluído e a pessoa precisará se cadastrar de novo.")) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("profiles").delete().eq("id", alvo.dataset.reprovar).select(), "Reprovar cadastro");
    } catch (erro) { avisarErro(erro, "Reprovar cadastro"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.removerAcesso) {
    if (!confirm("Remover o acesso deste membro? Ele volta pra lista de aguardando aprovação.")) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("profiles").update({ approved: false }).eq("id", alvo.dataset.removerAcesso).select(), "Remover acesso");
    } catch (erro) { avisarErro(erro, "Remover acesso"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.editarEntrega) {
    const todas = estado.perfil?.role === "admin" ? estado.todasEntregas : estado.minhasEntregas;
    const entrega = todas.find(e => String(e.id) === alvo.dataset.editarEntrega);
    if (!entrega) return;
    if (statusEntrega(entrega) === "aprovada" && alvo.dataset.confirmarEdicao !== "1") {
      alvo.dataset.confirmarEdicao = "1";
      alvo.textContent = "Editar volta pra análise. Toque de novo.";
      alvo.classList.add("btn-confirmar-exclusao");
      setTimeout(() => {
        if (alvo.isConnected && alvo.dataset.confirmarEdicao === "1") {
          alvo.dataset.confirmarEdicao = "";
          alvo.textContent = "Editar";
          alvo.classList.remove("btn-confirmar-exclusao");
        }
      }, 5000);
      return;
    }
    const origem = alvo.closest("#painel-historico-geral") ? "painel-historico-geral" : "painel-historico";
    entrarModoEdicao(entrega, origem);
    return;
  }

  if (alvo.dataset.excluirEntrega) {
    if (alvo.dataset.confirmarExclusao !== "1") {
      alvo.dataset.confirmarExclusao = "1";
      alvo.textContent = "Confirmar exclusão?";
      alvo.classList.add("btn-confirmar-exclusao");
      setTimeout(() => {
        if (alvo.isConnected && alvo.dataset.confirmarExclusao === "1") {
          alvo.dataset.confirmarExclusao = "";
          alvo.textContent = "Excluir";
          alvo.classList.remove("btn-confirmar-exclusao");
        }
      }, 4000);
      return;
    }
    alvo.disabled = true;
    alvo.textContent = "Excluindo…";
    const { data: excluidas, error } = await sb.from("deliveries")
      .delete().eq("id", alvo.dataset.excluirEntrega).select("id");
    if (error || !excluidas?.length) {
      mostrarAviso(error ? "⚠️ " + erroAmigavel(error, "Excluir entrega") : "⚠️ Excluir entrega: nada foi alterado — ela pode já ter sido confirmada pelo Comando.");
      alvo.disabled = false;
      alvo.dataset.confirmarExclusao = "";
      alvo.textContent = "Excluir";
      alvo.classList.remove("btn-confirmar-exclusao");
      return;
    }
    await carregarTudo();
    mostrarAviso("Entrega excluída ✅");
  }

  if (alvo.dataset.excluirDiaSemFarm) {
    alvo.disabled = true;
    try {
      await executar(sb.from("dias_sem_farm").delete().eq("data", alvo.dataset.excluirDiaSemFarm).select(), "Remover dia sem farm");
    } catch (erro) { avisarErro(erro, "Remover dia sem farm"); alvo.disabled = false; return; }
    await carregarTudo();
    return;
  }

  if (alvo.dataset.aprovarEntrega) {
    alvo.disabled = true;
    try {
      await executar(sb.from("deliveries").update({ status: "aprovada" }).eq("id", alvo.dataset.aprovarEntrega).select(), "Aprovar entrega");
    } catch (erro) { avisarErro(erro, "Aprovar entrega"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.rejeitarEntrega) {
    if (!confirm("Rejeitar esta entrega? Ela não vai contar pra meta do membro.")) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("deliveries").update({ status: "rejeitada" }).eq("id", alvo.dataset.rejeitarEntrega).select(), "Rejeitar entrega");
    } catch (erro) { avisarErro(erro, "Rejeitar entrega"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.editarRegistro) {
    const registro = estado.registros.find(r => String(r.id) === alvo.dataset.editarRegistro);
    if (registro) preencherFormularioRegistro(registro);
    return;
  }
  if (alvo.dataset.excluirRegistro) {
    const registro = estado.registros.find(r => String(r.id) === alvo.dataset.excluirRegistro);
    if (!registro) return;
    if (!confirm(`Excluir o registro ${registro.codigo} (${registro.nome})? O número ficará livre.`)) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("registros_membros").delete().eq("id", registro.id).select(), "Excluir registro");
    } catch (erro) { avisarErro(erro, "Excluir registro"); alvo.disabled = false; return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.editarPatente) {
    const p = patentePorId(alvo.dataset.editarPatente);
    if (!p) return;
    el("patente-editando-id").value = p.id;
    el("nova-patente-nome").value = p.nome;
    el("nova-patente-descricao").value = p.descricao || "";
    el("patente-form-titulo").textContent = `Editar patente ${p.nome}`;
    el("btn-salvar-patente").textContent = "Salvar patente";
    el("btn-cancelar-patente")?.classList.remove("oculto");
    el("erro-patente").textContent = "";
    el("form-nova-patente")?.scrollIntoView({ behavior: "smooth", block: "start" });
    el("nova-patente-nome").focus({ preventScroll: true });
    return;
  }
  if (alvo.dataset.alternarPatente) {
    const p = patentePorId(alvo.dataset.alternarPatente);
    if (!p) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("patentes").update({ ativo: !p.ativo }).eq("id", p.id).select(), "Alterar patente");
    } catch (erro) { avisarErro(erro, "Alterar patente"); alvo.disabled = false; return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.excluirPatente) {
    const p = patentePorId(alvo.dataset.excluirPatente);
    if (!p) return;
    if (!confirm(`Excluir a patente ${p.nome}? As permissões dela também serão removidas.`)) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("patentes").delete().eq("id", p.id).select(), "Excluir patente");
    } catch (erro) { avisarErro(erro, "Excluir patente"); alvo.disabled = false; return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.excluirLider) {
    if (!confirm("Remover este oficial do Comando? As entregas já registradas pra ele continuam no histórico.")) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("lideres").delete().eq("id", alvo.dataset.excluirLider).select(), "Remover oficial");
    } catch (erro) { avisarErro(erro, "Remover oficial"); alvo.disabled = false; return; }
    await carregarTudo();
  }
});

async function copiarTexto(texto, idOk, mensagem) {
  try {
    await navigator.clipboard.writeText(texto);
  } catch {
    const area = document.createElement("textarea");
    area.value = texto;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  el(idOk).textContent = mensagem;
}

// Copiar resumo pro Discord
el("btn-copiar-resumo").addEventListener("click", async () => {
  const semana = semanaAtual();
  const aprovados = estado.todosPerfis.filter(p => p.approved && p.role !== "admin");
  const porMembro = new Map();
  for (const p of aprovados) porMembro.set(p.id, []);
  for (const e of estado.todasEntregas) {
    if (porMembro.has(e.user_id)) porMembro.get(e.user_id).push(e);
  }
  const totalCla = somarEntregas(estado.todasEntregas);

  let texto = `💀 **DEAD FARM (DF) — FARM DA SEMANA** (${semana.texto})\n`;
  if (estado.metas) {
    texto += `🎯 Meta por membro: ⛽ ${estado.metas.gasolina} · 🧪 ${estado.metas.sulfur} · 🪵 ${estado.metas.madeira}\n`;
  }
  texto += `📦 Total do clã (aprovado): ⛽ ${totalCla.gasolina} · 🧪 ${totalCla.sulfur} · 🪵 ${totalCla.madeira}\n`;
  const porLiderDiscord = new Map();
  for (const e of estado.todasEntregas) {
    if (statusEntrega(e) !== "aprovada") continue;
    const nome = e.lider ? (e.cargo ? `${e.lider} (${e.cargo})` : e.lider) : "Sem Comando informado";
    if (!porLiderDiscord.has(nome)) porLiderDiscord.set(nome, []);
    porLiderDiscord.get(nome).push(e);
  }
  if (porLiderDiscord.size) {
    texto += `👑 Recebido pelo Comando:\n`;
    for (const [nome, lista] of porLiderDiscord) {
      const t = somarEntregas(lista);
      texto += `• ${nome}: ⛽ ${t.gasolina} · 🧪 ${t.sulfur} · 🪵 ${t.madeira}\n`;
    }
  }
  const pendentesDiscord = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length;
  if (pendentesDiscord) texto += `⏳ ${pendentesDiscord} entrega(s) aguardando confirmação do Comando.\n`;
  texto += `\n`;

  const completos = [];
  const devendo = [];
  for (const p of aprovados) {
    const total = somarEntregas(porMembro.get(p.id) || []);
    const prog = progressoDe(total, estado.metas);
    const nomeComCargo = `${codigoMembro(p) ? codigoMembro(p) + " " : ""}${p.display_name}${nomePatente(p) ? ` (${nomePatente(p)})` : ""}`;
    if (prog.status === "completo") {
      completos.push(`✅ ${nomeComCargo}`);
    } else if (estado.metas) {
      const faltas = RECURSOS
        .map(r => ({ r, falta: Math.max((estado.metas[r.chave] || 0) - (total[r.chave] || 0), 0) }))
        .filter(x => x.falta > 0)
        .map(x => `${x.r.emoji} ${x.falta}`)
        .join(" · ");
      devendo.push(`⚠️ ${nomeComCargo} — falta ${faltas} (${prog.pct}%)`);
    } else {
      devendo.push(`• ${nomeComCargo} — ⛽ ${total.gasolina} · 🧪 ${total.sulfur} · 🪵 ${total.madeira}`);
    }
  }
  if (completos.length) texto += `**Completaram a meta:**\n${completos.join("\n")}\n\n`;
  if (devendo.length) texto += `**Ainda devendo:**\n${devendo.join("\n")}\n`;
  if (!aprovados.length) texto += "Nenhum membro aprovado ainda.\n";

  await copiarTexto(texto, "ok-copiar", "Resumo copiado! É só colar no Discord. ✅");
});

// Copiar cobrança pro WhatsApp
el("btn-copiar-cobranca").addEventListener("click", async () => {
  const semana = semanaAtual();
  const aprovados = estado.todosPerfis.filter(p => p.approved && p.role !== "admin");
  const porMembro = new Map(aprovados.map(p => [p.id, []]));
  for (const e of estado.todasEntregas) {
    if (porMembro.has(e.user_id)) porMembro.get(e.user_id).push(e);
  }
  const diasFarm = diasFarmRestantes();
  const eventoHoje = diaSemFarmHoje();
  const prazo = (eventoHoje ? `🎉 *A Meta de Hoje não é obrigatória, foque no evento: ${eventoHoje.motivo || "evento do clã"}*\n` : "") +
    (diasFarm === 0
      ? "⏰ *A semana fecha HOJE (sábado)!*"
      : `⏰ A semana fecha sábado — restam ${diasFarm} dia(s) de farm.`);

  let texto = `💀 *DEAD FARM (DF) — FARM DA SEMANA* (${semana.texto})\n${prazo}\n`;
  if (estado.metas) {
    texto += `🎯 Meta: ⛽ ${estado.metas.gasolina} · 🧪 ${estado.metas.sulfur} · 🪵 ${estado.metas.madeira}\n`;
  }
  const emDia = [];
  const devendo = [];
  for (const p of aprovados) {
    const total = somarEntregas(porMembro.get(p.id) || []);
    const prog = progressoDe(total, estado.metas);
    const nomeComCargo = `${codigoMembro(p) ? codigoMembro(p) + " " : ""}${p.display_name}${nomePatente(p) ? ` (${nomePatente(p)})` : ""}`;
    if (prog.status === "completo") {
      emDia.push(`✅ ${nomeComCargo}`);
    } else if (estado.metas) {
      const faltas = RECURSOS
        .map(r => ({ r, falta: Math.max((estado.metas[r.chave] || 0) - (total[r.chave] || 0), 0) }))
        .filter(x => x.falta > 0)
        .map(x => `${x.r.emoji} ${x.falta}`)
        .join(" · ");
      const faltaG = Math.max((estado.metas.gasolina || 0) - (total.gasolina || 0), 0);
      const ritmo = diasFarm > 0 && faltaG > 0 ? ` (⛽ ${Math.ceil(faltaG / diasFarm)}/dia de farm)` : "";
      devendo.push(`⚠️ ${nomeComCargo} — falta ${faltas}${ritmo}`);
    } else {
      devendo.push(`• ${nomeComCargo} — ⛽ ${total.gasolina} · 🧪 ${total.sulfur} · 🪵 ${total.madeira}`);
    }
  }
  if (emDia.length) texto += `\n*Em dia:*\n${emDia.join("\n")}\n`;
  if (devendo.length) texto += `\n*Devendo farm:*\n${devendo.join("\n")}\n`;
  if (!aprovados.length) texto += "\nNenhum membro aprovado ainda.\n";
  texto += `\nBora farmar, tropa! 💀 Registra a entrega no site: https://deadfarm.vercel.app`;

  await copiarTexto(texto, "ok-copiar", "Cobrança copiada! É só colar no WhatsApp. ✅");
});

// ---------- aviso ao vivo (tempo real) ----------
// O site escuta mudanças no banco: entrega nova, cadastro novo,
// aprovação etc. aparecem na hora, sem recarregar a página.

let canalAoVivo = null;
let timerAoVivo = null;
let timerAviso = null;

function mostrarAviso(texto, painel) {
  const aviso = el("aviso-ao-vivo");
  aviso.textContent = texto;
  aviso.classList.remove("oculto");
  if (navigator.vibrate) navigator.vibrate(80);
  clearTimeout(timerAviso);
  timerAviso = setTimeout(() => aviso.classList.add("oculto"), 7000);
  aviso.onclick = () => {
    aviso.classList.add("oculto");
    if (painel && el(painel)) {
      mostrarPainel(painel);
      fecharMenu();
      window.scrollTo(0, 0);
    }
  };
}

function statusLocalEntrega(id) {
  const lista = [...(estado.todasEntregas || []), ...(estado.minhasEntregas || [])];
  const achada = lista.find(e => e.id === id);
  return achada ? statusEntrega(achada) : null;
}

function eventoAoVivo(tabela, payload) {
  const admin = estado.perfil?.role === "admin";
  const novo = payload.new || {};
  if (tabela === "deliveries") {
    if (payload.eventType === "INSERT" && admin && novo.user_id !== estado.usuario.id) {
      mostrarAviso("🔔 Nova entrega aguardando confirmação", "painel-aprovar");
    }
    if (payload.eventType === "UPDATE") {
      const antes = statusLocalEntrega(novo.id);
      if (!admin && novo.user_id === estado.usuario.id) {
        if (antes !== "aprovada" && novo.status === "aprovada") mostrarAviso("✅ Sua entrega foi aprovada!", "painel-historico");
        else if (antes !== "rejeitada" && novo.status === "rejeitada") mostrarAviso("❌ Sua entrega foi rejeitada. Fala com o Comando.", "painel-historico");
      }
      if (admin && novo.user_id !== estado.usuario.id && novo.status === "pendente" && antes && antes !== "pendente") {
        mostrarAviso("🔔 Uma entrega foi editada e aguarda confirmação", "painel-aprovar");
      }
    }
  }
  if (tabela === "profiles") {
    // Cadastro novo só vira pendência depois de confirmar o e-mail:
    // avisa no INSERT já confirmado ou quando a confirmação chega (UPDATE).
    const anterior = (estado.todosPerfis || []).find(p => p.id === novo.id);
    const virouPendente = !novo.approved && novo.email_confirmado && !(anterior && anterior.email_confirmado);
    if (admin && virouPendente && (payload.eventType === "INSERT" || payload.eventType === "UPDATE")) {
      mostrarAviso("🔔 Novo cadastro aguardando aprovação", "painel-aprovacoes");
    }
    if (payload.eventType === "UPDATE" && !admin && novo.id === estado.usuario.id && !estado.perfil?.approved && novo.approved) {
      mostrarAviso("✅ Seu acesso foi aprovado! Bem-vindo ao clã 💀", "painel-registrar");
    }
  }
  clearTimeout(timerAoVivo);
  timerAoVivo = setTimeout(() => atualizarAoVivo(tabela), 700);
}

function capturarInputs() {
  const valores = {};
  document.querySelectorAll("#tela-app input[id], #tela-app select[id], #tela-app textarea[id]").forEach(campo => {
    valores[campo.id] = campo.value;
  });
  const focado = document.activeElement;
  return {
    valores,
    focoId: focado && focado.id ? focado.id : "",
    selecao: focado && typeof focado.selectionStart === "number" ? [focado.selectionStart, focado.selectionEnd] : null
  };
}
function restaurarInputs(snap) {
  if (!snap) return;
  for (const [id, valor] of Object.entries(snap.valores)) {
    const campo = el(id);
    if (!campo) continue;
    if (campo.tagName === "SELECT" && ![...campo.options].some(o => o.value === valor)) continue;
    if (campo.value !== valor) campo.value = valor;
  }
  if (snap.focoId) {
    const campo = el(snap.focoId);
    if (campo && document.activeElement !== campo) {
      campo.focus({ preventScroll: true });
      if (snap.selecao && typeof campo.setSelectionRange === "function") {
        try { campo.setSelectionRange(snap.selecao[0], snap.selecao[1]); } catch { /* campo sem seleção */ }
      }
    }
  }
}
function renderizarComPreservacao(admin) {
  const snap = capturarInputs();
  renderizarTudo(admin);
  restaurarInputs(snap);
}
function assinaturaAtual() {
  const texto = JSON.stringify([
    estado.metas, estado.minhasEntregas, estado.todasEntregas, estado.registros,
    estado.ranking, estado.todosPerfis, estado.diasSemFarm, estado.lideres,
    estado.pendentesAntigas, estado.patentes, estado.patentePermissoes,
    estado.perfil?.approved, estado.perfil?.patente_id, estado.perfil?.id_oxide
  ]);
  let hash = 5381;
  for (let i = 0; i < texto.length; i++) hash = ((hash << 5) + hash + texto.charCodeAt(i)) >>> 0;
  return `${texto.length}:${hash}`;
}
function interagindo() {
  const ativo = document.activeElement;
  if (estado.editandoId) return true;
  return Boolean(ativo && ["INPUT", "SELECT", "TEXTAREA"].includes(ativo.tagName) && ativo.closest("#tela-app"));
}
document.addEventListener("focusout", () => {
  if (!estado.renderPendente) return;
  setTimeout(() => {
    if (!interagindo()) {
      estado.renderPendente = false;
      atualizarAoVivo();
    }
  }, 60);
});

async function atualizarAoVivo(tabela = "tudo") {
  if (!sb || !estado.usuario) return;
  try {
    const perfil = await carregarPerfil();
    const estavaPendente = !estado.perfil?.approved;
    estado.perfil = perfil;
    if (!perfil.approved) return;
    if (estavaPendente) { await carregarTudo(); return; }
    const admin = perfil.role === "admin";
    const semana = semanaAtual();
    if (tabela === "deliveries") {
      const podeTodas = admin || temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"]);
      if (podeTodas) {
        estado.todasEntregas = await carregarEntregas(semana, true);
        estado.minhasEntregas = estado.todasEntregas.filter(e => e.user_id === estado.usuario.id);
      } else {
        estado.minhasEntregas = await carregarEntregas(semana, false);
      }
      estado.pendentesAntigas = await carregarPendentesAntigas(semana);
      const { data: rankingMin, error: erroRankingMin } = await sb.rpc("ranking_semana", { inicio: semana.inicioISO, fim: semana.fimISO });
      estado.rankingErro = Boolean(erroRankingMin);
      if (!erroRankingMin) estado.ranking = rankingMin || [];
      finalizarAtualizacaoAoVivo(admin);
      return;
    }
    estado.metas = await carregarMetas(semana);
    const { data: lideres } = await sb.from("lideres").select("*").order("nome", { ascending: true });
    if (lideres) estado.lideres = lideres;
    const [{ data: patentes }, registros, { data: permissoes }, { data: matriz }] = await Promise.all([
      sb.from("patentes").select("*").order("ordem", { ascending: true }),
      carregarRegistros().catch(() => null),
      sb.from("permissoes").select("*"),
      sb.from("patente_permissoes").select("*")
    ]);
    if (patentes) estado.patentes = patentes;
    if (registros) estado.registros = registros;
    if (permissoes) estado.permissoesCatalogo = permissoes;
    if (matriz) estado.patentePermissoes = matriz;
    recalcularMinhasPermissoes();
    el("texto-usuario").textContent = [codigoMembro(estado.perfil), estado.perfil.display_name, nomePatente(estado.perfil)].filter(Boolean).join(" · ");
    const podeLerPerfis = admin || temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "membros_patentes"]);
    const podeLerTodasEntregas = admin || temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"]);
    if (podeLerPerfis) {
      const { data: perfis } = await sb.from("profiles").select("*").order("display_name", { ascending: true });
      if (perfis) estado.todosPerfis = perfis;
    }
    if (podeLerTodasEntregas) {
      estado.todasEntregas = await carregarEntregas(semana, true);
      estado.minhasEntregas = estado.todasEntregas.filter(e => e.user_id === estado.usuario.id);
    } else {
      estado.minhasEntregas = await carregarEntregas(semana, false);
    }
    const { data: ranking, error: erroRanking } = await sb.rpc("ranking_semana", {
      inicio: semana.inicioISO, fim: semana.fimISO
    });
    estado.rankingErro = Boolean(erroRanking);
    if (!erroRanking) estado.ranking = ranking || [];
    estado.diasSemFarm = await carregarDiasSemFarm();
    estado.metasAnteriores = await carregarMetasAnteriores(semana);
    estado.pendentesAntigas = await carregarPendentesAntigas(semana);
    finalizarAtualizacaoAoVivo(admin);
  } catch (erro) {
    console.error(erro);
  }
}

function finalizarAtualizacaoAoVivo(admin) {
  const assinatura = assinaturaAtual();
  const mudou = assinatura !== estado.assinaturaDados;
  estado.assinaturaDados = assinatura;
  if (mudou) {
    if (interagindo()) {
      estado.renderPendente = true;
    } else {
      const rolagem = window.scrollY;
      renderizarComPreservacao(admin);
      window.scrollTo(0, rolagem);
    }
  }
  atualizarBadge(admin);
}

function iniciarAoVivo() {
  if (!sb || canalAoVivo) return;
  canalAoVivo = sb
    .channel("cla-dead-ao-vivo")
    .on("postgres_changes", { event: "*", schema: "public", table: "deliveries" }, (p) => eventoAoVivo("deliveries", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => eventoAoVivo("profiles", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "registros_membros" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(() => atualizarAoVivo("registros_membros"), 700); })
    .on("postgres_changes", { event: "*", schema: "public", table: "patentes" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(() => atualizarAoVivo("patentes"), 700); })
    .on("postgres_changes", { event: "*", schema: "public", table: "patente_permissoes" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(() => atualizarAoVivo("patente_permissoes"), 700); })
    .on("postgres_changes", { event: "*", schema: "public", table: "dias_sem_farm" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(() => atualizarAoVivo("dias_sem_farm"), 700); })
    .subscribe();
}

function pararAoVivo() {
  if (canalAoVivo) {
    sb.removeChannel(canalAoVivo);
    canalAoVivo = null;
  }
}

// ---------- início ----------

(async function iniciar() {
  if (!configurado) {
    el("aviso-config").classList.remove("oculto");
    mostrarTela("tela-auth");
    return;
  }
  sb.auth.onAuthStateChange(async (evento, sessao) => {
    estado.usuario = sessao?.user ?? null;
    if (evento === "PASSWORD_RECOVERY") {
      // Veio pelo link do e-mail: mostra o formulário de nova senha.
      mostrarTela("tela-auth");
      mostrarFormAuth("nova-senha");
      return;
    }
    if (!estado.usuario) {
      estado.perfil = null;
      pararAoVivo();
      mostrarTela("tela-auth");
      return;
    }
    await carregarTudo();
  });
  const { data } = await sb.auth.getSession();
  if (!data.session) mostrarTela("tela-auth");
})();
