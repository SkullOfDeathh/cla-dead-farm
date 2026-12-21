// ============================================================
// CLÃ DEAD — lógica do site (Supabase Auth + Postgres)
// ============================================================

const CARGOS = ["COMANDO", "SARGENTO", "1º TENENTE", "2º TENENTE", "SUBTENENTE", "LÍDER DO ELITE", "SOLDADO ELITE", "LÍDER DO RECRUTAMENTO", "RECRUTADOR", "SOLDADO", "SOLDADO EM RECRUTAMENTO"];

// Rótulo da seção atual. No celular a barra inferior já mostra a aba,
// então o rótulo só aparece quando diz algo novo (ex.: "Editar entrega").
function definirSecaoAtual(texto) {
  const alvo = el("secao-atual");
  alvo.textContent = texto;
  alvo.classList.toggle("secao-editando", texto === "Editar entrega");
}

// Confirmação no visual do app (o confirm() nativo aparece com a cara do
// navegador e quebra o app instalado). Devolve true/false como o confirm().
function confirmarNoApp(mensagem, { confirmar = "Confirmar", cancelar = "Cancelar" } = {}) {
  return new Promise((resolver) => {
    const caixa = document.createElement("dialog");
    caixa.className = "caixa-confirmar";
    caixa.innerHTML = `<p class="caixa-confirmar-texto"></p>
      <div class="caixa-confirmar-acoes">
        <button type="button" class="btn btn-secundario" value="nao"></button>
        <button type="button" class="btn btn-primario" value="sim"></button>
      </div>`;
    caixa.querySelector(".caixa-confirmar-texto").textContent = mensagem;
    const [btnNao, btnSim] = caixa.querySelectorAll("button");
    btnNao.textContent = cancelar;
    btnSim.textContent = confirmar;
    let resposta = false;
    btnNao.addEventListener("click", () => { resposta = false; caixa.close(); });
    btnSim.addEventListener("click", () => { resposta = true; caixa.close(); });
    caixa.addEventListener("close", () => { caixa.remove(); resolver(resposta); });
    document.body.appendChild(caixa);
    if (typeof caixa.showModal === "function") { caixa.showModal(); btnSim.focus(); }
    else { caixa.remove(); resolver(window.confirm(mensagem)); }
  });
}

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
  if (!cargo) return "";
  const c = String(cargo).toUpperCase();
  const nivel = c.includes("COMANDO") ? "selo-comando"
    : /(TENENTE|SARGENTO|SUBTENENTE)/.test(c) ? "selo-oficial"
    : c.includes("LÍDER") || c.includes("LIDER") ? "selo-lider"
    : "selo-soldado";
  return ` <span class="status ${nivel}">${escapar(cargo)}</span>`;
}

function rotuloComando(e) {
  if (!e.lider) return "";
  return ` · entregue para <strong>${escapar(e.lider)}</strong>${e.cargo ? ` (${escapar(e.cargo)})` : ""}`;
}

const RECURSOS = [
  { chave: "gasolina", rotulo: "Gasolina", emoji: "⛽", svg: '<img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt="" aria-hidden="true">' },
  { chave: "sulfur",   rotulo: "Sulfur",   emoji: "🧪", svg: '<img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt="" aria-hidden="true">' },
  { chave: "madeira",  rotulo: "Madeira",  emoji: "🪵", svg: '<img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt="" aria-hidden="true">' }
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
  ranking: [],          // linhas do ranking de hoje (montadas de ranking_dias)
  rankingDias: [],      // totais aprovados/pendentes por membro e por dia (RPC ranking_dias)
  abasAtuais: [],       // abas montadas (pra mostrarPainel achar o rótulo)
  editandoId: null,     // id da entrega em edição, ou null
  origemEdicao: "painel-historico",
  origemFiltroEntregas: "pendentes", // filtro de Entregas pendentes ao lançar a edição
  filtroEntregasGestao: "pendentes", // "pendentes" (fila) ou "todas" (Todas as entregas)
  semanasCarregando: false, // semanas anteriores carregando (lazy, dentro do Hoje)
  baseFormularios: {},  // valores pós-render pra detectar formulário sujo (Q4)
  filaAncorou: false,   // a fila ancorou o scroll neste render (não sobrescrever)
  semanaAnterior: null, // { offset, metas, entregas } da semana escolhida
  diasSemFarm: [],
  rankingErro: false,
  pendentesAntigas: [], // entregas pendentes de semanas anteriores
  metasAnteriores: null, // meta da semana passada { gasolina, sulfur, madeira, week_start }
  ritmoLideranca: null, // linhas do ritmo diário calculado na tela — aba Liderança
  metaSugerida: null,   // { gasolina: {...}, sulfur: {...}, madeira: {...} } — só sugestão
  liderancaFonte: "",   // "banco" (RPC) ou "local" (fallback calculado na tela)
  renderPendente: false,
  assinaturaDados: "",
  filaOrdem: null,      // ordem congelada da fila única (chaves "e:id"/"c:id") ou null = recalcular
  filaNovos: 0,         // itens que chegaram com a fila congelada (aviso na tela)
  filaAncora: null,     // chave do item pra ancorar o scroll depois de decidir
  aprovacoesGraca: new Map(), // id -> { timer } aprovações na janela de Desfazer
  checklist: {}         // checklist abertura/fechamento marcado na tela (não grava no banco)
};

// ---------- falhas visíveis (nada falha em silêncio) ----------

function erroAmigavel(erro, contexto = "Isso") {
  const original = ((erro && erro.message) || "").trim();
  const m = original.toLowerCase();
  // Guardas do banco levantam mensagens pt-BR prontas: exibe a mensagem como veio.
  const tecnica = /duplicate key|violates|permission denied|row-level security|jwt|failed to fetch|networkerror|invalid input|does not exist|relation .* does not|syntax error|pgrst|fetch/i.test(original);
  if (original && !tecnica && !m.includes("nada foi alterado")) return original;
  const codigo = (erro && erro.code) || "";
  if (codigo === "42501" || m.includes("permission") || m.includes("row-level security") || m.includes("permiss")) return `${contexto}: sua patente não permite isso. Fala com o Comando.`;
  if (m.includes("failed to fetch") || m.includes("network") || m.includes("offline")) return `${contexto}: sem conexão. Confira a internet e tente de novo.`;
  if (codigo === "23505" || m.includes("duplicate") || m.includes("unique")) return `${contexto}: já existe. Confere os dados e tenta de novo.`;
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

// Linha de contexto do topo: semana + meta de hoje (uma linha, sem eco de título).
function atualizarLinhaContexto(semana = semanaAtual()) {
  const caixa = el("linha-contexto");
  if (!caixa) return;
  const meta = estado.metas
    ? `Meta hoje: ${estado.metas.gasolina}·${estado.metas.sulfur}·${estado.metas.madeira}`
    : "Sem meta definida";
  caixa.textContent = `Semana ${semana.textoCurto} · ${meta}`;
}

function semanaAtual() {
  const dom = domingoCivil(partesCla());
  const sab = new Date(Date.UTC(dom.ano, dom.mes - 1, dom.dia + 6));
  const fmt = (a, m, d) => `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${a}`;
  return {
    inicioData: civilISO(dom.ano, dom.mes, dom.dia),
    inicioISO: instanteCla(dom),
    fimISO: instanteCla(dom, 7),
    texto: `${fmt(dom.ano, dom.mes, dom.dia)} a ${fmt(sab.getUTCFullYear(), sab.getUTCMonth() + 1, sab.getUTCDate())}`,
    textoCurto: `${String(dom.dia).padStart(2, "0")}/${String(dom.mes).padStart(2, "0")}–${String(sab.getUTCDate()).padStart(2, "0")}/${String(sab.getUTCMonth() + 1).padStart(2, "0")}`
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

// ---------- meta diária ----------
// A meta é POR DIA: zera à meia-noite (Fortaleza). O que não
// entregou hoje, perdeu — falta não vira dívida e sobra não
// acumula. weekly_goals guarda a meta diária de cada semana.

function hojeISO() {
  return dataISO(new Date());
}

function diasDaSemana(semana) {
  const [ano, mes, dia] = semana.inicioData.split("-").map(Number);
  const marcados = new Set((estado.diasSemFarm || []).map(d => d.data));
  const hoje = hojeISO();
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.UTC(ano, mes - 1, dia + i));
    const iso = civilISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    return { iso, farm: !marcados.has(iso), decorrido: iso <= hoje, hoje: iso === hoje };
  });
}

function entregasDoDia(lista, dia) {
  return (lista || []).filter(e => dataISO(new Date(e.created_at)) === dia);
}

function mapaPorDia(lista) {
  const mapa = new Map();
  for (const e of lista || []) {
    const dia = dataISO(new Date(e.created_at));
    if (!mapa.has(dia)) {
      mapa.set(dia, {
        aprovado: { gasolina: 0, sulfur: 0, madeira: 0 },
        pendente: { gasolina: 0, sulfur: 0, madeira: 0 }
      });
    }
    const alvo = mapa.get(dia);
    const st = statusEntrega(e);
    if (st !== "aprovada" && st !== "pendente") continue;
    const soma = st === "aprovada" ? alvo.aprovado : alvo.pendente;
    soma.gasolina += e.gasolina || 0;
    soma.sulfur += e.sulfur || 0;
    soma.madeira += e.madeira || 0;
  }
  return mapa;
}

// Um dia fecha quando todos os recursos com meta foram batidos naquele dia.
function diaFechado(total, metas) {
  if (!metas) return false;
  const recursos = RECURSOS.filter(r => (metas[r.chave] || 0) > 0);
  return recursos.length > 0 && recursos.every(r => (total[r.chave] || 0) >= (metas[r.chave] || 0));
}

function resumoDiasMembro(entregas, metas, semana) {
  const dias = diasDaSemana(semana);
  const mapa = mapaPorDia(entregas);
  const hoje = hojeISO();
  const hojeMapa = mapa.get(hoje) || {
    aprovado: { gasolina: 0, sulfur: 0, madeira: 0 },
    pendente: { gasolina: 0, sulfur: 0, madeira: 0 }
  };
  const diasFarm = dias.filter(d => d.farm);
  const decorridos = diasFarm.filter(d => d.decorrido);
  const fechados = decorridos.filter(d =>
    diaFechado(mapa.get(d.iso)?.aprovado || { gasolina: 0, sulfur: 0, madeira: 0 }, metas)).length;
  return {
    hoje: hojeMapa.aprovado,
    pendenteHoje: hojeMapa.pendente,
    totalSemana: somarEntregas(entregas),
    diasFechados: fechados,
    diasFarmDecorridos: decorridos.length,
    diasFarmTotal: diasFarm.length,
    dias,
    mapa
  };
}

function montarRankingDias(rows, semana) {
  const dias = diasDaSemana(semana);
  const hoje = hojeISO();
  const diasFarm = dias.filter(d => d.farm);
  const decorridos = diasFarm.filter(d => d.decorrido);
  const porUsuario = new Map();
  for (const row of rows || []) {
    if (!porUsuario.has(row.user_id)) {
      porUsuario.set(row.user_id, {
        user_id: row.user_id,
        display_name: row.display_name,
        codigo: row.codigo,
        numero_membro: row.numero_membro,
        patente: row.patente,
        cargo: row.cargo,
        gasolina: 0, sulfur: 0, madeira: 0,
        pend_gasolina: 0, pend_sulfur: 0, pend_madeira: 0,
        semana_gasolina: 0, semana_sulfur: 0, semana_madeira: 0,
        dias_fechados: 0,
        dias_ativos: 0,
        dias_farm_decorridos: decorridos.length,
        dias_farm_total: diasFarm.length
      });
    }
    const l = porUsuario.get(row.user_id);
    const aprovado = {
      gasolina: Number(row.gasolina) || 0,
      sulfur: Number(row.sulfur) || 0,
      madeira: Number(row.madeira) || 0
    };
    l.semana_gasolina += aprovado.gasolina;
    l.semana_sulfur += aprovado.sulfur;
    l.semana_madeira += aprovado.madeira;
    if (row.dia === hoje) {
      l.gasolina = aprovado.gasolina;
      l.sulfur = aprovado.sulfur;
      l.madeira = aprovado.madeira;
      l.pend_gasolina = Number(row.pend_gasolina) || 0;
      l.pend_sulfur = Number(row.pend_sulfur) || 0;
      l.pend_madeira = Number(row.pend_madeira) || 0;
    }
    const diaInfo = dias.find(d => d.iso === row.dia);
    if (diaInfo?.farm && diaInfo.decorrido && diaFechado(aprovado, estado.metas)) l.dias_fechados++;
    if (aprovado.gasolina + aprovado.sulfur + aprovado.madeira > 0) l.dias_ativos++;
  }
  return [...porUsuario.values()];
}

async function carregarRankingDias(semana) {
  const { data, error } = await sb.rpc("ranking_dias", {
    inicio: semana.inicioISO, fim: semana.fimISO
  });
  if (error) throw error;
  estado.rankingDias = data || [];
  estado.ranking = montarRankingDias(estado.rankingDias, semana);
  return estado.ranking;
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
  return `<span class="status status-andamento">⏳ aguardando aprovação</span>`;
}

function progressoDe(entregue, metas) {
  if (!metas) return { pct: 0, status: "sem-meta", rotuloStatus: "Sem meta" };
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
  if (somaMeta === 0) return { pct: 0, status: "sem-meta", rotuloStatus: "Sem meta diária" };
  const pct = Math.round((somaFeito / somaMeta) * 100);
  if (completo) return { pct: 100, status: "completo", rotuloStatus: "Fechou hoje ✓" };
  if (!iniciou) return { pct: 0, status: "nao-iniciou", rotuloStatus: "Não começou hoje" };
  return { pct, status: "andamento", rotuloStatus: "Farmando hoje" };
}

function htmlProgresso(entregue, metas, pendente = { gasolina: 0, sulfur: 0, madeira: 0 }) {
  const temMeta = metas && RECURSOS.some(r => (metas[r.chave] || 0) > 0);
  if (!temMeta) {
    return `<p class="vazio">Meta diária ainda não saiu. Registra assim mesmo — conta quando o Comando definir.</p>` +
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
          <span>${r.svg} ${r.rotulo}</span>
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
  const partes = RECURSOS.map(r => `${r.svg} ${entregue[r.chave] || 0}`).join(" · ");
  return `<p class="vazio">Entregue até agora: ${partes}</p>`;
}

// ---------- herói "Falta hoje" (Pacote 3) ----------
// Um número só, sem contradição: a falta CONFIRMADA (só aprovadas
// contam) e, quando há pendente, a projeção com ela aprovada.
// Não altera progressoDe/diaFechado — só lê os mesmos dados.

function faltaEntregar(entregas, metas) {
  const hoje = hojeISO();
  const doDia = entregasDoDia(entregas, hoje);
  const aprovado = somarEntregas(doDia);
  const pendente = somarPendentes(doDia);
  const temMeta = Boolean(metas && RECURSOS.some(r => (metas[r.chave] || 0) > 0));
  const evento = diaSemFarmHoje();
  const porRecurso = RECURSOS.map(r => {
    const meta = metas?.[r.chave] || 0;
    const feito = aprovado[r.chave] || 0;
    const pend = pendente[r.chave] || 0;
    return {
      recurso: r, meta, feito, pend,
      falta: Math.max(meta - feito, 0),
      faltaProj: Math.max(meta - feito - pend, 0)
    };
  });
  const somaProj = {
    gasolina: aprovado.gasolina + pendente.gasolina,
    sulfur: aprovado.sulfur + pendente.sulfur,
    madeira: aprovado.madeira + pendente.madeira
  };
  const ag = agoraCla();
  const hora = ag.hora + ag.minuto / 60;
  return {
    hoje, aprovado, pendente, porRecurso, temMeta, evento,
    temPendente: porRecurso.some(x => x.pend > 0),
    fechou: temMeta && diaFechado(aprovado, metas),
    fechouProj: temMeta && diaFechado(somaProj, metas),
    rejeitadasHoje: doDia.filter(e => statusEntrega(e) === "rejeitada").length,
    pressao: hora >= 19,
    minutosRestantes: Math.max(0, Math.round((24 - hora) * 60)),
    pct: temMeta ? progressoDe(aprovado, metas).pct : 0
  };
}

function textoFaltaRecursos(itens, chave) {
  return itens.filter(x => x.meta > 0)
    .map(x => x[chave] > 0 ? `${x.recurso.svg} faltam ${x[chave]}` : `${x.recurso.svg} ok`)
    .join(" · ");
}

function htmlFaltaHoje(f, opcoes = {}) {
  const compacto = Boolean(opcoes.compacto);
  if (f.evento) {
    return `<div class="falta-hoje">
      <p class="falta-hoje-titulo">🎉 A Meta de Hoje não é obrigatória, foque no evento: ${escapar(f.evento.motivo || "evento do clã")}</p>
      ${htmlEntregueSimples(f.aprovado)}
    </div>`;
  }
  if (!f.temMeta) {
    return `<div class="falta-hoje">
      <p class="falta-hoje-titulo">Meta diária ainda não saiu.</p>
      <p class="dica">Registra assim mesmo — conta quando o Comando definir.</p>
      ${htmlEntregueSimples(f.aprovado)}
    </div>`;
  }
  let html = `<div class="falta-hoje">`;
  if (f.fechou) {
    html += `<p class="falta-hoje-titulo falta-fechou">✅ Meta de hoje fechada</p>`;
  } else {
    html += `<p class="falta-hoje-titulo">Falta hoje</p>
      <p class="falta-hoje-numeros">${textoFaltaRecursos(f.porRecurso, "falta")}</p>
      <p class="dica">Confirmado: ${f.pct}% da meta do dia (só entrega aprovada conta).</p>`;
    if (f.temPendente) {
      html += f.fechouProj
        ? `<p class="falta-projecao">⏳ Com a pendente aprovada: <strong>fecha hoje ✓</strong></p>`
        : `<p class="falta-projecao">⏳ Com a pendente aprovada: ${textoFaltaRecursos(f.porRecurso, "faltaProj")}</p>`;
    }
    if (f.pressao) {
      const h = Math.floor(f.minutosRestantes / 60);
      const m = f.minutosRestantes % 60;
      html += `<p class="falta-relogio">⏰ Faltam ${h}h${String(m).padStart(2, "0")} pra meia-noite — a meta zera.</p>`;
    }
  }
  if (f.fechou && f.temPendente) {
    html += `<p class="dica">⏳ Tem entrega aguardando aprovação — hoje já está fechado sem ela.</p>`;
  }
  if (f.rejeitadasHoje > 0) {
    html += `<p class="falta-rejeitada">❌ ${f.rejeitadasHoje === 1 ? "Uma entrega de hoje foi rejeitada" : `${f.rejeitadasHoje} entregas de hoje foram rejeitadas`} — não contou pra meta. Confere em Minhas entregas.</p>`;
  }
  if (!compacto) {
    html += `<div class="falta-hoje-acoes">
      <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registrar">Registrar entrega</button>
      <button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-historico">Ver minhas entregas</button>
    </div>`;
  }
  return html + `</div>`;
}

// Faixa da semana: 7 dias (dom–sáb), 5 estados. Dia passado tocável
// mostra o detalhe com os dados já carregados (sem nova chamada).
const ROTULOS_DIA_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
function estadoDiaFaixa(d, mapa, metas) {
  if (!d.farm) return "evento";
  if (!d.decorrido) return "futuro";
  const aprovado = mapa.get(d.iso)?.aprovado || { gasolina: 0, sulfur: 0, madeira: 0 };
  if (diaFechado(aprovado, metas)) return "fechou";
  return d.hoje ? "hoje" : "nao-fechou";
}
function htmlFaixaSemana(resumo) {
  const sel = estado.diaFaixaSel;
  const celulas = resumo.dias.map((d, i) => {
    const est = estadoDiaFaixa(d, resumo.mapa, estado.metas);
    const marca = est === "fechou" ? "✓" : est === "evento" ? "🎉" : est === "hoje" ? "•" : est === "futuro" ? "·" : "—";
    const tocavel = d.decorrido;
    const rotulo = `${ROTULOS_DIA_SEMANA[i]} ${d.iso.slice(8, 10)}/${d.iso.slice(5, 7)}`;
    return tocavel
      ? `<button type="button" class="faixa-dia faixa-${est}${sel === d.iso ? " faixa-sel" : ""}" data-dia-faixa="${d.iso}" aria-label="${rotulo}"><span class="faixa-rotulo">${ROTULOS_DIA_SEMANA[i]}</span><span class="faixa-marca">${marca}</span></button>`
      : `<span class="faixa-dia faixa-${est}" aria-label="${rotulo}"><span class="faixa-rotulo">${ROTULOS_DIA_SEMANA[i]}</span><span class="faixa-marca">${marca}</span></span>`;
  }).join("");
  let detalhe = "";
  const diaSel = resumo.dias.find(d => d.iso === sel && d.decorrido);
  if (diaSel) {
    const dados = resumo.mapa.get(diaSel.iso) || {
      aprovado: { gasolina: 0, sulfur: 0, madeira: 0 },
      pendente: { gasolina: 0, sulfur: 0, madeira: 0 }
    };
    const rejeitadas = entregasDoDia(estado.minhasEntregas, diaSel.iso)
      .filter(e => statusEntrega(e) === "rejeitada").length;
    const fechou = diaSel.farm && diaFechado(dados.aprovado, estado.metas);
    const pend = dados.pendente.gasolina + dados.pendente.sulfur + dados.pendente.madeira;
    detalhe = `<p class="faixa-detalhe">${diaSel.hoje ? "Hoje" : `${ROTULOS_DIA_SEMANA[resumo.dias.indexOf(diaSel)]} ${diaSel.iso.slice(8, 10)}/${diaSel.iso.slice(5, 7)}`}: ${RECURSOS.map(r => `${r.svg} ${dados.aprovado[r.chave]}`).join(" · ")}${!diaSel.farm ? " · 🎉 dia de evento" : fechou ? " · fechou ✓" : " · não fechou"}${pend ? ` · ⏳ ${pend} aguardando` : ""}${rejeitadas ? ` · ❌ ${rejeitadas} rejeitada${rejeitadas > 1 ? "s" : ""}` : ""}</p>`;
  }
  return `<div class="cartao cartao-discreto faixa-semana">
    <p class="rotulo">Sua semana</p>
    <div class="faixa-dias">${celulas}</div>
    ${detalhe}
    <p class="dica">📅 ${resumo.diasFechados} de ${resumo.diasFarmDecorridos} dias fechados até hoje.</p>
    <div class="acoes"><button type="button" class="btn btn-mini btn-secundario" data-abrir-semanas="1">Ver semanas anteriores</button></div>
  </div>`;
}
function renderizarFaixaSemana() {
  const caixa = el("faixa-semana");
  if (!caixa) return;
  const admin = estado.perfil?.role === "admin";
  if (admin || estado.perfil?.tipo_acesso === "seguidor") { caixa.innerHTML = ""; return; }
  caixa.innerHTML = htmlFaixaSemana(resumoDiasMembro(estado.minhasEntregas, estado.metas, semanaAtual()));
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
  if (m.includes("Invalid login credentials")) return "E-mail ou senha incorretos. Confere e tenta de novo — ou toca em \"Esqueci minha senha\".";
  if (m.includes("User already registered")) return "Esse e-mail já tem conta — sua conta provavelmente já foi criada numa tentativa anterior. Entre com a senha que você definiu.";
  if (m.includes("Password should be at least")) return "A senha precisa ter pelo menos 8 caracteres, com letras e números.";
  if (ml.includes("weak") || ml.includes("pwned") || ml.includes("password should contain")) return "Essa senha é fraca. Use pelo menos 8 caracteres, com letras e números.";
  if (ml.includes("unable to validate email") || ml.includes("invalid format") || ml.includes("valid email") || ml.includes("email address") && ml.includes("invalid")) return "Esse e-mail não é válido. Confere se digitou certo (ex.: nome@gmail.com).";
  if (m.includes("Email not confirmed")) return "Confirme seu e-mail pelo link que enviamos e tente de novo.";
  if (ml.includes("rate limit") || ml.includes("over_email_send_rate_limit") || ml.includes("too many")) return "Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente de novo.";
  return "Não deu certo agora. Confere a internet e tenta de novo.";
}

// ---------- força da senha ----------
// O plano gratuito do Supabase não bloqueia senhas vazadas, então o próprio
// site recusa as fracas: mínimo 8 caracteres, letras e números, nada óbvio.
const SENHAS_COMUNS = new Set([
  "12345678", "123456789", "1234567890", "87654321", "11111111", "00000000",
  "password", "password1", "senha123", "senha1234", "qwerty123", "qwertyui",
  "abc12345", "abcd1234", "a1b2c3d4", "iloveyou", "admin123", "welcome1",
  "deadfarm", "deadfarm1", "deadfarm123", "rust1234", "brasil123", "mudar123",
  "1q2w3e4r", "q1w2e3r4", "123mudar", "minhasenha", "teste123", "flamengo1",
  "corinthians1", "palmeiras1", "gremio123", "batata123"
]);

function avaliarSenha(senha, extras = []) {
  const s = senha || "";
  const sl = s.toLowerCase();
  if (s.length < 8) return "A senha precisa ter pelo menos 8 caracteres.";
  if (!/[a-zA-ZÀ-ÿ]/.test(s) || !/[0-9]/.test(s)) return "Use letras e números na senha.";
  if (SENHAS_COMUNS.has(sl)) return "Essa senha é muito comum e fácil de adivinhar. Escolha outra.";
  if (/^(.)\1+$/.test(s) || /^(.)\1*(.)\2*$/.test(s)) return "Senha muito repetitiva. Misture mais caracteres.";
  const seq = "abcdefghijklmnopqrstuvwxyz0123456789";
  if (seq.includes(sl) || seq.split("").reverse().join("").includes(sl)) return "Evite sequências como abc123. Escolha outra senha.";
  for (const x of extras) {
    const t = (x || "").toLowerCase().split("@")[0].trim();
    if (t.length >= 4 && sl.includes(t)) return "A senha não pode conter seu nome ou e-mail.";
  }
  return "";
}

// Aviso ao vivo enquanto a pessoa digita a senha nova.
function ligarAvisoSenha(idCampo, idAviso, extras = () => []) {
  const campo = el(idCampo), aviso = el(idAviso);
  if (!campo || !aviso) return;
  campo.addEventListener("input", () => {
    if (!campo.value) { aviso.textContent = ""; aviso.className = "aviso-senha"; return; }
    const problema = avaliarSenha(campo.value, extras());
    aviso.textContent = problema || "Senha boa ✔";
    aviso.className = "aviso-senha " + (problema ? "fraca" : "boa");
  });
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
    return { ok: false, mensagem: "Esse e-mail não é válido. Confere se digitou certo (ex.: nome@gmail.com)." };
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
    return { ok: false, mensagem: `Esse e-mail não existe: o domínio ${analise.dominio} não foi encontrado. Confere se digitou o e-mail certo.` };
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
  const problemaSenha = avaliarSenha(senha);
  if (problemaSenha) { el("erro-nova-senha").textContent = problemaSenha; el("nova-senha").focus(); return; }
  const { error } = await sb.auth.updateUser({ password: senha });
  if (error) { el("erro-nova-senha").textContent = mensagemErroAuth(error); return; }
  el("ok-nova-senha").textContent = "Senha alterada! Entrando…";
  history.replaceState(null, "", window.location.pathname);
  await carregarTudo();
});

ligarAvisoSenha("cad-senha", "aviso-cad-senha", () => [el("cad-nome").value, el("cad-email").value]);
ligarAvisoSenha("nova-senha", "aviso-nova-senha");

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
  if (!nome) { el("erro-cadastro").textContent = "Digita seu nome do jogo."; return; }
  const validacao = await validarEmail(el("cad-email").value);
  if (!validacao.ok) { mostrarErroEmail(el("erro-cadastro"), el("cad-email"), validacao); return; }
  const email = validacao.email;
  const problemaSenha = avaliarSenha(senha, [nome, email]);
  if (problemaSenha) { el("erro-cadastro").textContent = problemaSenha; el("cad-senha").focus(); return; }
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
  // Ficha só vem pela RPC filtrada por permissão. Sem fallback de leitura
  // direta: se a RPC falhar, falha fechada (erro), nunca dado cru.
  const { data, error } = await sb.rpc("listar_registros");
  if (error) throw error;
  return (Array.isArray(data) ? data : []).sort((a, b) => a.numero - b.numero);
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

// Um carregamento por vez. Quem pedir durante um carregamento espera ele
// terminar e ganha uma única recarga no fim (dados sempre frescos, sem duplicar).
let carregamentoAtual = null;
let recarregarAoTerminar = false;
async function carregarTudo() {
  if (carregamentoAtual) { recarregarAoTerminar = true; return carregamentoAtual; }
  carregamentoAtual = (async () => {
    do { recarregarAoTerminar = false; await carregarTudoAgora(); } while (recarregarAoTerminar);
  })();
  try { return await carregamentoAtual; } finally { carregamentoAtual = null; }
}

async function carregarTudoAgora() {
  if (!sb || !estado.usuario) return;
  const rolagemAnterior = window.scrollY;
  const jaEstavaNoApp = !el("tela-app").classList.contains("oculto");
  el("carregando").classList.remove("oculto");
  try {
    estado.perfil = await carregarPerfil();
    const semana = semanaAtual();
    atualizarLinhaContexto(semana);
    el("texto-usuario").textContent = estado.perfil.display_name;

    const ehSeguidor = estado.perfil.tipo_acesso === "seguidor";
    // Seguidor não vê nada ainda (regra do dono): abre na aba
    // inicial vazia, sem farm, ranking nem registro. Membro
    // aguarda a aprovação do Comando.
    if (ehSeguidor && estado.perfil.email_confirmado) {
      el("linha-contexto").textContent = `Semana ${semana.textoCurto}`;
      el("texto-usuario").textContent = `${estado.perfil.display_name} · Seguidor`;
      estado.abasAtuais = [{ id: "painel-inicio", rotulo: "Início", icone: "🏠", grupo: "Clã" }];
      const navSeg = el("abas-app");
      navSeg.innerHTML = "";
      const btnInicio = document.createElement("button");
      btnInicio.type = "button";
      btnInicio.className = "menu-item ativa";
      const rotuloInicio = document.createElement("span");
      rotuloInicio.innerHTML = `${iconeMenu(estado.abasAtuais[0])}<span>Início</span>`;
      btnInicio.appendChild(rotuloInicio);
      btnInicio.addEventListener("click", () => { mostrarPainel("painel-inicio"); fecharMenu(); window.scrollTo(0, 0); });
      navSeg.appendChild(btnInicio);
      mostrarTela("tela-app");
      mostrarPainel("painel-inicio");
      iniciarAoVivo();
      return;
    }
    if (ehSeguidor ? !estado.perfil.email_confirmado : !estado.perfil.approved) {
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
          ? `Conta criada como <strong>seguidor</strong>, <strong>${escapar(estado.perfil.display_name)}</strong> — o código não foi reconhecido. Confirma seu e-mail pra entrar. Se você é membro, fala com o Comando.`
          : `Sua conta de <strong>seguidor</strong> foi criada, <strong>${escapar(estado.perfil.display_name)}</strong>. Confirme seu e-mail para entrar e acompanhar o clã.`)
        : `Conta de <strong>membro</strong> criada, <strong>${escapar(estado.perfil.display_name)}</strong>. Quando o Comando aprovar, você recebe patente e número oficial.`;
      mostrarTela("tela-pendente");
      iniciarAoVivo();
      return;
    }

    const admin = estado.perfil.role === "admin";
    // Tudo que não depende de permissão sai junto (antes era um de cada vez).
    const [metas, diasSemFarm, { data: lideres, error: erroLideres }, { data: patentes, error: erroPatentes }, registros, { data: permissoes, error: erroPermissoes }, { data: matriz, error: erroMatriz }] = await Promise.all([
      carregarMetas(semana),
      carregarDiasSemFarm(),
      sb.from("lideres").select("*").order("nome", { ascending: true }),
      sb.from("patentes").select("*").order("ordem", { ascending: true }),
      carregarRegistros(),
      sb.from("permissoes").select("*"),
      sb.from("patente_permissoes").select("*")
    ]);
    estado.metas = metas;
    atualizarLinhaContexto(semana); // a meta só chega aqui; antes a linha ficava "Sem meta definida"
    estado.diasSemFarm = diasSemFarm;
    if (erroLideres) throw erroLideres;
    estado.lideres = lideres || [];
    if (erroPatentes) throw erroPatentes;
    if (erroPermissoes) throw erroPermissoes;
    if (erroMatriz) throw erroMatriz;
    estado.patentes = patentes || [];
    estado.registros = registros || [];
    estado.permissoesCatalogo = permissoes || [];
    estado.patentePermissoes = matriz || [];
    recalcularMinhasPermissoes();
    const podeVerCodigos = admin || temPermissao("membros_gerenciar");
    const podeLerPerfis = admin || temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "membros_patentes"]);
    const podeLerTodasEntregas = admin || temAlgumaPermissao(["farm_aprovar_entregas", "relatorios_ver"]);
    // Códigos, perfis e entregas também saem juntos.
    const [resCodigos, resPerfis, entregas] = await Promise.all([
      podeVerCodigos ? sb.from("codigos_entrada").select("*").order("created_at", { ascending: false }) : null,
      podeLerPerfis ? sb.from("profiles").select("*").order("display_name", { ascending: true }) : null,
      carregarEntregas(semana, podeLerTodasEntregas)
    ]);
    if (!podeVerCodigos) {
      estado.codigosEntrada = [];
    } else if (resCodigos.error) {
      console.error(resCodigos.error); mostrarBannerDados("Não consegui atualizar os códigos de entrada");
    } else {
      estado.codigosEntrada = resCodigos.data || [];
    }
    el("texto-usuario").textContent = estado.perfil.tipo_acesso === "seguidor"
      ? `${estado.perfil.display_name} · Seguidor`
      : admin
        ? `${estado.perfil.display_name} · Conta geral (admin)`
        : [codigoMembro(estado.perfil), estado.perfil.display_name, nomePatente(estado.perfil)].filter(Boolean).join(" · ");
    if (podeLerPerfis) {
      if (resPerfis.error) throw resPerfis.error;
      estado.todosPerfis = resPerfis.data || [];
    } else {
      estado.todosPerfis = [];
    }
    if (podeLerTodasEntregas) {
      estado.todasEntregas = entregas;
      estado.minhasEntregas = estado.todasEntregas.filter(e => e.user_id === estado.usuario.id);
    } else {
      estado.todasEntregas = [];
      estado.minhasEntregas = entregas;
    }

    // Ranking de hoje + dias fechados (sem expor entregas individuais)
    const rankingOk = carregarRankingDias(semana).then(() => true, (erroRanking) => { console.error(erroRanking); return false; });
    const [okRanking, metasAnteriores, pendentesAntigas] = await Promise.all([
      rankingOk,
      carregarMetasAnteriores(semana),
      carregarPendentesAntigas(semana),
      carregarLideranca(semana)
    ]);
    estado.rankingErro = !okRanking;
    if (okRanking) esconderBannerDados();
    else mostrarBannerDados("Não consegui atualizar o ranking");
    estado.metasAnteriores = metasAnteriores;
    estado.pendentesAntigas = pendentesAntigas;

    montarAbas(admin);
    renderizarComPreservacao(admin);
    estado.assinaturaDados = assinaturaAtual();
    iniciarAoVivo();
    mostrarTela("tela-app");
    // Salvar uma opção não joga a pessoa pro topo da página.
    if (jaEstavaNoApp) window.scrollTo(0, rolagemAnterior);
  } catch (erro) {
    console.error(erro);
    el("carregando").innerHTML = `Não consegui carregar. Confere a internet e tenta de novo.<br><button type="button" class="btn btn-mini btn-primario" id="btn-tentar-carregar">Tentar de novo</button>`;
    el("btn-tentar-carregar")?.addEventListener("click", () => carregarTudo());
  }
}

// ---------- abas do app ----------

// ---------- registro único de navegação (v56) ----------
// Uma lista só manda no menu, na barra inferior e nos badges.
// Ids painel-* nunca mudam; muda rótulo, grupo, ordem e barra.
// barra: posição por perfil (membro / lideranca / admin); sem barra = só menu.
// permissao: lista (basta uma). soMembro: some pro admin (que não entrega meta).
// excecao: painel fora do registro de abas (Início do seguidor).
const NAVEGACAO = [
  { id: "painel-ranking", rotulo: "Hoje", rotuloCurto: "Hoje", grupo: "Farm", barra: { membro: 1, lideranca: 1, admin: 1 } },
  { id: "painel-registrar", rotulo: "Registrar", rotuloCurto: "Registrar", grupo: "Farm", barra: { membro: 2, lideranca: 2 }, soMembro: true },
  { id: "painel-historico", rotulo: "Minhas entregas", rotuloCurto: "Entregas", grupo: "Farm", barra: { membro: 3, lideranca: 3 }, soMembro: true },
  { id: "painel-registro", rotulo: "Minha ficha", rotuloCurto: "Ficha", grupo: "Clã", soMembro: true, badge: "id" },
  { id: "painel-gerenciar-fichas", rotulo: "Gerenciar fichas", rotuloCurto: "Fichas", grupo: "Gestão", permissao: ["membros_gerenciar"] },
  { id: "painel-resumo", rotulo: "Números da semana", rotuloCurto: "Números", grupo: "Gestão", permissao: ["relatorios_ver"] },
  { id: "painel-lideranca", rotulo: "Liderança", rotuloCurto: "Liderança", grupo: "Gestão", barra: { lideranca: 4, admin: 3 }, lideranca: true },
  { id: "painel-aprovar-entregas", rotulo: "Entregas pendentes", rotuloCurto: "Aprovar", grupo: "Gestão", barra: { lideranca: 3, admin: 2 }, permissao: ["farm_aprovar_entregas", "relatorios_ver"], badge: "entregas" },
  { id: "painel-aprovacoes", rotulo: "Membros e códigos", rotuloCurto: "Membros", grupo: "Gestão", permissao: ["aprovacoes_membros"], badge: "cadastros" },
  { id: "painel-metas", rotulo: "Meta do dia", rotuloCurto: "Meta", grupo: "Gestão", permissao: ["farm_metas"] },
  { id: "painel-lideres", rotulo: "Quem recebe", rotuloCurto: "Recebe", grupo: "Gestão", permissao: ["farm_oficiais"] },
  { id: "painel-permissoes", rotulo: "Patentes", rotuloCurto: "Patentes", grupo: "Gestão", permissao: ["permissoes_gerenciar", "patentes_gerenciar"] },
  { id: "painel-inicio", rotulo: "Início", rotuloCurto: "Início", grupo: "Clã", excecao: "seguidor" }
];
const PAINEIS_EXCECAO = new Set(NAVEGACAO.filter(n => n.excecao).map(n => n.id));

function itemVisivel(item, admin) {
  if (!item || item.excecao) return false;
  if (estado.perfil?.tipo_acesso === "seguidor") return false;
  if (item.soMembro && admin) return false;
  if (item.lideranca && !ehLideranca()) return false;
  if (item.permissao && !temAlgumaPermissao(item.permissao)) return false;
  return true;
}
function perfilBarra(admin) {
  if (admin) return "admin";
  return ehLideranca() ? "lideranca" : "membro";
}
function pendentesEntregasTotal() {
  return estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length + (estado.pendentesAntigas || []).length;
}
function rotuloNav(item, admin) {
  if (item.id === "painel-aprovar-entregas") {
    const n = pendentesEntregasTotal();
    return n ? `Entregas pendentes (${n})` : "Entregas pendentes";
  }
  if (item.id === "painel-aprovacoes") {
    const n = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado && p.tipo_acesso !== "seguidor").length;
    return n ? `Membros e códigos (${n})` : "Membros e códigos";
  }
  return item.rotulo;
}

function montarAbas(admin) {
  // O Comando (admin) recebe e aprova — não entrega meta.
  // Por isso Registrar e Minhas entregas não aparecem pra conta admin.
  const abas = NAVEGACAO.filter(item => itemVisivel(item, admin))
    .map(item => ({ id: item.id, rotulo: rotuloNav(item, admin), grupo: item.grupo, badge: item.badge || "" }));
  const nav = el("abas-app");
  nav.innerHTML = "";
  // Reabre na aba onde a pessoa estava (não volta pra inicial ao salvar).
  // O painel que está visível na tela manda: é a prova mais confiável
  // de onde a pessoa está, mesmo se o navegador esqueceu o resto.
  // Editando uma entrega, o formulário manda: ninguém perde o que digitou.
  const painelVisivel = document.querySelector(".painel:not(.oculto)")?.id || "";
  const abaInicial = estado.editandoId
    ? "painel-registrar"
    : abas.some(a => a.id === painelVisivel)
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
    rotuloItem.innerHTML = `${iconeMenu(aba)}<span class="menu-item-rotulo" data-aba-rotulo="${aba.id}">${escapar(aba.rotulo)}</span>`;
    btn.appendChild(rotuloItem);
    const badgeItem = document.createElement("span");
    badgeItem.className = "menu-item-badge oculto";
    badgeItem.dataset.aba = aba.id;
    btn.appendChild(badgeItem);
    btn.addEventListener("click", () => {
      mostrarPainel(aba.id);
      fecharMenu();
      window.scrollTo(0, 0);
    });
    nav.appendChild(btn);
  });
  estado.abasAtuais = abas;
  montarBarraInferior(admin);
  document.querySelectorAll(".painel").forEach(p => p.classList.add("oculto"));
  el(abaInicial).classList.remove("oculto");
  const abaAtual = abas.find(a => a.id === abaInicial);
  definirSecaoAtual(estado.editandoId ? "Editar entrega" : abaAtual ? abaAtual.rotulo : "");
  atualizarBadge(admin);
}

// ---------- v46: barra inferior + bento da semana ----------

const svgMenu = (path) => `<svg class="menu-icone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const ICONES_MENU = {
  "painel-inicio": svgMenu('<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M9.5 19.5v-5h5v5"/>'),
  "painel-registrar": svgMenu('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8.5v7M8.5 12h7"/>'),
  "painel-historico": svgMenu('<path d="M4 5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v3H4z"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><path d="M10 13h4"/>'),
  "painel-ranking": svgMenu('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 5H4a3 3 0 0 0 3 4M17 5h3a3 3 0 0 1-3 4"/><path d="M12 14v3M8.5 20h7M12 17l-1.8 3h3.6z"/>'),
  "painel-registro": svgMenu('<circle cx="12" cy="14" r="5"/><path d="M12 11.5l.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2L9.1 13.6l2-.3z" fill="currentColor" stroke="none"/><path d="M8.5 3.5 12 9l3.5-5.5"/>'),
  "painel-gerenciar-fichas": svgMenu('<rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  "painel-resumo": svgMenu('<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>'),
  "painel-lideranca": svgMenu('<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/>'),
  "painel-aprovar-entregas": svgMenu('<circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>'),
  "painel-aprovacoes": svgMenu('<circle cx="9" cy="8.5" r="3.5"/><path d="M3 20c.8-3.2 3-5 6-5s5.2 1.8 6 5"/><path d="M16 5.5a3.5 3.5 0 0 1 0 6.5M18.5 15.4c1.4.8 2.3 2.3 2.7 4.6"/>'),
  "painel-metas": svgMenu('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>'),
  "painel-lideres": svgMenu('<path d="M4 17l-1.2-8L8 13l4-6 4 6 5.2-4L20 17z"/><path d="M4.5 20.5h15"/>'),
  "painel-permissoes": svgMenu('<path d="M5 4l7 4 7-4M5 9l7 4 7-4M5 14l7 4 7-4"/>')
};
function iconeMenu(aba) {
  return ICONES_MENU[aba.id] || svgMenu('<circle cx="12" cy="12" r="3"/>');
}

function montarBarraInferior(admin) {
  const barra = el("barra-inferior");
  const ehSeguidor = estado.perfil?.tipo_acesso === "seguidor";
  if (ehSeguidor) { barra.classList.add("oculto"); barra.innerHTML = ""; return; }
  const perfil = perfilBarra(admin);
  const itens = NAVEGACAO
    .filter(item => item.barra?.[perfil] && itemVisivel(item, admin))
    // Liderança com Aprovar na barra não precisa de Entregas no mesmo slot.
    .filter(item => !(perfil === "lideranca" && item.id === "painel-historico" && temPermissao("farm_aprovar_entregas")))
    .sort((a, b) => a.barra[perfil] - b.barra[perfil])
    .map(item => ({ painel: item.id, rotulo: item.rotuloCurto, icone: iconeMenu(item), badge: item.badge || "" }));
  itens.push({ painel: "", rotulo: "Mais", icone: svgMenu('<path d="M4 7h16M4 12h16M4 17h16"/>'), badge: "mais", mais: true });
  barra.innerHTML = "";
  for (const item of itens) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "barra-item";
    btn.dataset.painel = item.painel;
    btn.innerHTML = `<span class="barra-icone">${item.icone}</span><span>${escapar(item.rotulo)}</span>${item.badge ? `<span class="barra-badge oculto" data-badge-barra="${item.badge}"></span>` : ""}`;
    btn.addEventListener("click", async () => {
      if (item.mais) { abrirMenu(); return; }
      mostrarPainel(item.painel);
      window.scrollTo(0, 0);
    });
    barra.appendChild(btn);
  }
  barra.classList.remove("oculto");
  sincronizarBarraInferior(document.querySelector(".painel:not(.oculto)")?.id || "");
}

function sincronizarBarraInferior(id) {
  document.querySelectorAll(".barra-item").forEach(b => {
    b.classList.toggle("ativa", !!id && b.dataset.painel === id);
  });
}

function renderizarCardFaltaId() {
  const caixa = el("card-falta-id");
  if (!caixa) return;
  const faltaId = estado.perfil?.role !== "admin" && estado.perfil?.tipo_acesso !== "seguidor"
    && estado.perfil?.approved && !(estado.perfil?.id_oxide || "").trim();
  caixa.innerHTML = faltaId
    ? `<div class="cartao cartao-discreto card-falta-id">
        <p><strong>Falta seu ID no Oxide</strong> — sem ele sua carteirinha não aparece. O ID fica no seu perfil dentro do jogo.</p>
        <div class="acoes"><button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registro">Salvar meu ID</button></div>
      </div>`
    : "";
}

function renderizarBento(linhas) {
  renderizarCardFaltaId();
  const caixa = el("bento-semana");
  if (!caixa) return;
  const admin = estado.perfil?.role === "admin";
  const metas = estado.metas;
  const eventoHoje = Boolean(diaSemFarmHoje());
  if (admin) {
    const cla = calcularClaHoje();
    const { pendEntregas, pendCadastros, ativos, fecharamHoje, pctFecharam, media, travando, maisAntigaH } = cla;
    caixa.innerHTML = `
      <div class="bento">
        <div class="cartao cartao-destaque bento-heroi">
          <span class="anel ${fecharamHoje >= ativos && ativos ? "status-completo" : fecharamHoje ? "status-andamento" : "status-nao-iniciou"}" style="--pct:${pctFecharam}" role="img" aria-label="${fecharamHoje} de ${ativos} fecharam hoje"><span class="anel-centro">${fecharamHoje}/${ativos}</span></span>
          <div class="bento-heroi-textos">
            <p class="rotulo">Hoje no clã</p>
            <p class="bento-falta">Fecharam hoje ${fecharamHoje}/${ativos} · ${travando} travando o fechamento${maisAntigaH !== null ? ` · pendente mais antiga há ${maisAntigaH}h` : ""}</p>
            <p class="bento-falta">${metas ? `Meta diária: ${RECURSOS.map(r => `${r.svg} ${metas[r.chave]}`).join(" · ")} por membro/dia` : "Sem meta diária definida nesta semana."}${eventoHoje ? " · 🎉 hoje é dia de evento" : ""}</p>
            ${metas && ativos ? `<details class="bento-media" data-chave-detalhes="bento-media"><summary>Média do clã hoje: ${media}%</summary><p class="dica">A média mistura quem fechou com quem nem começou — quem decide é o "travando" acima e a Liderança.</p></details>` : ""}
          </div>
        </div>
        <button type="button" class="cartao cartao-discreto bento-mini bento-tocavel" data-ir-painel="painel-aprovar-entregas"><span class="bento-numero">${pendEntregas}</span><span class="bento-legenda">entregas pendentes ›</span></button>
        <button type="button" class="cartao cartao-discreto bento-mini bento-tocavel" data-ir-painel="painel-aprovacoes"><span class="bento-numero">${pendCadastros}</span><span class="bento-legenda">cadastros pra aprovar ›</span></button>
      </div>`;
    renderizarPendenciasHoje();
    renderizarFaixaSemana();
    return;
  }
  const eu = linhas.find(l => l.user_id === estado.usuario.id);
  const posicao = eu ? linhas.indexOf(eu) + 1 : null;
  const falta = faltaEntregar(estado.minhasEntregas, metas);
  caixa.innerHTML = `
    <div class="bento">
      <div class="cartao cartao-destaque bento-heroi">
        <span class="anel ${eu ? "status-" + eu.prog.status : "status-nao-iniciou"}" style="--pct:${eu ? Math.min(100, eu.prog.pct) : 0}" role="img" aria-label="${eu ? eu.prog.pct : 0}% da sua meta de hoje"><span class="anel-centro">${eu ? eu.prog.pct : 0}%</span></span>
        <div class="bento-heroi-textos">
          ${htmlFaltaHoje(falta)}
        </div>
      </div>
      <div class="cartao cartao-discreto bento-mini"><span class="bento-numero">${posicao ? posicao + "º" : "—"}</span><span class="bento-legenda">sua posição hoje</span></div>
      <div class="cartao cartao-discreto bento-mini"><span class="bento-numero">${eu ? `${eu.dias_fechados || 0}/${eu.dias_farm_decorridos || 0}` : "—"}</span><span class="bento-legenda">dias fechados na semana</span></div>
    </div>`;
  const caixaPendHoje = el("pendencias-hoje");
  if (caixaPendHoje) caixaPendHoje.innerHTML = "";
  renderizarFaixaSemana();
}

// Bloco compacto de pendências no Hoje do admin: atalho pra fila
// (decisão mora na fila — aqui não aprova inline).
function renderizarPendenciasHoje() {
  const caixa = el("pendencias-hoje");
  if (!caixa) return;
  if (!temPermissao("farm_aprovar_entregas")) { caixa.innerHTML = ""; return; }
  const itens = montarItensFila().filter(i => i.tipo === "entrega");
  if (!itens.length) { caixa.innerHTML = ""; return; }
  caixa.innerHTML = `
    <div class="cartao cartao-discreto pendencias-hoje">
      <h3 class="subtitulo-secao">⏳ Esperando sua decisão</h3>
      ${itens.slice(0, 3).map(i => `
        <button type="button" class="pendencia-item" data-ir-painel="painel-aprovar-entregas">
          <span class="pend-hoje-texto"><strong>${escapar(i.nome)}</strong> — ${i.valoresTxt} · ${escapar(i.contextoTxt)} · ${i.idadeTxt}</span><span>›</span>
        </button>`).join("")}
      <div class="acoes"><button type="button" class="btn btn-mini btn-aprovar" data-ir-painel="painel-aprovar-entregas">Ver todas na fila (${itens.length})</button></div>
    </div>`;
}

// ---------- fila única de decisões (Entregas pendentes) ----------
// Ordem: bloqueando hoje (aprovar fecha o dia) → mais antigas →
// cadastros → resto (próprias entregas, que outro Comando decide).
// Congelada durante a sessão: item novo entra no fim com aviso;
// a ordem só recalcula ao reabrir a fila ou tocar em "Atualizar fila".
const GRACA_APROVACAO_MS = 5000;

function idadeTxt(iso) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h}h`;
  return `há ${Math.floor(h / 24)}d`;
}

// Contexto de uma entrega pendente: o que acontece se aprovar agora.
function contextoEntrega(e) {
  const metas = estado.metas;
  const dia = dataISO(new Date(e.created_at));
  const hoje = hojeISO();
  if (!metas || RECURSOS.every(r => (metas[r.chave] || 0) === 0)) {
    return { bloqueando: false, texto: dia === hoje ? "sem meta definida" : `semana de ${rotuloSemanaDe(e.created_at)}` };
  }
  // Somas aprovadas do dia da entrega (semana atual via ranking_dias).
  const linhaDia = (estado.rankingDias || []).find(r => r.user_id === e.user_id && r.dia === dia);
  if (!linhaDia && dia !== hoje) {
    return { bloqueando: false, texto: `semana de ${rotuloSemanaDe(e.created_at)} — conta pro dia dela` };
  }
  const faltaDepois = [];
  let fecha = true;
  for (const r of RECURSOS) {
    const meta = metas[r.chave] || 0;
    if (!meta) continue;
    const aprovadoDia = linhaDia ? Number(linhaDia[r.chave]) || 0 : 0;
    const depois = aprovadoDia + (Number(e[r.chave]) || 0);
    if (depois < meta) { fecha = false; faltaDepois.push(`${r.emoji} ${meta - depois}`); }
  }
  if (fecha) {
    return { bloqueando: true, texto: dia === hoje ? "com esta, fecha hoje ✓" : `com esta, fecha o dia ${formatarDataCurta(dia)} ✓` };
  }
  return { bloqueando: false, texto: `depois dela faltam ${faltaDepois.join(" · ")}${dia === hoje ? " hoje" : ` no dia ${formatarDataCurta(dia)}`}` };
}

function montarItensFila() {
  const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));
  const admin = estado.perfil?.role === "admin";
  const entregas = [...estado.todasEntregas, ...(estado.pendentesAntigas || [])]
    .filter(e => statusEntrega(e) === "pendente")
    .map(e => {
      const ctx = contextoEntrega(e);
      return {
        tipo: "entrega", chave: `e:${e.id}`, id: e.id, entrega: e,
        nome: nomePorId.get(e.user_id) || "Membro",
        valoresTxt: RECURSOS.map(r => `${r.emoji} ${e[r.chave] || 0}`).join(" · "),
        contextoTxt: ctx.texto, bloqueando: ctx.bloqueando,
        idadeTxt: idadeTxt(e.created_at), criadoEm: new Date(e.created_at).getTime(),
        propria: e.user_id === estado.usuario?.id && !admin
      };
    });
  const cadastros = temPermissao("aprovacoes_membros")
    ? estado.todosPerfis
      .filter(p => !p.approved && p.email_confirmado && p.tipo_acesso !== "seguidor")
      .map(p => ({
        tipo: "cadastro", chave: `c:${p.id}`, id: p.id, perfil: p,
        nome: p.display_name, idadeTxt: idadeTxt(p.created_at),
        criadoEm: new Date(p.created_at).getTime(), propria: false, bloqueando: false
      }))
    : [];
  const decidiveis = entregas.filter(i => !i.propria);
  const ordenadas = [
    ...decidiveis.filter(i => i.bloqueando).sort((a, b) => a.criadoEm - b.criadoEm),
    ...decidiveis.filter(i => !i.bloqueando).sort((a, b) => a.criadoEm - b.criadoEm),
    ...cadastros.sort((a, b) => a.criadoEm - b.criadoEm),
    ...entregas.filter(i => i.propria).sort((a, b) => a.criadoEm - b.criadoEm)
  ];
  return ordenadas;
}

function aplicarOrdemFila(itens) {
  if (!estado.filaOrdem) {
    estado.filaOrdem = itens.map(i => i.chave);
    estado.filaNovos = 0;
    return itens;
  }
  const porChave = new Map(itens.map(i => [i.chave, i]));
  const congelados = estado.filaOrdem.filter(c => porChave.has(c)).map(c => porChave.get(c));
  const novos = itens.filter(i => !estado.filaOrdem.includes(i.chave));
  estado.filaNovos = novos.length;
  estado.filaOrdem = [...congelados.map(i => i.chave), ...novos.map(i => i.chave)];
  return [...congelados, ...novos];
}

function cartaoFilaEntrega(i) {
  const e = i.entrega;
  const emGraca = estado.aprovacoesGraca.has(String(e.id));
  const acoes = emGraca
    ? `<span class="status status-completo">Aprovada ✓</span>
       <button type="button" class="btn btn-mini btn-secundario" data-desfazer-aprovacao="${e.id}">Desfazer</button>
       <span class="quando">grava em instantes…</span>`
    : i.propria
      ? `<button type="button" class="btn btn-mini btn-secundario" disabled title="Você não decide a própria entrega">Aguardando outro Comando</button>`
      : `<button type="button" class="btn btn-mini btn-aprovar" data-aprovar-entrega="${e.id}">Aprovar</button>
         <button type="button" class="btn btn-mini btn-reprovar" data-rejeitar-entrega="${e.id}">Rejeitar</button>`;
  return `
    <li class="fila-item${i.bloqueando ? " fila-bloqueando" : ""}${emGraca ? " fila-graca" : ""}" data-fila-item="${i.chave}">
      <div>
        <span class="quem">${escapar(i.nome)}</span>
        <span class="valores"> — ${i.valoresTxt}</span><br>
        <span class="fila-contexto">${i.bloqueando ? "🔥 " : ""}${escapar(i.contextoTxt)} · ${i.idadeTxt}</span><br>
        <span class="quando">${formatarDataHora(e.created_at)}${e.lider ? rotuloComando(e) : " · sem oficial informado"}${e.observacao ? `<br>📝 ${escapar(e.observacao)}` : ""}</span>
      </div>
      <div class="acoes">${acoes}</div>
    </li>`;
}

function cartaoFilaCadastro(i) {
  const p = i.perfil;
  const admin = estado.perfil?.role === "admin";
  const idInf = (p.id_oxide || "").trim();
  const ficha = idInf ? estado.registros.find(r => normalizarNick(r.id_oxide) === normalizarNick(idInf)) : null;
  const duplicado = estado.todosPerfis.some(o => o.id !== p.id && o.approved && o.tipo_acesso !== "seguidor" &&
    (normalizarNick(o.display_name) === normalizarNick(p.display_name) || (idInf && normalizarNick(o.id_oxide) === normalizarNick(idInf))));
  return `
    <li class="fila-item" data-fila-item="${i.chave}">
      <div>
        <span class="quem">👥 ${escapar(p.display_name)}</span> <span class="status status-andamento">cadastro</span><br>
        <span class="fila-contexto">aguardando aprovação · ${i.idadeTxt}</span><br>
        <span class="quando">cadastro em ${formatarDataHora(p.created_at)} · e-mail confirmado ✓<br>
        ${idInf ? `ID no Oxide informado: <strong>${escapar(idInf)}</strong>${ficha ? ` · ficha ${escapar(ficha.codigo)} (${escapar(nomeExibicaoRegistro(ficha))})` : " · sem ficha com esse ID ainda"}` : "sem ID no Oxide informado"}</span>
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
    </li>`;
}

function renderizarFila() {
  const caixa = el("lista-entregas-pendentes");
  if (!caixa) return;
  const podeEntregas = temPermissao("farm_aprovar_entregas");
  const itens = aplicarOrdemFila(montarItensFila().filter(i => i.tipo !== "entrega" || podeEntregas));
  const banner = estado.filaNovos > 0
    ? `<div class="fila-aviso">🔔 ${estado.filaNovos === 1 ? "Chegou 1 item novo" : `Chegaram ${estado.filaNovos} itens novos`} — ${estado.filaNovos === 1 ? "entrou" : "entraram"} no fim da fila pra não bagunçar sua ordem.
        <button type="button" class="btn btn-mini btn-secundario" data-atualizar-fila="1">Atualizar fila</button></div>`
    : "";
  caixa.innerHTML = banner + (itens.length
    ? `<ul class="lista">${itens.map(i => i.tipo === "cadastro" ? cartaoFilaCadastro(i) : cartaoFilaEntrega(i)).join("")}</ul>`
    : `<p class="vazio">Nenhuma pendência na fila. 🎉</p>`);
  // Aprovadas de hoje (leitura, recolhido)
  const caixaAprovadas = el("aprovadas-hoje");
  if (caixaAprovadas) {
    const hoje = hojeISO();
    const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));
    const aprovadas = estado.todasEntregas.filter(e => statusEntrega(e) === "aprovada" && dataISO(new Date(e.created_at)) === hoje);
    caixaAprovadas.innerHTML = aprovadas.length
      ? `<ul class="lista">${aprovadas.map(e => `
          <li><div>
            <span class="quem">${escapar(nomePorId.get(e.user_id) || "Membro")}</span>
            <span class="valores"> — ${RECURSOS.map(r => `${r.emoji} ${e[r.chave] || 0}`).join(" · ")}</span> <span class="status status-completo">aprovada</span><br>
            <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}</span>
          </div></li>`).join("")}</ul>`
      : `<p class="vazio">Nenhuma entrega aprovada hoje ainda.</p>`;
    const resumo = el("aprovadas-hoje-resumo");
    if (resumo) resumo.textContent = `Aprovadas de hoje (${aprovadas.length})`;
  }
  // Âncora de scroll: volta pro item seguinte ao decidido, sem jogar pro topo.
  if (estado.filaAncora) {
    const alvo = caixa.querySelector(`[data-fila-item="${CSS.escape(estado.filaAncora)}"]`);
    estado.filaAncora = null;
    if (alvo) { alvo.scrollIntoView({ block: "nearest" }); estado.filaAncorou = true; }
  }
}

// Todas as entregas: leitura da semana dentro de Entregas pendentes.
// Quem só lê (relatorios_ver) vê tudo sem botões de decisão/edição.
function renderizarTodasEntregas() {
  const caixa = el("historico-geral");
  if (!caixa) return;
  const podeEditar = temPermissao("farm_aprovar_entregas");
  const dica = el("dica-todas-entregas");
  if (dica) {
    dica.textContent = podeEditar
      ? "Todas as entregas desta semana, com o status de cada uma. Editar volta a entrega pra análise."
      : "Todas as entregas desta semana, com o status de cada uma. Somente leitura — sua patente lê as entregas, mas não aprova nem edita.";
  }
  const nomePorId = new Map(estado.todosPerfis.map(p => [p.id, p.display_name]));
  caixa.innerHTML = estado.todasEntregas.length
    ? `<ul class="lista">${estado.todasEntregas.map(e => `
        <li>
          <div>
            <span class="quem">${escapar(nomePorId.get(e.user_id) || "Membro")}</span>
            <span class="valores"> — <img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> ${e.gasolina} · <img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> ${e.sulfur} · <img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
            <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}${e.observacao ? `<br>📝 ${escapar(e.observacao)}` : ""}</span>
          </div>
          ${podeEditar ? `<div class="acoes">
            <button type="button" class="btn btn-mini btn-secundario" data-editar-entrega="${e.id}">Editar</button>
            <button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>
          </div>` : ""}
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda.</p>`;
}

// Entregas pendentes com filtro: fila de decisões ou Todas as entregas.
function renderizarEntregasGestao() {
  const secaoFila = el("secao-fila-entregas");
  const secaoTodas = el("secao-todas-entregas");
  if (!secaoFila || !secaoTodas) { renderizarFila(); return; }
  const podeDecidir = temPermissao("farm_aprovar_entregas");
  const podeCadastros = temPermissao("aprovacoes_membros");
  const podeLerTodas = podeDecidir || temPermissao("relatorios_ver");
  let filtro = estado.filtroEntregasGestao === "todas" ? "todas" : "pendentes";
  if (!podeDecidir && !podeCadastros) filtro = "todas"; // só leitura: direto em Todas
  if (!podeLerTodas) filtro = "pendentes";
  estado.filtroEntregasGestao = filtro;
  const soLeitura = !podeDecidir && !podeCadastros;
  el("filtro-entregas-gestao")?.classList.toggle("oculto", soLeitura);
  document.querySelectorAll("[data-filtro-entregas]").forEach(b => {
    const ativo = b.dataset.filtroEntregas === filtro;
    b.classList.toggle("ativa", ativo);
    b.setAttribute("aria-pressed", ativo ? "true" : "false");
  });
  const itensFila = montarItensFila().filter(i => i.tipo !== "entrega" || podeDecidir);
  const contPend = el("contagem-filtro-pendentes");
  if (contPend) contPend.textContent = String(itensFila.length);
  const contTodas = el("contagem-filtro-todas");
  if (contTodas) contTodas.textContent = String(estado.todasEntregas.length);
  const titulo = el("entregas-gestao-titulo");
  if (titulo) titulo.textContent = filtro === "todas" ? "Todas as entregas" : "Fila de decisões";
  secaoFila.classList.toggle("oculto", filtro !== "pendentes");
  secaoTodas.classList.toggle("oculto", filtro !== "todas");
  renderizarFila();
  renderizarTodasEntregas();
}

// Chave do próximo item da fila depois do item decidido (âncora de scroll).
function proximaChaveFila(chaveAtual) {
  const ordem = estado.filaOrdem || [];
  const idx = ordem.indexOf(chaveAtual);
  if (idx < 0) return null;
  return ordem[idx + 1] || ordem[idx - 1] || null;
}

// Mostra um painel e marca a aba correspondente no menu.
function mostrarPainel(id) {
  const painel = typeof id === "string" ? el(id) : null;
  // Id inexistente não quebra nada: ignora em silêncio.
  if (!painel || !painel.classList.contains("painel")) return;
  const admin = estado.perfil?.role === "admin";
  const item = NAVEGACAO.find(n => n.id === id);
  // Exceções declaradas: Início do seguidor e o formulário durante uma edição.
  const permitido = !item || PAINEIS_EXCECAO.has(id) || itemVisivel(item, admin)
    || (id === "painel-registrar" && Boolean(estado.editandoId));
  if (!permitido) return;
  if (id === "painel-aprovar-entregas") { estado.filaOrdem = null; estado.filaNovos = 0; renderizarEntregasGestao(); }
  lembrarAba(id);
  document.querySelectorAll(".painel").forEach(p => p.classList.add("oculto"));
  painel.classList.remove("oculto");
  const itens = el("abas-app").querySelectorAll(".menu-item");
  estado.abasAtuais.forEach((aba, i) => {
    if (itens[i]) itens[i].classList.toggle("ativa", aba.id === id);
  });
  sincronizarBarraInferior(id);
  const aba = estado.abasAtuais.find(a => a.id === id);
  definirSecaoAtual(aba
    ? aba.rotulo
    : id === "painel-registrar" ? "Editar entrega" : "");
}

// Bolinha no ☰ com o total de pendências do Comando
// (entregas aguardando aprovação + cadastros aguardando aprovação).
function atualizarBadge(admin) {
  const badge = el("menu-badge");
  const cla = calcularClaHoje();
  const entregasPendentes = temPermissao("farm_aprovar_entregas") ? cla.pendEntregas : 0;
  // Só conta cadastro que já confirmou o e-mail (antes disso, não aparece pra aprovação).
  const cadastrosPendentes = temPermissao("aprovacoes_membros") ? cla.pendCadastros : 0;
  const total = entregasPendentes + cadastrosPendentes;
  badge.textContent = total > 99 ? "99+" : String(total);
  badge.classList.toggle("oculto", total === 0);
  // Badge por tarefa: cada item da barra carrega a sua; "Mais" soma o resto
  // (cadastros pendentes + ID faltando) e some quando zera.
  const faltaId = estado.perfil?.role !== "admin" && estado.perfil?.tipo_acesso !== "seguidor"
    && estado.perfil?.approved && !(estado.perfil?.id_oxide || "").trim();
  const porBadge = {
    entregas: entregasPendentes,
    cadastros: cadastrosPendentes,
    id: faltaId ? 1 : 0,
    mais: cadastrosPendentes + (faltaId ? 1 : 0)
  };
  document.querySelectorAll("[data-badge-barra]").forEach(b => {
    const n = porBadge[b.dataset.badgeBarra] || 0;
    b.textContent = b.dataset.badgeBarra === "mais" && faltaId && !cadastrosPendentes ? "!" : n > 99 ? "99+" : String(n);
    b.classList.toggle("oculto", n === 0);
  });
  el("btn-menu").setAttribute("aria-label", total ? `Abrir menu (${total} ${total === 1 ? "pendência" : "pendências"})` : "Abrir menu");
  // Bolinha em cada aba do menu, pra saber onde está a novidade.
  // Deriva do registro: badge da aba -> contagem da tarefa.
  const porAba = {};
  for (const item of NAVEGACAO) {
    if (item.badge) porAba[item.id] = porBadge[item.badge] || 0;
  }
  document.querySelectorAll(".menu-item-badge").forEach(b => {
    const n = porAba[b.dataset.aba] || 0;
    b.textContent = b.dataset.aba === "painel-registro" && n ? "!" : n > 99 ? "99+" : String(n);
    b.classList.toggle("oculto", n === 0);
  });
  // Rótulos com contagem (Entregas pendentes (n), Membros e códigos (n))
  // atualizam no lugar — sem remontar o menu nem trocar o painel ativo (Q4).
  document.querySelectorAll("[data-aba-rotulo]").forEach(s => {
    const item = NAVEGACAO.find(n => n.id === s.dataset.abaRotulo);
    if (item) s.textContent = rotuloNav(item, admin);
  });
  estado.abasAtuais.forEach(a => {
    const item = NAVEGACAO.find(n => n.id === a.id);
    if (item) a.rotulo = rotuloNav(item, admin);
  });
  const painelAtivo = document.querySelector(".painel:not(.oculto)")?.id || "";
  const abaAtivaObj = estado.abasAtuais.find(a => a.id === painelAtivo);
  if (abaAtivaObj && !estado.editandoId) definirSecaoAtual(abaAtivaObj.rotulo);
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
  // Ficha pública (mascarada) não é "incompleta": campo oculto não é campo faltando.
  if (r.completa === false) return false;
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
  const cla = calcularClaHoje();
  const entregas = cla.pendEntregas;
  if (entregas) itens.push({ texto: `⏳ ${entregas} ${entregas === 1 ? "entrega" : "entregas"} aguardando aprovação`, painel: "painel-aprovar-entregas", permissao: "farm_aprovar_entregas" });
  const cadastros = cla.pendCadastrosMembros;
  if (cadastros) itens.push({ texto: `👥 ${cadastros} ${cadastros === 1 ? "cadastro" : "cadastros"} aguardando aprovação`, painel: "painel-aprovacoes", permissao: "aprovacoes_membros" });
  if (!estado.metas) itens.push({ texto: "🎯 Meta diária não definida", painel: "painel-metas", permissao: "farm_metas" });
  const semId = estado.registros.filter(fichaIncompleta).length;
  if (semId) itens.push({ texto: `🪪 ${semId} ${semId === 1 ? "ficha incompleta" : "fichas incompletas"} (falta ID, idade ou nível)`, painel: "painel-gerenciar-fichas", permissao: "membros_gerenciar" });
  const testes = estado.registros.filter(testeVencendo).length;
  if (testes) itens.push({ texto: `🟨 ${testes} ${testes === 1 ? "teste vencendo ou vencido" : "testes vencendo ou vencidos"}`, painel: "painel-gerenciar-fichas", permissao: "membros_gerenciar" });
  const oficiais = estado.lideres.filter(oficialSemConta).length;
  if (oficiais) itens.push({ texto: `👑 ${oficiais} ${oficiais === 1 ? "oficial" : "oficiais"} sem conta de membro`, painel: "painel-lideres", permissao: "farm_oficiais" });
  const seteDias = Date.now() - 7 * 86400000;
  const idsAlterados = estado.todosPerfis.filter(p => p.id_alterado_em && new Date(p.id_alterado_em).getTime() > seteDias).length;
  if (idsAlterados) itens.push({ texto: `🔁 ${idsAlterados} ${idsAlterados === 1 ? "ID no Oxide alterado" : "IDs no Oxide alterados"} esta semana`, painel: "painel-gerenciar-fichas", permissao: "membros_gerenciar" });
  return itens;
}
function renderizarPendenciasComando() {
  const caixa = el("pendencias-comando");
  if (!caixa) return;
  const gestao = estado.perfil?.role === "admin" || temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "membros_patentes", "farm_metas", "farm_oficiais"]);
  if (!gestao) { caixa.innerHTML = ""; return; }
  const itens = pendenciasComando().filter(i => !i.permissao || temPermissao(i.permissao));
  if (!itens.length) { caixa.innerHTML = `<p class="dica">✅ Nada pendente pra gestão agora.</p>`; return; }
  const linha = (i) => `<button type="button" class="pendencia-item" data-ir-painel="${i.painel}">${escapar(i.texto)} <span>›</span></button>`;
  caixa.innerHTML = `<h3 class="subtitulo-secao">Pendências da gestão</h3>
    ${itens.slice(0, 3).map(linha).join("")}
    ${itens.length > 3 ? `<div class="pendencias-extras oculto">${itens.slice(3).map(linha).join("")}</div><button type="button" class="btn btn-mini btn-secundario" data-ver-pendencias="1">Ver todas (${itens.length})</button>` : ""}`;
}

// ---------- Liderança (sugestões pra quem comanda) ----------
// Regra do dono: a meta NUNCA muda sozinha. Esta aba só sugere —
// quem define a meta é a liderança, revisando e salvando em Metas.

function ehLideranca() {
  // temPermissao já devolve true pro admin.
  return temAlgumaPermissao(["farm_aprovar_entregas", "membros_gerenciar"]);
}

function agoraCla() {
  const p = partesCla();
  const utc = Date.UTC(p.ano, p.mes - 1, p.dia);
  const partes = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Fortaleza", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const v = {};
  for (const x of partes) v[x.type] = Number(x.value);
  return { diaSemana: new Date(utc).getUTCDay(), hora: v.hour || 0, minuto: v.minute || 0 };
}

async function carregarLideranca(semana) {
  estado.ritmoLideranca = null;
  estado.metaSugerida = null;
  estado.liderancaFonte = "";
  if (!ehLideranca()) return;
  estado.ritmoLideranca = calcularRitmoDiario(semana);
  estado.liderancaFonte = "local";
  try {
    estado.metaSugerida = await metaSugeridaDiaria(semana);
  } catch (erro) {
    console.warn("meta sugerida diária falhou:", erro);
  }
}

// Ritmo do DIA: falta de hoje, risco pelo relógio e dias fechados na semana.
function calcularRitmoDiario(semana) {
  const metas = estado.metas || { gasolina: 0, sulfur: 0, madeira: 0 };
  const semMeta = RECURSOS.every(r => (metas[r.chave] || 0) === 0);
  const eventoHoje = Boolean(diaSemFarmHoje());
  const ag = agoraCla();
  const hora = ag.hora + ag.minuto / 60;
  const dias = diasDaSemana(semana);
  const diasFarmTotal = dias.filter(d => d.farm).length;
  const diasDecorridos = dias.filter(d => d.farm && d.decorrido).length;
  const diasRestantes = dias.filter(d => d.farm && !d.decorrido).length;

  const linhasBase = (estado.ranking || []).length
    ? estado.ranking
    : (estado.todosPerfis || [])
      .filter(p => p.approved && p.role !== "admin" && (p.tipo_acesso || "membro") === "membro")
      .map(p => {
        const resumo = resumoDiasMembro((estado.todasEntregas || []).filter(e => e.user_id === p.id), estado.metas, semana);
        return {
          user_id: p.id, display_name: p.display_name, codigo: p.codigo, numero_membro: p.numero_membro,
          gasolina: resumo.hoje.gasolina, sulfur: resumo.hoje.sulfur, madeira: resumo.hoje.madeira,
          pend_gasolina: resumo.pendenteHoje.gasolina, pend_sulfur: resumo.pendenteHoje.sulfur, pend_madeira: resumo.pendenteHoje.madeira,
          dias_fechados: resumo.diasFechados, dias_ativos: 0
        };
      });

  return linhasBase.map(l => {
    const recursos = {};
    for (const r of RECURSOS) {
      const meta = metas[r.chave] || 0;
      const aprovado = Number(l[r.chave]) || 0;
      const pendente = Number(l[`pend_${r.chave}`]) || 0;
      const falta = meta > 0 ? Math.max(meta - aprovado, 0) : null;
      const faltaCp = meta > 0 ? Math.max(meta - aprovado - pendente, 0) : null;
      const pct = meta > 0 ? Math.min(100, Math.round((aprovado / meta) * 100)) : null;
      let risco;
      if (meta === 0) risco = "sem_meta";
      else if (aprovado >= meta) risco = "verde";
      else if (faltaCp === 0) risco = "aguardando_comando";
      else if (eventoHoje) risco = "observando";
      else if (hora < 12) risco = "observando";
      else if (hora < 19) risco = "amarelo";
      else if (hora < 21) risco = pct >= 75 ? "amarelo" : "vermelho";
      else risco = pct >= 90 ? "amarelo" : "vermelho";
      recursos[r.chave] = {
        meta, aprovado, pendente, falta, falta_com_pendente: faltaCp,
        pct_hoje: pct, risco
      };
    }
    const riscos = RECURSOS.map(r => recursos[r.chave].risco);
    const riscoGeral = riscos.includes("vermelho") ? "vermelho"
      : riscos.includes("amarelo") ? "amarelo"
      : riscos.includes("observando") ? "observando"
      : riscos.includes("aguardando_comando") ? "aguardando_comando"
      : riscos.includes("verde") ? "verde" : "sem_meta";
    const fechouHoje = !semMeta && RECURSOS.every(r => (metas[r.chave] || 0) === 0 || recursos[r.chave].aprovado >= metas[r.chave]);
    const entregouHoje = RECURSOS.some(r => recursos[r.chave].aprovado + recursos[r.chave].pendente > 0);
    const pendentes = (estado.todasEntregas || []).filter(e => e.user_id === l.user_id && statusEntrega(e) === "pendente");
    const maisAntiga = pendentes.length ? Math.min(...pendentes.map(e => new Date(e.created_at).getTime())) : null;
    let acao, motivo;
    if (semMeta) { acao = "sem_meta"; motivo = "Meta diária ainda não definida."; }
    else if (fechouHoje) { acao = "meta_completa"; motivo = "Fechou a meta de hoje. Reconhecer no grupo."; }
    else if (riscos.includes("aguardando_comando") && !riscos.includes("amarelo") && !riscos.includes("vermelho")) { acao = "aprovar_pendente"; motivo = "Já entregou o que falta hoje — aprovar a pendente, não cobrar o membro."; }
    else if (eventoHoje) { acao = "nenhuma"; motivo = "Dia de evento: farm não obrigatório, não cobrar."; }
    else if ((riscoGeral === "vermelho" || riscoGeral === "amarelo") && hora >= 19) {
      acao = "cobrar_membro";
      motivo = riscoGeral === "vermelho"
        ? "O dia está acabando e a meta de hoje está longe — o que não entregar hoje, perdeu."
        : "Perto de fechar: um empurrão leve resolve hoje.";
    }
    else if (riscoGeral === "observando") { acao = "observando"; motivo = "Ainda é cedo — deixa o dia correr."; }
    else { acao = "nenhuma"; motivo = "Em ritmo. Nada a fazer."; }
    return {
      user_id: l.user_id, display_name: l.display_name, codigo: l.codigo, numero_membro: l.numero_membro,
      semana_inicio: semana.inicioData, dias_farm_total: diasFarmTotal, dias_decorridos: diasDecorridos,
      dias_restantes: diasRestantes, evento_hoje: eventoHoje, recursos,
      dias_fechados: l.dias_fechados || 0,
      dias_ativos: l.dias_ativos || 0,
      constancia: diasDecorridos > 0 ? Math.round(((l.dias_fechados || 0) / diasDecorridos) * 100) / 100 : null,
      pendente_mais_antigo_horas: maisAntiga ? Math.round(((Date.now() - maisAntiga) / 3600000) * 10) / 10 : null,
      entregou_hoje: entregouHoje, fechou_hoje: fechouHoje, risco_geral: riscoGeral, acao_sugerida: acao, motivo_acao: motivo
    };
  }).sort((a, b) => (a.numero_membro ?? 999) - (b.numero_membro ?? 999));
}

// ---------- clã hoje: cálculo único (Mini-E5) ----------
// Uma fonte só pros números do dia: bento do admin, badges, pendências,
// Resumo e Liderança leem daqui — mesmo número em todo lugar.
// As fórmulas são as mesmas que cada tela calculava antes (teste dourado:
// fecharam/travando/falta por membro saem idênticos).
function calcularClaHoje() {
  const metas = estado.metas;
  const eventoHoje = Boolean(diaSemFarmHoje());
  const linhas = (estado.ranking || [])
    .filter(r => !(estado.perfil?.role === "admin" && r.user_id === estado.usuario?.id))
    .map(r => {
      const total = {
        gasolina: Number(r.gasolina) || 0,
        sulfur: Number(r.sulfur) || 0,
        madeira: Number(r.madeira) || 0
      };
      const totalSemana = {
        gasolina: Number(r.semana_gasolina) || 0,
        sulfur: Number(r.semana_sulfur) || 0,
        madeira: Number(r.semana_madeira) || 0
      };
      let prog = progressoDe(total, metas);
      if (eventoHoje && metas) prog = { ...prog, rotuloStatus: "Evento hoje" };
      return { ...r, total, totalSemana, prog };
    });
  const ativos = linhas.length;
  const fecharamHoje = linhas.filter(l => l.prog.status === "completo").length;
  const pctFecharam = ativos ? Math.round((fecharamHoje / ativos) * 100) : 0;
  const media = metas && ativos ? Math.round(linhas.reduce((s, l) => s + l.prog.pct, 0) / ativos) : 0;
  // Travando = quem ainda não fechou e está em risco pelo ritmo do dia.
  const ritmo = estado.ritmoLideranca || [];
  const travando = ritmo.length
    ? ritmo.filter(l => !l.fechou_hoje && ["vermelho", "amarelo"].includes(l.risco_geral)).length
    : linhas.filter(l => metas && l.prog.status !== "completo").length;
  const pendEntregas = pendentesEntregasTotal();
  const pendCadastros = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado).length;
  const pendCadastrosMembros = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado && p.tipo_acesso !== "seguidor").length;
  const pendentesTodas = [...estado.todasEntregas, ...(estado.pendentesAntigas || [])].filter(e => statusEntrega(e) === "pendente");
  const maisAntigaH = pendentesTodas.length
    ? Math.max(0, Math.floor((Date.now() - Math.min(...pendentesTodas.map(e => new Date(e.created_at).getTime()))) / 3600000))
    : null;
  // Membros que farmam (base do Resumo): mesmos resumos por membro de antes.
  const aprovados = estado.todosPerfis.filter(p => p.approved && p.tipo_acesso !== "seguidor");
  const entregasPorMembro = new Map();
  for (const p of aprovados) entregasPorMembro.set(p.id, []);
  for (const e of estado.todasEntregas) {
    if (entregasPorMembro.has(e.user_id)) entregasPorMembro.get(e.user_id).push(e);
  }
  const membrosFarm = aprovados.filter(p => p.role !== "admin" && p.tipo_acesso !== "seguidor");
  const membros = membrosFarm.map(p => {
    const resumo = resumoDiasMembro(entregasPorMembro.get(p.id) || [], metas, semanaAtual());
    const prog = progressoDe(resumo.hoje, metas);
    return { perfil: p, total: resumo.hoje, totalSemana: resumo.totalSemana, prog, diasFechados: resumo.diasFechados, diasFarmDecorridos: resumo.diasFarmDecorridos };
  });
  const totalCla = somarEntregas(estado.todasEntregas);
  const completos = membros.filter(l => l.prog.status === "completo").length;
  const totalDiasFechados = membros.reduce((s, l) => s + l.diasFechados, 0);
  return {
    linhas, membros, membrosFarm, aprovados, ativos, fecharamHoje, pctFecharam,
    media, travando, pendEntregas, pendCadastros, pendCadastrosMembros,
    pendentesTodas, maisAntigaH, totalCla, completos, totalDiasFechados, eventoHoje
  };
}

// Sugestão de meta DIÁRIA: mediana diária das últimas 4 semanas +
// taxa de dias fechados da semana passada. Só sugere; quem define é a liderança.
async function metaSugeridaDiaria(semana) {
  const mapa = {};
  const metas = estado.metas || { gasolina: 0, sulfur: 0, madeira: 0 };
  const marcados = new Set((estado.diasSemFarm || []).map(d => d.data));
  let entregasHist = [];
  let metasSemanas = [];
  try {
    const [r1, r2] = await Promise.all([
      sb.from("deliveries").select("*").eq("status", "aprovada")
        .gte("created_at", instanteCla(domingoCivil(partesCla()), -28)).lt("created_at", semana.inicioISO),
      sb.from("weekly_goals").select("*").lt("week_start", semana.inicioData).order("week_start", { ascending: false }).limit(4)
    ]);
    entregasHist = r1.data || [];
    metasSemanas = r2.data || [];
  } catch (erro) { console.warn("meta sugerida diária sem histórico:", erro); }

  const membros = (estado.todosPerfis || []).filter(p =>
    p.approved && p.role !== "admin" && (p.tipo_acesso || "membro") === "membro");
  const membrosIds = new Set(membros.map(p => p.id));
  const entradaPorMembro = new Map(membros.map(p => [p.id, dataISO(new Date(p.created_at))]));

  // Totais por membro-dia nas 4 semanas anteriores.
  const porDia = new Map();
  for (const e of entregasHist) {
    if (!membrosIds.has(e.user_id)) continue;
    const dia = dataISO(new Date(e.created_at));
    const chave = `${e.user_id}|${dia}`;
    if (!porDia.has(chave)) porDia.set(chave, { gasolina: 0, sulfur: 0, madeira: 0 });
    const t = porDia.get(chave);
    t.gasolina += e.gasolina || 0; t.sulfur += e.sulfur || 0; t.madeira += e.madeira || 0;
  }

  // Dias de farm das 4 semanas anteriores (sem dias de evento).
  const domAtual = domingoCivil(partesCla());
  const diasHist = [];
  for (let i = 28; i >= 1; i--) {
    const d = new Date(Date.UTC(domAtual.ano, domAtual.mes - 1, domAtual.dia - i));
    const iso = civilISO(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
    if (!marcados.has(iso)) diasHist.push(iso);
  }
  const semanaPassada = metasSemanas[0] || null;
  const diasSemanaPassada = semanaPassada
    ? diasHist.filter(iso => iso >= semanaPassada.week_start && iso < semana.inicioData)
    : [];

  for (const r of RECURSOS) {
    const metaAtual = metas[r.chave] || 0;
    const valores = [];
    for (const p of membros) {
      const entrada = entradaPorMembro.get(p.id);
      for (const dia of diasHist) {
        if (entrada && dia < entrada) continue;
        valores.push(porDia.get(`${p.id}|${dia}`)?.[r.chave] || 0);
      }
    }
    valores.sort((a, b) => a - b);
    const mediana = valores.length
      ? (valores.length % 2 ? valores[(valores.length - 1) / 2] : (valores[valores.length / 2 - 1] + valores[valores.length / 2]) / 2)
      : null;
    let taxa = null;
    const metaPassada = semanaPassada?.[r.chave] || 0;
    if (semanaPassada && metaPassada > 0 && diasSemanaPassada.length) {
      let total = 0, bateram = 0;
      for (const p of membros) {
        const entrada = entradaPorMembro.get(p.id);
        for (const dia of diasSemanaPassada) {
          if (entrada && dia < entrada) continue;
          total++;
          if ((porDia.get(`${p.id}|${dia}`)?.[r.chave] || 0) >= metaPassada) bateram++;
        }
      }
      if (total) taxa = bateram / total;
    }
    let sugerida, motivo;
    if (metaAtual === 0) { sugerida = Math.round(mediana || 0); motivo = "Sem meta atual: sugerida = mediana diária das últimas 4 semanas."; }
    else if (taxa !== null && taxa >= 0.8 && (mediana || 0) > metaAtual * 1.2) { sugerida = Math.round(metaAtual * 1.1); motivo = "Quase todos os dias fecharam com folga: sobe 10%."; }
    else if (taxa !== null && taxa < 0.34) { sugerida = Math.round(metaAtual * 0.9); motivo = "Menos de 1/3 dos dias fecharam: desce 10% pra não desanimar."; }
    else { sugerida = metaAtual; motivo = "Meta diária calibrada: mantém."; }
    mapa[r.chave] = { recurso: r.chave, meta_atual: metaAtual, mediana_4sem: mediana, taxa_bateram: taxa, meta_sugerida: sugerida, motivo };
  }
  return mapa;
}

const ROTULOS_RISCO = {
  verde: ["🟢", "No ritmo", "status-completo"],
  amarelo: ["🟡", "Atenção", "status-pendente"],
  vermelho: ["🔴", "Risco", "status-rejeitada"],
  aguardando_comando: ["⏳", "Aguardando Comando", "status-pendente"],
  observando: ["👀", "Observando", "status-sem-meta"],
  sem_meta: ["—", "Sem meta", "status-sem-meta"]
};
function seloRisco(risco) {
  const [emoji, rotulo, classe] = ROTULOS_RISCO[risco] || ROTULOS_RISCO.sem_meta;
  return `<span class="status ${classe}">${emoji} ${rotulo}</span>`;
}
function piorRecurso(linha) {
  const ordem = { vermelho: 5, amarelo: 4, aguardando_comando: 3, observando: 2, verde: 1, sem_meta: 0 };
  return RECURSOS
    .filter(r => (linha.recursos?.[r.chave]?.meta || 0) > 0)
    .sort((a, b) => (ordem[linha.recursos[b.chave].risco] || 0) - (ordem[linha.recursos[a.chave].risco] || 0)
      || (linha.recursos[b.chave].falta || 0) - (linha.recursos[a.chave].falta || 0))[0] || null;
}

// Janelas de cobrança do DIA (Fortaleza): 19h leve, 20h firme, 22h última chance.
function janelaCobranca() {
  const a = agoraCla();
  const h = a.hora + a.minuto / 60;
  if (diaSemFarmHoje()) return { ativa: false, evento: true, proxima: "amanhã 19h" };
  if (h >= 22) return { ativa: true, tipo: "ultima", rotulo: "22h · última" };
  if (h >= 20) return { ativa: true, tipo: "firme", rotulo: "20h · firme" };
  if (h >= 19) return { ativa: true, tipo: "leve", rotulo: "19h · leve" };
  return { ativa: false, proxima: "hoje 19h" };
}

function textoCobrancaLideranca(linha, tipo) {
  const r = piorRecurso(linha);
  const d = r ? linha.recursos[r.chave] : null;
  const nome = linha.display_name;
  const falta = d?.falta ?? 0;
  const meta = d?.meta ?? 0;
  const recurso = r ? `${r.emoji} ${r.rotulo}` : "";
  const dias = `${linha.dias_fechados || 0} de ${linha.dias_decorridos || 0} dias fechados na semana`;
  if (tipo === "leve") {
    return `💀 Farm de hoje — meta diária ${meta} de ${recurso}
${nome}, faltam ${falta} pra você fechar hoje. A meta zera à meia-noite: o que não entregar hoje, perdeu.
${dias}.
Registra as entregas no site: https://deadfarm.vercel.app`;
  }
  if (tipo === "firme") {
    return `⚠️ ${nome}, faltam ${falta} de ${meta} de ${recurso} pra fechar a meta de hoje.
Não deixa pra amanhã: amanhã a meta zera e começa outra. ${dias}.
Registra no site: https://deadfarm.vercel.app`;
  }
  if (tipo === "ultima") {
    return `⏰ ${nome}, faltam ${falta} de ${recurso} e o dia está acabando. Entrega agora ou hoje fecha devendo.
Registra no site: https://deadfarm.vercel.app`;
  }
  return `💀 FECHAMENTO DA SEMANA — DEAD FARM
Meta diária: ${meta} de ${recurso} · Semana fecha HOJE (sábado).
${nome}, faltam ${falta} hoje. Você fechou ${dias}. Última chance: entrega, registra no site e avisa o Comando.
Semana que vem começa domingo, do zero.
https://deadfarm.vercel.app`;
}

function textoFechamentoSabado() {
  const linhas = estado.ritmoLideranca || [];
  const metas = estado.metas || {};
  const partes = [`💀 FECHAMENTO DA SEMANA — DEAD FARM`];
  const metasTxt = RECURSOS.filter(r => (metas[r.chave] || 0) > 0).map(r => `${r.emoji} ${metas[r.chave]}`).join(" · ");
  if (metasTxt) partes.push(`Meta diária: ${metasTxt} por dia · Semana fecha HOJE (sábado).`);
  const perfeitos = linhas.filter(l => l.dias_farm_total > 0 && l.dias_fechados >= l.dias_farm_total);
  const fecharamHoje = linhas.filter(l => l.fechou_hoje);
  const devendo = linhas.filter(l => !l.fechou_hoje && ["vermelho", "amarelo"].includes(l.risco_geral));
  if (perfeitos.length) partes.push(`🏆 Fecharam todos os dias: ${perfeitos.map(l => l.display_name).join(", ")}`);
  if (fecharamHoje.length) partes.push(`✅ Fecharam hoje: ${fecharamHoje.map(l => l.display_name).join(", ")}`);
  for (const l of linhas) {
    partes.push(`📅 ${l.display_name}: ${l.dias_fechados} de ${l.dias_farm_total} dias fechados`);
  }
  for (const l of devendo) {
    const r = piorRecurso(l);
    if (r) partes.push(`${l.display_name}, faltam ${l.recursos[r.chave].falta} de ${r.emoji} ${r.rotulo} hoje. Última chance: entrega, registra no site e avisa o Comando.`);
  }
  const aguardando = linhas.filter(l => l.risco_geral === "aguardando_comando");
  if (aguardando.length) partes.push(`⏳ Já entregaram e aguardam aprovação: ${aguardando.map(l => l.display_name).join(", ")}`);
  partes.push("Semana que vem começa domingo, do zero.", "https://deadfarm.vercel.app");
  return partes.join("\n");
}

function renderizarLideranca() {
  const caixaRitmo = el("lideranca-ritmo");
  if (!caixaRitmo) return;
  if (!ehLideranca()) {
    el("lideranca-ritmo").innerHTML = "";
    el("lideranca-empurrao").innerHTML = "";
    el("lideranca-meta").innerHTML = "";
    el("lideranca-sugestoes").innerHTML = "";
    return;
  }
  const linhas = estado.ritmoLideranca || [];
  const janela = janelaCobranca();

  // 1) Lista única por risco: um bloco por membro, ação no rodapé.
  const ordemRisco = { vermelho: 0, amarelo: 1, aguardando_comando: 2, observando: 3, verde: 4, sem_meta: 5 };
  const linhasRisco = [...linhas].sort((a, b) =>
    (ordemRisco[a.risco_geral] ?? 9) - (ordemRisco[b.risco_geral] ?? 9) ||
    (a.numero_membro ?? 999) - (b.numero_membro ?? 999));
  const cla = calcularClaHoje();
  const acaoDoBloco = (l) => {
    if (l.acao_sugerida === "aprovar_pendente" || l.risco_geral === "aguardando_comando") {
      return `<div class="acoes lideranca-acao"><button type="button" class="btn btn-mini btn-aprovar" data-ir-painel="painel-aprovar-entregas">Aprovar na fila</button></div>`;
    }
    if (l.acao_sugerida === "meta_completa") {
      return `<div class="acoes lideranca-acao"><button type="button" class="btn btn-mini btn-secundario" data-copiar-reconhecimento="${l.user_id}">Copiar reconhecimento</button></div>`;
    }
    if (!["amarelo", "vermelho"].includes(l.risco_geral)) return "";
    if (janela.evento) return `<p class="dica lideranca-acao">🎉 Hoje é dia de evento — farm não obrigatório. Sem cobrança.</p>`;
    if (!janela.ativa) return `<p class="dica lideranca-acao">Fora da janela de cobrança — próximo momento: <strong>${janela.proxima}</strong>.</p>`;
    if (janela.tipo === "ultima" && l.risco_geral !== "vermelho") return `<p class="dica lideranca-acao">Janela de última chance (22h) é só pra risco 🔴.</p>`;
    return `<div class="acoes lideranca-acao"><button type="button" class="btn btn-mini btn-primario" data-copiar-cobranca-lideranca="${l.user_id}">Copiar cobrança (${janela.rotulo})</button></div>`;
  };
  if (!estado.metas) {
    caixaRitmo.innerHTML = `<p class="vazio">Meta diária ainda não definida — sem meta, não tem ritmo pra medir.</p>
      ${temPermissao("farm_metas") ? `<div class="acoes"><button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-metas">Definir meta do dia</button></div>` : ""}`;
  } else if (!linhas.length) {
    caixaRitmo.innerHTML = `<p class="vazio">Nenhum membro ativo pra medir ainda.</p>`;
  } else {
    caixaRitmo.innerHTML = `
      <p class="dica">Hoje · fecharam <strong>${cla.fecharamHoje}/${cla.ativos}</strong> · <strong>${cla.travando}</strong> travando · ${linhas[0].dias_decorridos} de ${linhas[0].dias_farm_total} dias de farm decorridos na semana${linhas[0].evento_hoje ? " · hoje é dia de evento 🎉" : ""}</p>
      ${linhasRisco.map(l => `
        <div class="lideranca-membro">
          <div class="lideranca-membro-topo">
            <span class="quem">${escapar(l.display_name)}${l.codigo ? ` <span class="codigo-badge">${escapar(String(l.codigo).replace(/^DEAD-/, "D-"))}</span>` : l.numero_membro ? ` <span class="codigo-badge">D-${String(l.numero_membro).padStart(3, "0")}</span>` : ""}</span>
            ${seloRisco(l.risco_geral)}
          </div>
          ${RECURSOS.filter(r => (l.recursos?.[r.chave]?.meta || 0) > 0).map(r => {
            const d = l.recursos[r.chave];
            return `<p class="lideranca-recurso">${r.svg} ${r.rotulo}: <strong>${d.aprovado}/${d.meta}</strong> hoje${d.pendente ? ` · ⏳ ${d.pendente} pendente` : ""}${d.falta ? ` · falta <strong>${d.falta}</strong>` : " · ✅ fechou"} ${seloRisco(d.risco)}</p>`;
          }).join("")}
          <p class="quando">📅 ${l.dias_fechados} de ${l.dias_decorridos} dias fechados${l.entregou_hoje ? " · entregou hoje ✓" : ""}${l.pendente_mais_antigo_horas ? ` · pendente há ${l.pendente_mais_antigo_horas}h` : ""}${l.motivo_acao ? `<br>${escapar(l.motivo_acao)}` : ""}</p>
          ${acaoDoBloco(l)}
        </div>`).join("")}`;
  }

  // 2) Barra de cópias do dia (prévia antes de copiar, como na v56)
  const caixaEmpurrao = el("lideranca-empurrao");
  const ehSabado = agoraCla().diaSemana === 6;
  const ehDomingo = agoraCla().diaSemana === 0;
  caixaEmpurrao.innerHTML = `
    <p class="dica">${janela.evento ? "🎉 Hoje é dia de evento — sem cobrança." : janela.ativa ? `Janela de cobrança aberta: <strong>${janela.rotulo}</strong>.` : `Próxima janela de cobrança: <strong>${janela.proxima}</strong>.`} Todo texto mostra prévia antes de copiar.</p>
    <div class="acoes barra-copias">
      ${ehSabado ? `<button type="button" class="btn btn-mini btn-primario" data-copiar-fechamento="1">Copiar fechamento de sábado</button>` : ""}
      ${ehDomingo ? `<button type="button" class="btn btn-mini btn-primario" data-copiar-abertura="1">Copiar abertura de domingo</button>` : ""}
      <button type="button" class="btn btn-mini btn-secundario" data-copiar-resumo-dia="1">Copiar resumo pro Discord</button>
      <button type="button" class="btn btn-mini btn-secundario" data-copiar-cobranca-dia="1">Copiar cobrança pro WhatsApp</button>
    </div>`;

  // 3) Meta sugerida — próxima semana (sugestão; quem define é a liderança)
  const caixaMeta = el("lideranca-meta");
  const sug = estado.metaSugerida;
  if (!sug) {
    caixaMeta.innerHTML = `<p class="vazio">Não consegui calcular a sugestão agora. Confere a internet e recarrega.</p>
      <p class="dica"><strong>Sugestão automática. Quem define a meta é a liderança.</strong></p>`;
  } else {
    const proxDomingo = new Date(Date.UTC(partesCla().ano, partesCla().mes - 1, partesCla().dia + (7 - agoraCla().diaSemana)));
    const proxTxt = `${String(proxDomingo.getUTCDate()).padStart(2, "0")}/${String(proxDomingo.getUTCMonth() + 1).padStart(2, "0")}`;
    caixaMeta.innerHTML = `
      ${RECURSOS.map(r => {
        const s = sug[r.chave];
        if (!s) return "";
        const evidencia = [
          s.mediana_4sem !== null && s.mediana_4sem !== undefined ? `mediana de ${Math.round(s.mediana_4sem)}/dia nas últimas 4 semanas` : null,
          s.taxa_bateram !== null && s.taxa_bateram !== undefined ? `${Math.round(s.taxa_bateram * 100)}% dos dias fecharam na semana passada` : null
        ].filter(Boolean).join(" · ");
        return `<p class="lideranca-recurso">${r.svg} ${r.rotulo}: atual <strong>${s.meta_atual}/dia</strong> → sugerida <strong>${s.meta_sugerida}/dia</strong><br><span class="quando">${escapar(s.motivo || "")}${evidencia ? `<br>Base: ${evidencia}.` : ""}</span></p>`;
      }).join("")}
      <p class="dica"><strong>Sugestão automática. Quem define a meta é a liderança.</strong> O botão só pré-preenche o formulário da Meta do dia — nada é salvo sem você conferir e salvar.</p>
      <div class="acoes"><button type="button" class="btn btn-mini btn-primario" data-usar-meta-sugerida="1">Usar como base na Meta do dia (semana de ${proxTxt})</button></div>`;
  }

  // 4) Outras sugestões
  const caixaSug = el("lideranca-sugestoes");
  const cartoes = [];
  if (!estado.metas) {
    cartoes.push(`<div class="lideranca-membro"><p class="dica">🎯 <strong>Meta diária não definida.</strong> Define na Meta do dia pra o ritmo aparecer.</p>
      ${temPermissao("farm_metas") ? `<div class="acoes"><button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-metas">Definir meta do dia</button></div>` : ""}</div>`);
  }
  const fichasPendentes = (estado.registros || []).filter(r =>
    ["ativo", "aprovado", "em_teste"].includes(r.status)
    && (fichaIncompleta(r) || (r.nome || "").trim() === "A identificar" || !(r.id_oxide || "").trim()));
  if (fichasPendentes.length) {
    cartoes.push(`<div class="lideranca-membro"><p class="dica">🪪 <strong>${fichasPendentes.length} ${fichasPendentes.length === 1 ? "ficha" : "fichas"} pra completar</strong> (sem ID, nome ou nível): ${fichasPendentes.slice(0, 6).map(r => escapar(r.codigo || `D-${String(r.numero).padStart(3, "0")}`)).join(", ")}${fichasPendentes.length > 6 ? "…" : ""}</p>
      <div class="acoes"><button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-gerenciar-fichas">Completar fichas</button></div></div>`);
  }
  const oficiaisSemLogin = (estado.lideres || []).filter(oficialSemConta);
  for (const lider of oficiaisSemLogin) {
    cartoes.push(`<div class="lideranca-membro"><p class="dica">👑 <strong>${escapar(lider.nome)}</strong> é oficial mas ainda não tem conta de membro no site.</p>
      <div class="acoes"><button type="button" class="btn btn-mini btn-secundario" data-copiar-convite="${lider.id}">Copiar convite</button></div></div>`);
  }
  const membrosSemId = (estado.todosPerfis || []).filter(p =>
    p.approved && p.role !== "admin" && (p.tipo_acesso || "membro") === "membro" && !(p.id_oxide || "").trim());
  for (const p of membrosSemId) {
    cartoes.push(`<div class="lideranca-membro"><p class="dica">🪪 <strong>${escapar(p.display_name)}</strong> ainda não salvou o ID no Oxide — sem ele a carteirinha não aparece.</p>
      <div class="acoes"><button type="button" class="btn btn-mini btn-secundario" data-copiar-lembrete-id="${p.id}">Copiar lembrete do ID</button></div></div>`);
  }
  const antigas = estado.pendentesAntigas || [];
  if (antigas.length) {
    cartoes.push(`<div class="lideranca-membro"><p class="dica">⏳ <strong>${antigas.length} ${antigas.length === 1 ? "entrega pendente" : "entregas pendentes"} de semanas anteriores</strong> aguardando decisão.</p>
      <div class="acoes"><button type="button" class="btn btn-mini btn-aprovar" data-ir-painel="painel-aprovar-entregas">Decidir agora</button></div></div>`);
  }
  if (agoraCla().diaSemana === 6 && estado.metas) {
    cartoes.push(`<div class="lideranca-membro"><p class="dica">💀 <strong>Hoje é sábado — fechamento da semana.</strong> Gera o texto com os números reais e cola no grupo.</p>
      <div class="acoes"><button type="button" class="btn btn-mini btn-primario" data-copiar-fechamento="1">Copiar fechamento</button></div></div>`);
  }
  caixaSug.innerHTML = cartoes.length ? cartoes.join("") : `<p class="vazio">Nada pendente. O clã tá em dia. 💀</p>`;

  renderizarChecklist();
}

// Texto de abertura de domingo (semana nova, meta diária).
function textoAberturaDomingo() {
  const metas = estado.metas || {};
  const metasTxt = RECURSOS.filter(r => (metas[r.chave] || 0) > 0).map(r => `${r.emoji} ${metas[r.chave]}`).join(" · ");
  const semana = semanaAtual();
  return `💀 SEMANA NOVA — DEAD FARM
Semana de ${semana.texto} (domingo a sábado).
Meta diária: ${metasTxt || "a definir"} por dia — zera à meia-noite: o que não entregar no dia, perdeu.
Registra cada entrega no site e escolhe quem recebeu. Só conta depois da aprovação.
https://deadfarm.vercel.app`;
}

// Checklist Abertura de domingo / Fechamento de sábado (rotina do Comando).
// Mora na Liderança: é a tela de decisão do dia. Marcação só na tela.
document.addEventListener("change", (ev) => {
  const caixaCheck = ev.target.closest?.("[data-checklist]");
  if (caixaCheck) estado.checklist[caixaCheck.dataset.checklist] = caixaCheck.checked;
});

function renderizarChecklist() {
  const caixa = el("lideranca-checklist");
  if (!caixa) return;
  if (!ehLideranca()) { caixa.innerHTML = ""; return; }
  const cla = calcularClaHoje();
  const diaSemana = agoraCla().diaSemana;
  const semana = semanaAtual();
  const fimData = dataISO(new Date(new Date(semana.fimISO).getTime() - 86400000));
  const eventosSemana = (estado.diasSemFarm || []).filter(d => d.data >= semana.inicioData && d.data <= fimData);
  const item = (id, texto, extra = "") => `
    <label class="checklist-item">
      <input type="checkbox" data-checklist="${id}" ${estado.checklist[id] ? "checked" : ""}>
      <span>${texto}</span>${extra}
    </label>`;
  const grupoDomingo = `
    <h3 class="subtitulo-secao">🌅 Abertura de domingo${diaSemana === 0 ? " — hoje" : ""}</h3>
    ${item("dom-pendencias", `Zerar a fila de decisões (${cla.pendEntregas} ${cla.pendEntregas === 1 ? "entrega" : "entregas"} + ${cla.pendCadastrosMembros} ${cla.pendCadastrosMembros === 1 ? "cadastro" : "cadastros"} pendentes)`, `<button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-aprovar-entregas">Abrir fila</button>`)}
    ${item("dom-meta", estado.metas ? `Meta da semana conferida: ${RECURSOS.map(r => `${r.emoji} ${estado.metas[r.chave]}`).join(" · ")} por dia` : "Definir a meta diária da semana", `<button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-metas">Meta do dia</button>`)}
    ${item("dom-eventos", eventosSemana.length ? `Dias de evento da semana marcados: ${eventosSemana.map(d => formatarDataCurta(d.data)).join(", ")}` : "Marcar dias de evento da semana, se houver", `<button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-metas">Dias de evento</button>`)}
    ${item("dom-texto", "Colar o texto de abertura no grupo", `<button type="button" class="btn btn-mini btn-primario" data-copiar-abertura="1">Copiar abertura</button>`)}`;
  const grupoSabado = `
    <h3 class="subtitulo-secao">🌙 Fechamento de sábado${diaSemana === 6 ? " — hoje" : ""}</h3>
    ${item("sab-pendencias", `Decidir todas as entregas pendentes (${cla.pendEntregas} na fila) — o dia conta pela data da entrega`, `<button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-aprovar-entregas">Abrir fila</button>`)}
    ${item("sab-cobranca", `Última cobrança de quem travou (${cla.travando} travando o fechamento)`, `<button type="button" class="btn btn-mini btn-secundario" data-copiar-cobranca-dia="1">Copiar cobrança</button>`)}
    ${item("sab-texto", "Colar o fechamento da semana no grupo", `<button type="button" class="btn btn-mini btn-primario" data-copiar-fechamento="1">Copiar fechamento</button>`)}
    ${item("sab-meta", "Conferir a meta sugerida pra semana que vem", `<button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-metas">Meta do dia</button>`)}`;
  caixa.innerHTML = (diaSemana === 6 ? grupoSabado + grupoDomingo : grupoDomingo + grupoSabado)
    + `<p class="dica">Marcação só nesta tela — não grava nada. Semana ${semana.textoCurto}.</p>`;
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
  renderizarRegistro(admin);
  renderizarPermissoes();

  // Líderes no formulário de entrega
  const seletorLider = el("ent-lider");
  // Lembra o último Comando escolhido, mesmo se a página recarregar.
  const liderSelecionado = seletorLider.value || estado.minhasEntregas[0]?.lider || lerGuardado("claDeadComando") || "";
  seletorLider.innerHTML = estado.lideres.length
    ? `<option value="">Escolhe quem recebeu…</option>` +
      estado.lideres.map(l => `<option value="${escapar(l.nome)}" data-cargo="${escapar(l.cargo || "COMANDO")}">${escapar(l.nome)} — ${escapar(l.cargo || "COMANDO")}</option>`).join("")
    : `<option value="">Nenhum oficial cadastrado ainda</option>`;
  if (liderSelecionado && ![...seletorLider.options].some(o => o.value === liderSelecionado)) {
    const opcao = document.createElement("option");
    opcao.value = liderSelecionado;
    opcao.textContent = liderSelecionado;
    opcao.dataset.cargo = "COMANDO";
    seletorLider.appendChild(opcao);
  }
  if (liderSelecionado) seletorLider.value = liderSelecionado;

  // Meu progresso de HOJE (só aprovadas de hoje contam; a meta zera à meia-noite)
  const meuResumo = resumoDiasMembro(estado.minhasEntregas, estado.metas, semanaAtual());
  const meuTotal = meuResumo.hoje;
  const meuPendente = meuResumo.pendenteHoje;
  const temPendente = meuPendente.gasolina + meuPendente.sulfur + meuPendente.madeira > 0;
  const linhaDias = `<p class="dica">📅 Dias fechados nesta semana: <strong>${meuResumo.diasFechados} de ${meuResumo.diasFarmDecorridos}</strong> dias de farm até hoje.</p>`;
  el("meu-progresso").innerHTML = (eventoHoje
      ? `<p class="vazio">🎉 Hoje é dia de evento — a meta de hoje não é obrigatória.</p>` + htmlEntregueSimples(meuTotal)
      : htmlProgresso(meuTotal, estado.metas, meuPendente)) +
    (temPendente
      ? `<p class="dica">⏳ Aguardando aprovação do Comando: <img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> ${meuPendente.gasolina} · <img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> ${meuPendente.sulfur} · <img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> ${meuPendente.madeira} (ainda não conta pra meta de hoje)</p>`
      : "") + linhaDias;

  // Herói "Falta hoje" compacto no Registrar (mesmo bloco do Hoje)
  const faltaRegistrar = el("falta-hoje-registrar");
  if (faltaRegistrar) {
    faltaRegistrar.innerHTML = htmlFaltaHoje(faltaEntregar(estado.minhasEntregas, estado.metas), { compacto: true });
  }
  // Últimas entregas (recolhido no Registrar)
  const ultimas = el("ultimas-entregas");
  if (ultimas) {
    const recentes = (estado.minhasEntregas || []).slice(0, 3);
    ultimas.innerHTML = recentes.length
      ? `<ul class="lista">${recentes.map(e => `
          <li>
            <div>
              <span class="valores"><img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> ${e.gasolina} · <img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> ${e.sulfur} · <img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
              <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}</span>
            </div>
          </li>`).join("")}</ul>
        <div class="acoes"><button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-historico">Ver minhas entregas</button></div>`
      : `<p class="vazio">Nenhuma entrega nesta semana ainda.</p>`;
  }
  const dicaId = el("dica-id-faltando");
  if (dicaId) {
    const faltaId = !admin && estado.perfil?.tipo_acesso !== "seguidor" && !(estado.perfil?.id_oxide || "").trim();
    dicaId.innerHTML = faltaId ? `🪪 Falta seu ID no Oxide pra ver sua carteirinha. <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registro">Salvar meu ID</button>` : "";
    dicaId.classList.toggle("oculto", !faltaId);
  }
  atualizarConfirmacaoEntrega();

  // Meu histórico (Minhas entregas): status claro e coerente com o herói
  const faltaHist = faltaEntregar(estado.minhasEntregas, estado.metas);
  const resumoHist = faltaHist.evento
    ? `<p class="dica">🎉 Hoje é dia de evento — meta não obrigatória.</p>`
    : !faltaHist.temMeta
      ? `<p class="dica">Meta diária ainda não saiu — suas entregas contam quando o Comando definir.</p>`
      : faltaHist.fechou
        ? `<p class="dica">✅ Meta de hoje fechada${faltaHist.temPendente ? " · ⏳ tem entrega aguardando aprovação" : ""}.</p>`
        : `<p class="dica">Falta hoje (confirmado): ${textoFaltaRecursos(faltaHist.porRecurso, "falta")}${faltaHist.temPendente ? ` · com a pendente aprovada: ${faltaHist.fechouProj ? "fecha hoje ✓" : textoFaltaRecursos(faltaHist.porRecurso, "faltaProj")}` : ""}</p>`;
  el("meu-historico").innerHTML = estado.minhasEntregas.length
    ? resumoHist + `<ul class="lista">${estado.minhasEntregas.map(e => {
        const st = statusEntrega(e);
        return `
        <li>
          <div>
            <span class="valores"><img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> ${e.gasolina} · <img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> ${e.sulfur} · <img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
            <span class="quando">${formatarDataHora(e.created_at)}${rotuloComando(e)}${e.observacao ? `<br>📝 ${escapar(e.observacao)}` : ""}${st === "rejeitada" ? `<br>❌ Rejeitada — não contou pra meta. Corrige e envia de novo.` : ""}</span>
          </div>
          <div class="acoes">
            ${st === "aprovada"
              ? `<span class="quando">Aprovada — pra corrigir, chama um oficial</span>`
              : `<button type="button" class="btn btn-mini btn-secundario" data-editar-entrega="${e.id}">Editar</button>
            <button type="button" class="btn btn-mini btn-remover" data-excluir-entrega="${e.id}">Excluir</button>`}
          </div>
        </li>`; }).join("")}</ul>`
    : `<p class="vazio">Nenhuma entrega registrada nesta semana ainda. <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registrar">Registrar minha primeira entrega</button></p>`;

  renderizarRanking();

  const gestao = admin || temAlgumaPermissao(["membros_gerenciar", "aprovacoes_membros", "relatorios_ver", "farm_aprovar_entregas", "membros_patentes", "farm_metas", "farm_oficiais"]);
  if (!gestao) return;

  // --- Gestão (admin ou patente com permissão) ---
  const aprovados = estado.todosPerfis.filter(p => p.approved && p.tipo_acesso !== "seguidor");
  const seguidores = estado.todosPerfis.filter(p => p.tipo_acesso === "seguidor");
  // Pra aprovação, só quem já confirmou o e-mail.
  const pendentes = estado.todosPerfis.filter(p => !p.approved && p.email_confirmado && p.tipo_acesso !== "seguidor");
  const aguardandoEmail = estado.todosPerfis.filter(p => !p.approved && !p.email_confirmado).length;

  // Números do dia vêm da fonte única (calcularClaHoje) — mesmos do bento e dos badges.
  const cla = calcularClaHoje();
  const membrosFarm = cla.membrosFarm;
  const linhasMembros = cla.membros;
  const totalCla = cla.totalCla;
  const completos = cla.completos;
  const totalDiasFechados = cla.totalDiasFechados;
  const entregasPendentes = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente");

  // Total recebido por líder (só entregas aprovadas)
  const porLider = new Map();
  for (const e of estado.todasEntregas) {
    if (statusEntrega(e) !== "aprovada") continue;
    const nome = e.lider ? (e.cargo ? `${e.lider} (${e.cargo})` : e.lider) : "Sem oficial informado";
    if (!porLider.has(nome)) porLider.set(nome, []);
    porLider.get(nome).push(e);
  }

  renderizarPendenciasComando();
  renderizarLideranca();
  // Números da semana = consulta pura: herói fecha/trava, totais recolhidos.
  el("resumo-cla").innerHTML = `
    <p class="resumo-membros">
      <strong>${completos}</strong> de <strong>${membrosFarm.length}</strong> membros fecharam a meta de hoje · <strong>${cla.travando}</strong> travando o fechamento. Na semana, o clã soma <strong>${totalDiasFechados}</strong> dias fechados.
      <br>👀 <strong>${seguidores.length}</strong> ${seguidores.length === 1 ? "seguidor" : "seguidores"} acompanhando o clã.
      ${cla.pendEntregas ? `<br>⏳ <strong>${cla.pendEntregas}</strong> ${cla.pendEntregas === 1 ? "entrega" : "entregas"} na fila de decisões.` : ""}
      ${pendentes.length ? `<br>⏳ <strong>${pendentes.length}</strong> ${pendentes.length === 1 ? "cadastro" : "cadastros"} aguardando aprovação.` : ""}
      ${estado.metas ? "" : `<br>⚠️ A meta diária desta semana ainda não foi definida.${temPermissao("farm_metas") ? ` <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-metas">Definir meta do dia</button>${estado.metasAnteriores ? ` <button type="button" class="btn btn-mini btn-secundario" data-repetir-meta="1">Repetir meta diária da semana passada</button>` : ""}` : ""}`}
    </p>
    <details class="resumo-totais" data-chave-detalhes="resumo-totais">
      <summary>Totais da semana</summary>
      <div class="resumo-numeros">
        ${RECURSOS.map(r => `
          <div class="resumo-numero">
            <span class="valor">${totalCla[r.chave]}</span>
            <span class="legenda">${r.svg} ${r.rotulo} na semana</span>
          </div>`).join("")}
      </div>
      ${porLider.size ? `
      <h3 class="subtitulo-secao">Recebido pelos oficiais (aprovado)</h3>
      <ul class="lista">${[...porLider.entries()].map(([nome, lista]) => {
        const t = somarEntregas(lista);
        return `<li><div><span class="quem">👑 ${escapar(nome)}</span><br>
          <span class="valores"><img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> ${t.gasolina} · <img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> ${t.sulfur} · <img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> ${t.madeira}</span></div></li>`;
      }).join("")}</ul>` : ""}
    </details>`;

  // Fila única de decisões + Todas as entregas (filtro dentro do mesmo painel)
  renderizarEntregasGestao();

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
    : `<p class="vazio">Nenhum oficial cadastrado. Adicione os oficiais acima pra os membros poderem registrar entregas.</p>`;

  el("tabela-membros").innerHTML = membrosFarm.length ? `
    <div class="tabela-wrap"><table>
      <thead><tr>
        <th>Membro</th><th><img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> Gasolina hoje</th><th><img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> Sulfur hoje</th><th><img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> Madeira hoje</th><th>Progresso hoje</th><th>Dias fechados</th><th>Status</th>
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
            <td data-label="Progresso hoje">${estado.metas ? l.prog.pct + "%" : "—"}</td>
            <td data-label="Dias fechados">${l.diasFechados}/${l.diasFarmDecorridos}</td>
            <td data-label="Status"><span class="status status-${l.prog.status}">${l.prog.rotuloStatus}</span></td>
          </tr>`).join("")}
      </tbody>
    </table></div>`
    : `<p class="vazio">Nenhum membro aprovado ainda. Aprove os cadastros em Membros e códigos.</p>`;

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
      ? `<p class="quando">📧 ${aguardandoEmail} ${aguardandoEmail === 1 ? "cadastro ainda não confirmou" : "cadastros ainda não confirmaram"} o e-mail — aparecem aqui depois da confirmação.</p>`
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
              ? `<span class="quando" title="Sua patente é gerenciada por outro Comando">${seloPatente(p)} (você não altera a própria patente)</span>`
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

  // Códigos só pra quem gerencia membros — mesmo gate do carregamento.
  const podeCodigos = temPermissao("membros_gerenciar");
  el("cartao-codigos-entrada")?.classList.toggle("oculto", !podeCodigos);
  const codigosVisiveis = estado.codigosVisiveis || new Set();
  const mascararCodigo = (codigo) => `${String(codigo).slice(0, 5)}••••`;
  el("lista-codigos-entrada").innerHTML = !podeCodigos ? "" : estado.codigosEntrada.length
    ? `<ul class="lista">${estado.codigosEntrada.map(c => `
        <li>
          <div>
            <span class="quem">🔑 ${escapar(codigosVisiveis.has(c.id) ? c.codigo : mascararCodigo(c.codigo))}</span> <span class="status ${c.ativo ? "status-completo" : "status-rejeitada"}">${c.ativo ? "Ativo" : "Desativado"}</span><br>
            <span class="quando">${escapar(c.descricao || "")} · ${c.usos} ${c.usos === 1 ? "uso" : "usos"}${c.usos_max ? ` de ${c.usos_max}` : ""}${c.expira_em ? ` · expira em ${formatarDataHora(c.expira_em)}` : ""}</span>
          </div>
          <div class="acoes">
            <button type="button" class="btn btn-mini btn-secundario" data-mostrar-codigo="${c.id}">${codigosVisiveis.has(c.id) ? "Ocultar" : "Mostrar"}</button>
            <button type="button" class="btn btn-mini btn-secundario" data-copiar-codigo="${escapar(c.codigo)}">Copiar</button>
            <button type="button" class="btn btn-mini ${c.ativo ? "btn-remover" : "btn-aprovar"}" data-alternar-codigo="${c.id}">${c.ativo ? "Desativar" : "Ativar"}</button>
            <button type="button" class="btn btn-mini btn-reprovar" data-excluir-codigo="${c.id}">Excluir</button>
          </div>
        </li>`).join("")}</ul>`
    : `<p class="vazio">Nenhum código criado. Crie um código e passe só para os membros do clã.</p>`;

  // Contadores nos títulos de Membros e códigos
  const contPendentes = el("contagem-pendentes");
  if (contPendentes) contPendentes.textContent = pendentes.length ? `(${pendentes.length})` : "";
  const contAprovados = el("contagem-aprovados");
  if (contAprovados) contAprovados.textContent = String(aprovados.length);
  const contSeguidores = el("contagem-seguidores");
  if (contSeguidores) contSeguidores.textContent = String(seguidores.length);
  const contCodigos = el("contagem-codigos");
  if (contCodigos) contCodigos.textContent = String(estado.codigosEntrada.length);

  // Metas atuais no formulário
  const btnRepetir = el("btn-repetir-meta");
  if (btnRepetir) {
    const mostrarRepetir = !estado.metas && Boolean(estado.metasAnteriores);
    btnRepetir.classList.toggle("oculto", !mostrarRepetir);
    el("meta-origem").textContent = estado.metasAnteriores
      ? `Meta diária da semana de ${estado.metasAnteriores.week_start.split("-").reverse().join("/")}: ⛽ ${estado.metasAnteriores.gasolina} · 🧪 ${estado.metasAnteriores.sulfur} · 🪵 ${estado.metasAnteriores.madeira} por dia${estado.metas ? "" : " (ainda não salva nesta semana)"}`
      : "";
  }
  const podeMetas = temPermissao("farm_metas");
  ["meta-gasolina", "meta-sulfur", "meta-madeira"].forEach(id => { el(id).disabled = !podeMetas; });
  document.querySelector('#form-metas button[type="submit"]')?.toggleAttribute("disabled", !podeMetas);
  if (btnRepetir) btnRepetir.disabled = !podeMetas;
  el("meta-gasolina").value = estado.metas?.gasolina ?? 0;
  el("meta-sulfur").value = estado.metas?.sulfur ?? 0;
  el("meta-madeira").value = estado.metas?.madeira ?? 0;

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
  return `Teste vencido em ${dataFim} · há ${Math.abs(dias)} ${Math.abs(dias) === 1 ? "dia" : "dias"}`;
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
// Mini-carteirinha pública: o que o membro comum vê da ficha dos outros
// (código, nick, selo de patente, status). Nada sensível.
function miniCarteirinhaHTML(r) {
  const patente = patentePorId(r.patente_id)?.nome || "";
  return `<div class="mini-carteirinha" aria-label="Ficha pública ${escapar(r.codigo)}">
    <span class="codigo-badge">${escapar(r.codigo)}</span>
    <span class="quem">${escapar(nomeExibicaoRegistro(r))}</span>
    ${patente ? seloCargo(patente) : ""}
    <span class="status ${classeStatusRegistro(r.status)}">${rotuloStatusRegistro(r.status)}</span>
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
  ctx.strokeStyle = "rgba(252,165,165,.28)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(22, 22, 1156, 716, 32); ctx.stroke();
  const barraTopo = ctx.createLinearGradient(0, 0, 1200, 0);
  barraTopo.addColorStop(0, "#8f0f16"); barraTopo.addColorStop(.5, "#ff2e35"); barraTopo.addColorStop(1, "#8f0f16");
  ctx.save(); ctx.beginPath(); ctx.roundRect(6, 6, 1188, 748, 42); ctx.clip();
  ctx.fillStyle = barraTopo; ctx.fillRect(0, 0, 1200, 14); ctx.restore();
  ctx.globalAlpha = .10; ctx.font = "340px serif"; ctx.fillText("💀", 880, 700); ctx.globalAlpha = 1;
  const cortar = (texto, larguraMax) => {
    let t = String(texto);
    if (ctx.measureText(t).width <= larguraMax) return t;
    while (t.length > 1 && ctx.measureText(t + "…").width > larguraMax) t = t.slice(0, -1);
    return t + "…";
  };
  ctx.fillStyle = "#fca5a5"; ctx.font = "700 34px Arial"; ctx.fillText("💀 DEAD FARM (DF) · CLÃ DEAD", 56, 84);
  ctx.fillStyle = "#ffffff"; ctx.font = "800 52px Arial"; ctx.fillText("Carteirinha de membro", 56, 148);
  ctx.fillStyle = "#b91c1c"; ctx.beginPath(); ctx.roundRect(900, 48, 244, 92, 18); ctx.fill();
  ctx.fillStyle = "#ffffff"; ctx.font = "900 58px Arial"; ctx.textAlign = "center"; ctx.fillText(r.codigo, 1022, 112); ctx.textAlign = "left";
  ctx.font = "800 64px Arial"; ctx.fillText(cortar(nomeExibicaoRegistro(r), 1088), 56, 248);
  ctx.strokeStyle = "rgba(252,165,165,.35)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(56, 274); ctx.lineTo(1144, 274); ctx.stroke();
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
    ctx.fillStyle = "#ffffff"; ctx.font = "700 38px Arial"; ctx.fillText(cortar(valor, 500), x, y + 44);
  });
  const cores = { em_teste: "#facc15", aguardando: "#fbbf24", aprovado: "#4ade80", ativo: "#4ade80", reprovado: "#f87171", saiu: "#f87171", saiu: "#f87171" };
  const cor = cores[r.status] || "#d4d4d8";
  ctx.font = "800 36px Arial";
  const textoStatus = rotuloStatusRegistro(r.status);
  const larguraCarimbo = Math.min(760, ctx.measureText(textoStatus).width + 44);
  ctx.save(); ctx.translate(56, 700); ctx.rotate(-.035);
  ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fillRect(0, -46, larguraCarimbo, 64);
  ctx.strokeStyle = cor; ctx.lineWidth = 5; ctx.strokeRect(0, -46, larguraCarimbo, 64);
  ctx.fillStyle = cor; ctx.fillText(textoStatus, 18, 0);
  ctx.restore();
  ctx.fillStyle = "#d4d4d8"; ctx.font = "700 22px Arial"; ctx.textAlign = "right";
  ctx.fillText("SKULL OF DEATH · FARM COM DISCIPLINA", 1144, 716); ctx.textAlign = "left";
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
function meuRegistroAtual(registros, admin) {
  // A ficha é ligada ao ID no Oxide (única coisa que não muda nunca), não ao nick nem à conta.
  const meuIdOxide = normalizarNick(estado.perfil?.id_oxide);
  if (admin || !meuIdOxide) return null;
  return registros.find(r => r.completa !== false && normalizarNick(r.id_oxide) === meuIdOxide) || null;
}

function renderizarMinhaFicha(admin) {
  const hero = el("minha-ficha-hero");
  if (!hero) return;
  const registros = [...estado.registros].sort((a, b) => a.numero - b.numero);
  const meuIdOxide = normalizarNick(estado.perfil?.id_oxide);
  const meuRegistro = meuRegistroAtual(registros, admin);
  hero.innerHTML = admin
    ? `<p class="quando">A conta geral não tem ficha própria. As fichas do clã ficam em Gerenciar fichas.</p>`
    : `
    ${meuRegistro
        ? `<div class="minha-ficha-heroi">${carteirinhaHTML(meuRegistro)}</div><div class="acoes acoes-carteirinha"><button type="button" class="btn btn-mini btn-primario" data-carteirinha="${meuRegistro.id}">🪪 Baixar minha carteirinha</button> <button type="button" class="btn btn-mini btn-secundario" data-compartilhar-carteirinha="${meuRegistro.id}">📤 Compartilhar</button></div>`
        : meuIdOxide
          ? `<p class="quando">Nenhuma ficha com o ID <strong>${escapar(estado.perfil?.id_oxide || "")}</strong> ainda. Confere os números um a um — se estiverem certos, o Comando ainda não completou sua ficha.</p>
             <button type="button" class="btn btn-mini btn-secundario" data-pedir-ajuda-id="1">Pedir ajuda ao Comando</button>`
          : `<p class="quando">Salva seu ID no Oxide pra ligar sua conta à sua ficha. O ID fica no seu perfil dentro do jogo e nunca muda.</p>`}
    ${estado.perfil?.id_conflito ? `<p class="msg-erro">⚠️ Esse ID já está em outra conta. Confere os números ou fala com o Comando.</p>` : ""}
    <div class="linha-form"><label for="meu-id-oxide">Seu ID no Oxide</label><input id="meu-id-oxide" type="text" autocomplete="off" placeholder="Ex.: 123456789" maxlength="40" value="${escapar(estado.perfil?.id_oxide || "")}"><button type="button" class="btn btn-mini btn-primario" data-salvar-id-oxide="1">Salvar ID</button></div>
    <p class="dica">O ID fica no seu perfil dentro do jogo.</p>
    <p class="msg-ok" id="ok-meu-id" role="status"></p><p class="msg-erro" id="erro-meu-id" role="alert"></p>`;
  const atalhos = el("minha-ficha-atalhos");
  if (atalhos) {
    atalhos.innerHTML = temPermissao("membros_gerenciar")
      ? `<div class="acoes"><button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-gerenciar-fichas">Gerenciar fichas do clã ›</button></div>`
      : "";
  }
  // Fichas do clã: só a mini-carteirinha pública (código, nick, patente, status).
  const caixaPub = el("lista-fichas-publicas");
  if (caixaPub) {
    caixaPub.innerHTML = registros.length
      ? `<div class="lista-fichas-publicas">${registros.map(r => `
          <div class="ficha-publica-item">${miniCarteirinhaHTML(r)}${meuRegistro && r.id === meuRegistro.id ? `<span class="status status-completo">Sua ficha</span>` : ""}</div>`).join("")}</div>`
      : `<p class="vazio">Nenhuma ficha no registro ainda.</p>`;
  }
}

function renderizarGerenciarFichas(admin) {
  const caixa = el("lista-registros");
  if (!caixa) return;
  const podeGerenciar = admin || temPermissao("membros_gerenciar");
  el("registro-form-details")?.classList.toggle("oculto", !podeGerenciar);
  if (!podeGerenciar) {
    caixa.innerHTML = "";
    const resumoVazio = el("registro-resumo");
    if (resumoVazio) resumoVazio.innerHTML = "";
    return;
  }
  const registros = [...estado.registros].sort((a, b) => a.numero - b.numero);
  const ativos = registros.filter(r => r.status === "ativo" || r.status === "aprovado").length;
  const emTeste = registros.filter(r => r.status === "em_teste").length;
  const identificar = registros.filter(r => r.nome === "A identificar").length;
  const meuRegistro = meuRegistroAtual(registros, admin);
  el("registro-resumo").innerHTML = `
    <div class="resumo-numeros">
      <div class="resumo-numero"><span class="valor">${registros.length}</span><span class="legenda">📋 fichas no registro</span></div>
      <div class="resumo-numero"><span class="valor">${emTeste}</span><span class="legenda">🟨 em teste</span></div>
      <div class="resumo-numero"><span class="valor">${ativos}</span><span class="legenda">✅ ativos/aprovados</span></div>
      <div class="resumo-numero"><span class="valor">${identificar}</span><span class="legenda">🔎 a identificar</span></div>
    </div>`;
  const atalhos = el("gerenciar-atalhos");
  if (atalhos) {
    atalhos.innerHTML = admin
      ? ""
      : `<div class="acoes"><button type="button" class="btn btn-mini btn-secundario" data-ir-painel="painel-registro">‹ Ver minha ficha</button></div>`;
  }
  const filtro = el("registro-filtro")?.value || "todos";
  const busca = normalizarNick(el("registro-busca")?.value || "");
  const filtrados = registros.filter(r => {
    if (filtro === "incompletas") { if (!fichaIncompleta(r)) return false; }
    else if (filtro !== "todos" && (filtro === "identificar" ? r.nome !== "A identificar" : r.status !== filtro)) return false;
    if (!busca) return true;
    const texto = normalizarNick(`${r.codigo} ${r.numero} ${r.nome} ${r.nick_oxide || ""} ${r.completa === false ? "" : r.id_oxide || ""}`);
    return texto.includes(busca);
  });
  const contador = el("registro-contador");
  if (contador) contador.textContent = `${filtrados.length} ${filtrados.length === 1 ? "ficha" : "fichas"}`;
  caixa.innerHTML = filtrados.length ? `<ul class="lista registro-lista">${filtrados.map(r => `
    <li>
      <details class="ficha-detalhes" data-chave-detalhes="ficha-${r.id}">
        <summary>
          <span class="codigo-badge ficha-codigo">${escapar(r.codigo)}</span>
          <span class="quem ficha-nome">${escapar(nomeExibicaoRegistro(r))}</span>
          <span class="status ${classeStatusRegistro(r.status)} ficha-status">${rotuloStatusRegistro(r.status)}</span>
          <span class="ficha-extra">${meuRegistro && r.id === meuRegistro.id ? `<span class="status status-completo">Seu registro</span>` : ""}${prazoTeste(r) ? `<span class="quando">⏳ ${escapar(prazoTeste(r))}</span>` : ""}</span>
        </summary>
        <div class="ficha-registro">
          ${r.completa === false ? miniCarteirinhaHTML(r) : carteirinhaHTML(r)}
        </div>
        <div class="acoes">
          <button type="button" class="btn btn-mini btn-primario" data-carteirinha="${r.id}">🪪 Baixar carteirinha</button> <button type="button" class="btn btn-mini btn-secundario" data-compartilhar-carteirinha="${r.id}">📤 Compartilhar</button>
          <select class="seletor-cargo" data-status-registro="${r.id}" aria-label="Status de ${escapar(r.nick_oxide || r.nome)}">
            ${["em_teste","aguardando","aprovado","reprovado","ativo","saiu"].map(s => `<option value="${s}"${r.status === s ? " selected" : ""}>${rotuloStatusRegistro(s)}</option>`).join("")}
          </select>
          <button type="button" class="btn btn-mini btn-secundario" data-editar-registro="${r.id}">Editar</button>
          <button type="button" class="btn btn-mini btn-remover" data-excluir-registro="${r.id}">Excluir</button>
        </div>
      </details>
    </li>`).join("")}</ul>` : `<p class="vazio">Nenhuma ficha neste filtro. Limpa a busca ou troca o filtro.</p>`;
}

function renderizarRegistro(admin) {
  renderizarMinhaFicha(admin);
  renderizarGerenciarFichas(admin);
}

function abrirFormularioRegistro() {
  const detalhes = el("registro-form-details");
  if (detalhes) detalhes.open = true;
}
function erroRegistro(mensagem) {
  el("erro-registro").textContent = mensagem;
  abrirFormularioRegistro();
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
  el("registro-form-titulo").textContent = "Adicionar ficha";
  el("registro-form-resumo").textContent = "+ Nova ficha";
  el("btn-salvar-registro").textContent = "Adicionar ficha";
  el("btn-cancelar-registro").classList.add("oculto");
  el("erro-registro").textContent = "";
  atualizarBaseFormularios();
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
  el("registro-form-resumo").textContent = `✏️ Editar ${registro.codigo}`;
  el("btn-salvar-registro").textContent = "Salvar ficha";
  el("btn-cancelar-registro").classList.remove("oculto");
  el("erro-registro").textContent = "";
  el("ok-registro").textContent = "";
  mostrarPainel("painel-gerenciar-fichas");
  abrirFormularioRegistro();
  el("registro-form-details")?.scrollIntoView({ behavior: "smooth", block: "start" });
  el("registro-nome")?.focus({ preventScroll: true });
}
el("registro-filtro")?.addEventListener("change", () => renderizarGerenciarFichas(estado.perfil?.role === "admin"));
el("btn-limpar-busca")?.addEventListener("click", () => {
  el("registro-busca").value = "";
  el("registro-filtro").value = "todos";
  renderizarGerenciarFichas(estado.perfil?.role === "admin");
});
el("registro-busca")?.addEventListener("input", () => renderizarGerenciarFichas(estado.perfil?.role === "admin"));
el("btn-cancelar-registro")?.addEventListener("click", () => {
  limparFormularioRegistro();
  const detalhes = el("registro-form-details");
  if (detalhes) detalhes.open = false;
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
  if (!nome) { erroRegistro("Digita o nome da ficha."); return; }
  if (idadeTexto && (!Number.isInteger(idade) || idade < 5 || idade > 120)) { erroRegistro("Idade inválida — corrige ou deixa em branco."); return; }
  let numero = Number.parseInt(el("registro-numero").value, 10);
  if (!Number.isFinite(numero) || numero <= 0) {
    if (id) { erroRegistro("Informa o número da ficha."); return; }
    numero = status === "saiu"
      ? proximoNumeroLivreAnterior()
      : Math.max(36, ...estado.registros.map(r => r.numero)) + 1;
  }
  const idOxideInformado = normalizarNick(el("registro-id-oxide").value);
  if (idOxideInformado) {
    const duplicado = estado.registros.find(r => String(r.id) !== id && normalizarNick(r.id_oxide) === idOxideInformado);
    if (duplicado) { erroRegistro(`Já existe a ficha ${duplicado.codigo} com o ID no Oxide ${duplicado.id_oxide}. Edite aquela ficha em vez de criar outra.`); return; }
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
      try { await executar(sb.from("registros_membros").update(dados).eq("id", ocupante.id).select(), "Salvar ficha"); } catch (e) { error = e; }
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
        erroRegistro(`O número D-${String(numero).padStart(3, "0")} já está ocupado e não há lugar livre antes do D-033 para empurrar a ordem. Edite a ficha existente ou exclua uma ficha anterior.`);
        return;
      }
      if (placeholderParaRemover) {
        try {
          await executar(sb.from("registros_membros").delete().eq("id", placeholderParaRemover.id).select(), "Abrir lugar na ordem");
        } catch (e) { erroRegistro(erroAmigavel(e, "Abrir lugar na ordem")); return; }
      }
      for (let n = livre - 1; n >= numero; n--) {
        const mover = porNumero.get(n);
        if (!mover) continue;
        try {
          await executar(sb.from("registros_membros").update({ numero: n + 1 }).eq("id", mover.id).select(), "Mover registro");
        } catch (e) { error = e; break; }
      }
      if (!error) { try { await executar(sb.from("registros_membros").insert(dados).select(), "Salvar ficha"); } catch (e) { error = e; } }
    } else {
      try { await executar(sb.from("registros_membros").insert(dados).select(), "Salvar ficha"); } catch (e) { error = e; }
    }
  } else {
    try { await executar(sb.from("registros_membros").update(dados).eq("id", id).select(), "Salvar ficha"); } catch (e) { error = e; }
  }
  if (error) {
    erroRegistro((error.message || "").includes("duplicate") || (error.message || "").includes("unique") ? "Esse número já está ocupado. Escolhe outro número." : erroAmigavel(error, "Salvar ficha"));
    console.error(error);
    return;
  }
  await carregarTudo();
  limparFormularioRegistro();
  el("ok-registro").textContent = id ? `Ficha D-${String(numero).padStart(3, "0")} salva! ✅` : `Ficha D-${String(numero).padStart(3, "0")} adicionada! ✅`;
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
          <span class="quando">${membros} ${membros === 1 ? "membro" : "membros"} · ${permissoesLigadas} ${permissoesLigadas === 1 ? "permissão ligada" : "permissões ligadas"}</span>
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
  atualizarBaseFormularios();
}
el("btn-cancelar-patente")?.addEventListener("click", limparFormPatente);

el("form-nova-patente")?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-patente").textContent = "";
  el("ok-patente").textContent = "";
  const nome = el("nova-patente-nome").value.trim().toUpperCase();
  const descricao = el("nova-patente-descricao").value.trim();
  if (!nome) { el("erro-patente").textContent = "Digita o nome da patente."; return; }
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

// ---------- ranking de hoje ----------

function renderizarRanking() {
  renderizarCardFaltaId();
  const caixa = el("ranking-semana");
  const ehSeguidor = estado.perfil?.tipo_acesso === "seguidor";
  if (estado.rankingErro && !estado.ranking.length) {
    caixa.innerHTML = `<p class="vazio">Não consegui carregar o ranking agora.<br><button type="button" class="btn btn-mini btn-primario" data-tentar-ranking="1">Tentar de novo</button></p>`;
    return;
  }
  if (!estado.ranking.length) {
    caixa.innerHTML = ehSeguidor
      ? `<p class="vazio">Ninguém pontuou ainda. Assim que o Comando aprovar entregas, o ranking aparece aqui. 💀</p>`
      : `<p class="vazio">Ninguém pontuou ainda hoje — registra a primeira entrega e sai na frente! 💀<br><button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-registrar">Registrar entrega</button></p>`;
    return;
  }
  const eventoHoje = Boolean(diaSemFarmHoje());
  const linhas = estado.ranking
    .filter(r => !(estado.perfil?.role === "admin" && r.user_id === estado.usuario.id))
    .map(r => {
    const total = {
      gasolina: Number(r.gasolina) || 0,
      sulfur: Number(r.sulfur) || 0,
      madeira: Number(r.madeira) || 0
    };
    const totalSemana = {
      gasolina: Number(r.semana_gasolina) || 0,
      sulfur: Number(r.semana_sulfur) || 0,
      madeira: Number(r.semana_madeira) || 0
    };
    const soma = total.gasolina + total.sulfur + total.madeira;
    const somaSemana = totalSemana.gasolina + totalSemana.sulfur + totalSemana.madeira;
    const pendHoje = (Number(r.pend_gasolina) || 0) + (Number(r.pend_sulfur) || 0) + (Number(r.pend_madeira) || 0);
    let prog = progressoDe(total, estado.metas);
    if (eventoHoje && estado.metas) prog = { ...prog, rotuloStatus: "Evento hoje" };
    return { ...r, total, totalSemana, soma, somaSemana, pendHoje, prog };
  }).sort((a, b) =>
    (estado.metas ? (eventoHoje ? (b.dias_fechados || 0) - (a.dias_fechados || 0) || b.prog.pct - a.prog.pct : b.prog.pct - a.prog.pct || (b.dias_fechados || 0) - (a.dias_fechados || 0)) : b.somaSemana - a.somaSemana) ||
    b.soma - a.soma ||
    a.display_name.localeCompare(b.display_name)
  );

  const medalhaSvg = (n, cor, corFita) => `<svg class="medalha" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 1.8 12 8l4-6.2 2.6 1.2L15 9.4a7.4 7.4 0 1 1-6 0L5.4 3z" fill="${corFita}"/><circle cx="12" cy="15" r="6.6" fill="${cor}"/><circle cx="12" cy="15" r="5" fill="rgba(255,255,255,0.22)"/><text x="12" y="18.6" text-anchor="middle" font-size="8.4" font-weight="700" fill="#241a05" font-family="Rajdhani, sans-serif">${n}</text></svg>`;
  const medalhas = [medalhaSvg(1, "#f5b301", "#e01e26"), medalhaSvg(2, "#c9ced6", "#3a3f4a"), medalhaSvg(3, "#d08a4e", "#7a3b1e")];
  const podio = linhas.slice(0, 3);
  const resto = linhas.slice(3);

  const itemHtml = (l, posicao) => `
    <li class="${l.user_id === estado.usuario.id ? "ranking-voce" : ""}">
      <div class="ranking-main">
        <div class="ranking-nome">
          <span class="quem">${medalhas[posicao] || `${posicao + 1}º`} ${escapar(l.display_name)}</span>${l.codigo ? `<span class="codigo-badge">${escapar(String(l.codigo).replace(/^DEAD-/, "D-"))}</span>` : ""}${(l.patente || l.cargo) ? seloCargo(l.patente || l.cargo) : ""}${l.user_id === estado.usuario.id ? `<span class="status status-completo">Você</span>` : ""}${l.pendHoje ? `<span class="status status-andamento">⏳ ${l.pendHoje} aguardando</span>` : ""}
        </div>
        <span class="valores">${RECURSOS.map(r => `${r.svg} ${(estado.metas ? l.total : l.totalSemana)[r.chave]}`).join(" · ")}</span>
        <span class="ranking-dias">📅 ${l.dias_fechados || 0} de ${l.dias_farm_decorridos || 0} dias fechados na semana</span>
        ${estado.metas ? `<div class="ranking-barra" role="img" aria-label="${l.prog.pct}% da meta de hoje"><span class="ranking-barra-fill status-${l.prog.status}" style="width:${Math.min(100, l.prog.pct)}%"></span></div>` : ""}
      </div>
      <div class="ranking-pct">
        ${estado.metas ? `<span class="pct pct-${l.prog.status}">${l.prog.pct}%</span><span class="status status-${l.prog.status}">${l.prog.rotuloStatus}</span>` : `<span class="pct">${l.somaSemana}</span>`}
      </div>
    </li>`;

  caixa.innerHTML = `
    ${estado.metas ? `<p class="dica">Meta de hoje por membro: ${RECURSOS.map(r => `${r.svg} ${estado.metas[r.chave]}`).join(" · ")} · zera à meia-noite</p>` : `<p class="dica">Sem meta diária definida nesta semana — o ranking é pelo total entregue na semana.</p>`}
    <ul class="lista ranking-lista">
      ${podio.map((l, i) => itemHtml(l, i)).join("")}
      ${resto.map((l, i) => itemHtml(l, i + 3)).join("")}
    </ul>`;
  renderizarBento(linhas);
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
  if (!seletor) return;
  const atual = estado.semanaAnterior?.offset ?? 1;
  seletor.innerHTML = Array.from({ length: 8 }, (_, i) => i + 1).map(desloc => {
    const s = semanaComDeslocamento(desloc);
    return `<option value="${desloc}"${desloc === atual ? " selected" : ""}>${desloc === 1 ? "Semana passada" : `${desloc} semanas atrás`} (${s.texto})</option>`;
  }).join("");
}

// Lazy: semanas anteriores só carregam/renderizam ao expandir a seção no Hoje.
async function garantirSemanasPassadas() {
  if (estado.semanaAnterior || estado.semanasCarregando) return;
  estado.semanasCarregando = true;
  try {
    montarSeletorSemanas();
    await carregarSemanaAnterior(1, estado.perfil?.role === "admin" || temPermissao("relatorios_ver"));
  } finally {
    estado.semanasCarregando = false;
  }
}
el("semanas-passadas")?.addEventListener("toggle", (ev) => {
  if (ev.target.open) garantirSemanasPassadas();
});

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
    estado.semanaAnterior = { offset: desloc, metas, entregas: data || [], texto: semana.texto, semana };
    renderizarSemanaAnterior(admin);
  } catch (erro) {
    console.error(erro);
    caixa.innerHTML = `<p class="vazio">Não consegui carregar essa semana.<br><button type="button" class="btn btn-mini btn-primario" data-tentar-semana="1">Tentar de novo</button></p>`;
  }
}

function renderizarSemanaAnterior(admin) {
  const caixa = el("semana-anterior-conteudo");
  const dados = estado.semanaAnterior;
  if (!dados) { caixa.innerHTML = ""; return; }
  const { metas, entregas } = dados;
  const semana = dados.semana || semanaComDeslocamento(dados.offset || 1);
  const dias = diasDaSemana(semana).filter(d => d.farm);
  const nomesDias = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
  const rotuloDia = (iso) => {
    const [a, m, d] = iso.split("-").map(Number);
    return `${nomesDias[new Date(Date.UTC(a, m - 1, d)).getUTCDay()]} ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}`;
  };
  const metaTxt = metas
    ? `<p class="dica">Meta diária daquela semana: ${RECURSOS.map(r => `${r.svg} ${metas[r.chave]}`).join(" · ")} por dia.</p>`
    : `<p class="dica">Naquela semana não havia meta diária definida.</p>`;

  if (!admin) {
    const resumo = resumoDiasMembro(entregas, metas, semana);
    const diasHtml = diasDaSemana(semana).map(d => {
      const total = resumo.mapa.get(d.iso)?.aprovado || { gasolina: 0, sulfur: 0, madeira: 0 };
      const fechou = d.farm && diaFechado(total, metas);
      return `<li><div>
        <span class="quem">${rotuloDia(d.iso)}</span>
        ${!d.farm
          ? `<span class="status status-sem-meta">🎉 dia de evento</span>`
          : fechou
            ? `<span class="status status-completo">✅ fechou</span>`
            : `<span class="status status-nao-iniciou">não fechou</span>`}
        <br><span class="valores">${RECURSOS.map(r => `${r.svg} ${total[r.chave]}`).join(" · ")}</span>
      </div></li>`;
    }).join("");
    caixa.innerHTML = `
      <h3 class="subtitulo-secao">Meu farm (${dados.texto})</h3>
      ${metaTxt}
      <p class="dica">📅 Dias fechados: <strong>${resumo.diasFechados} de ${dias.length}</strong></p>
      <ul class="lista">${diasHtml}</ul>
      <h3 class="subtitulo-secao">Minhas entregas</h3>
      ${entregas.length ? `<ul class="lista">${entregas.map(e => `
        <li><div>
          <span class="valores"><img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> ${e.gasolina} · <img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> ${e.sulfur} · <img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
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
    <h3 class="subtitulo-secao">Números daquela semana (${dados.texto})</h3>
    <div class="resumo-numeros">
      ${RECURSOS.map(r => `
        <div class="resumo-numero">
          <span class="valor">${totalCla[r.chave]}</span>
          <span class="legenda">${r.svg} ${r.rotulo} na semana</span>
        </div>`).join("")}
    </div>
    ${metaTxt}
    <div class="tabela-wrap"><table>
      <thead><tr><th>Membro</th><th><img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> Gasolina (semana)</th><th><img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> Sulfur (semana)</th><th><img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> Madeira (semana)</th><th>Dias fechados</th><th>Status</th></tr></thead>
      <tbody>
        ${aprovados.map(p => {
          const resumo = resumoDiasMembro(porMembro.get(p.id) || [], metas, semana);
          const total = resumo.totalSemana;
          const status = !metas
            ? { classe: "sem-meta", rotulo: "Sem meta diária" }
            : resumo.diasFechados >= dias.length && dias.length > 0
              ? { classe: "completo", rotulo: "Fechou todos os dias ✓" }
              : resumo.diasFechados > 0
                ? { classe: "andamento", rotulo: "Fechou parte dos dias" }
                : { classe: "nao-iniciou", rotulo: "Não fechou nenhum dia" };
          return `<tr>
            <td data-label="Membro"><strong>${escapar(p.display_name)}</strong>${seloCodigo(p)}${seloPatente(p)}</td>
            ${RECURSOS.map(r => `<td data-label="${r.emoji} ${r.rotulo} (semana)">${total[r.chave] || 0}</td>`).join("")}
            <td data-label="Dias fechados">${resumo.diasFechados}/${dias.length}</td>
            <td data-label="Status"><span class="status status-${status.classe}">${status.rotulo}</span></td>
          </tr>`;
        }).join("")}
      </tbody>
    </table></div>
    <h3 class="subtitulo-secao">Entregas daquela semana</h3>
    ${entregas.length ? `<ul class="lista">${entregas.map(e => `
      <li><div>
        <span class="quem">${escapar(nomePorId.get(e.user_id) || "Membro")}</span>
        <span class="valores"> — <img class="icone-recurso" src="icone-gasolina.png" width="58" height="72" alt=""> ${e.gasolina} · <img class="icone-recurso" src="icone-sulfur.png" width="97" height="72" alt=""> ${e.sulfur} · <img class="icone-recurso" src="icone-madeira.png" width="70" height="72" alt=""> ${e.madeira}</span> ${seloStatusEntrega(e)}<br>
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
function diaDaEntregaEmEdicao() {
  if (!estado.editandoId) return hojeISO();
  const achada = [...(estado.minhasEntregas || []), ...(estado.todasEntregas || [])]
    .find(e => String(e.id) === String(estado.editandoId));
  return achada ? dataISO(new Date(achada.created_at)) : hojeISO();
}
function somasSemEdicao() {
  const dia = diaDaEntregaEmEdicao();
  const lista = entregasDoDia(
    estado.minhasEntregas.filter(e => String(e.id) !== String(estado.editandoId || "")), dia);
  return { aprovado: somarEntregas(lista), pendente: somarPendentes(lista), dia };
}
function atualizarConfirmacaoEntrega() {
  const caixa = el("confirmacao-entrega");
  if (!caixa) return;
  const v = valoresFormEntrega();
  const lider = el("ent-lider")?.value || "";
  const { aprovado, pendente, dia } = somasSemEdicao();
  const faltaDepois = RECURSOS.map(r => estado.metas
    ? `${r.emoji} ${Math.max((estado.metas[r.chave] || 0) - aprovado[r.chave] - pendente[r.chave] - v[r.chave], 0)}`
    : "").filter(Boolean).join(" · ");
  caixa.textContent = `Registrar ⛽ ${v.gasolina} · 🧪 ${v.sulfur} · 🪵 ${v.madeira} para ${lider || "— escolha quem recebeu —"}${estado.metas ? ` — com a aprovação, ${dia === hojeISO() ? "faltam hoje" : "faltaram naquele dia"} ${faltaDepois}` : ""}`;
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
el("faixa-semana")?.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-dia-faixa]");
  if (!btn) return;
  const dia = btn.dataset.diaFaixa;
  estado.diaFaixaSel = estado.diaFaixaSel === dia ? null : dia;
  renderizarFaixaSemana();
});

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
    erroEntrega("Informa a quantidade de pelo menos um recurso.", "ent-gasolina");
    return;
  }
  if (!lider) {
    erroEntrega(estado.lideres.length
      ? "Escolhe quem recebeu sua entrega."
      : "Nenhum oficial cadastrado em Quem recebe ainda. Avisa no grupo do clã.", "ent-lider");
    return;
  }
  const btn = ev.target.querySelector("button[type=submit]");
  btn.disabled = true;
  let error = null;
  let entregaSalvaId = estado.editandoId || null;
  try {
    if (estado.editandoId) {
      await executar(sb.from("deliveries")
        .update({ gasolina, sulfur, madeira, lider, cargo, observacao })
        .eq("id", estado.editandoId).select(), "Salvar entrega");
    } else {
      const inserida = await executar(sb.from("deliveries").insert({
        user_id: estado.usuario.id, gasolina, sulfur, madeira, lider, cargo, observacao
      }).select(), "Registrar entrega");
      entregaSalvaId = inserida?.[0]?.id || null;
    }
  } catch (e) { error = e; }
  btn.disabled = false;
  if (error) {
    erroEntrega(erroAmigavel(error, estado.editandoId ? "Salvar alterações" : "Registrar entrega"));
    console.error(error);
    return;
  }
  const eraEdicao = Boolean(estado.editandoId);
  const admin = estado.perfil?.role === "admin";
  sairModoEdicao();
  el("ent-gasolina").value = "";
  el("ent-sulfur").value = "";
  el("ent-madeira").value = "";
  el("ent-observacao").value = "";
  await carregarTudo();
  const faltaAgora = faltaEntregar(estado.minhasEntregas, estado.metas);
  const projecao = !faltaAgora.temMeta || faltaAgora.evento
    ? ""
    : faltaAgora.fechou
      ? " Sua meta de hoje já está fechada."
      : faltaAgora.fechouProj
        ? " Com ela aprovada, você fecha a meta de hoje ✓."
        : ` Com ela aprovada, falta hoje: ${textoFaltaRecursos(faltaAgora.porRecurso, "faltaProj")}.`;
  const cartao = el("cartao-confirmacao");
  if (eraEdicao) {
    voltarDaEdicao();
    el("ok-entrega").textContent = admin
      ? "Alterações salvas! ✅"
      : "Alterações salvas! ⏳ A entrega voltou pra aprovação do Comando.";
    if (cartao) cartao.classList.add("oculto");
  } else {
    el("ok-entrega").textContent = "";
    if (cartao) {
      cartao.innerHTML = `
        <p><span class="status status-andamento">⏳ Aguardando aprovação — ainda não contou</span></p>
        <p>Entrega registrada: ⛽ ${gasolina} · 🧪 ${sulfur} · 🪵 ${madeira} para ${escapar(lider)}.${projecao}</p>
        <div class="acoes">
          ${entregaSalvaId ? `<button type="button" class="btn btn-mini btn-secundario" data-editar-entrega="${entregaSalvaId}">Corrigir esta entrega</button>` : ""}
          <button type="button" class="btn btn-mini btn-primario" data-ir-painel="painel-historico">Ver minhas entregas</button>
        </div>`;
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

// Contrato de edição: só estas telas lançam edição, e a volta é validada.
// Todas as entregas mora dentro de Entregas pendentes (filtro "todas"):
// editar de lá volta pra lá, com o filtro restaurado.
const ORIGENS_EDICAO = new Set(["painel-historico", "painel-aprovar-entregas"]);
function origemEdicaoValida(origem) {
  const admin = estado.perfil?.role === "admin";
  if (ORIGENS_EDICAO.has(origem)) {
    const item = NAVEGACAO.find(n => n.id === origem);
    if (item && itemVisivel(item, admin)) return origem;
  }
  return temPermissao("farm_aprovar_entregas") ? "painel-aprovar-entregas" : "painel-historico";
}
function voltarDaEdicao() {
  const origem = origemEdicaoValida(estado.origemEdicao);
  mostrarPainel(origem);
  if (origem === "painel-aprovar-entregas") {
    estado.filtroEntregasGestao = estado.origemFiltroEntregas === "todas" ? "todas" : "pendentes";
    renderizarEntregasGestao();
  }
}

function entrarModoEdicao(entrega, origem) {
  estado.editandoId = entrega.id;
  estado.origemEdicao = origemEdicaoValida(origem);
  estado.origemFiltroEntregas = estado.origemEdicao === "painel-aprovar-entregas" ? estado.filtroEntregasGestao : "pendentes";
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
    : `✏️ Editando a entrega de ${formatarDataHora(entrega.created_at)}. Ao salvar, ela volta pra aprovação do Comando.`;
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
  sairModoEdicao();
  el("ent-gasolina").value = "";
  el("ent-sulfur").value = "";
  el("ent-madeira").value = "";
  el("ent-observacao").value = "";
  el("erro-entrega").textContent = "";
  atualizarBaseFormularios();
  atualizarConfirmacaoEntrega();
  voltarDaEdicao();
});

el("form-lider").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-lider").textContent = "";
  el("ok-lider").textContent = "";
  const nome = el("novo-lider").value.trim();
  if (!nome) { el("erro-lider").textContent = "Digita o nick do oficial."; return; }
  const cargo = el("novo-lider-cargo").value;
  try {
    await executar(sb.from("lideres").insert({ nome, cargo }).select(), "Adicionar oficial");
  } catch (error) {
    el("erro-lider").textContent = (error.message || "").includes("duplicate")
      ? "Esse oficial já está cadastrado em Quem recebe."
      : erroAmigavel(error, "Adicionar oficial");
    console.error(error);
    return;
  }
  el("novo-lider").value = "";
  await carregarTudo();
  el("ok-lider").textContent = `${nome} adicionado a Quem recebe! ✅`;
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
  } catch (error) { el("erro-codigo-entrada").textContent = error.code === "23505" ? "Esse código já existe. Escolhe outro." : erroAmigavel(error, "Criar código"); return; }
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
    : `<p class="vazio">Nenhum dia de evento marcado.</p>`;
}

el("form-dia-sem-farm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  el("erro-dia-sem-farm").textContent = "";
  el("ok-dia-sem-farm").textContent = "";
  const data = el("dia-sem-farm-data").value;
  const motivo = el("dia-sem-farm-motivo").value.trim() || null;
  if (!data) { el("erro-dia-sem-farm").textContent = "Escolhe o dia do evento."; return; }
  const btn = ev.target.querySelector("button[type=submit]");
  btn.disabled = true;
  let error = null;
  try {
    await executar(sb.from("dias_sem_farm").insert({ data, motivo }).select(), "Marcar dia de evento");
  } catch (e) { error = e; }
  btn.disabled = false;
  if (error) {
    el("erro-dia-sem-farm").textContent = error.code === "23505"
      ? "Esse dia já está marcado como dia de evento."
      : erroAmigavel(error, "Marcar dia de evento");
    console.error(error);
    return;
  }
  el("dia-sem-farm-motivo").value = "";
  await carregarTudo();
  el("ok-dia-sem-farm").textContent = `Dia ${formatarDataCurta(data)} marcado: farm não obrigatório 🎉`;
});

async function repetirMeta() {
  if (!sb || !estado.metasAnteriores) return;
  if (!temPermissao("farm_metas")) { avisarErro(new Error("Sem permissão pra definir metas."), "Repetir meta"); return; }
  const m = estado.metasAnteriores;
  if (!await confirmarNoApp(`Repetir a meta diária da semana passada (⛽ ${m.gasolina || 0} · 🧪 ${m.sulfur || 0} · 🪵 ${m.madeira || 0} por dia)?`)) return;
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
  el("ok-metas").textContent = "Meta diária repetida da semana passada! ✅";
  mostrarAviso("🎯 Meta diária definida (repetida da semana passada).", "painel-metas");
}
el("btn-repetir-meta")?.addEventListener("click", repetirMeta);

el("form-metas").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (!sb) return;
  if (!temPermissao("farm_metas")) { el("erro-metas").textContent = "Sem permissão pra definir metas."; return; }
  el("erro-metas").textContent = "";
  el("ok-metas").textContent = "";
  const semana = semanaAtual();
  try {
    await executar(sb.from("weekly_goals").upsert({
      week_start: semana.inicioData,
      gasolina: numeroInteiro(el("meta-gasolina").value),
      sulfur: numeroInteiro(el("meta-sulfur").value),
      madeira: numeroInteiro(el("meta-madeira").value)
    }, { onConflict: "week_start" }).select(), "Salvar meta do dia");
  } catch (error) {
    el("erro-metas").textContent = erroAmigavel(error, "Salvar meta do dia");
    console.error(error);
    return;
  }
  await carregarTudo();
  el("ok-metas").textContent = "Meta diária salva! ✅";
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
    const patenteAlvo = patentePorId(patenteId);
    const rotuloPermissao = estado.permissoesCatalogo.find(p => p.chave === chave)?.rotulo || chave;
    if (!await confirmarNoApp(`${permitido ? "Liberar" : "Bloquear"} "${rotuloPermissao}" pra patente ${patenteAlvo?.nome || ""}? Vale na hora pra todos dessa patente.`)) {
      sel.checked = !permitido;
      return;
    }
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
    if (registro && sel.value !== anterior && !await confirmarNoApp(`Mudar o status da ficha ${registro.codigo} (${nomeExibicaoRegistro(registro)}) de ${rotuloStatusRegistro(anterior)} pra ${rotuloStatusRegistro(sel.value)}?`)) {
      sel.value = anterior;
      return;
    }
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
    if (membro && novo !== anterior && !await confirmarNoApp(`Mudar a patente de ${membro.display_name} pra ${patentePorId(novo)?.nome || "sem patente"}? O acesso dele muda na hora.`)) {
      sel.value = anterior;
      return;
    }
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
  const alvo = ev.target.closest("[data-aprovar],[data-reprovar],[data-remover-acesso],[data-excluir-entrega],[data-editar-entrega],[data-aprovar-entrega],[data-rejeitar-entrega],[data-excluir-lider],[data-editar-registro],[data-excluir-registro],[data-editar-patente],[data-alternar-patente],[data-excluir-patente],[data-tornar-membro],[data-remover-seguidor],[data-mostrar-codigo],[data-copiar-codigo],[data-alternar-codigo],[data-excluir-codigo],[data-carteirinha],[data-compartilhar-carteirinha],[data-excluir-dia-sem-farm],[data-salvar-id-oxide],[data-pedir-ajuda-id],[data-ir-painel],[data-ver-pendencias],[data-repetir-meta],[data-tentar-ranking],[data-tentar-semana],[data-copiar-convite],[data-vincular-oficial],[data-copiar-cobranca-lideranca],[data-copiar-reconhecimento],[data-usar-meta-sugerida],[data-copiar-lembrete-id],[data-copiar-fechamento],[data-desfazer-aprovacao],[data-atualizar-fila],[data-copiar-abertura],[data-copiar-resumo-dia],[data-copiar-cobranca-dia],[data-filtro-entregas],[data-abrir-semanas]");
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
        ? (detalhe || "Esse ID já está em outra conta. Confere os números ou fala com o Comando.")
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
    const texto = `💀 Comando, meu ID no Oxide é ${estado.perfil?.id_oxide || ""} (nick ${estado.perfil?.display_name || ""}) e minha ficha não apareceu no DEAD FARM. Completem minha ficha, por favor.`;
    try { await navigator.clipboard.writeText(texto); } catch {
      const area = document.createElement("textarea"); area.value = texto; document.body.appendChild(area); area.select(); document.execCommand("copy"); area.remove();
    }
    mostrarAviso("📋 Pedido copiado! Cola no grupo do clã.", "painel-registro");
    return;
  }
  if (alvo.dataset.abrirSemanas) {
    mostrarPainel("painel-ranking");
    fecharMenu();
    const detalhes = el("semanas-passadas");
    if (detalhes) {
      detalhes.open = true;
      detalhes.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    await garantirSemanasPassadas();
    return;
  }
  if (alvo.dataset.filtroEntregas) {
    estado.filtroEntregasGestao = alvo.dataset.filtroEntregas === "todas" ? "todas" : "pendentes";
    renderizarEntregasGestao();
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
  if (alvo.dataset.tentarSemana) { await carregarSemanaAnterior(Number.parseInt(el("semana-anterior-select")?.value, 10) || 1, estado.perfil?.role === "admin" || temPermissao("relatorios_ver")); return; }
  if (alvo.dataset.copiarConvite) {
    const lider = estado.lideres.find(l => String(l.id) === alvo.dataset.copiarConvite);
    const codigo = estado.codigosEntrada.find(c => c.ativo)?.codigo || "";
    const texto = `💀 ${lider?.nome || "Oficial"}, entra no DEAD FARM, o site oficial do farm do Clã Dead: https://deadfarm.vercel.app
Cria a conta com o código de membro: ${codigo}
No cadastro, preenche seu ID no Oxide (fica no seu perfil dentro do jogo) pra sua carteirinha aparecer. Depois avisa o Comando pra aprovar.`;
    if (!await confirmarNoApp(`Confere o texto antes de copiar:\n\n${texto}`)) return;
    try { await navigator.clipboard.writeText(texto); } catch {
      const area = document.createElement("textarea"); area.value = texto; document.body.appendChild(area); area.select(); document.execCommand("copy"); area.remove();
    }
    alvo.textContent = "Convite copiado ✓";
    return;
  }
  if (alvo.dataset.copiarCobrancaLideranca) {
    const linha = (estado.ritmoLideranca || []).find(l => String(l.user_id) === alvo.dataset.copiarCobrancaLideranca);
    if (!linha) return;
    const janela = janelaCobranca();
    const tipo = janela.ativa ? janela.tipo : (linha.risco_geral === "vermelho" ? "firme" : "leve");
    await copiarComPrevia(textoCobrancaLideranca(linha, tipo), "ok-lideranca", `Cobrança de ${linha.display_name} copiada! Cola no grupo. 📲`);
    alvo.textContent = "Cobrança copiada ✓";
    return;
  }
  if (alvo.dataset.copiarReconhecimento) {
    const linha = (estado.ritmoLideranca || []).find(l => String(l.user_id) === alvo.dataset.copiarReconhecimento);
    if (!linha) return;
    const r = piorRecurso(linha);
    const meta = r ? linha.recursos[r.chave].meta : "";
    await copiarComPrevia(`✅ ${linha.display_name} fechou a meta de hoje (${meta}). 💀\nÉ assim que a DEAD cresce. Ranking atualizado no site.`, "ok-lideranca", "Reconhecimento copiado! Cola no grupo. ✅");
    alvo.textContent = "Copiado ✓";
    return;
  }
  if (alvo.dataset.usarMetaSugerida) {
    const sug = estado.metaSugerida;
    if (!sug) return;
    if (!temPermissao("farm_metas")) {
      mostrarAviso("🎯 A sugestão está na Liderança — quem salva a meta é quem tem permissão de metas.");
      return;
    }
    // Só pré-preenche o formulário — salvar continua sendo decisão da liderança.
    el("meta-gasolina").value = sug.gasolina?.meta_sugerida ?? 0;
    el("meta-sulfur").value = sug.sulfur?.meta_sugerida ?? 0;
    el("meta-madeira").value = sug.madeira?.meta_sugerida ?? 0;
    const proxDomingo = new Date(Date.UTC(partesCla().ano, partesCla().mes - 1, partesCla().dia + (7 - agoraCla().diaSemana)));
    const proxTxt = `${String(proxDomingo.getUTCDate()).padStart(2, "0")}/${String(proxDomingo.getUTCMonth() + 1).padStart(2, "0")}/${proxDomingo.getUTCFullYear()}`;
    el("meta-origem").textContent = `Base sugerida pra semana de ${proxTxt} — sugestão automática, nada salvo. Confere, ajusta e salva: quem define a meta é a liderança. (Salvar agora grava na semana atual; pra valer na próxima, salva a partir de domingo.)`;
    el("ok-metas").textContent = "";
    el("erro-metas").textContent = "";
    mostrarPainel("painel-metas");
    fecharMenu();
    window.scrollTo(0, 0);
    mostrarAviso("🎯 Valores sugeridos preenchidos na Meta do dia. Confere e salva — a meta só muda com o seu salvar.", "painel-metas");
    return;
  }
  if (alvo.dataset.copiarLembreteId) {
    const p = (estado.todosPerfis || []).find(x => String(x.id) === alvo.dataset.copiarLembreteId);
    if (!p) return;
    const texto = `🪪 ${p.display_name}, falta seu ID no Oxide no site.\nSem ele sua carteirinha não aparece. É rápido: entra no DEAD FARM → Minha ficha → salva o ID (fica no seu perfil dentro do jogo).\nhttps://deadfarm.vercel.app`;
    await copiarComPrevia(texto, "ok-lideranca", `Lembrete pra ${p.display_name} copiado! 🪪`);
    alvo.textContent = "Lembrete copiado ✓";
    return;
  }
  if (alvo.dataset.copiarFechamento) {
    await copiarComPrevia(textoFechamentoSabado(), "ok-lideranca", "Fechamento copiado! Cola no grupo. 💀");
    alvo.textContent = "Fechamento copiado ✓";
    return;
  }
  if (alvo.dataset.copiarAbertura) {
    await copiarComPrevia(textoAberturaDomingo(), "ok-lideranca", "Abertura copiada! Cola no grupo. 🌅");
    alvo.textContent = "Abertura copiada ✓";
    return;
  }
  if (alvo.dataset.copiarResumoDia) { el("btn-copiar-resumo")?.click(); return; }
  if (alvo.dataset.copiarCobrancaDia) { el("btn-copiar-cobranca")?.click(); return; }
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
    mostrarAviso(`🪪 ID vinculado à ficha ${ficha.codigo} ✓`, "painel-gerenciar-fichas");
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
    if (!await confirmarNoApp(`Tornar ${seguidor.display_name} membro do clã? Ele recebe a patente escolhida e o próximo número oficial.`)) return;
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
    if (!await confirmarNoApp(`Remover o acesso de ${seguidor.display_name}? A conta de seguidor será apagada.`)) return;
    try {
      await executar(sb.from("profiles").delete().eq("id", id).select(), "Remover seguidor");
    } catch (erro) { avisarErro(erro, "Remover seguidor"); return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.mostrarCodigo) {
    if (!temPermissao("membros_gerenciar")) return;
    estado.codigosVisiveis = estado.codigosVisiveis || new Set();
    if (estado.codigosVisiveis.has(alvo.dataset.mostrarCodigo)) estado.codigosVisiveis.delete(alvo.dataset.mostrarCodigo);
    else estado.codigosVisiveis.add(alvo.dataset.mostrarCodigo);
    renderizarTudo(estado.perfil?.role === "admin");
    return;
  }
  if (alvo.dataset.copiarCodigo) {
    if (!temPermissao("membros_gerenciar")) return;
    try { await navigator.clipboard.writeText(alvo.dataset.copiarCodigo); alvo.textContent = "Copiado ✓"; } catch { mostrarAviso(alvo.dataset.copiarCodigo); }
    return;
  }
  if (alvo.dataset.alternarCodigo) {
    if (!temPermissao("membros_gerenciar")) return;
    const codigo = estado.codigosEntrada.find(c => c.id === alvo.dataset.alternarCodigo);
    if (!codigo) return;
    if (codigo.ativo && !await confirmarNoApp(`Desativar o código ${codigo.codigo}? Quem tiver esse código não entra mais como membro.`)) return;
    try {
      await executar(sb.from("codigos_entrada").update({ ativo: !codigo.ativo }).eq("id", codigo.id).select(), "Alterar código");
    } catch (erro) { avisarErro(erro, "Alterar código"); return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.excluirCodigo) {
    if (!temPermissao("membros_gerenciar")) return;
    const codigo = estado.codigosEntrada.find(c => c.id === alvo.dataset.excluirCodigo);
    if (!codigo) return;
    if (!await confirmarNoApp(`Excluir o código ${codigo.codigo}? Quem tiver esse código não entra mais como membro.`)) return;
    try {
      await executar(sb.from("codigos_entrada").delete().eq("id", codigo.id).select(), "Excluir código");
    } catch (erro) { avisarErro(erro, "Excluir código"); return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.aprovar) {
    estado.filaAncora = proximaChaveFila(`c:${alvo.dataset.aprovar}`);
    alvo.disabled = true;
    const selPatente = alvo.closest("li")?.querySelector(`[data-patente-aprovacao="${alvo.dataset.aprovar}"]`)
      || document.querySelector(`[data-patente-aprovacao="${alvo.dataset.aprovar}"]`);
    const patenteId = selPatente?.value || estado.patentes.find(p => p.nome === "SOLDADO")?.id || null;
    const patente = patentePorId(patenteId);
    try {
      await executar(sb.from("profiles").update({ approved: true, patente_id: patenteId, cargo: patente?.nome || "SOLDADO" }).eq("id", alvo.dataset.aprovar).select(), "Aprovar cadastro");
    } catch (erro) { avisarErro(erro, "Aprovar cadastro"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.reprovar) {
    const cadastro = estado.todosPerfis.find(p => p.id === alvo.dataset.reprovar);
    if (!await confirmarNoApp(`Reprovar o cadastro de ${cadastro?.display_name || "este membro"}? O perfil será excluído e a pessoa precisará se cadastrar de novo.`)) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("profiles").delete().eq("id", alvo.dataset.reprovar).select(), "Reprovar cadastro");
    } catch (erro) { avisarErro(erro, "Reprovar cadastro"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.removerAcesso) {
    const membro = estado.todosPerfis.find(p => p.id === alvo.dataset.removerAcesso);
    if (!await confirmarNoApp(`Remover o acesso de ${membro?.display_name || "este membro"}? Ele volta pra lista de aguardando aprovação.`)) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("profiles").update({ approved: false }).eq("id", alvo.dataset.removerAcesso).select(), "Remover acesso");
    } catch (erro) { avisarErro(erro, "Remover acesso"); alvo.disabled = false; return; }
    await carregarTudo();
  }

  if (alvo.dataset.editarEntrega) {
    const todas = [...(estado.minhasEntregas || []), ...(estado.todasEntregas || []), ...(estado.pendentesAntigas || [])];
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
    const origem = alvo.closest("#painel-aprovar-entregas") ? "painel-aprovar-entregas" : "painel-historico";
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
    const dia = (estado.diasSemFarm || []).find(d => d.data === alvo.dataset.excluirDiaSemFarm);
    if (!await confirmarNoApp(`Remover o dia de evento ${formatarDataCurta(alvo.dataset.excluirDiaSemFarm)}${dia?.motivo ? ` (${dia.motivo})` : ""}? A meta diária volta a valer nesse dia.`)) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("dias_sem_farm").delete().eq("data", alvo.dataset.excluirDiaSemFarm).select(), "Remover dia de evento");
    } catch (erro) { avisarErro(erro, "Remover dia de evento"); alvo.disabled = false; return; }
    await carregarTudo();
    return;
  }

  if (alvo.dataset.atualizarFila) {
    estado.filaOrdem = null;
    estado.filaNovos = 0;
    renderizarFila();
    return;
  }
  if (alvo.dataset.desfazerAprovacao) {
    const idDesfazer = String(alvo.dataset.desfazerAprovacao);
    const graca = estado.aprovacoesGraca.get(idDesfazer);
    if (graca) { clearTimeout(graca.timer); estado.aprovacoesGraca.delete(idDesfazer); }
    renderizarFila();
    mostrarAviso("Aprovação desfeita — a entrega continua pendente.");
    return;
  }
  if (alvo.dataset.aprovarEntrega) {
    // Aprovar em 1 toque + Desfazer: a gravação espera a janela de graça.
    // Desfazer cancela antes de gravar (não reverte no banco — seguro).
    const idAprovar = String(alvo.dataset.aprovarEntrega);
    if (estado.aprovacoesGraca.has(idAprovar)) return;
    const timer = setTimeout(async () => {
      estado.aprovacoesGraca.delete(idAprovar);
      estado.filaAncora = proximaChaveFila(`e:${idAprovar}`);
      try {
        await executar(sb.from("deliveries").update({ status: "aprovada" }).eq("id", idAprovar).select(), "Aprovar entrega");
      } catch (erro) { avisarErro(erro, "Aprovar entrega"); renderizarFila(); return; }
      await carregarTudo();
    }, GRACA_APROVACAO_MS);
    estado.aprovacoesGraca.set(idAprovar, { timer });
    renderizarFila();
    return;
  }

  if (alvo.dataset.rejeitarEntrega) {
    const entrega = [...estado.todasEntregas, ...(estado.pendentesAntigas || [])].find(e => String(e.id) === alvo.dataset.rejeitarEntrega);
    const dono = entrega ? estado.todosPerfis.find(p => p.id === entrega.user_id)?.display_name : null;
    const valores = entrega ? ` (⛽ ${entrega.gasolina} · 🧪 ${entrega.sulfur} · 🪵 ${entrega.madeira})` : "";
    if (!await confirmarNoApp(`Rejeitar a entrega de ${dono || "este membro"}${valores}? Ela não vai contar pra meta.`)) return;
    estado.filaAncora = proximaChaveFila(`e:${alvo.dataset.rejeitarEntrega}`);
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
    if (!await confirmarNoApp(`Excluir o registro ${registro.codigo} (${registro.nome})? O número ficará livre.`)) return;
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
    if (p.ativo && !await confirmarNoApp(`Desativar a patente ${p.nome}? Quem tem essa patente perde o acesso dela até reativar.`)) return;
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
    if (!await confirmarNoApp(`Excluir a patente ${p.nome}? As permissões dela também serão removidas.`)) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("patentes").delete().eq("id", p.id).select(), "Excluir patente");
    } catch (erro) { avisarErro(erro, "Excluir patente"); alvo.disabled = false; return; }
    await carregarTudo();
    return;
  }
  if (alvo.dataset.excluirLider) {
    const oficial = estado.lideres.find(l => String(l.id) === alvo.dataset.excluirLider);
    if (!await confirmarNoApp(`Remover ${oficial?.nome || "este oficial"} de Quem recebe? As entregas já registradas pra ele continuam no histórico.`)) return;
    alvo.disabled = true;
    try {
      await executar(sb.from("lideres").delete().eq("id", alvo.dataset.excluirLider).select(), "Remover oficial");
    } catch (erro) { avisarErro(erro, "Remover oficial"); alvo.disabled = false; return; }
    await carregarTudo();
  }
});

// Texto que sai do site (grupo/Discord/WhatsApp) passa por prévia:
// confere o texto exato antes de copiar.
async function copiarComPrevia(texto, idOk, mensagem) {
  const previa = texto.length > 1400 ? texto.slice(0, 1400) + "\n…" : texto;
  if (!await confirmarNoApp(`Confere o texto antes de copiar:\n\n${previa}`)) {
    el(idOk).textContent = "Cópia cancelada — nada foi copiado.";
    return false;
  }
  await copiarTexto(texto, idOk, mensagem);
  return true;
}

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
  const totalHojeCla = somarEntregas(entregasDoDia(estado.todasEntregas, hojeISO()));
  const totalSemanaCla = somarEntregas(estado.todasEntregas);

  let texto = `💀 **DEAD FARM (DF) — FARM DE HOJE** (semana ${semana.texto})\n`;
  if (estado.metas) {
    texto += `🎯 Meta diária por membro: ⛽ ${estado.metas.gasolina} · 🧪 ${estado.metas.sulfur} · 🪵 ${estado.metas.madeira} por dia · zera à meia-noite\n`;
  }
  texto += `📦 Hoje (aprovado): ⛽ ${totalHojeCla.gasolina} · 🧪 ${totalHojeCla.sulfur} · 🪵 ${totalHojeCla.madeira}\n`;
  texto += `📦 Semana (aprovado): ⛽ ${totalSemanaCla.gasolina} · 🧪 ${totalSemanaCla.sulfur} · 🪵 ${totalSemanaCla.madeira}\n`;
  const porLiderDiscord = new Map();
  for (const e of entregasDoDia(estado.todasEntregas, hojeISO())) {
    if (statusEntrega(e) !== "aprovada") continue;
    const nome = e.lider ? (e.cargo ? `${e.lider} (${e.cargo})` : e.lider) : "Sem oficial informado";
    if (!porLiderDiscord.has(nome)) porLiderDiscord.set(nome, []);
    porLiderDiscord.get(nome).push(e);
  }
  if (porLiderDiscord.size) {
    texto += `👑 Recebido pelos oficiais hoje:\n`;
    for (const [nome, lista] of porLiderDiscord) {
      const t = somarEntregas(lista);
      texto += `• ${nome}: ⛽ ${t.gasolina} · 🧪 ${t.sulfur} · 🪵 ${t.madeira}\n`;
    }
  }
  const pendentesDiscord = estado.todasEntregas.filter(e => statusEntrega(e) === "pendente").length;
  if (pendentesDiscord) texto += `⏳ ${pendentesDiscord} ${pendentesDiscord === 1 ? "entrega" : "entregas"} aguardando aprovação do Comando.\n`;
  texto += `\n`;

  const completos = [];
  const devendo = [];
  for (const p of aprovados) {
    const resumo = resumoDiasMembro(porMembro.get(p.id) || [], estado.metas, semana);
    const total = resumo.hoje;
    const prog = progressoDe(total, estado.metas);
    const nomeComCargo = `${codigoMembro(p) ? codigoMembro(p) + " " : ""}${p.display_name}${nomePatente(p) ? ` (${nomePatente(p)})` : ""}`;
    const diasTxt = `📅 ${resumo.diasFechados}/${resumo.diasFarmDecorridos} dias`;
    if (prog.status === "completo") {
      completos.push(`✅ ${nomeComCargo} — ${diasTxt}`);
    } else if (estado.metas) {
      const faltas = RECURSOS
        .map(r => ({ r, falta: Math.max((estado.metas[r.chave] || 0) - (total[r.chave] || 0), 0) }))
        .filter(x => x.falta > 0)
        .map(x => `${x.r.emoji} ${x.falta}`)
        .join(" · ");
      devendo.push(`⚠️ ${nomeComCargo} — falta hoje ${faltas} (${prog.pct}%) · ${diasTxt}`);
    } else {
      devendo.push(`• ${nomeComCargo} — hoje ⛽ ${total.gasolina} · 🧪 ${total.sulfur} · 🪵 ${total.madeira}`);
    }
  }
  if (completos.length) texto += `Fecharam hoje:\n${completos.join("\n")}\n\n`;
  if (devendo.length) texto += `Devendo hoje:\n${devendo.join("\n")}\n`;
  if (!aprovados.length) texto += "Nenhum membro aprovado ainda.\n";

  await copiarComPrevia(texto, "ok-copiar", "Resumo copiado! É só colar no Discord. ✅");
});

// Copiar cobrança pro WhatsApp
el("btn-copiar-cobranca").addEventListener("click", async () => {
  const semana = semanaAtual();
  const aprovados = estado.todosPerfis.filter(p => p.approved && p.role !== "admin");
  const porMembro = new Map(aprovados.map(p => [p.id, []]));
  for (const e of estado.todasEntregas) {
    if (porMembro.has(e.user_id)) porMembro.get(e.user_id).push(e);
  }
  const eventoHoje = diaSemFarmHoje();
  const prazo = eventoHoje
    ? `🎉 *A Meta de Hoje não é obrigatória, foque no evento: ${eventoHoje.motivo || "evento do clã"}*`
    : "⏰ *A meta de hoje zera à meia-noite — o que não entregar hoje, perdeu.*";

  let texto = `💀 *DEAD FARM (DF) — FARM DE HOJE* (semana ${semana.texto})\n${prazo}\n`;
  if (estado.metas) {
    texto += `🎯 Meta diária: ⛽ ${estado.metas.gasolina} · 🧪 ${estado.metas.sulfur} · 🪵 ${estado.metas.madeira} por dia\n`;
  }
  const emDia = [];
  const devendo = [];
  for (const p of aprovados) {
    const resumo = resumoDiasMembro(porMembro.get(p.id) || [], estado.metas, semana);
    const total = resumo.hoje;
    const prog = progressoDe(total, estado.metas);
    const nomeComCargo = `${codigoMembro(p) ? codigoMembro(p) + " " : ""}${p.display_name}${nomePatente(p) ? ` (${nomePatente(p)})` : ""}`;
    const diasTxt = `📅 ${resumo.diasFechados}/${resumo.diasFarmDecorridos} dias fechados`;
    if (eventoHoje) {
      devendo.push(`• ${nomeComCargo} — hoje ⛽ ${total.gasolina} · 🧪 ${total.sulfur} · 🪵 ${total.madeira} · ${diasTxt}`);
    } else if (prog.status === "completo") {
      emDia.push(`✅ ${nomeComCargo} — ${diasTxt}`);
    } else if (estado.metas) {
      const faltas = RECURSOS
        .map(r => ({ r, falta: Math.max((estado.metas[r.chave] || 0) - (total[r.chave] || 0), 0) }))
        .filter(x => x.falta > 0)
        .map(x => `${x.r.emoji} ${x.falta}`)
        .join(" · ");
      devendo.push(`⚠️ ${nomeComCargo} — falta hoje ${faltas} · ${diasTxt}`);
    } else {
      devendo.push(`• ${nomeComCargo} — hoje ⛽ ${total.gasolina} · 🧪 ${total.sulfur} · 🪵 ${total.madeira}`);
    }
  }
  if (emDia.length) texto += `\nFecharam hoje:\n${emDia.join("\n")}\n`;
  if (devendo.length) texto += `\n${eventoHoje ? "Entregas de hoje" : "Devendo hoje"}:\n${devendo.join("\n")}\n`;
  if (!aprovados.length) texto += "\nNenhum membro aprovado ainda.\n";
  texto += `\nBora farmar, tropa! 💀 Registra a entrega no site: https://deadfarm.vercel.app`;

  await copiarComPrevia(texto, "ok-copiar", "Cobrança copiada! É só colar no WhatsApp. ✅");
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
      mostrarAviso("🔔 Nova entrega aguardando aprovação", "painel-aprovar-entregas");
    }
    if (payload.eventType === "UPDATE") {
      const antes = statusLocalEntrega(novo.id);
      if (!admin && novo.user_id === estado.usuario.id) {
        if (antes !== "aprovada" && novo.status === "aprovada") mostrarAviso("✅ Sua entrega foi aprovada!", "painel-historico");
        else if (antes !== "rejeitada" && novo.status === "rejeitada") mostrarAviso("❌ Sua entrega foi rejeitada. Fala com o Comando.", "painel-historico");
      }
      if (admin && novo.user_id !== estado.usuario.id && novo.status === "pendente" && antes && antes !== "pendente") {
        mostrarAviso("🔔 Uma entrega foi editada e aguarda aprovação", "painel-aprovar-entregas");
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

// ---------- Q4: guardas do realtime ----------
// 1) Realtime não remonta painel com formulário sujo ou edição em andamento.
// 2) Realtime não rouba scroll nem foco (preserva painel ativo, rolagem,
//    foco/seleção e o estado aberto/fechado dos <details>).
// 3) Realtime atualiza badges e rótulos com contagem sem trocar o painel ativo.
function kebabDataset(chave) { return chave.replace(/[A-Z]/g, m => "-" + m.toLowerCase()); }
function seletorControle(campo) {
  if (!campo) return "";
  if (campo.id) return `#${CSS.escape(campo.id)}`;
  const entradas = Object.entries(campo.dataset || {});
  if (!entradas.length) return "";
  return entradas.map(([k, v]) => `[data-${kebabDataset(k)}="${CSS.escape(v)}"]`).join("");
}
function valorControle(campo) {
  return campo.type === "checkbox" || campo.type === "radio" ? (campo.checked ? "1" : "0") : campo.value;
}
function definirValorControle(campo, valor) {
  if (campo.type === "checkbox" || campo.type === "radio") { campo.checked = valor === "1"; return; }
  if (campo.tagName === "SELECT" && ![...campo.options].some(o => o.value === valor)) return;
  if (campo.value !== valor) campo.value = valor;
}
function controlesDoApp() {
  return [...document.querySelectorAll("#tela-app input, #tela-app select, #tela-app textarea")];
}
// Controles cujo valor não pode se perder numa remontagem: campos de
// formulário + escolhas que antecedem uma ação (patente da aprovação,
// status da ficha) + o ID no Oxide da Minha ficha.
function controlesGuardados() {
  return [...document.querySelectorAll("#tela-app form input, #tela-app form select, #tela-app form textarea, #tela-app [data-patente-aprovacao], #tela-app [data-patente-seguidor], #tela-app [data-status-registro], #tela-app #meu-id-oxide")];
}
function atualizarBaseFormularios() {
  const base = {};
  for (const c of controlesGuardados()) {
    const s = seletorControle(c);
    if (s) base[s] = valorControle(c);
  }
  estado.baseFormularios = base;
}
function formularioSujo() {
  const base = estado.baseFormularios || {};
  for (const c of controlesGuardados()) {
    const s = seletorControle(c);
    if (s && s in base && base[s] !== valorControle(c)) return true;
  }
  return false;
}
function edicaoEmAndamento() {
  return Boolean(estado.editandoId) || Boolean(el("registro-id")?.value) || Boolean(el("patente-editando-id")?.value);
}
function chaveDetalhes(d) { return d.id || d.dataset.chaveDetalhes || ""; }
function capturarEstadoTela() {
  const valores = {};
  for (const c of controlesDoApp()) {
    const s = seletorControle(c);
    if (s) valores[s] = valorControle(c);
  }
  const ativo = document.activeElement;
  const dentroApp = Boolean(ativo && ativo.closest && ativo.closest("#tela-app"));
  const detalhes = {};
  document.querySelectorAll("#tela-app details").forEach(d => {
    const k = chaveDetalhes(d);
    if (k) detalhes[k] = d.open;
  });
  return {
    valores,
    focoSeletor: dentroApp ? seletorControle(ativo) : "",
    selecao: dentroApp && typeof ativo.selectionStart === "number" ? [ativo.selectionStart, ativo.selectionEnd] : null,
    detalhes,
    rolagem: window.scrollY,
    painel: document.querySelector(".painel:not(.oculto)")?.id || ""
  };
}
function restaurarEstadoTela(snap) {
  if (!snap) return;
  const base = estado.baseFormularios || {};
  for (const [seletor, valor] of Object.entries(snap.valores)) {
    // Campo guardado intocado fica com o valor recém-renderizado (ex.: meta
    // salva por outro oficial); campo tocado volta pro que a pessoa digitou.
    if (seletor in base && base[seletor] === valor) continue;
    const campo = document.querySelector(seletor);
    if (campo) definirValorControle(campo, valor);
  }
  document.querySelectorAll("#tela-app details").forEach(d => {
    const k = chaveDetalhes(d);
    if (k && k in snap.detalhes) d.open = snap.detalhes[k];
  });
  if (snap.focoSeletor) {
    const candidatos = [...document.querySelectorAll(snap.focoSeletor)];
    const campo = candidatos.find(c => c.closest(".painel")?.id === snap.painel) || candidatos[0];
    if (campo && document.activeElement !== campo) {
      campo.focus({ preventScroll: true });
      if (snap.selecao && typeof campo.setSelectionRange === "function") {
        try { campo.setSelectionRange(snap.selecao[0], snap.selecao[1]); } catch { /* campo sem seleção */ }
      }
    }
  }
  const painelAtual = document.querySelector(".painel:not(.oculto)")?.id || "";
  if (snap.painel && painelAtual === snap.painel && !estado.filaAncorou) window.scrollTo(0, snap.rolagem);
  estado.filaAncorou = false;
}
function renderizarComPreservacao(admin) {
  const snap = capturarEstadoTela();
  renderizarTudo(admin);
  restaurarEstadoTela(snap);
  atualizarBaseFormularios();
  estado.renderPendente = false;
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
  if (edicaoEmAndamento() || formularioSujo()) return true;
  const ativo = document.activeElement;
  return Boolean(ativo && ["INPUT", "SELECT", "TEXTAREA"].includes(ativo.tagName) && ativo.closest("#tela-app"));
}
function tentarRenderPendente() {
  if (!estado.renderPendente || interagindo()) return;
  estado.renderPendente = false;
  atualizarAoVivo();
}
document.addEventListener("focusout", () => { setTimeout(tentarRenderPendente, 60); });
document.addEventListener("input", () => { setTimeout(tentarRenderPendente, 60); });
document.addEventListener("change", () => { setTimeout(tentarRenderPendente, 60); });
document.addEventListener("click", () => { setTimeout(tentarRenderPendente, 120); });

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
      try {
        await carregarRankingDias(semana);
        estado.rankingErro = false;
      } catch (erroRankingMin) {
        console.error(erroRankingMin);
        estado.rankingErro = true;
      }
      await carregarLideranca(semana);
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
    estado.diasSemFarm = await carregarDiasSemFarm();
    try {
      await carregarRankingDias(semana);
      estado.rankingErro = false;
    } catch (erroRanking) {
      console.error(erroRanking);
      estado.rankingErro = true;
    }
    estado.metasAnteriores = await carregarMetasAnteriores(semana);
    estado.pendentesAntigas = await carregarPendentesAntigas(semana);
    await carregarLideranca(semana);
    finalizarAtualizacaoAoVivo(admin);
  } catch (erro) {
    console.error(erro);
  }
}

function finalizarAtualizacaoAoVivo(admin) {
  atualizarLinhaContexto();
  const assinatura = assinaturaAtual();
  const mudou = assinatura !== estado.assinaturaDados;
  estado.assinaturaDados = assinatura;
  if (mudou) {
    if (interagindo()) {
      // Q4 guarda 1: com formulário sujo/edição em andamento, a remontagem
      // espera — badges e rótulos atualizam já, sem trocar o painel ativo.
      estado.renderPendente = true;
    } else {
      // Q4 guarda 2: renderiza preservando painel ativo, scroll, foco e details.
      renderizarComPreservacao(admin);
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

let usuarioJaCarregado = null;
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
      usuarioJaCarregado = null;
      estado.perfil = null;
      pararAoVivo();
      mostrarTela("tela-auth");
      return;
    }
    // INITIAL_SESSION, SIGNED_IN e TOKEN_REFRESHED chegam juntos ou de tempos em tempos
    // para o mesmo usuário: os dados já estão carregados e o "ao vivo" mantém em dia.
    if (["INITIAL_SESSION", "SIGNED_IN", "TOKEN_REFRESHED"].includes(evento) && usuarioJaCarregado === estado.usuario.id) return;
    usuarioJaCarregado = estado.usuario.id;
    await carregarTudo();
  });
  const { data } = await sb.auth.getSession();
  if (!data.session) mostrarTela("tela-auth");
})();

// ---------- PWA: service worker + instalação ----------
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js")
      .then((reg) => reg.update())
      .catch(() => { /* sem SW o site segue normal */ });
  });
  // Versão nova assumiu o controle: recarrega uma vez pra aplicar na hora.
  let recarregou = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (recarregou) return;
    recarregou = true;
    location.reload();
  });
}
(function instalarApp() {
  const banner = el("banner-instalar");
  if (!banner) return;
  const jaInstalado = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if (jaInstalado) return;
  try { if (localStorage.getItem("df-instalar-fechado")) return; } catch { /* segue */ }
  let promptInstalar = null;
  const ehIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  window.addEventListener("beforeinstallprompt", (ev) => {
    ev.preventDefault();
    promptInstalar = ev;
    banner.classList.remove("oculto");
  });
  if (ehIOS) {
    el("banner-instalar-dica").textContent = "Toca em Compartilhar ⬆️ e depois em “Adicionar à Tela de Início”.";
    el("btn-instalar").classList.add("oculto");
    banner.classList.remove("oculto");
  }
  el("btn-instalar")?.addEventListener("click", async () => {
    if (!promptInstalar) return;
    promptInstalar.prompt();
    const escolha = await promptInstalar.userChoice.catch(() => null);
    if (escolha?.outcome === "accepted") banner.classList.add("oculto");
    promptInstalar = null;
  });
  el("btn-instalar-fechar")?.addEventListener("click", () => {
    banner.classList.add("oculto");
    try { localStorage.setItem("df-instalar-fechado", "1"); } catch { /* segue */ }
  });
  window.addEventListener("appinstalled", () => banner.classList.add("oculto"));
})();
