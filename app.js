// ============================================================
// CLÃ DEAD — lógica do site (Supabase Auth + Postgres)
// ============================================================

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

const estado = {
  usuario: null,
  perfil: null,
  metas: null,          // { gasolina, sulfur, madeira } ou null
  minhasEntregas: [],   // entregas do usuário na semana
  todosPerfis: [],      // admin: todos os perfis
  todasEntregas: []     // admin: entregas da semana de todos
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

function somarEntregas(entregas) {
  const total = { gasolina: 0, sulfur: 0, madeira: 0 };
  for (const e of entregas) {
    total.gasolina += e.gasolina || 0;
    total.sulfur += e.sulfur || 0;
    total.madeira += e.madeira || 0;
  }
  return total;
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
    return `<p class="vazio">O líder ainda não definiu as metas desta semana.<br>Você já pode registrar entregas — elas contam quando a meta sair.</p>` +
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
}

function mensagemErroAuth(erro) {
  const m = (erro && erro.message) || "";
  if (m.includes("Invalid login credentials")) return "E-mail ou senha incorretos.";
  if (m.includes("User already registered")) return "Esse e-mail já tem conta — sua conta provavelmente já foi criada numa tentativa anterior. Entre com a senha que você definiu.";
  if (m.includes("Password should be at least")) return "A senha precisa ter pelo menos 6 caracteres.";
  if (m.includes("valid email")) return "Digite um e-mail válido.";
  if (m.includes("Email not confirmed")) return "Confirme seu e-mail pelo link que enviamos e tente de novo.";
  return "Algo deu errado. Tente de novo em instantes.";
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
  const email = el("rec-email").value.trim();
  if (!email) { el("erro-recuperar").textContent = "Digite seu e-mail."; return; }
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
  const email = el("login-email").value.trim();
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
  const email = el("cad-email").value.trim();
  const senha = el("cad-senha").value;
  if (!nome) { el("erro-cadastro").textContent = "Digite seu nome no clã."; return; }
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
    el("ok-cadastro").textContent = "Conta criada! Confirme seu e-mail pelo link enviado e depois entre aqui. O líder ainda precisa aprovar seu acesso.";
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
  el("carregando").classList.remove("oculto");
  try {
    estado.perfil = await carregarPerfil();
    const semana = semanaAtual();
    el("texto-semana").textContent = semana.texto;
    el("texto-usuario").textContent =
      estado.perfil.display_name + (estado.perfil.role === "admin" ? " (líder)" : "");

    if (!estado.perfil.approved) {
      el("pendente-nome").textContent = estado.perfil.display_name;
      mostrarTela("tela-pendente");
      return;
    }

    const admin = estado.perfil.role === "admin";
    estado.metas = await carregarMetas(semana);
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

    montarAbas(admin);
    renderizarTudo(admin);
    mostrarTela("tela-app");
  } catch (erro) {
    console.error(erro);
    el("carregando").textContent = "Erro ao carregar. Verifique sua conexão e recarregue a página.";
  }
}

// ---------- abas do app ----------

function montarAbas(admin) {
  const abas = [
    { id: "painel-registrar", rotulo: "Registrar" },
    { id: "painel-historico", rotulo: "Meu histórico" }
  ];
  if (admin) {
    abas.push(
      { id: "painel-resumo", rotulo: "Resumo do clã" },
      { id: "painel-aprovacoes", rotulo: "Aprovações" },
      { id: "painel-metas", rotulo: "Metas" },
      { id: "painel-historico-geral", rotulo: "Entregas da semana" }
    );
  }
  const nav = el("abas-app");
  nav.innerHTML = "";
  abas.forEach((aba, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "aba" + (i === 0 ? " ativa" : "");
    btn.textContent = aba.rotulo;
    btn.addEventListener("click", () => {
      nav.querySelectorAll(".aba").forEach(b => b.classList.remove("ativa"));
      btn.classList.add("ativa");
      document.querySelectorAll(".painel").forEach(p => p.classList.add("oculto"));
      el(aba.id).classList.remove("oculto");
    });
    nav.appendChild(btn);
  });
  document.querySelectorAll(".painel").forEach(p => p.classList.add("oculto"));
  el("painel-registrar").classList.remove("oculto");
}

// ---------- renderização ----------

function renderizarTudo(admin) {
  // Meu progresso
  const meuTotal = somarEntregas(estado.minhasEntregas);
  el("meu-progresso").innerHTML = htmlProgresso(meuTotal, estado.metas);

  // Meu histórico
  el("meu-historico").innerHTML = estado.minhasEntregas.length
    ? `<ul class="lista">${estado.minhasEntregas.map(e => `
        <li>
          <div>
            <span class="valores">⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span><br>
            <span class="quando">${formatarDataHora(e.created_at)}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda.</p>`;

  if (!admin) return;

  // --- Admin ---
  const aprovados = estado.todosPerfis.filter(p => p.approved);
  const pendentes = estado.todosPerfis.filter(p => !p.approved);

  const entregasPorMembro = new Map();
  for (const p of aprovados) entregasPorMembro.set(p.id, []);
  for (const e of estado.todasEntregas) {
    if (entregasPorMembro.has(e.user_id)) entregasPorMembro.get(e.user_id).push(e);
  }

  const linhasMembros = aprovados.map(p => {
    const total = somarEntregas(entregasPorMembro.get(p.id) || []);
    const prog = progressoDe(total, estado.metas);
    return { perfil: p, total, prog };
  });

  const totalCla = somarEntregas(estado.todasEntregas);
  const completos = linhasMembros.filter(l => l.prog.status === "completo").length;

  el("resumo-cla").innerHTML = `
    <div class="resumo-numeros">
      ${RECURSOS.map(r => `
        <div class="resumo-numero">
          <span class="valor">${totalCla[r.chave]}</span>
          <span class="legenda">${r.emoji} ${r.rotulo} entregue</span>
        </div>`).join("")}
    </div>
    <p class="resumo-membros">
      <strong>${completos}</strong> de <strong>${aprovados.length}</strong> membros completaram a meta da semana.
      ${pendentes.length ? `<br>⏳ <strong>${pendentes.length}</strong> cadastro(s) aguardando aprovação.` : ""}
      ${estado.metas ? "" : "<br>⚠️ As metas desta semana ainda não foram definidas (aba Metas)."}
    </p>`;

  el("tabela-membros").innerHTML = aprovados.length ? `
    <div class="tabela-wrap"><table>
      <thead><tr>
        <th>Membro</th><th>⛽ Gasolina</th><th>🧪 Sulfur</th><th>🪵 Madeira</th><th>Progresso</th><th>Status</th>
      </tr></thead>
      <tbody>
        ${linhasMembros.map(l => `
          <tr>
            <td><strong>${escapar(l.perfil.display_name)}</strong>${l.perfil.role === "admin" ? " 👑" : ""}</td>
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

  el("lista-pendentes").innerHTML = pendentes.length
    ? `<ul class="lista">${pendentes.map(p => `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span><br>
            <span class="quando">cadastro em ${formatarDataHora(p.created_at)}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-aprovar" data-aprovar="${p.id}">Aprovar</button>
            <button type="button" class="btn btn-mini btn-reprovar" data-reprovar="${p.id}">Reprovar</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum cadastro aguardando. 🎉</p>`;

  el("lista-aprovados").innerHTML = aprovados.length
    ? `<ul class="lista">${aprovados.map(p => `
        <li>
          <div>
            <span class="quem">${escapar(p.display_name)}</span>${p.role === "admin" ? " 👑 líder" : ""}<br>
            <span class="quando">membro desde ${formatarDataHora(p.created_at)}</span>
          </div>
          ${p.id !== estado.usuario.id ? `<div class="acoes">
            <button type="button" class="btn btn-mini btn-remover" data-remover-acesso="${p.id}">Remover acesso</button>
          </div>` : ""}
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
            <span class="valores"> — ⛽ ${e.gasolina} · 🧪 ${e.sulfur} · 🪵 ${e.madeira}</span><br>
            <span class="quando">${formatarDataHora(e.created_at)}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda.</p>`;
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
  if (gasolina + sulfur + madeira === 0) {
    el("erro-entrega").textContent = "Informe pelo menos um recurso maior que zero.";
    return;
  }
  const btn = ev.target.querySelector("button[type=submit]");
  btn.disabled = true;
  const { error } = await sb.from("deliveries").insert({
    user_id: estado.usuario.id, gasolina, sulfur, madeira
  });
  btn.disabled = false;
  if (error) {
    el("erro-entrega").textContent = "Não consegui registrar. Tente de novo.";
    console.error(error);
    return;
  }
  el("ent-gasolina").value = 0;
  el("ent-sulfur").value = 0;
  el("ent-madeira").value = 0;
  el("ok-entrega").textContent = "Entrega registrada! ✅";
  await carregarTudo();
  el("ok-entrega").textContent = "Entrega registrada! ✅";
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

// Botões dinâmicos (aprovar/reprovar/remover/excluir)
document.addEventListener("click", async (ev) => {
  if (!sb) return;
  const alvo = ev.target.closest("[data-aprovar],[data-reprovar],[data-remover-acesso],[data-excluir-entrega]");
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

  if (alvo.dataset.excluirEntrega) {
    if (!confirm("Excluir esta entrega?")) return;
    alvo.disabled = true;
    const { error } = await sb.from("deliveries")
      .delete().eq("id", alvo.dataset.excluirEntrega);
    if (error) { alert("Não consegui excluir. Tente de novo."); alvo.disabled = false; return; }
    await carregarTudo();
  }
});

// Copiar resumo pro Discord
el("btn-copiar-resumo").addEventListener("click", async () => {
  const semana = semanaAtual();
  const aprovados = estado.todosPerfis.filter(p => p.approved);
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
  texto += `📦 Total do clã: ⛽ ${totalCla.gasolina} · 🧪 ${totalCla.sulfur} · 🪵 ${totalCla.madeira}\n\n`;

  const completos = [];
  const devendo = [];
  for (const p of aprovados) {
    const total = somarEntregas(porMembro.get(p.id) || []);
    const prog = progressoDe(total, estado.metas);
    if (prog.status === "completo") {
      completos.push(`✅ ${p.display_name}`);
    } else if (estado.metas) {
      const faltas = RECURSOS
        .map(r => ({ r, falta: Math.max((estado.metas[r.chave] || 0) - (total[r.chave] || 0), 0) }))
        .filter(x => x.falta > 0)
        .map(x => `${x.r.emoji} ${x.falta}`)
        .join(" · ");
      devendo.push(`⚠️ ${p.display_name} — falta ${faltas} (${prog.pct}%)`);
    } else {
      devendo.push(`• ${p.display_name} — ⛽ ${total.gasolina} · 🧪 ${total.sulfur} · 🪵 ${total.madeira}`);
    }
  }
  if (completos.length) texto += `**Completaram a meta:**\n${completos.join("\n")}\n\n`;
  if (devendo.length) texto += `**Ainda devendo:**\n${devendo.join("\n")}\n`;
  if (!aprovados.length) texto += "Nenhum membro aprovado ainda.\n";

  try {
    await navigator.clipboard.writeText(texto);
    el("ok-copiar").textContent = "Resumo copiado! É só colar no Discord. ✅";
  } catch {
    const area = document.createElement("textarea");
    area.value = texto;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    el("ok-copiar").textContent = "Resumo copiado! É só colar no Discord. ✅";
  }
});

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
      mostrarTela("tela-auth");
      return;
    }
    await carregarTudo();
  });
  const { data } = await sb.auth.getSession();
  if (!data.session) mostrarTela("tela-auth");
})();
