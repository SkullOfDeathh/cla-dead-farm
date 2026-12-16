// ============================================================
// CLÃ DEAD — lógica do site (Supabase Auth + Postgres)
// ============================================================

const CARGOS = ["COMANDO", "SARGENTO", "1° TENENTE", "2° TENENTE", "SUBTENENTE", "SOLDADO"];

function seloCargo(cargo) {
  return cargo ? ` <span class="status status-sem-meta">${escapar(cargo)}</span>` : "";
}

function rotuloComando(e) {
  if (!e.lider) return "";
  return ` · entregue para <strong>${escapar(e.lider)}</strong>${e.cargo ? ` (${escapar(e.cargo)})` : ""}`;
}

// ---------- patentes e permissões ----------

function ehAdmin() {
  return estado.perfil?.role === "admin";
}

function patentePorId(id) {
  return estado.patentes.find(p => p.id === id) || null;
}

function nomePatente(perfil) {
  if (!perfil) return "";
  const p = patentePorId(perfil.patente_id);
  if (p) return p.nome;
  return perfil.cargo || "";
}

function seloPatente(perfil) {
  const nome = nomePatente(perfil);
  return nome ? ` <span class="status status-sem-meta">${escapar(nome)}</span>` : "";
}

function temPermissao(chave) {
  if (ehAdmin()) return true;
  return estado.minhasPermissoes.has(chave);
}

function temAlgumaPermissao(chaves) {
  return chaves.some(c => temPermissao(c));
}

async function carregarPatentes() {
  const [{ data: patentes }, { data: permissoes }, { data: matriz }] = await Promise.all([
    sb.from("patentes").select("*").order("ordem", { ascending: true }),
    sb.from("permissoes").select("*").order("grupo", { ascending: true }),
    sb.from("patente_permissoes").select("*")
  ]);
  estado.patentes = patentes || [];
  estado.permissoesCatalogo = permissoes || [];
  estado.patentePermissoes = matriz || [];
  estado.minhasPermissoes = new Set(
    estado.patentePermissoes
      .filter(pp => pp.patente_id === estado.perfil?.patente_id && pp.permitido)
      .map(pp => pp.permissao_chave)
  );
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
  todosPerfis: [],      // perfis visíveis pra gestão (conforme permissão)
  todasEntregas: [],    // entregas da semana de todos (conforme permissão)
  lideres: [],          // oficiais sem conta que recebem entregas
  patentes: [],         // hierarquia da DEAD
  permissoesCatalogo: [], // permissões configuráveis
  patentePermissoes: [],  // matriz patente x permissão
  minhasPermissoes: new Set(), // permissões da minha patente
  vagas: [],            // vagas da CR (gestão)
  candidaturas: [],     // candidaturas da CR (gestão)
  vagasPublicas: [],    // vagas abertas (tela pública)
  vagaProva: null,      // vaga escolhida pra prova
  candidaturaAberta: null, // candidatura em avaliação
  fichas: [],           // fichas do CNC
  fichaAberta: null,    // ficha em visualização/edição
  advertencias: [],
  fas: [],
  formularios: [],
  ranking: [],          // totais aprovados por membro (função ranking_semana)
  abasAtuais: [],       // abas montadas (pra mostrarPainel achar o rótulo)
  editandoId: null,     // id da entrega em edição, ou null
  origemEdicao: "painel-historico",
  semanaAnterior: null  // { offset, metas, entregas } da semana escolhida
};

// ---------- utilidades de data/semana ----------

function segundaDaSemana(data) {
  const d = new Date(data.getFullYear(), data.getMonth(), data.getDate());
  const desloc = (d.getDay() + 6) % 7; // 0 = segunda
  d.setDate(d.getDate() - desloc);
  return d;
}

function dataISO(d) {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

function semanaAtual() {
  const seg = segundaDaSemana(new Date());
  const prox = new Date(seg);
  prox.setDate(prox.getDate() + 7);
  const dom = new Date(seg);
  dom.setDate(dom.getDate() + 6);
  return {
    inicioData: dataISO(seg),
    inicioISO: seg.toISOString(),
    fimISO: prox.toISOString(),
    texto: `${seg.toLocaleDateString("pt-BR")} a ${dom.toLocaleDateString("pt-BR")}`
  };
}

function formatarData(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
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

function htmlProgresso(entregue, metas) {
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
    html += `
      <div class="recurso-progresso">
        <div class="recurso-cabecalho">
          <span>${r.emoji} ${r.rotulo}</span>
          <span class="recurso-numeros">${feito} de ${meta} · falta ${falta}</span>
        </div>
        <div class="barra"><div class="barra-preenchida ${pct >= 100 ? "completa" : ""}" style="width:${pct}%"></div></div>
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
  const { data, error } = await sb.auth.signUp({
    email,
    password: senha,
    options: { data: { display_name: nome } }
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
    el("ok-cadastro").textContent = "Conta criada! Enviamos um link de confirmação pro seu e-mail — confirme e depois entre aqui (o Comando ainda precisa aprovar seu acesso). Se o e-mail não chegar em alguns minutos, olhe o spam; se você digitou o e-mail errado, crie a conta de novo com o e-mail certo.";
  }
  // Se já veio sessão, o onAuthStateChange leva pra tela de aguardando aprovação.
});

el("btn-sair").addEventListener("click", async () => {
  if (sb) await sb.auth.signOut();
});

el("btn-atualizar-pendente").addEventListener("click", () => carregarTudo());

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

async function carregarTudo() {
  if (!sb || !estado.usuario) return;
  const rolagemAnterior = window.scrollY;
  const jaEstavaNoApp = !el("tela-app").classList.contains("oculto");
  el("carregando").classList.remove("oculto");
  try {
    estado.perfil = await carregarPerfil();
    const semana = semanaAtual();
    el("texto-semana").textContent = semana.texto;

    if (!estado.perfil.approved) {
      el("pendente-nome").textContent = estado.perfil.display_name;
      mostrarTela("tela-pendente");
      iniciarAoVivo();
      return;
    }

    await carregarPatentes();
    const minhaPatente = nomePatente(estado.perfil);
    el("texto-usuario").textContent =
      estado.perfil.display_name + (minhaPatente ? ` (${minhaPatente})` : "");

    const admin = ehAdmin();
    estado.metas = await carregarMetas(semana);
    const { data: lideres, error: erroLideres } = await sb
      .from("lideres")
      .select("*")
      .order("nome", { ascending: true });
    if (erroLideres) throw erroLideres;
    estado.lideres = lideres || [];

    const vePerfis = temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "cnc_acessar", "advertencias_aplicar"]);
    const veEntregas = temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"]);
    if (temAlgumaPermissao(["cr_gerenciar", "cr_vagas", "cr_candidaturas"])) await carregarCR();
    if (temPermissao("cnc_acessar")) await carregarCNC();
    if (temPermissao("advertencias_aplicar")) await carregarAdvertencias();
    if (temAlgumaPermissao(["membros_gerenciar", "relatorios_ver"])) await carregarFas();
    if (temPermissao("formularios_acessar")) await carregarFormularios();
    if (vePerfis) {
      const { data: perfis, error } = await sb
        .from("profiles")
        .select("*")
        .order("display_name", { ascending: true });
      if (error) throw error;
      estado.todosPerfis = perfis || [];
    } else {
      estado.todosPerfis = [];
    }
    if (veEntregas) {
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
    estado.ranking = erroRanking ? [] : (ranking || []);

    montarAbas();
    renderizarTudo();
    iniciarAoVivo();
    if (abaAtiva === "painel-semanas") {
      await carregarSemanaAnterior(estado.semanaAnterior?.offset ?? 1, admin);
    }
    mostrarTela("tela-app");
    // Salvar uma opção não joga a pessoa pro topo da página.
    if (jaEstavaNoApp) window.scrollTo(0, rolagemAnterior);
  } catch (erro) {
    console.error(erro);
    el("carregando").textContent = "Erro ao carregar. Verifique sua conexão e recarregue a página.";
  }
}

// ---------- abas do app ----------

function montarAbas() {
  // O Comando supremo (conta admin) recebe e aprova — não entrega meta.
  // As demais abas aparecem conforme as permissões da patente.
  const admin = ehAdmin();
  const abas = [
    ...(admin ? [] : [{ id: "painel-registrar", rotulo: "Registrar", icone: "📝", grupo: "Farm" }]),
    ...(admin ? [] : [{ id: "painel-historico", rotulo: "Meu histórico", icone: "🗂️", grupo: "Farm" }]),
    { id: "painel-ranking", rotulo: "Ranking", icone: "🏆", grupo: "Farm" },
    { id: "painel-semanas", rotulo: "Semanas anteriores", icone: "📅", grupo: "Farm" }
  ];
  const pendentes = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length;
  if (temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"])) {
    abas.push({ id: "painel-resumo", rotulo: "Resumo do clã", icone: "💀", grupo: "Gestão do Farm" });
  }
  if (temPermissao("farm_aprovar_entregas")) {
    abas.push({ id: "painel-aprovar-entregas", rotulo: pendentes ? `Aprovar entregas (${pendentes})` : "Aprovar entregas", icone: "✅", grupo: "Gestão do Farm" });
    abas.push({ id: "painel-historico-geral", rotulo: "Entregas da semana", icone: "📦", grupo: "Gestão do Farm" });
  }
  if (temPermissao("aprovacoes_membros")) {
    abas.push({ id: "painel-aprovacoes", rotulo: "Aprovações", icone: "👥", grupo: "Gestão do Farm" });
  }
  if (temPermissao("farm_metas")) {
    abas.push({ id: "painel-metas", rotulo: "Metas", icone: "🎯", grupo: "Gestão do Farm" });
  }
  if (temPermissao("farm_oficiais")) {
    abas.push({ id: "painel-lideres", rotulo: "Oficiais", icone: "👑", grupo: "Gestão do Farm" });
  }
  if (temAlgumaPermissao(["cr_gerenciar", "cr_vagas", "cr_candidaturas"])) {
    abas.push({ id: "painel-cr", rotulo: "Central de Recrutamento", icone: "🎖️", grupo: "Recrutamento" });
  }
  if (temPermissao("cnc_acessar")) {
    abas.push({ id: "painel-cnc", rotulo: "CNC — Novos Cadastros", icone: "📋", grupo: "Recrutamento" });
  }
  if (temAlgumaPermissao(["membros_gerenciar", "relatorios_ver"])) {
    abas.push({ id: "painel-membros", rotulo: "Membros e Fãs", icone: "🪪", grupo: "Administração" });
  }
  if (temPermissao("advertencias_aplicar")) {
    abas.push({ id: "painel-advertencias", rotulo: "Advertências", icone: "⚠️", grupo: "Administração" });
  }
  if (temPermissao("formularios_acessar")) {
    abas.push({ id: "painel-formularios", rotulo: "Formulários", icone: "📨", grupo: "Administração" });
  }
  if (temPermissao("relatorios_ver")) {
    abas.push({ id: "painel-relatorios", rotulo: "Relatórios", icone: "📊", grupo: "Administração" });
  }
  if (temAlgumaPermissao(["permissoes_gerenciar", "patentes_gerenciar"])) {
    abas.push({ id: "painel-permissoes", rotulo: "Patentes e Permissões", icone: "🛡️", grupo: "Administração" });
  }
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
        await carregarSemanaAnterior(1, admin);
      }
    });
    nav.appendChild(btn);
  });
  estado.abasAtuais = abas;
  document.querySelectorAll(".painel").forEach(p => p.classList.add("oculto"));
  el(abaInicial).classList.remove("oculto");
  const abaAtual = abas.find(a => a.id === abaInicial);
  el("secao-atual").textContent = abaAtual ? `${abaAtual.icone} ${abaAtual.rotulo}` : "";
  atualizarBadge();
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

// Bolinha no ☰ com as pendências que a patente pode resolver
// (entregas aguardando confirmação + cadastros aguardando aprovação
// + candidaturas e fichas aguardando, quando os módulos existirem).
function atualizarBadge() {
  const badge = el("menu-badge");
  const entregasPendentes = temPermissao("farm_aprovar_entregas")
    ? estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length : 0;
  // Só conta cadastro que já confirmou o e-mail (antes disso, não aparece pra aprovação).
  const cadastrosPendentes = temPermissao("aprovacoes_membros")
    ? estado.todosPerfis.filter(p => !p.approved && p.email_confirmado).length : 0;
  const candidaturasPendentes = temPermissao("cr_candidaturas")
    ? (estado.candidaturas || []).filter(c => c.status === "aguardando").length : 0;
  const fichasPendentes = temPermissao("cnc_aprovar")
    ? (estado.fichas || []).filter(f => f.status === "aguardando_aprovacao").length : 0;
  const total = entregasPendentes + cadastrosPendentes + candidaturasPendentes + fichasPendentes;
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.classList.toggle("oculto", total === 0);
  el("btn-menu").setAttribute("aria-label", total ? `Abrir menu (${total} pendência(s))` : "Abrir menu");
  // Bolinha em cada aba do menu, pra saber onde está a novidade.
  const porAba = {
    "painel-aprovacoes": cadastrosPendentes,
    "painel-aprovar-entregas": entregasPendentes,
    "painel-cr": candidaturasPendentes,
    "painel-cnc": fichasPendentes
  };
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

function oficiaisQueRecebem() {
  // Quem recebe entrega: membros aprovados com patente de oficial
  // (Comando até Líder do Recrutamento) + oficiais sem conta da lista manual.
  const membros = (estado.todosPerfis.length ? estado.todosPerfis : [estado.perfil])
    .filter(p => p && p.approved)
    .filter(p => {
      const pat = patentePorId(p.patente_id);
      return pat ? pat.ordem <= 8 : p.role === "admin";
    })
    .map(p => ({ nome: p.display_name, patente: nomePatente(p) || "COMANDO" }));
  const manuais = estado.lideres
    .filter(l => !membros.some(m => m.nome.toLowerCase() === l.nome.toLowerCase()))
    .map(l => ({ nome: l.nome, patente: l.cargo || "COMANDO" }));
  return [...membros, ...manuais].sort((a, b) => a.nome.localeCompare(b.nome));
}

function renderizarTudo() {
  // Oficiais no formulário de entrega
  const seletorLider = el("ent-lider");
  // Lembra o último Comando escolhido, mesmo se a página recarregar.
  const liderSelecionado = seletorLider.value || lerGuardado("claDeadComando") || "";
  const oficiais = oficiaisQueRecebem();
  seletorLider.innerHTML = oficiais.length
    ? `<option value="">Selecione o oficial…</option>` +
      oficiais.map(o => `<option value="${escapar(o.nome)}" data-cargo="${escapar(o.patente)}">${escapar(o.nome)} — ${escapar(o.patente)}</option>`).join("")
    : `<option value="">Nenhum oficial cadastrado ainda</option>`;
  if (liderSelecionado) seletorLider.value = liderSelecionado;

  // Meu progresso (só aprovadas contam; pendentes aparecem à parte)
  const meuTotal = somarEntregas(estado.minhasEntregas);
  const meuPendente = somarPendentes(estado.minhasEntregas);
  const temPendente = meuPendente.gasolina + meuPendente.sulfur + meuPendente.madeira > 0;
  el("meu-progresso").innerHTML = htmlProgresso(meuTotal, estado.metas) +
    (temPendente
      ? `<p class="dica">⏳ Aguardando confirmação do Comando: ⛽ ${meuPendente.gasolina} · 🧪 ${meuPendente.sulfur} · 🪵 ${meuPendente.madeira} (ainda não conta pra meta)</p>`
      : "");

  // Meu histórico
  el("meu-historico").innerHTML = estado.minhasEntregas.length
    ? `<ul class="lista">${estado.minhasEntregas.map(e => `
        <li>
          <div>
            <span class="valores">⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
            <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-secundario" data-editar-entrega="${e.id}">Editar</button>
            <button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda.</p>`;

  renderizarRanking();
  montarSeletorSemanas();
  renderizarPermissoes();
  renderizarCR();
  renderizarCNC();
  renderizarAdvertencias();
  renderizarMembrosFas();
  renderizarFormularios();
  renderizarRelatorios();

  const veGestao = temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "cnc_acessar", "advertencias_aplicar", "farm_metas", "farm_oficiais"]);
  if (!veGestao) return;

  // --- Gestão (conforme permissões da patente) ---
  const aprovados = estado.todosPerfis.filter(p => p.approved);
  // Pra aprovação, só quem já confirmou o e-mail.
  const pendentes = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado);
  const aguardandoEmail = estado.todosPerfis.filter(p => !p.approved && !p.email_confirmado).length;

  const entregasPorMembro = new Map();
  for (const p of aprovados) entregasPorMembro.set(p.id, []);
  for (const e of estado.todasEntregas) {
    if (entregasPorMembro.has(e.user_id)) entregasPorMembro.get(e.user_id).push(e);
  }

  // Quem farma são os membros; o Comando recebe e aprova.
  const membrosFarm = aprovados.filter(p => p.role !== "admin");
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
      ${entregasPendentes.length ? `<br>⏳ <strong>${entregasPendentes.length}</strong> entrega(s) aguardando sua confirmação (aba Aprovar entregas).` : ""}
      ${pendentes.length ? `<br>⏳ <strong>${pendentes.length}</strong> cadastro(s) aguardando aprovação.` : ""}
      ${estado.metas ? "" : "<br>⚠️ As metas desta semana ainda não foram definidas (aba Metas)."}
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
            <button type="button" class="btn btn-mini btn-aprovar" data-aprovar-entrega="${e.id}">Aprovar</button>
            <button type="button" class="btn btn-mini btn-reprovar" data-rejeitar-entrega="${e.id}">Rejeitar</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega aguardando confirmação. 🎉</p>`;

  // Oficiais: membros com patente de oficial aparecem sozinhos;
  // a lista manual é pra oficiais que ainda não têm conta no site.
  const oficiaisMembros = aprovados.filter(p => {
    const pat = patentePorId(p.patente_id);
    return pat ? pat.ordem <= 8 : p.role === "admin";
  });
  el("lista-lideres").innerHTML =
    (oficiaisMembros.length
      ? `<h3 class="subtitulo-secao">Oficiais com conta no site</h3><ul class="lista">${oficiaisMembros.map(p => `
        <li><div><span class="quem">👑 ${escapar(p.display_name)}</span>${seloPatente(p)}</div></li>`).join("")}</ul>`
      : "") +
    `<h3 class="subtitulo-secao">Oficiais sem conta (lista manual)</h3>` +
    (estado.lideres.length
      ? `<ul class="lista">${estado.lideres.map(l => `
        <li>
          <div><span class="quem">👑 ${escapar(l.nome)}</span>${seloCargo(l.cargo || "COMANDO")}</div>
          <div class="acoes">
            <select class="seletor-cargo" data-cargo-lider="${l.id}" aria-label="Patente de ${escapar(l.nome)}">
              ${estado.patentes.filter(pa => pa.ativo && pa.ordem <= 8).map(pa => `<option value="${escapar(pa.nome)}"${(l.cargo || "COMANDO") === pa.nome ? " selected" : ""}>${escapar(pa.nome)}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-mini btn-remover" data-excluir-lider="${l.id}">Remover</button>
          </div>
        </li>`).join("")}</ul>`
      : `<p class="vazio">Nenhum oficial manual cadastrado. Adicione acima os oficiais que ainda não têm conta.</p>`);
  // Opções de patente no formulário de oficial manual
  const selNovoLider = el("novo-lider-cargo");
  if (selNovoLider) {
    selNovoLider.innerHTML = estado.patentes
      .filter(pa => pa.ativo && pa.ordem <= 8)
      .map(pa => `<option value="${escapar(pa.nome)}">${escapar(pa.nome)}</option>`).join("");
  }

  el("tabela-membros").innerHTML = membrosFarm.length ? `
    <div class="tabela-wrap"><table>
      <thead><tr>
        <th>Membro</th><th>⛽ Gasolina</th><th>🧪 Sulfur</th><th>🪵 Madeira</th><th>Progresso</th><th>Status</th>
      </tr></thead>
      <tbody>
        ${linhasMembros.map(l => `
          <tr>
            <td><strong>${escapar(l.perfil.display_name)}</strong>${l.perfil.role === "admin" ? " 👑" : ""}${nomePatente(l.perfil) ? `<br><span class="quando">${escapar(nomePatente(l.perfil))}</span>` : ""}</td>
            ${RECURSOS.map(r => {
              const meta = estado.metas ? estado.metas[r.chave] || 0 : null;
              const feito = l.total[r.chave] || 0;
              if (meta === null) return `<td>${feito}</td>`;
              const falta = Math.max(meta - feito, 0);
              return `<td>${feito}/${meta} ${falta > 0 ? `<span class="falta">(falta ${falta})</span>` : `<span class="ok">✓</span>`}</td>`;
            }).join("")}
            <td>${estado.metas ? l.prog.pct + "%" : "—"}</td>
            <td><span class="status status-${l.prog.status}">${l.prog.rotuloStatus}</span></td>
          </tr>`).join("")}
      </tbody>
    </table></div>`
    : `<p class="vazio">Nenhum membro aprovado ainda. Aprove os cadastros na aba Aprovações.</p>`;

  const patentePadrao = estado.patentes.find(p => p.nome === "SOLDADO");
  el("lista-pendentes").innerHTML = (pendentes.length
    ? `<ul class="lista">${pendentes.map(p => `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span><br>
            <span class="quando">cadastro em ${formatarDataHora(p.created_at)} · e-mail confirmado ✓</span>
          </div>
          <div class="acoes">
            <select class="seletor-cargo" data-patente-aprovacao="${p.id}" aria-label="Patente de ${escapar(p.display_name)}">
              ${estado.patentes.filter(pa => pa.ativo).map(pa => `<option value="${pa.id}"${patentePadrao && pa.id === patentePadrao.id ? " selected" : ""}>${escapar(pa.nome)}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-mini btn-aprovar" data-aprovar="${p.id}">Aprovar</button>
            <button type="button" class="btn btn-mini btn-reprovar" data-reprovar="${p.id}">Reprovar</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum cadastro aguardando. 🎉</p>`)
    + (aguardandoEmail
      ? `<p class="quando">📧 ${aguardandoEmail} cadastro(s) ainda não confirmaram o e-mail — aparecem aqui depois da confirmação.</p>`
      : "");

  el("lista-aprovados").innerHTML = aprovados.length
    ? `<ul class="lista">${aprovados.map(p => `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span>${p.role === "admin" ? " 👑" : ""}${seloPatente(p)}<br>
            <span class="quando">${p.codigo ? `${escapar(p.codigo)} · ` : ""}membro desde ${formatarDataHora(p.created_at)}</span>
          </div>
          <div class="acoes">
            ${temPermissao("membros_patentes") && p.role !== "admin" ? `
            <select class="seletor-cargo" data-patente-membro="${p.id}" aria-label="Patente de ${escapar(p.display_name)}">
              ${estado.patentes.filter(pa => pa.ativo).map(pa => `<option value="${pa.id}"${p.patente_id === pa.id ? " selected" : ""}>${escapar(pa.nome)}</option>`).join("")}
            </select>` : ""}
            ${temPermissao("membros_gerenciar") && p.id !== estado.usuario.id && p.role !== "admin" ? `<button type="button" class="btn btn-mini btn-remover" data-remover-acesso="${p.id}">Remover acesso</button>` : ""}
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum membro aprovado ainda.</p>`;

  // Metas atuais no formulário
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
            <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-secundario" data-editar-entrega="${e.id}">Editar</button>
            <button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda.</p>`;
}

// ---------- patentes e permissões ----------

let patentePermissoesSelecionada = "";

function renderizarPermissoes() {
  const caixa = el("lista-permissoes");
  if (!caixa) return;
  if (!temAlgumaPermissao(["permissoes_gerenciar", "patentes_gerenciar"])) { caixa.innerHTML = ""; return; }

  const seletor = el("permissoes-patente");
  if (!patentePermissoesSelecionada && estado.patentes.length) {
    patentePermissoesSelecionada = estado.patentes[0].id;
  }
  seletor.innerHTML = estado.patentes
    .map(p => `<option value="${p.id}"${p.id === patentePermissoesSelecionada ? " selected" : ""}>${escapar(p.nome)}${p.ativo ? "" : " (inativa)"}</option>`)
    .join("");

  const patente = patentePorId(patentePermissoesSelecionada);
  const grupos = [...new Set(estado.permissoesCatalogo.map(p => p.grupo))];
  const podeEditarPermissoes = temPermissao("permissoes_gerenciar");
  caixa.innerHTML = grupos.map(grupo => `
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

  // Lista de patentes (gerenciamento)
  const caixaPatentes = el("lista-patentes");
  if (caixaPatentes) {
    const podeGerenciar = temPermissao("patentes_gerenciar");
    caixaPatentes.innerHTML = `<ul class="lista">${estado.patentes.map(p => {
      const membros = estado.todosPerfis.filter(m => m.patente_id === p.id).length;
      return `<li>
        <div>
          <span class="quem">${p.ordem}. ${escapar(p.nome)}</span>${p.ativo ? "" : ` <span class="status status-rejeitada">inativa</span>`}<br>
          <span class="quando">${escapar(p.descricao || "")}</span><br>
          <span class="quando">${membros} membro(s) nesta patente</span>
        </div>
        ${podeGerenciar ? `<div class="acoes">
          <button type="button" class="btn btn-mini btn-secundario" data-editar-patente="${p.id}">Editar</button>
          <button type="button" class="btn btn-mini ${p.ativo ? "btn-remover" : "btn-aprovar"}" data-alternar-patente="${p.id}">${p.ativo ? "Desativar" : "Ativar"}</button>
          ${membros === 0 ? `<button type="button" class="btn btn-mini btn-reprovar" data-excluir-patente="${p.id}">Excluir</button>` : ""}
        </div>` : ""}
      </li>`;
    }).join("")}</ul>`;
  }
  const formNova = el("form-nova-patente");
  if (formNova) formNova.classList.toggle("oculto", !temPermissao("patentes_gerenciar"));
}

el("permissoes-patente")?.addEventListener("change", (ev) => {
  patentePermissoesSelecionada = ev.target.value;
  renderizarPermissoes();
});

el("form-nova-patente")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-patente").textContent = "";
  el("ok-patente").textContent = "";
  const nome = el("nova-patente-nome").value.trim().toUpperCase();
  const descricao = el("nova-patente-descricao").value.trim();
  if (!nome) { el("erro-patente").textContent = "Digite o nome da patente."; return; }
  const ordem = (estado.patentes.reduce((max, p) => Math.max(max, p.ordem), 0) || 0) + 1;
  const { error } = await sb.from("patentes").insert({ nome, ordem, descricao });
  if (error) {
    el("erro-patente").textContent = (error.message || "").includes("duplicate")
      ? "Já existe uma patente com esse nome."
      : "Não consegui criar a patente. Tente de novo.";
    return;
  }
  el("nova-patente-nome").value = "";
  el("nova-patente-descricao").value = "";
  await carregarTudo();
  el("ok-patente").textContent = `Patente ${nome} criada! ✅ Configure as permissões dela acima.`;
});

// ---------- ranking da semana ----------

function renderizarRanking() {
  const caixa = el("ranking-semana");
  if (!estado.ranking.length) {
    caixa.innerHTML = `<p class="vazio">Ranking indisponível no momento. Tente recarregar a página.</p>`;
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

  const itemHtml = (l, posicao) => `
    <li class="${l.user_id === estado.usuario.id ? "ranking-voce" : ""}">
      <div>
        <span class="quem">${medalhas[posicao] || `${posicao + 1}º`} ${escapar(l.display_name)}</span>${l.cargo ? seloCargo(l.cargo) : ""}${l.user_id === estado.usuario.id ? ` <span class="status status-completo">Você</span>` : ""}<br>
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
  const seg = segundaDaSemana(new Date());
  seg.setDate(seg.getDate() - desloc * 7);
  const prox = new Date(seg);
  prox.setDate(prox.getDate() + 7);
  const dom = new Date(seg);
  dom.setDate(dom.getDate() + 6);
  return {
    inicioData: dataISO(seg),
    inicioISO: seg.toISOString(),
    fimISO: prox.toISOString(),
    texto: `${seg.toLocaleDateString("pt-BR")} a ${dom.toLocaleDateString("pt-BR")}`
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
      ${htmlProgresso(meuTotal, metas)}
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
            <td><strong>${escapar(p.display_name)}</strong>${p.cargo ? `<br><span class="quando">${escapar(p.cargo)}</span>` : ""}</td>
            ${RECURSOS.map(r => {
              const meta = metas ? metas[r.chave] || 0 : null;
              const feito = total[r.chave] || 0;
              if (meta === null) return `<td>${feito}</td>`;
              const falta = Math.max(meta - feito, 0);
              return `<td>${feito}/${meta} ${falta > 0 ? `<span class="falta">(falta ${falta})</span>` : `<span class="ok">✓</span>`}</td>`;
            }).join("")}
            <td>${metas ? prog.pct + "%" : "—"}</td>
            <td><span class="status status-${prog.status}">${prog.rotuloStatus}</span></td>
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
  if (gasolina + sulfur + madeira === 0) {
    el("erro-entrega").textContent = "Informe pelo menos um recurso maior que zero.";
    return;
  }
  if (!lider) {
    el("erro-entrega").textContent = estado.lideres.length
      ? "Selecione pra qual Comando você entregou."
      : "Nenhum Comando cadastrado ainda. Avise o Comando do clã pra cadastrar os oficiais no site.";
    return;
  }
  const btn = ev.target.querySelector("button[type=submit]");
  btn.disabled = true;
  let error;
  if (estado.editandoId) {
    ({ error } = await sb.from("deliveries")
      .update({ gasolina, sulfur, madeira, lider, cargo })
      .eq("id", estado.editandoId));
  } else {
    ({ error } = await sb.from("deliveries").insert({
      user_id: estado.usuario.id, gasolina, sulfur, madeira, lider, cargo
    }));
  }
  btn.disabled = false;
  if (error) {
    el("erro-entrega").textContent = estado.editandoId
      ? "Não consegui salvar as alterações. Tente de novo."
      : "Não consegui registrar. Tente de novo.";
    console.error(error);
    return;
  }
  const eraEdicao = Boolean(estado.editandoId);
  const origem = estado.origemEdicao;
  const admin = estado.perfil?.role === "admin";
  sairModoEdicao();
  el("ent-gasolina").value = 0;
  el("ent-sulfur").value = 0;
  el("ent-madeira").value = 0;
  await carregarTudo();
  if (eraEdicao) {
    mostrarPainel(origem);
    el("ok-entrega").textContent = admin
      ? "Alterações salvas! ✅"
      : "Alterações salvas! ⏳ A entrega voltou pra confirmação do Comando.";
  } else {
    el("ok-entrega").textContent = `Entrega registrada para ${lider}! ⏳ Ela conta pra meta assim que o Comando confirmar a entrega.`;
  }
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
  el("ent-gasolina").value = entrega.gasolina || 0;
  el("ent-sulfur").value = entrega.sulfur || 0;
  el("ent-madeira").value = entrega.madeira || 0;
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
  mostrarPainel("painel-registrar");
  window.scrollTo(0, 0);
}

el("btn-cancelar-edicao").addEventListener("click", () => {
  const origem = estado.origemEdicao;
  sairModoEdicao();
  el("ent-gasolina").value = 0;
  el("ent-sulfur").value = 0;
  el("ent-madeira").value = 0;
  el("erro-entrega").textContent = "";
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
  const { error } = await sb.from("lideres").insert({ nome, cargo });
  if (error) {
    el("erro-lider").textContent = (error.message || "").includes("duplicate")
      ? "Esse oficial já está cadastrado no Comando."
      : "Não consegui adicionar. Tente de novo.";
    console.error(error);
    return;
  }
  el("novo-lider").value = "";
  await carregarTudo();
  el("ok-lider").textContent = `${nome} adicionado ao Comando! ✅`;
});

el("form-metas").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-metas").textContent = "";
  el("ok-metas").textContent = "";
  const semana = semanaAtual();
  const { error } = await sb.from("weekly_goals").upsert({
    week_start: semana.inicioData,
    gasolina: numeroInteiro(el("meta-gasolina").value),
    sulfur: numeroInteiro(el("meta-sulfur").value),
    madeira: numeroInteiro(el("meta-madeira").value)
  }, { onConflict: "week_start" });
  if (error) {
    el("erro-metas").textContent = "Não consegui salvar as metas. Tente de novo.";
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
    await carregarSemanaAnterior(Number.parseInt(sel.value, 10) || 1, estado.perfil?.role === "admin");
    return;
  }
  if (sel.dataset.cargoLider) {
    const id = sel.dataset.cargoLider;
    const novo = sel.value;
    const oficial = estado.lideres.find(l => String(l.id) === id);
    const anterior = oficial?.cargo || "COMANDO";
    sel.disabled = true;
    const { error } = await sb.from("lideres").update({ cargo: novo }).eq("id", id);
    sel.disabled = false;
    if (error) {
      sel.value = anterior;
      alert("Não consegui alterar o cargo. Tente de novo.");
      return;
    }
    if (oficial) oficial.cargo = novo;
    renderizarTudo();
    mostrarSalvo(document.querySelector(`[data-cargo-lider="${id}"]`));
  }
  if (sel.dataset.patenteMembro) {
    const id = sel.dataset.patenteMembro;
    const novo = sel.value || null;
    const membro = estado.todosPerfis.find(p => String(p.id) === id);
    const anterior = membro?.patente_id || "";
    sel.disabled = true;
    const { error } = await sb.from("profiles").update({ patente_id: novo }).eq("id", id);
    sel.disabled = false;
    if (error) {
      sel.value = anterior;
      alert("Não consegui alterar a patente. Tente de novo.");
      return;
    }
    if (membro) membro.patente_id = novo;
    renderizarTudo();
    mostrarSalvo(document.querySelector(`[data-patente-membro="${id}"]`));
  }
  if (sel.dataset.permissaoPatente) {
    const patenteId = sel.dataset.permissaoPatente;
    const chave = sel.dataset.permissaoChave;
    const permitido = sel.checked;
    sel.disabled = true;
    const { error } = await sb.from("patente_permissoes")
      .upsert({ patente_id: patenteId, permissao_chave: chave, permitido }, { onConflict: "patente_id,permissao_chave" });
    sel.disabled = false;
    if (error) {
      sel.checked = !permitido;
      alert("Não consegui salvar a permissão. Tente de novo.");
      return;
    }
    const existente = estado.patentePermissoes.find(pp => pp.patente_id === patenteId && pp.permissao_chave === chave);
    if (existente) existente.permitido = permitido;
    else estado.patentePermissoes.push({ patente_id: patenteId, permissao_chave: chave, permitido });
    if (patenteId === estado.perfil?.patente_id) {
      if (permitido) estado.minhasPermissoes.add(chave); else estado.minhasPermissoes.delete(chave);
      montarAbas();
    }
    mostrarSalvo(sel);
  }
});

// Botões dinâmicos (aprovar/reprovar/remover/excluir)
document.addEventListener("click", async (ev) => {
  if (!sb) return;
  const alvo = ev.target.closest("[data-aprovar],[data-reprovar],[data-remover-acesso],[data-excluir-entrega],[data-editar-entrega],[data-aprovar-entrega],[data-rejeitar-entrega],[data-excluir-lider],[data-editar-patente],[data-alternar-patente],[data-excluir-patente],[data-fazer-prova],[data-vaga-status],[data-excluir-vaga],[data-abrir-candidatura],[data-avaliar-candidatura],[data-abrir-ficha],[data-ficha-aprovar],[data-ficha-reprovar],[data-ficha-editar],[data-ficha-salvar],[data-ficha-teste],[data-ficha-vincular],[data-excluir-advertencia],[data-editar-advertencia],[data-excluir-fa],[data-formulario-status],[data-excluir-formulario]");
  if (!alvo) return;

  if (alvo.dataset.aprovar) {
    alvo.disabled = true;
    const selPatente = document.querySelector(`[data-patente-aprovacao="${alvo.dataset.aprovar}"]`);
    const patenteId = selPatente?.value || null;
    const { error } = await sb.from("profiles")
      .update({ approved: true, patente_id: patenteId }).eq("id", alvo.dataset.aprovar);
    if (error) { alert("Não consegui aprovar. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.reprovar) {
    if (!confirm("Reprovar este cadastro? O perfil será excluído e a pessoa precisará se cadastrar de novo.")) return;
    alvo.disabled = true;
    const { error } = await sb.from("profiles")
      .delete().eq("id", alvo.dataset.reprovar);
    if (error) { alert("Não consegui reprovar. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.removerAcesso) {
    if (!confirm("Remover o acesso deste membro? Ele volta pra lista de aguardando aprovação.")) return;
    alvo.disabled = true;
    const { error } = await sb.from("profiles")
      .update({ approved: false }).eq("id", alvo.dataset.removerAcesso);
    if (error) { alert("Não consegui remover. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.editarPatente) {
    const p = patentePorId(alvo.dataset.editarPatente);
    if (!p) return;
    const nome = prompt("Nome da patente:", p.nome);
    if (nome === null) return;
    const descricao = prompt("Descrição/funções da patente:", p.descricao || "");
    if (descricao === null) return;
    alvo.disabled = true;
    const { error } = await sb.from("patentes")
      .update({ nome: nome.trim().toUpperCase(), descricao: descricao.trim() }).eq("id", p.id);
    if (error) { alert("Não consegui editar a patente. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.alternarPatente) {
    const p = patentePorId(alvo.dataset.alternarPatente);
    if (!p) return;
    alvo.disabled = true;
    const { error } = await sb.from("patentes").update({ ativo: !p.ativo }).eq("id", p.id);
    if (error) { alert("Não consegui alterar a patente. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.excluirPatente) {
    const p = patentePorId(alvo.dataset.excluirPatente);
    if (!p) return;
    if (!confirm(`Excluir a patente ${p.nome}? As permissões dela também serão removidas.`)) return;
    alvo.disabled = true;
    const { error } = await sb.from("patentes").delete().eq("id", p.id);
    if (error) { alert("Não consegui excluir a patente. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.fazerProva) {
    abrirProva(alvo.dataset.fazerProva);
    return;
  }

  if (alvo.dataset.vagaStatus) {
    const [vagaId, novoStatus] = alvo.dataset.vagaStatus.split(":");
    alvo.disabled = true;
    const { error } = await sb.from("vagas").update({ status: novoStatus }).eq("id", vagaId);
    if (error) { alert("Não consegui alterar a vaga. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.excluirVaga) {
    if (!confirm("Excluir esta vaga? As candidaturas dela também serão removidas.")) return;
    alvo.disabled = true;
    const { error } = await sb.from("vagas").delete().eq("id", alvo.dataset.excluirVaga);
    if (error) { alert("Não consegui excluir a vaga. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.abrirCandidatura) {
    estado.candidaturaAberta = estado.candidaturas.find(c => c.id === alvo.dataset.abrirCandidatura) || null;
    renderizarCandidaturas();
    el("detalhe-candidatura").scrollIntoView({ behavior: "smooth" });
  }

  if (alvo.dataset.avaliarCandidatura) {
    const c = estado.candidaturaAberta;
    if (!c) return;
    const novoStatus = alvo.dataset.avaliarCandidatura;
    const avaliacao = {
      discursivas: el("aval-discursivas").value.trim(),
      nivel: el("aval-nivel").value,
      qualidades: el("aval-qualidades").value.trim(),
      melhorar: el("aval-melhorar").value.trim()
    };
    if (novoStatus !== "em_avaliacao" && !confirm(novoStatus === "aprovada"
      ? "Aprovar esta candidatura? O candidato vai pro CNC aguardando a aprovação final do Comando."
      : "Reprovar esta candidatura?")) return;
    alvo.disabled = true;
    const { error } = await sb.from("candidaturas").update({
      status: novoStatus, avaliacao, avaliado_por: estado.usuario.id, avaliado_em: new Date().toISOString()
    }).eq("id", c.id);
    if (error) { alert("Não consegui salvar a avaliação. Tente de novo."); alvo.disabled = false; return; }
    if (novoStatus === "aprovada") {
      await criarFichaDoCandidato(c);
    }
    estado.candidaturaAberta = null;
    await carregarTudo();
  }

  if (alvo.dataset.abrirFicha) {
    estado.fichaAberta = estado.fichas.find(f => f.id === alvo.dataset.abrirFicha) || null;
    renderizarCNC();
    el("detalhe-ficha").scrollIntoView({ behavior: "smooth" });
  }

  if (alvo.dataset.fichaSalvar) {
    const f = estado.fichaAberta;
    if (!f) return;
    const mudancas = [];
    const campos = {
      nome: el("ficha-nome").value.trim(),
      idade: Number.parseInt(el("ficha-idade").value, 10) || null,
      nick_oxide: el("ficha-nick").value.trim(),
      id_oxide: el("ficha-id-oxide").value.trim(),
      nivel_oxide: el("ficha-nivel").value.trim(),
      data_registro: el("ficha-data").value || f.data_registro
    };
    for (const [campo, valor] of Object.entries(campos)) {
      if (String(f[campo] ?? "") !== String(valor ?? "")) mudancas.push(`${campo}: "${f[campo] ?? ""}" → "${valor ?? ""}"`);
    }
    alvo.disabled = true;
    const novoStatus = f.status === "aguardando_aprovacao" ? "em_edicao" : f.status;
    const { error } = await sb.from("cnc_fichas").update({ ...campos, status: novoStatus }).eq("id", f.id);
    if (error) { alert("Não consegui salvar a ficha. Tente de novo."); alvo.disabled = false; return; }
    await registrarHistoricoCNC(f.id, "Ficha editada", mudancas.length ? mudancas.join("; ") : "Sem mudanças de conteúdo.");
    await carregarTudo();
  }

  if (alvo.dataset.fichaAprovar) {
    const f = estado.fichaAberta;
    if (!f) return;
    if (!confirm(`Aprovar e registrar ${f.nick_oxide}? A ficha ganha número de registro e o teste de 7 dias começa hoje.`)) return;
    alvo.disabled = true;
    const { error } = await sb.from("cnc_fichas").update({ status: "aprovado" }).eq("id", f.id);
    if (error) { alert("Não consegui aprovar a ficha. Tente de novo."); alvo.disabled = false; return; }
    await registrarHistoricoCNC(f.id, "Ficha aprovada e registrada", "Aprovada pelo Comando. Teste de 7 dias iniciado.");
    await carregarTudo();
  }

  if (alvo.dataset.fichaReprovar) {
    const f = estado.fichaAberta;
    if (!f) return;
    if (!confirm(`Reprovar a ficha de ${f.nick_oxide}?`)) return;
    alvo.disabled = true;
    const { error } = await sb.from("cnc_fichas").update({ status: "reprovado" }).eq("id", f.id);
    if (error) { alert("Não consegui reprovar a ficha. Tente de novo."); alvo.disabled = false; return; }
    await registrarHistoricoCNC(f.id, "Ficha reprovada", "Reprovada pelo Comando.");
    await carregarTudo();
  }

  if (alvo.dataset.fichaTeste) {
    const [fichaId, resultado] = alvo.dataset.fichaTeste.split(":");
    const f = estado.fichaAberta;
    if (!f || f.id !== fichaId) return;
    alvo.disabled = true;
    if (resultado === "prorrogado") {
      const novoFim = new Date((f.teste_fim || new Date().toISOString().slice(0, 10)) + "T12:00:00");
      novoFim.setDate(novoFim.getDate() + 7);
      const { error } = await sb.from("cnc_fichas").update({
        teste_fim: novoFim.toISOString().slice(0, 10), teste_avaliado_por: estado.usuario.id
      }).eq("id", f.id);
      if (error) { alert("Não consegui prorrogar. Tente de novo."); alvo.disabled = false; return; }
      await registrarHistoricoCNC(f.id, "Teste prorrogado", `Novo fim do teste: ${novoFim.toISOString().slice(0, 10)}.`);
    } else {
      const { error } = await sb.from("cnc_fichas").update({
        teste_resultado: resultado, teste_avaliado_por: estado.usuario.id
      }).eq("id", f.id);
      if (error) { alert("Não consegui registrar o resultado. Tente de novo."); alvo.disabled = false; return; }
      await registrarHistoricoCNC(f.id, resultado === "aprovado" ? "Aprovado no teste" : "Reprovado no teste",
        resultado === "aprovado" ? "Candidato efetivado: patente da conta vinculada vira SOLDADO." : "Candidato não efetivado.");
      if (resultado === "aprovado" && f.profile_id) {
        const soldado = estado.patentes.find(p => p.nome === "SOLDADO");
        if (soldado) await sb.from("profiles").update({ patente_id: soldado.id }).eq("id", f.profile_id);
      }
    }
    await carregarTudo();
  }

  if (alvo.dataset.fichaVincular) {
    const f = estado.fichaAberta;
    if (!f) return;
    const profileId = el("ficha-conta").value;
    if (!profileId) { alert("Selecione a conta do candidato."); return; }
    alvo.disabled = true;
    const { error } = await sb.from("cnc_fichas").update({ profile_id: profileId }).eq("id", f.id);
    if (error) { alert("Não consegui vincular. Tente de novo."); alvo.disabled = false; return; }
    const patenteTeste = estado.patentes.find(p => p.nome === (f.teste_resultado === "aprovado" ? "SOLDADO" : "SOLDADO EM RECRUTAMENTO"));
    if (patenteTeste) await sb.from("profiles").update({ patente_id: patenteTeste.id }).eq("id", profileId);
    await registrarHistoricoCNC(f.id, "Conta vinculada", "Conta do site vinculada à ficha; patente ajustada conforme o teste.");
    await carregarTudo();
  }

  if (alvo.dataset.editarAdvertencia) {
    const a = estado.advertencias.find(x => x.id === alvo.dataset.editarAdvertencia);
    if (!a) return;
    const motivo = prompt("Motivo da advertência:", a.motivo);
    if (motivo === null || !motivo.trim()) return;
    alvo.disabled = true;
    const { error } = await sb.from("advertencias").update({
      motivo: motivo.trim(), editada_por: estado.usuario.id, updated_at: new Date().toISOString()
    }).eq("id", a.id);
    if (error) { alert("Não consegui editar. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.excluirAdvertencia) {
    if (!confirm("Excluir esta advertência do histórico disciplinar?")) return;
    alvo.disabled = true;
    const { error } = await sb.from("advertencias").delete().eq("id", alvo.dataset.excluirAdvertencia);
    if (error) { alert("Não consegui excluir. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.excluirFa) {
    if (!confirm("Remover este fã/seguidor do registro?")) return;
    alvo.disabled = true;
    const { error } = await sb.from("fas").delete().eq("id", alvo.dataset.excluirFa);
    if (error) { alert("Não consegui remover. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.formularioStatus) {
    const [formId, novoStatus] = alvo.dataset.formularioStatus.split(":");
    alvo.disabled = true;
    const { error } = await sb.from("formularios_admin").update({
      status: novoStatus,
      resolvido_por: novoStatus === "resolvido" ? estado.usuario.id : null,
      updated_at: new Date().toISOString()
    }).eq("id", formId);
    if (error) { alert("Não consegui atualizar. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.excluirFormulario) {
    if (!confirm("Excluir este formulário?")) return;
    alvo.disabled = true;
    const { error } = await sb.from("formularios_admin").delete().eq("id", alvo.dataset.excluirFormulario);
    if (error) { alert("Não consegui excluir. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.editarEntrega) {
    const todas = estado.perfil?.role === "admin" ? estado.todasEntregas : estado.minhasEntregas;
    const entrega = todas.find(e => String(e.id) === alvo.dataset.editarEntrega);
    if (!entrega) return;
    const origem = alvo.closest("#painel-historico-geral") ? "painel-historico-geral" : "painel-historico";
    entrarModoEdicao(entrega, origem);
    return;
  }

  if (alvo.dataset.excluirEntrega) {
    if (!confirm("Excluir esta entrega?")) return;
    alvo.disabled = true;
    const { error } = await sb.from("deliveries")
      .delete().eq("id", alvo.dataset.excluirEntrega);
    if (error) { alert("Não consegui excluir. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.aprovarEntrega) {
    alvo.disabled = true;
    const { error } = await sb.from("deliveries")
      .update({ status: "aprovada" }).eq("id", alvo.dataset.aprovarEntrega);
    if (error) { alert("Não consegui aprovar. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.rejeitarEntrega) {
    if (!confirm("Rejeitar esta entrega? Ela não vai contar pra meta do membro.")) return;
    alvo.disabled = true;
    const { error } = await sb.from("deliveries")
      .update({ status: "rejeitada" }).eq("id", alvo.dataset.rejeitarEntrega);
    if (error) { alert("Não consegui rejeitar. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.excluirLider) {
    if (!confirm("Remover este oficial do Comando? As entregas já registradas pra ele continuam no histórico.")) return;
    alvo.disabled = true;
    const { error } = await sb.from("lideres")
      .delete().eq("id", alvo.dataset.excluirLider);
    if (error) { alert("Não consegui remover. Tente de novo."); alvo.disabled = false; return; }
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

  let texto = `💀 **CLÃ DEAD — FARM DA SEMANA** (${semana.texto})\n`;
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
    const nomeComCargo = p.cargo ? `${p.display_name} (${p.cargo})` : p.display_name;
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
  const diaSemana = (new Date().getDay() + 6) % 7; // 0 = segunda
  const diasRestantes = 6 - diaSemana;
  const prazo = diasRestantes === 0
    ? "⏰ *A semana fecha HOJE (domingo)!*"
    : `⏰ A semana fecha domingo — faltam ${diasRestantes} dia(s).`;

  let texto = `💀 *CLÃ DEAD — FARM DA SEMANA* (${semana.texto})\n${prazo}\n`;
  if (estado.metas) {
    texto += `🎯 Meta: ⛽ ${estado.metas.gasolina} · 🧪 ${estado.metas.sulfur} · 🪵 ${estado.metas.madeira}\n`;
  }
  const emDia = [];
  const devendo = [];
  for (const p of aprovados) {
    const total = somarEntregas(porMembro.get(p.id) || []);
    const prog = progressoDe(total, estado.metas);
    const nomeComCargo = p.cargo ? `${p.display_name} (${p.cargo})` : p.display_name;
    if (prog.status === "completo") {
      emDia.push(`✅ ${nomeComCargo}`);
    } else if (estado.metas) {
      const faltas = RECURSOS
        .map(r => ({ r, falta: Math.max((estado.metas[r.chave] || 0) - (total[r.chave] || 0), 0) }))
        .filter(x => x.falta > 0)
        .map(x => `${x.r.emoji} ${x.falta}`)
        .join(" · ");
      devendo.push(`⚠️ ${nomeComCargo} — falta ${faltas}`);
    } else {
      devendo.push(`• ${nomeComCargo} — ⛽ ${total.gasolina} · 🧪 ${total.sulfur} · 🪵 ${total.madeira}`);
    }
  }
  if (emDia.length) texto += `\n*Em dia:*\n${emDia.join("\n")}\n`;
  if (devendo.length) texto += `\n*Devendo farm:*\n${devendo.join("\n")}\n`;
  if (!aprovados.length) texto += "\nNenhum membro aprovado ainda.\n";
  texto += `\nBora farmar, tropa! 💀 Registra a entrega no site: https://cla-dead-farm.vercel.app`;

  await copiarTexto(texto, "ok-copiar", "Cobrança copiada! É só colar no WhatsApp. ✅");
});

// ---------- CR: Central de Recrutamento ----------

const PROVA_OBJETIVAS = [
  { pergunta: "Durante uma raid, um membro recebe uma ordem do Comando, mas acredita que existe uma estratégia melhor. O que ele deve fazer?", opcoes: ["Ignorar a ordem e executar sua própria estratégia", "Discutir durante a raid e atrasar a operação", "Cumprir a ordem e apresentar sua sugestão após a operação", "Abandonar a raid"] },
  { pergunta: "Um membro descobre a localização de uma base aliada. O que ele deve fazer com essa informação?", opcoes: ["Compartilhar com amigos de outro clã", "Manter sigilo e informar apenas ao Comando", "Postar no chat geral do servidor", "Usar a informação para benefício próprio"] },
  { pergunta: "Durante um combate PvP, sua equipe está em desvantagem de 1 contra 3. Qual é a melhor atitude?", opcoes: ["Fugir imediatamente sem avisar", "Comunicar a situação, buscar cobertura e aguardar reforço ou ordem", "Desconectar do servidor", "Atacar sem estratégia"] },
  { pergunta: "O que significa lealdade dentro da DEAD?", opcoes: ["Obedecer apenas quando concordar", "Defender apenas os amigos próximos", "Proteger o clã, respeitar a hierarquia e nunca trair seus membros", "Fazer apenas o que for vantajoso para si"] },
  { pergunta: "Você descobre que um membro está passando informações da DEAD para outro clã. O que fazer?", opcoes: ["Ajudar o membro", "Informar imediatamente ao Comando", "Ignorar a situação", "Espalhar boatos sem provas"] },
  { pergunta: "Qual característica é essencial para um verdadeiro membro da DEAD?", opcoes: ["Individualismo", "Desrespeito à hierarquia", "Disciplina, lealdade e trabalho em equipe", "Buscar apenas benefício próprio"] },
  { pergunta: "Durante uma operação, o Comando ordena a retirada. Qual deve ser sua atitude?", opcoes: ["Continuar lutando sozinho", "Cumprir a ordem e recuar de forma organizada", "Desobedecer por estar perto da vitória", "Sair do Discord"] },
  { pergunta: "Um superior corrige você na frente da equipe. Qual é a melhor reação?", opcoes: ["Responder com desrespeito", "Sair do clã imediatamente", "Ouvir, respeitar a hierarquia e buscar melhorar", "Tentar prejudicar o superior"] }
];

const PROVA_DISCURSIVAS = [
  "Por que você deseja entrar para a DEAD?",
  "Qual é sua experiência no Oxide, PvP, raids e trabalho em equipe?",
  "Quais são suas principais qualidades como jogador e membro de um clã?",
  "Quais são seus pontos fracos e o que você pretende melhorar?"
];

const ROTULO_STATUS_CANDIDATURA = {
  aguardando: "⏳ Aguardando análise",
  em_avaliacao: "🔍 Em avaliação",
  aprovada: "✅ Aprovada",
  reprovada: "❌ Reprovada"
};

// --- área pública (sem login) ---

async function carregarVagasPublicas() {
  if (!sb) return;
  const { data } = await sb.from("vagas").select("*").order("created_at", { ascending: false });
  estado.vagasPublicas = data || [];
  renderizarVagasPublicas();
}

function renderizarVagasPublicas() {
  const caixa = el("vagas-publicas");
  if (!caixa) return;
  caixa.innerHTML = estado.vagasPublicas.length
    ? estado.vagasPublicas.map(v => `
      <div class="cartao cartao-vaga">
        <h3>🎖️ ${escapar(v.titulo)}</h3>
        <p class="quando">Cargo: <strong>${escapar(v.cargo_nome || "Soldado")}</strong> · ${v.quantidade} vaga(s)${v.fecha_em ? ` · inscrições até ${formatarData(v.fecha_em + "T12:00:00")}` : ""}</p>
        ${v.descricao ? `<p>${escapar(v.descricao)}</p>` : ""}
        ${v.requisitos ? `<p class="dica"><strong>Requisitos:</strong> ${escapar(v.requisitos)}</p>` : ""}
        <button type="button" class="btn btn-primario btn-grande" data-fazer-prova="${v.id}">Fazer a Prova Oficial</button>
      </div>`).join("")
    : `<p class="vazio">Nenhuma vaga aberta no momento. Volte em breve, guerreiro. 💀</p>`;
}

function abrirProva(vagaId) {
  const vaga = estado.vagasPublicas.find(v => v.id === vagaId);
  if (!vaga) return;
  estado.vagaProva = vaga;
  el("prova-titulo-vaga").textContent = `Prova Oficial — ${vaga.titulo}`;
  el("prova-objetivas").innerHTML = PROVA_OBJETIVAS.map((q, i) => `
    <fieldset class="questao">
      <legend>${i + 1}. ${escapar(q.pergunta)}</legend>
      ${q.opcoes.map((op, j) => `
        <label class="opcao-prova">
          <input type="radio" name="q${i}" value="${"ABCD"[j]}">
          <span><strong>${"ABCD"[j]})</strong> ${escapar(op)}</span>
        </label>`).join("")}
    </fieldset>`).join("");
  el("prova-discursivas").innerHTML = PROVA_DISCURSIVAS.map((q, i) => `
    <label for="disc-${i}">${i + 1}. ${escapar(q)}</label>
    <textarea id="disc-${i}" rows="3" maxlength="1000" placeholder="Escreva sua resposta…"></textarea>`).join("");
  el("erro-prova").textContent = "";
  el("ok-prova").textContent = "";
  el("area-vagas").classList.add("oculto");
  el("area-prova").classList.remove("oculto");
  window.scrollTo(0, 0);
}

el("form-prova")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb || !estado.vagaProva) return;
  el("erro-prova").textContent = "";
  el("ok-prova").textContent = "";
  // Honeypot anti-spam: campo invisível que só robô preenche.
  if (el("prova-site").value) { el("ok-prova").textContent = "Candidatura enviada! ✅"; return; }
  const nome = el("prova-nome").value.trim();
  const nick = el("prova-nick").value.trim();
  const idade = Number.parseInt(el("prova-idade").value, 10) || null;
  const email = el("prova-email").value.trim();
  if (!nome || !nick) { el("erro-prova").textContent = "Preencha seu nome e seu nick no Oxide."; return; }
  const objetivas = [];
  for (let i = 0; i < 8; i++) {
    const marcada = document.querySelector(`input[name="q${i}"]:checked`);
    if (!marcada) { el("erro-prova").textContent = `Responda a questão ${i + 1} antes de enviar.`; return; }
    objetivas.push(marcada.value);
  }
  const discursivas = [];
  for (let i = 0; i < 4; i++) {
    const texto = el(`disc-${i}`).value.trim();
    if (texto.length < 3) { el("erro-prova").textContent = `Responda a pergunta discursiva ${i + 1} antes de enviar.`; return; }
    discursivas.push(texto);
  }
  const btn = el("btn-enviar-prova");
  btn.disabled = true;
  const { error } = await sb.from("candidaturas").insert({
    vaga_id: estado.vagaProva.id, nome, nick_oxide: nick, idade, email,
    respostas: { objetivas, discursivas }
  });
  btn.disabled = false;
  if (error) {
    el("erro-prova").textContent = (error.message || "").includes("prova_incompleta")
      ? "Faltou responder alguma questão. Confira a prova e tente de novo."
      : "Não consegui enviar. A vaga pode ter fechado — tente de novo.";
    console.error(error);
    return;
  }
  el("area-prova").classList.add("oculto");
  el("area-vagas").classList.remove("oculto");
  el("ok-recrutamento").textContent = "💀 Candidatura enviada! O Comando vai avaliar sua prova. Fique de olho no seu e-mail/Discord. A LEALDADE É NOSSA FORÇA.";
  window.scrollTo(0, 0);
});

el("btn-voltar-vagas")?.addEventListener("click", () => {
  el("area-prova").classList.add("oculto");
  el("area-vagas").classList.remove("oculto");
});

el("btn-recrutamento")?.addEventListener("click", async () => {
  const area = el("area-recrutamento");
  area.classList.toggle("oculto");
  if (!area.classList.contains("oculto")) await carregarVagasPublicas();
});

// --- gestão da CR ---

async function carregarCR() {
  const [{ data: vagas }, { data: candidaturas }] = await Promise.all([
    sb.from("vagas").select("*").order("created_at", { ascending: false }),
    sb.from("candidaturas").select("*").order("created_at", { ascending: false })
  ]);
  estado.vagas = vagas || [];
  estado.candidaturas = candidaturas || [];
}

function renderizarCR() {
  const caixaVagas = el("lista-vagas");
  if (!caixaVagas) return;
  const podeVagas = temPermissao("cr_vagas") || temPermissao("cr_gerenciar");
  const selPatente = el("vaga-patente");
  if (selPatente && !selPatente.options.length) {
    selPatente.innerHTML = estado.patentes.filter(p => p.ativo)
      .map(p => `<option value="${p.id}" data-nome="${escapar(p.nome)}">${escapar(p.nome)}</option>`).join("");
    const soldado = estado.patentes.find(p => p.nome === "SOLDADO");
    if (soldado) selPatente.value = soldado.id;
  }
  el("form-vaga")?.classList.toggle("oculto", !podeVagas);

  caixaVagas.innerHTML = estado.vagas.length
    ? `<ul class="lista">${estado.vagas.map(v => {
      const qtd = estado.candidaturas.filter(c => c.vaga_id === v.id).length;
      return `<li>
        <div>
          <span class="quem">🎖️ ${escapar(v.titulo)}</span> <span class="status ${v.status === "publicada" ? "status-completo" : v.status === "suspensa" ? "status-em-andamento" : "status-rejeitada"}">${v.status}</span><br>
          <span class="quando">${escapar(v.cargo_nome || "")} · ${v.quantidade} vaga(s) · ${qtd} candidatura(s)${v.fecha_em ? ` · até ${formatarData(v.fecha_em + "T12:00:00")}` : ""}</span>
        </div>
        ${podeVagas ? `<div class="acoes">
          ${v.status !== "publicada" ? `<button type="button" class="btn btn-mini btn-aprovar" data-vaga-status="${v.id}:publicada">Publicar</button>` : ""}
          ${v.status === "publicada" ? `<button type="button" class="btn btn-mini btn-secundario" data-vaga-status="${v.id}:suspensa">Suspender</button>` : ""}
          ${v.status !== "encerrada" ? `<button type="button" class="btn btn-mini btn-reprovar" data-vaga-status="${v.id}:encerrada">Encerrar</button>` : ""}
          <button type="button" class="btn btn-mini btn-remover" data-excluir-vaga="${v.id}">Excluir</button>
        </div>` : ""}
      </li>`;
    }).join("")}</ul>`
    : `<p class="vazio">Nenhuma vaga criada ainda.</p>`;

  renderizarCandidaturas();
}

function renderizarCandidaturas() {
  const caixa = el("lista-candidaturas");
  if (!caixa) return;
  const filtroStatus = el("filtro-candidatura-status")?.value || "";
  const filtroVaga = el("filtro-candidatura-vaga")?.value || "";
  const selVaga = el("filtro-candidatura-vaga");
  if (selVaga) {
    const atual = selVaga.value;
    selVaga.innerHTML = `<option value="">Todas as vagas</option>` + estado.vagas.map(v => `<option value="${v.id}">${escapar(v.titulo)}</option>`).join("");
    selVaga.value = atual;
  }
  const lista = estado.candidaturas.filter(c =>
    (!filtroStatus || c.status === filtroStatus) && (!filtroVaga || c.vaga_id === filtroVaga));
  caixa.innerHTML = lista.length
    ? `<ul class="lista">${lista.map(c => {
      const vaga = estado.vagas.find(v => v.id === c.vaga_id);
      return `<li>
        <div>
          <span class="quem">${escapar(c.nick_oxide)}</span> <span class="status status-sem-meta">${c.pontuacao ?? "?"}/8</span><br>
          <span class="quando">${escapar(c.nome)}${c.idade ? ` · ${c.idade} anos` : ""} · ${escapar(vaga?.titulo || "vaga removida")} · ${ROTULO_STATUS_CANDIDATURA[c.status] || c.status} · ${formatarDataHora(c.created_at)}</span>
        </div>
        <div class="acoes">
          <button type="button" class="btn btn-mini btn-secundario" data-abrir-candidatura="${c.id}">Avaliar</button>
        </div>
      </li>`;
    }).join("")}</ul>`
    : `<p class="vazio">Nenhuma candidatura neste filtro.</p>`;

  const detalhe = el("detalhe-candidatura");
  const c = estado.candidaturaAberta;
  if (!c) { detalhe.innerHTML = ""; return; }
  const vaga = estado.vagas.find(v => v.id === c.vaga_id);
  const av = c.avaliacao || {};
  detalhe.innerHTML = `
    <h3>📝 Prova de ${escapar(c.nick_oxide)} — ${escapar(vaga?.titulo || "")}</h3>
    <p class="quando">${escapar(c.nome)}${c.idade ? ` · ${c.idade} anos` : ""}${c.email ? ` · ${escapar(c.email)}` : ""} · enviada em ${formatarDataHora(c.created_at)} · ${ROTULO_STATUS_CANDIDATURA[c.status] || c.status}</p>
    <p><strong>Pontuação objetiva: ${c.pontuacao ?? "?"}/8</strong></p>
    ${PROVA_OBJETIVAS.map((q, i) => {
      const resp = c.respostas?.objetivas?.[i] || "—";
      const idx = "ABCD".indexOf(resp);
      return `<p class="resposta-prova"><strong>${i + 1}.</strong> ${escapar(q.pergunta)}<br><span class="quando">Resposta: <strong>${escapar(resp)})</strong> ${idx >= 0 ? escapar(q.opcoes[idx]) : ""}</span></p>`;
    }).join("")}
    ${PROVA_DISCURSIVAS.map((q, i) => `
      <p class="resposta-prova"><strong>${i + 1}. ${escapar(q)}</strong><br>${escapar(c.respostas?.discursivas?.[i] || "—")}</p>`).join("")}
    <h3>Avaliação do Comando</h3>
    <label for="aval-discursivas">Avaliação das respostas discursivas</label>
    <textarea id="aval-discursivas" rows="3" maxlength="1000">${escapar(av.discursivas || "")}</textarea>
    <label for="aval-nivel">Nível do candidato</label>
    <select id="aval-nivel">
      ${["", "Iniciante", "Intermediário", "Avançado", "Elite"].map(n => `<option value="${n}"${av.nivel === n ? " selected" : ""}>${n || "Selecione…"}</option>`).join("")}
    </select>
    <label for="aval-qualidades">Qualidades observadas</label>
    <textarea id="aval-qualidades" rows="2" maxlength="1000">${escapar(av.qualidades || "")}</textarea>
    <label for="aval-melhorar">Pontos a melhorar</label>
    <textarea id="aval-melhorar" rows="2" maxlength="1000">${escapar(av.melhorar || "")}</textarea>
    <div class="acoes-linha">
      <button type="button" class="btn btn-secundario" data-avaliar-candidatura="em_avaliacao">Marcar em avaliação</button>
      <button type="button" class="btn btn-aprovar" data-avaliar-candidatura="aprovada">✅ APROVAR</button>
      <button type="button" class="btn btn-reprovar" data-avaliar-candidatura="reprovada">❌ REPROVAR</button>
    </div>
    <p class="dica">A aprovação não é só pela nota: é decisão do Comando. Candidato aprovado vai pro CNC aguardando a aprovação final.</p>`;
}

el("form-vaga")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-vaga").textContent = "";
  el("ok-vaga").textContent = "";
  const titulo = el("vaga-titulo").value.trim();
  if (!titulo) { el("erro-vaga").textContent = "Digite o título da vaga."; return; }
  const selPatente = el("vaga-patente");
  const patenteId = selPatente.value || null;
  const cargoNome = selPatente.selectedOptions[0]?.dataset.nome || "";
  const { error } = await sb.from("vagas").insert({
    titulo,
    patente_id: patenteId,
    cargo_nome: cargoNome,
    quantidade: numeroInteiro(el("vaga-quantidade").value) || 1,
    requisitos: el("vaga-requisitos").value.trim(),
    descricao: el("vaga-descricao").value.trim(),
    abre_em: el("vaga-abre").value || null,
    fecha_em: el("vaga-fecha").value || null,
    status: "publicada",
    created_by: estado.usuario.id
  });
  if (error) { el("erro-vaga").textContent = "Não consegui criar a vaga. Tente de novo."; console.error(error); return; }
  el("vaga-titulo").value = "";
  el("vaga-requisitos").value = "";
  el("vaga-descricao").value = "";
  await carregarTudo();
  el("ok-vaga").textContent = "Vaga publicada! ✅ Ela já aparece na área pública de recrutamento.";
});

el("filtro-candidatura-status")?.addEventListener("change", renderizarCandidaturas);
el("filtro-candidatura-vaga")?.addEventListener("change", renderizarCandidaturas);

// ---------- CNC: Controle de Novos Cadastros ----------

const ROTULO_STATUS_FICHA = {
  aguardando_aprovacao: "🟡 Aguardando aprovação",
  em_edicao: "🔵 Em edição",
  aprovado: "🟢 Aprovado e registrado",
  reprovado: "🔴 Reprovado"
};

async function registrarHistoricoCNC(fichaId, acao, detalhes) {
  await sb.from("cnc_historico").insert({
    ficha_id: fichaId,
    autor: estado.usuario?.id || null,
    autor_nome: estado.perfil?.display_name || "",
    autor_patente: nomePatente(estado.perfil),
    acao, detalhes: detalhes || ""
  });
}

async function criarFichaDoCandidato(candidatura) {
  const { data, error } = await sb.from("cnc_fichas").insert({
    nome: candidatura.nome,
    idade: candidatura.idade,
    nick_oxide: candidatura.nick_oxide,
    status: "aguardando_aprovacao",
    candidatura_id: candidatura.id,
    oficial_responsavel: estado.usuario.id
  }).select().single();
  if (error) { console.error(error); return; }
  await registrarHistoricoCNC(data.id, "Ficha criada a partir da CR", `Candidatura aprovada na CR com ${candidatura.pontuacao ?? "?"}/8 na prova objetiva.`);
}

async function carregarCNC() {
  const { data } = await sb.from("cnc_fichas").select("*").order("created_at", { ascending: false });
  estado.fichas = data || [];
  if (estado.fichaAberta) {
    estado.fichaAberta = estado.fichas.find(f => f.id === estado.fichaAberta.id) || null;
  }
}

function fichaHtml(f) {
  const teste = f.status === "aprovado"
    ? f.teste_resultado
      ? ` · teste: ${f.teste_resultado}`
      : ` · em teste até ${formatarData((f.teste_fim || "") + "T12:00:00")}`
    : "";
  return `<li>
    <div>
      <span class="quem">${f.registro ? `#${f.registro} · ` : ""}${escapar(f.nick_oxide)}</span> <span class="status status-sem-meta">${ROTULO_STATUS_FICHA[f.status] || f.status}</span><br>
      <span class="quando">${escapar(f.nome)}${f.idade ? ` · ${f.idade} anos` : ""} · registro em ${formatarData((f.data_registro || "") + "T12:00:00")}${teste}${f.profile_id ? " · conta vinculada ✓" : ""}</span>
    </div>
    <div class="acoes">
      <button type="button" class="btn btn-mini btn-secundario" data-abrir-ficha="${f.id}">Ver ficha</button>
    </div>
  </li>`;
}

function renderizarCNC() {
  const caixa = el("lista-fichas");
  if (!caixa) return;
  const filtro = el("filtro-ficha-status")?.value || "";
  const contadores = {
    total: estado.fichas.length,
    aguardando: estado.fichas.filter(f => f.status === "aguardando_aprovacao").length,
    emTeste: estado.fichas.filter(f => f.status === "aprovado" && !f.teste_resultado).length,
    aprovados: estado.fichas.filter(f => f.status === "aprovado" && f.teste_resultado === "aprovado").length,
    reprovados: estado.fichas.filter(f => f.status === "reprovado" || f.teste_resultado === "reprovado").length
  };
  el("cnc-contadores").innerHTML = `
    <p class="dica">📋 ${contadores.total} ficha(s) · 🟡 ${contadores.aguardando} aguardando aprovação · 🧪 ${contadores.emTeste} em teste · ✅ ${contadores.aprovados} aprovado(s) no teste · ❌ ${contadores.reprovados} reprovado(s). <br>Candidato no CNC <strong>não</strong> conta como membro oficial até concluir o teste e ser registrado como Soldado.</p>`;
  const lista = estado.fichas.filter(f => !filtro || f.status === filtro);
  caixa.innerHTML = lista.length
    ? `<ul class="lista">${lista.map(fichaHtml).join("")}</ul>`
    : `<p class="vazio">Nenhuma ficha neste filtro.</p>`;
  renderizarFichaAberta();
}

async function renderizarFichaAberta() {
  const caixa = el("detalhe-ficha");
  if (!caixa) return;
  const f = estado.fichaAberta;
  if (!f) { caixa.innerHTML = ""; return; }
  const podeEditar = temPermissao("cnc_criar_editar") || temPermissao("cnc_aprovar");
  const podeAprovar = temPermissao("cnc_aprovar");
  const responsavel = estado.todosPerfis.find(p => p.id === f.oficial_responsavel);
  const aprovador = estado.todosPerfis.find(p => p.id === f.aprovado_por);
  const contaVinculada = estado.todosPerfis.find(p => p.id === f.profile_id);
  const contasLivres = estado.todosPerfis.filter(p => p.approved && !estado.fichas.some(x => x.profile_id === p.id));

  caixa.innerHTML = `
    <div class="ficha-cnc">
      <h3>💀 DEAD — FICHA DE CADASTRO ${f.registro ? `#${String(f.registro).padStart(3, "0")}` : "(sem número — aguardando aprovação)"}</h3>
      <p class="quando">Status: <strong>${ROTULO_STATUS_FICHA[f.status] || f.status}</strong>${responsavel ? ` · Oficial responsável: ${escapar(responsavel.display_name)}` : ""}${aprovador ? ` · Aprovado por ${escapar(aprovador.display_name)} em ${formatarDataHora(f.aprovado_em)}` : ""}</p>
      <label for="ficha-nome">Nome</label>
      <input id="ficha-nome" type="text" value="${escapar(f.nome)}" maxlength="80" ${podeEditar ? "" : "disabled"}>
      <label for="ficha-idade">Idade</label>
      <input id="ficha-idade" type="number" min="0" max="120" value="${f.idade ?? ""}" ${podeEditar ? "" : "disabled"}>
      <label for="ficha-nick">Nick no Oxide</label>
      <input id="ficha-nick" type="text" value="${escapar(f.nick_oxide)}" maxlength="60" ${podeEditar ? "" : "disabled"}>
      <label for="ficha-id-oxide">ID no Oxide</label>
      <input id="ficha-id-oxide" type="text" value="${escapar(f.id_oxide || "")}" maxlength="60" ${podeEditar ? "" : "disabled"}>
      <label for="ficha-nivel">Nível no Oxide</label>
      <input id="ficha-nivel" type="text" value="${escapar(f.nivel_oxide || "")}" maxlength="60" ${podeEditar ? "" : "disabled"}>
      <label for="ficha-data">Data de registro</label>
      <input id="ficha-data" type="date" value="${escapar(f.data_registro || "")}" ${podeEditar ? "" : "disabled"}>
      ${podeEditar ? `<button type="button" class="btn btn-secundario btn-grande" data-ficha-salvar="${f.id}">Salvar alterações</button>` : ""}
      ${f.status === "aguardando_aprovacao" || f.status === "em_edicao" ? `
        <div class="acoes-linha">
          ${podeAprovar ? `<button type="button" class="btn btn-aprovar" data-ficha-aprovar="${f.id}">🟢 Aprovar e registrar</button>
          <button type="button" class="btn btn-reprovar" data-ficha-reprovar="${f.id}">🔴 Reprovar</button>` : `<p class="dica">A aprovação final é exclusiva do Comando.</p>`}
        </div>` : ""}
      ${f.status === "aprovado" ? `
        <h3>🧪 Período de teste (7 dias)</h3>
        <p class="quando">Início: ${formatarData((f.teste_inicio || "") + "T12:00:00")} · Fim: ${formatarData((f.teste_fim || "") + "T12:00:00")}${f.teste_resultado ? ` · Resultado: <strong>${escapar(f.teste_resultado)}</strong>` : ""}</p>
        ${!f.teste_resultado && podeAprovar ? `
        <div class="acoes-linha">
          <button type="button" class="btn btn-aprovar" data-ficha-teste="${f.id}:aprovado">✅ Aprovado no teste</button>
          <button type="button" class="btn btn-secundario" data-ficha-teste="${f.id}:prorrogado">⏳ Prorrogar teste</button>
          <button type="button" class="btn btn-reprovar" data-ficha-teste="${f.id}:reprovado">❌ Reprovado no teste</button>
        </div>` : ""}
        <h3>🔗 Conta no site</h3>
        ${contaVinculada
          ? `<p class="quando">Vinculada a <strong>${escapar(contaVinculada.display_name)}</strong> (${escapar(contaVinculada.codigo || "sem código")}). ${f.teste_resultado === "aprovado" ? "Teste aprovado: a patente já virou SOLDADO." : "Durante o teste, a patente fica SOLDADO EM RECRUTAMENTO."}</p>`
          : `<p class="dica">Quando o candidato criar conta no site e for aprovado nas Aprovações, vincule a conta aqui.</p>
             <select id="ficha-conta">
               <option value="">Selecione a conta…</option>
               ${contasLivres.map(p => `<option value="${p.id}">${escapar(p.display_name)} (${escapar(p.codigo || "")})</option>`).join("")}
             </select>
             <button type="button" class="btn btn-secundario btn-grande" data-ficha-vincular="${f.id}">Vincular conta</button>`}
      ` : ""}
      <h3>🕘 Histórico administrativo</h3>
      <div id="ficha-historico"><p class="quando">Carregando histórico…</p></div>
    </div>`;

  const { data: historico } = await sb.from("cnc_historico")
    .select("*").eq("ficha_id", f.id).order("created_at", { ascending: true });
  const caixaHist = el("ficha-historico");
  if (caixaHist) {
    caixaHist.innerHTML = (historico || []).length
      ? `<ul class="lista">${historico.map(h => `
        <li><div>
          <span class="quem">${escapar(h.acao)}</span><br>
          <span class="quando">${escapar(h.autor_nome)}${h.autor_patente ? ` (${escapar(h.autor_patente)})` : ""} · ${formatarDataHora(h.created_at)}${h.detalhes ? `<br>${escapar(h.detalhes)}` : ""}</span>
        </div></li>`).join("")}</ul>`
      : `<p class="vazio">Sem registros no histórico ainda.</p>`;
  }
}

el("filtro-ficha-status")?.addEventListener("change", renderizarCNC);

el("form-nova-ficha")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-ficha").textContent = "";
  el("ok-ficha").textContent = "";
  const nome = el("nova-ficha-nome").value.trim();
  const nick = el("nova-ficha-nick").value.trim();
  if (!nome || !nick) { el("erro-ficha").textContent = "Preencha nome e nick no Oxide."; return; }
  const { data, error } = await sb.from("cnc_fichas").insert({
    nome, nick_oxide: nick,
    idade: Number.parseInt(el("nova-ficha-idade").value, 10) || null,
    id_oxide: el("nova-ficha-id").value.trim(),
    nivel_oxide: el("nova-ficha-nivel").value.trim(),
    status: "aguardando_aprovacao",
    oficial_responsavel: estado.usuario.id
  }).select().single();
  if (error) { el("erro-ficha").textContent = "Não consegui criar a ficha. Tente de novo."; console.error(error); return; }
  await registrarHistoricoCNC(data.id, "Ficha criada manualmente", "Cadastro criado direto no CNC.");
  el("nova-ficha-nome").value = "";
  el("nova-ficha-nick").value = "";
  await carregarTudo();
  el("ok-ficha").textContent = "Ficha criada! ✅ Aguardando aprovação do Comando.";
});

// ---------- advertências ----------

async function carregarAdvertencias() {
  const { data } = await sb.from("advertencias").select("*").order("created_at", { ascending: false });
  estado.advertencias = data || [];
}

function renderizarAdvertencias() {
  const caixa = el("lista-advertencias");
  if (!caixa) return;
  const selMembro = el("adv-membro");
  if (selMembro) {
    const atual = selMembro.value;
    selMembro.innerHTML = estado.todosPerfis.filter(p => p.approved)
      .map(p => `<option value="${p.id}">${escapar(p.display_name)} (${escapar(nomePatente(p))})</option>`).join("");
    if (atual) selMembro.value = atual;
  }
  const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));
  const porMembro = new Map();
  for (const a of estado.advertencias.filter(a => a.ativa)) {
    porMembro.set(a.membro_id, (porMembro.get(a.membro_id) || 0) + 1);
  }
  const resumo = [...porMembro.entries()].sort((a, b) => b[1] - a[1]);
  el("adv-resumo").innerHTML = resumo.length
    ? `<p class="dica">⚠️ ${resumo.map(([id, n]) => `<strong>${escapar(nomePorId.get(id) || "Membro")}</strong>: ${n}`).join(" · ")}</p>`
    : "";
  caixa.innerHTML = estado.advertencias.length
    ? `<ul class="lista">${estado.advertencias.map(a => `
      <li>
        <div>
          <span class="quem">⚠️ ${escapar(nomePorId.get(a.membro_id) || "Membro")}</span>${a.ativa ? "" : ` <span class="status status-sem-meta">removida</span>`}<br>
          <span class="quando">${escapar(a.motivo)}<br>aplicada por ${escapar(nomePorId.get(a.aplicada_por) || "oficial")}${a.patente_aplicador ? ` (${escapar(a.patente_aplicador)})` : ""} · ${formatarDataHora(a.created_at)}</span>
        </div>
        ${temPermissao("advertencias_gerenciar") ? `<div class="acoes">
          <button type="button" class="btn btn-mini btn-secundario" data-editar-advertencia="${a.id}">Editar</button>
          <button type="button" class="btn btn-mini btn-remover" data-excluir-advertencia="${a.id}">Excluir</button>
        </div>` : ""}
      </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma advertência registrada. Disciplina em dia! 💀</p>`;
}

el("form-advertencia")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-advertencia").textContent = "";
  el("ok-advertencia").textContent = "";
  const membroId = el("adv-membro").value;
  const motivo = el("adv-motivo").value.trim();
  if (!membroId || !motivo) { el("erro-advertencia").textContent = "Escolha o membro e descreva o motivo."; return; }
  const { error } = await sb.from("advertencias").insert({
    membro_id: membroId, motivo,
    aplicada_por: estado.usuario.id,
    patente_aplicador: nomePatente(estado.perfil)
  });
  if (error) { el("erro-advertencia").textContent = "Não consegui registrar. Tente de novo."; console.error(error); return; }
  el("adv-motivo").value = "";
  await carregarTudo();
  el("ok-advertencia").textContent = "Advertência registrada. ⚠️";
});

// ---------- membros oficiais e fãs ----------

async function carregarFas() {
  const { data } = await sb.from("fas").select("*").order("nome", { ascending: true });
  estado.fas = data || [];
}

function renderizarMembrosFas() {
  const caixaMembros = el("registro-membros");
  if (!caixaMembros) return;
  const oficiais = estado.todosPerfis.filter(p => p.approved);
  el("registro-contadores").innerHTML = `
    <p class="dica">🪪 <strong>${oficiais.length}</strong> membro(s) oficial(is) com código · 👥 <strong>${estado.fas.length}</strong> fã(s)/seguidor(es) sem código. Candidatos do CNC não entram em nenhuma das duas contas.</p>`;
  caixaMembros.innerHTML = oficiais.length
    ? `<div class="tabela-wrap"><table>
        <thead><tr><th>Código</th><th>Membro</th><th>Patente</th><th>Desde</th></tr></thead>
        <tbody>${oficiais.map(p => `
          <tr>
            <td><strong>${escapar(p.codigo || "—")}</strong></td>
            <td>${escapar(p.display_name)}${p.role === "admin" ? " 👑" : ""}</td>
            <td>${escapar(nomePatente(p))}</td>
            <td>${formatarData(p.created_at)}</td>
          </tr>`).join("")}</tbody>
      </table></div>`
    : `<p class="vazio">Nenhum membro oficial ainda.</p>`;

  const caixaFas = el("lista-fas");
  caixaFas.innerHTML = estado.fas.length
    ? `<ul class="lista">${estado.fas.map(f => `
      <li>
        <div>
          <span class="quem">👥 ${escapar(f.nome)}</span>${f.nick_oxide ? ` <span class="status status-sem-meta">${escapar(f.nick_oxide)}</span>` : ""}<br>
          <span class="quando">${f.contato ? `${escapar(f.contato)} · ` : ""}${f.observacao ? escapar(f.observacao) : "sem observação"}</span>
        </div>
        ${temPermissao("membros_gerenciar") ? `<div class="acoes">
          <button type="button" class="btn btn-mini btn-remover" data-excluir-fa="${f.id}">Remover</button>
        </div>` : ""}
      </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum fã/seguidor cadastrado.</p>`;
  el("form-fa")?.classList.toggle("oculto", !temPermissao("membros_gerenciar"));
}

el("form-fa")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-fa").textContent = "";
  el("ok-fa").textContent = "";
  const nome = el("fa-nome").value.trim();
  if (!nome) { el("erro-fa").textContent = "Digite o nome do fã/seguidor."; return; }
  const { error } = await sb.from("fas").insert({
    nome,
    nick_oxide: el("fa-nick").value.trim(),
    contato: el("fa-contato").value.trim(),
    observacao: el("fa-observacao").value.trim(),
    created_by: estado.usuario.id
  });
  if (error) { el("erro-fa").textContent = "Não consegui cadastrar. Tente de novo."; console.error(error); return; }
  el("fa-nome").value = "";
  el("fa-nick").value = "";
  el("fa-contato").value = "";
  el("fa-observacao").value = "";
  await carregarTudo();
  el("ok-fa").textContent = "Fã cadastrado! ✅";
});

// ---------- formulário administrativo ----------

const ROTULO_TIPO_FORMULARIO = {
  informacao: "ℹ️ Informação",
  solicitacao: "📩 Solicitação",
  ocorrencia: "🚨 Ocorrência",
  demanda: "🛠️ Demanda administrativa"
};

async function carregarFormularios() {
  const { data } = await sb.from("formularios_admin").select("*").order("created_at", { ascending: false });
  estado.formularios = data || [];
}

function renderizarFormularios() {
  const caixa = el("lista-formularios");
  if (!caixa) return;
  const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));
  caixa.innerHTML = estado.formularios.length
    ? `<ul class="lista">${estado.formularios.map(f => `
      <li>
        <div>
          <span class="quem">${ROTULO_TIPO_FORMULARIO[f.tipo] || f.tipo} — ${escapar(f.titulo)}</span> <span class="status ${f.status === "resolvido" ? "status-completo" : f.status === "em_andamento" ? "status-em-andamento" : "status-rejeitada"}">${f.status.replace("_", " ")}</span><br>
          <span class="quando">${escapar(f.descricao || "")}<br>por ${escapar(nomePorId.get(f.autor) || "você")} · ${formatarDataHora(f.created_at)}</span>
        </div>
        ${temPermissao("formularios_gerenciar") ? `<div class="acoes">
          ${f.status !== "em_andamento" ? `<button type="button" class="btn btn-mini btn-secundario" data-formulario-status="${f.id}:em_andamento">Em andamento</button>` : ""}
          ${f.status !== "resolvido" ? `<button type="button" class="btn btn-mini btn-aprovar" data-formulario-status="${f.id}:resolvido">Resolver</button>` : ""}
          <button type="button" class="btn btn-mini btn-remover" data-excluir-formulario="${f.id}">Excluir</button>
        </div>` : ""}
      </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum formulário enviado ainda.</p>`;
}

el("form-administrativo")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-formulario").textContent = "";
  el("ok-formulario").textContent = "";
  const titulo = el("form-titulo").value.trim();
  if (!titulo) { el("erro-formulario").textContent = "Digite o título."; return; }
  const { error } = await sb.from("formularios_admin").insert({
    autor: estado.usuario.id,
    tipo: el("form-tipo").value,
    titulo,
    descricao: el("form-descricao").value.trim()
  });
  if (error) { el("erro-formulario").textContent = "Não consegui enviar. Tente de novo."; console.error(error); return; }
  el("form-titulo").value = "";
  el("form-descricao").value = "";
  await carregarTudo();
  el("ok-formulario").textContent = "Formulário enviado ao Comando! ✅";
});

// ---------- relatórios ----------

function renderizarRelatorios() {
  const caixa = el("relatorios-conteudo");
  if (!caixa) return;
  const oficiais = estado.todosPerfis.filter(p => p.approved);
  const porPatente = estado.patentes.map(pa => ({
    nome: pa.nome,
    qtd: oficiais.filter(p => p.patente_id === pa.id).length
  })).filter(x => x.qtd > 0);
  const totalCla = somarEntregas(estado.todasEntregas);
  const advPorMembro = new Map();
  for (const a of estado.advertencias.filter(a => a.ativa)) advPorMembro.set(a.membro_id, (advPorMembro.get(a.membro_id) || 0) + 1);
  const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));

  caixa.innerHTML = `
    <div class="resumo-grid">
      <div class="resumo-item"><strong>${oficiais.length}</strong><span>membros oficiais</span></div>
      <div class="resumo-item"><strong>${estado.fas.length}</strong><span>fãs/seguidores</span></div>
      <div class="resumo-item"><strong>${estado.candidaturas.length}</strong><span>candidaturas (CR)</span></div>
      <div class="resumo-item"><strong>${estado.fichas.length}</strong><span>fichas (CNC)</span></div>
      <div class="resumo-item"><strong>${estado.advertencias.filter(a => a.ativa).length}</strong><span>advertências ativas</span></div>
      <div class="resumo-item"><strong>${estado.formularios.filter(f => f.status !== "resolvido").length}</strong><span>formulários abertos</span></div>
    </div>
    <h3 class="subtitulo-secao">Membros por patente</h3>
    ${porPatente.length ? `<ul class="lista">${porPatente.map(x => `<li><div><span class="quem">${escapar(x.nome)}</span></div><div><strong>${x.qtd}</strong></div></li>`).join("")}</ul>` : `<p class="vazio">Sem membros ainda.</p>`}
    <h3 class="subtitulo-secao">Recrutamento</h3>
    <ul class="lista">
      <li><div><span class="quem">Candidaturas aguardando análise</span></div><div><strong>${estado.candidaturas.filter(c => c.status === "aguardando").length}</strong></div></li>
      <li><div><span class="quem">Candidaturas aprovadas</span></div><div><strong>${estado.candidaturas.filter(c => c.status === "aprovada").length}</strong></div></li>
      <li><div><span class="quem">Candidaturas reprovadas</span></div><div><strong>${estado.candidaturas.filter(c => c.status === "reprovada").length}</strong></div></li>
      <li><div><span class="quem">Fichas aguardando aprovação do Comando</span></div><div><strong>${estado.fichas.filter(f => f.status === "aguardando_aprovacao").length}</strong></div></li>
      <li><div><span class="quem">Candidatos em teste (7 dias)</span></div><div><strong>${estado.fichas.filter(f => f.status === "aprovado" && !f.teste_resultado).length}</strong></div></li>
      <li><div><span class="quem">Efetivados como Soldado</span></div><div><strong>${estado.fichas.filter(f => f.teste_resultado === "aprovado").length}</strong></div></li>
    </ul>
    <h3 class="subtitulo-secao">Farm da semana (aprovado)</h3>
    <p class="dica">⛽ ${totalCla.gasolina} gasolina · 🧪 ${totalCla.sulfur} sulfur · 🪵 ${totalCla.madeira} madeira · ${estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length} entrega(s) aguardando confirmação</p>
    <h3 class="subtitulo-secao">Advertências por membro</h3>
    ${advPorMembro.size ? `<ul class="lista">${[...advPorMembro.entries()].sort((a, b) => b[1] - a[1]).map(([id, n]) => `<li><div><span class="quem">⚠️ ${escapar(nomePorId.get(id) || "Membro")}</span></div><div><strong>${n}</strong></div></li>`).join("")}</ul>` : `<p class="vazio">Nenhuma advertência ativa.</p>`}`;
}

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
    if (payload.eventType === "INSERT" && temPermissao("farm_aprovar_entregas") && novo.user_id !== estado.usuario.id) {
      mostrarAviso("🔔 Nova entrega aguardando confirmação", "painel-aprovar-entregas");
    }
    if (payload.eventType === "UPDATE") {
      const antes = statusLocalEntrega(novo.id);
      if (!admin && novo.user_id === estado.usuario.id) {
        if (antes !== "aprovada" && novo.status === "aprovada") mostrarAviso("✅ Sua entrega foi aprovada!", "painel-historico");
        else if (antes !== "rejeitada" && novo.status === "rejeitada") mostrarAviso("❌ Sua entrega foi rejeitada. Fala com o Comando.", "painel-historico");
      }
      if (temPermissao("farm_aprovar_entregas") && novo.user_id !== estado.usuario.id && novo.status === "pendente" && antes && antes !== "pendente") {
        mostrarAviso("🔔 Uma entrega foi editada e aguarda confirmação", "painel-aprovar-entregas");
      }
    }
  }
  if (tabela === "profiles") {
    // Cadastro novo só vira pendência depois de confirmar o e-mail:
    // avisa no INSERT já confirmado ou quando a confirmação chega (UPDATE).
    const anterior = (estado.todosPerfis || []).find(p => p.id === novo.id);
    const virouPendente = !novo.approved && novo.email_confirmado && !(anterior && anterior.email_confirmado);
    if (temPermissao("aprovacoes_membros") && virouPendente && (payload.eventType === "INSERT" || payload.eventType === "UPDATE")) {
      mostrarAviso("🔔 Novo cadastro aguardando aprovação", "painel-aprovacoes");
    }
    // Minha patente mudou: recarrega permissões e menu na hora.
    if (payload.eventType === "UPDATE" && novo.id === estado.usuario.id && estado.perfil && novo.patente_id !== estado.perfil.patente_id) {
      mostrarAviso("🎖️ Sua patente foi atualizada!", null);
      setTimeout(() => carregarTudo(), 800);
    }
    if (payload.eventType === "UPDATE" && !admin && novo.id === estado.usuario.id && !estado.perfil?.approved && novo.approved) {
      mostrarAviso("✅ Seu acesso foi aprovado! Bem-vindo ao clã 💀", "painel-registrar");
    }
  }
  if (tabela === "candidaturas") {
    if (payload.eventType === "INSERT" && temPermissao("cr_candidaturas")) {
      mostrarAviso("🎖️ Nova candidatura na CR!", "painel-cr");
    }
    clearTimeout(timerAoVivo);
    timerAoVivo = setTimeout(atualizarAoVivo, 700);
  }
  if (tabela === "cnc_fichas") {
    if (payload.eventType === "INSERT" && temPermissao("cnc_aprovar")) {
      mostrarAviso("📋 Nova ficha aguardando aprovação no CNC!", "painel-cnc");
    }
    clearTimeout(timerAoVivo);
    timerAoVivo = setTimeout(atualizarAoVivo, 700);
  }
  clearTimeout(timerAoVivo);
  timerAoVivo = setTimeout(atualizarAoVivo, 700);
}

async function atualizarAoVivo() {
  if (!sb || !estado.usuario) return;
  try {
    const perfil = await carregarPerfil();
    const estavaPendente = !estado.perfil?.approved;
    estado.perfil = perfil;
    if (!perfil.approved) return;
    if (estavaPendente) { await carregarTudo(); return; }
    const admin = perfil.role === "admin";
    const semana = semanaAtual();
    estado.metas = await carregarMetas(semana);
    const { data: lideres } = await sb.from("lideres").select("*").order("nome", { ascending: true });
    if (lideres) estado.lideres = lideres;
    await carregarPatentes();
    const vePerfis = temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "cnc_acessar", "advertencias_aplicar"]);
    const veEntregas = temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"]);
    if (temAlgumaPermissao(["cr_gerenciar", "cr_vagas", "cr_candidaturas"])) await carregarCR();
    if (temPermissao("cnc_acessar")) await carregarCNC();
    if (temPermissao("advertencias_aplicar")) await carregarAdvertencias();
    if (temAlgumaPermissao(["membros_gerenciar", "relatorios_ver"])) await carregarFas();
    if (temPermissao("formularios_acessar")) await carregarFormularios();
    if (vePerfis) {
      const { data: perfis } = await sb.from("profiles").select("*").order("display_name", { ascending: true });
      if (perfis) estado.todosPerfis = perfis;
    }
    if (veEntregas) {
      estado.todasEntregas = await carregarEntregas(semana, true);
      estado.minhasEntregas = estado.todasEntregas.filter(e => e.user_id === estado.usuario.id);
    } else {
      estado.minhasEntregas = await carregarEntregas(semana, false);
    }
    montarAbas();
    const { data: ranking, error: erroRanking } = await sb.rpc("ranking_semana", {
      inicio: semana.inicioISO, fim: semana.fimISO
    });
    if (!erroRanking) estado.ranking = ranking || [];
    // Editando uma entrega: não redesenha pra não atrapalhar; só a bolinha.
    if (!estado.editandoId) {
      const rolagem = window.scrollY;
      renderizarTudo();
      window.scrollTo(0, rolagem);
    }
    atualizarBadge();
  } catch (erro) {
    console.error(erro);
  }
}

function iniciarAoVivo() {
  if (!sb || canalAoVivo) return;
  canalAoVivo = sb
    .channel("cla-dead-ao-vivo")
    .on("postgres_changes", { event: "*", schema: "public", table: "deliveries" }, (p) => eventoAoVivo("deliveries", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, (p) => eventoAoVivo("profiles", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "patentes" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(atualizarAoVivo, 700); })
    .on("postgres_changes", { event: "*", schema: "public", table: "patente_permissoes" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(atualizarAoVivo, 700); })
    .on("postgres_changes", { event: "*", schema: "public", table: "candidaturas" }, (p) => eventoAoVivo("candidaturas", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "vagas" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(atualizarAoVivo, 700); })
    .on("postgres_changes", { event: "*", schema: "public", table: "cnc_fichas" }, (p) => eventoAoVivo("cnc_fichas", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "advertencias" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(atualizarAoVivo, 700); })
    .on("postgres_changes", { event: "*", schema: "public", table: "formularios_admin" }, () => { clearTimeout(timerAoVivo); timerAoVivo = setTimeout(atualizarAoVivo, 700); })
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
