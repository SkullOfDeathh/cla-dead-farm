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
    el("texto-usuario").textContent =
      estado.perfil.display_name +
      (estado.perfil.role === "admin" ? " (Comando)" : estado.perfil.cargo ? ` (${estado.perfil.cargo})` : "");

    if (!estado.perfil.approved) {
      el("pendente-nome").textContent = estado.perfil.display_name;
      mostrarTela("tela-pendente");
      iniciarAoVivo();
      return;
    }

    const admin = estado.perfil.role === "admin";
    estado.metas = await carregarMetas(semana);
    const { data: lideres, error: erroLideres } = await sb
      .from("lideres")
      .select("*")
      .order("nome", { ascending: true });
    if (erroLideres) throw erroLideres;
    estado.lideres = lideres || [];
    if (admin) {
      const { data: perfis, error } = await sb
        .from("profiles")
        .select("*")
        .order("display_name", { ascending: true });
      if (error) throw error;
      estado.todosPerfis = perfis || [];
      estado.todasEntregas = await carregarEntregas(semana, true);
      estado.minhasEntregas = estado.todasEntregas.filter(e => e.user_id === estado.usuario.id);
    } else {
      estado.minhasEntregas = await carregarEntregas(semana, false);
    }

    // Ranking: totais aprovados de todos (sem expor entregas individuais)
    const { data: ranking, error: erroRanking } = await sb.rpc("ranking_semana", {
      inicio: semana.inicioISO, fim: semana.fimISO
    });
    estado.ranking = erroRanking ? [] : (ranking || []);

    montarAbas(admin);
    renderizarTudo(admin);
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

function montarAbas(admin) {
  // O Comando (admin) recebe e aprova — não entrega meta.
  // Por isso Registrar e Meu histórico não aparecem pra conta admin.
  const abas = [
    ...(admin ? [] : [{ id: "painel-registrar", rotulo: "Registrar", icone: "📝", grupo: "Farm" }]),
    ...(admin ? [] : [{ id: "painel-historico", rotulo: "Meu histórico", icone: "🗂️", grupo: "Farm" }]),
    { id: "painel-ranking", rotulo: "Ranking", icone: "🏆", grupo: "Farm" },
    { id: "painel-semanas", rotulo: "Semanas anteriores", icone: "📅", grupo: "Farm" }
  ];
  if (admin) {
    const pendentes = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length;
    abas.push(
      { id: "painel-resumo", rotulo: "Resumo do clã", icone: "💀", grupo: "Comando" },
      { id: "painel-aprovar-entregas", rotulo: pendentes ? `Aprovar entregas (${pendentes})` : "Aprovar entregas", icone: "✅", grupo: "Comando" },
      { id: "painel-aprovacoes", rotulo: "Aprovações", icone: "👥", grupo: "Comando" },
      { id: "painel-metas", rotulo: "Metas", icone: "🎯", grupo: "Comando" },
      { id: "painel-lideres", rotulo: "Comando", icone: "👑", grupo: "Comando" },
      { id: "painel-historico-geral", rotulo: "Entregas da semana", icone: "📦", grupo: "Comando" }
    );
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
  if (!admin) { badge.classList.add("oculto"); return; }
  const entregasPendentes = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length;
  // Só conta cadastro que já confirmou o e-mail (antes disso, não aparece pra aprovação).
  const cadastrosPendentes = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado).length;
  const total = entregasPendentes + cadastrosPendentes;
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.classList.toggle("oculto", total === 0);
  el("btn-menu").setAttribute("aria-label", total ? `Abrir menu (${total} pendência(s))` : "Abrir menu");
  // Bolinha em cada aba do menu, pra saber onde está a novidade.
  const porAba = { "painel-aprovacoes": cadastrosPendentes, "painel-aprovar": entregasPendentes };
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

function renderizarTudo(admin) {
  // Líderes no formulário de entrega
  const seletorLider = el("ent-lider");
  // Lembra o último Comando escolhido, mesmo se a página recarregar.
  const liderSelecionado = seletorLider.value || lerGuardado("claDeadComando") || "";
  seletorLider.innerHTML = estado.lideres.length
    ? `<option value="">Selecione o Comando…</option>` +
      estado.lideres.map(l => `<option value="${escapar(l.nome)}" data-cargo="${escapar(l.cargo || "COMANDO")}">${escapar(l.nome)} — ${escapar(l.cargo || "COMANDO")}</option>`).join("")
    : `<option value="">Nenhum Comando cadastrado ainda</option>`;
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

  if (!admin) return;

  // --- Admin ---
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

  // Líderes cadastrados
  el("lista-lideres").innerHTML = estado.lideres.length
    ? `<ul class="lista">${estado.lideres.map(l => `
        <li>
          <div><span class="quem">👑 ${escapar(l.nome)}</span>${seloCargo(l.cargo || "COMANDO")}</div>
          <div class="acoes">
            <select class="seletor-cargo" data-cargo-lider="${l.id}" aria-label="Cargo de ${escapar(l.nome)}">
              ${CARGOS.map(c => `<option value="${c}"${(l.cargo || "COMANDO") === c ? " selected" : ""}>${c}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-mini btn-remover" data-excluir-lider="${l.id}">Remover</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum Comando cadastrado. Adicione os oficiais acima pra os membros poderem registrar entregas.</p>`;

  el("tabela-membros").innerHTML = membrosFarm.length ? `
    <div class="tabela-wrap"><table>
      <thead><tr>
        <th>Membro</th><th>⛽ Gasolina</th><th>🧪 Sulfur</th><th>🪵 Madeira</th><th>Progresso</th><th>Status</th>
      </tr></thead>
      <tbody>
        ${linhasMembros.map(l => `
          <tr>
            <td><strong>${escapar(l.perfil.display_name)}</strong>${l.perfil.role === "admin" ? " 👑" : ""}${l.perfil.cargo ? `<br><span class="quando">${escapar(l.perfil.cargo)}</span>` : ""}</td>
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

  el("lista-pendentes").innerHTML = (pendentes.length
    ? `<ul class="lista">${pendentes.map(p => `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span><br>
            <span class="quando">cadastro em ${formatarDataHora(p.created_at)} · e-mail confirmado ✓</span>
          </div>
          <div class="acoes">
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
            <span class="quem">${escapar(p.display_name)}</span>${p.role === "admin" ? " 👑 Comando" : seloCargo(p.cargo)}<br>
            <span class="quando">membro desde ${formatarDataHora(p.created_at)}</span>
          </div>
          <div class="acoes">
            <select class="seletor-cargo" data-cargo-membro="${p.id}" aria-label="Cargo de ${escapar(p.display_name)}">
              <option value=""${!p.cargo ? " selected" : ""}>Sem cargo</option>
              ${CARGOS.map(c => `<option value="${c}"${p.cargo === c ? " selected" : ""}>${c}</option>`).join("")}
            </select>
            ${p.id !== estado.usuario.id ? `<button type="button" class="btn btn-mini btn-remover" data-remover-acesso="${p.id}">Remover acesso</button>` : ""}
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
    renderizarTudo(true);
    mostrarSalvo(document.querySelector(`[data-cargo-lider="${id}"]`));
  }
  if (sel.dataset.cargoMembro) {
    const id = sel.dataset.cargoMembro;
    const novo = sel.value || null;
    const membro = estado.todosPerfis.find(p => String(p.id) === id);
    const anterior = membro?.cargo || "";
    sel.disabled = true;
    const { error } = await sb.from("profiles").update({ cargo: novo }).eq("id", id);
    sel.disabled = false;
    if (error) {
      sel.value = anterior;
      alert("Não consegui alterar o cargo. Tente de novo.");
      return;
    }
    if (membro) membro.cargo = novo;
    renderizarTudo(true);
    mostrarSalvo(document.querySelector(`[data-cargo-membro="${id}"]`));
  }
});

// Botões dinâmicos (aprovar/reprovar/remover/excluir)
document.addEventListener("click", async (ev) => {
  if (!sb) return;
  const alvo = ev.target.closest("[data-aprovar],[data-reprovar],[data-remover-acesso],[data-excluir-entrega],[data-editar-entrega],[data-aprovar-entrega],[data-rejeitar-entrega],[data-excluir-lider]");
  if (!alvo) return;

  if (alvo.dataset.aprovar) {
    alvo.disabled = true;
    const { error } = await sb.from("profiles")
      .update({ approved: true }).eq("id", alvo.dataset.aprovar);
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
    if (admin) {
      const { data: perfis } = await sb.from("profiles").select("*").order("display_name", { ascending: true });
      if (perfis) estado.todosPerfis = perfis;
      estado.todasEntregas = await carregarEntregas(semana, true);
      estado.minhasEntregas = estado.todasEntregas.filter(e => e.user_id === estado.usuario.id);
    } else {
      estado.minhasEntregas = await carregarEntregas(semana, false);
    }
    const { data: ranking, error: erroRanking } = await sb.rpc("ranking_semana", {
      inicio: semana.inicioISO, fim: semana.fimISO
    });
    if (!erroRanking) estado.ranking = ranking || [];
    // Editando uma entrega: não redesenha pra não atrapalhar; só a bolinha.
    if (!estado.editandoId) {
      const rolagem = window.scrollY;
      renderizarTudo(admin);
      window.scrollTo(0, rolagem);
    }
    atualizarBadge(admin);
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
