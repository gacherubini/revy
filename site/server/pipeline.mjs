// Dashboard routes for the Developer pipeline (/api/esteira/*). They only build the responses: who decides is criarEsteira
// (ops/pipeline/pipeline.mjs). Each function returns the JSON body or throws error(status, message); server.mjs handles
// owner, CSRF and origin, and the 404 with the module off.
import { join } from "node:path";
import { existsSync, readFileSync, readdirSync, lstatSync, realpathSync, statSync } from "node:fs";
import { lerAgentes } from "../../ops/agent/agents.mjs";
import { lerCliente, moduloLigado } from "../../ops/common/client.mjs";
import { pastaEsteira } from "../../ops/common/paths.mjs";
import { segredosPadrao, mascarar } from "../../ops/common/mask.mjs";
import { erro } from "../../ops/common/util.mjs";
import { cardDaConversa, cardsDaOrigem, cardsTerminados, evento, eventos, eventosDosCards, lerCard, listarCards, lugarNaFila, nasceuNoChat } from "../../ops/pipeline/cards.mjs";
import { ESTEIRA_PADRAO, TICKETS_JUNTOS, esforcosDoCard, podeMandarNaMain, modelosDaEsteira, nomeDoModeloDoCard } from "../../ops/pipeline/config.mjs";
import { CLAUDE_CODE, ehClaudeCodeOpencode } from "../../ops/agent/model.mjs";
import { lerContas } from "../../ops/claude-code/accounts.mjs";
import { achadosQueTravam, sobrasDaPR, situacaoDaPR, ESTADOS_COM_ESFORCO, PARADO_PELO_DONO, contaParada, comentariosAbertos, discordanciasAbertas, perguntaDeDesfazer } from "../../ops/pipeline/pipeline.mjs";
import { MAX_ANEXOS, NOME_GERADO } from "./attachments.mjs";
import { ROTAS_POST_DO_APP } from "./pipeline-apps.mjs";
import { localizarArquivo } from "./files.mjs";
import { CONFERENCIAS, DA_REVISAO, MAX_DESIGN, ehFecho, lerQa, lerReview, lerTickets, precisa } from "../../ops/pipeline/stages.mjs";
import { fraseDoAviso } from "../../ops/pipeline/toolchains.mjs";
import { comFontes } from "../../ops/pipeline/view-screen.mjs";
import { avisoInterno, linhaDaEtapa } from "../../ops/pipeline/voice.mjs";
import { cardDaEspera, ehEspera } from "../../ops/pipeline/place.mjs";
import { FRASE_DA_ESPERA } from "../../ops/pipeline/heavy-turn.mjs";
import { caminhosDasTarefas } from "../../ops/pipeline/path.mjs";
import { acaoDe, avisosDoCard, desdeQuando, papeisDe } from "../../ops/pipeline/chat-conversation.mjs";
import { criarConfirmacoes } from "../../ops/pipeline/confirmations.mjs";
import { relidosDaSeguranca } from "../../ops/pipeline/verification.mjs";
import { comentariosDoHtml, versaoDoPlano } from "../../ops/pipeline/plan.mjs";
import { ABRA_O_PLANO, PLANO_MUDOU, planoDoDono, versaoVista } from "../../ops/pipeline/owner-plan.mjs";
import { limpo, soVisivel } from "../../ops/common/invisible.mjs";
import { algumChatLigado, chatLigado } from "../../ops/pipeline/tasks-tools.mjs";
import { entregasDoCard, tituloDaEntrega } from "../../ops/pipeline/deliveries.mjs";
import { ESPERAS_SEM_HORA } from "../../ops/operations/deploy-state.mjs";
import { comoLigarOTerminal } from "../../ops/operations/terminal.mjs";
import { enxuto, nivelDo, podeTrocarNivel } from "../../ops/pipeline/level.mjs";
import { contagemDosCards, modoDoCard, progressoDoCard, voltaAberta } from "../../ops/pipeline/progress.mjs";
import { TIPOS_DA_VEZ, TIPOS_DO_HISTORICO, gastosSemEspera, perfilDoCard, pesosDe, tempoDoCard } from "../../ops/pipeline/time.mjs";
import { timeStrip } from "../../ops/pipeline/time-strip.mjs";

import { teamKey, teamVersion } from '../public/team-dismiss.mjs';

export const ROTAS_POST_ESTEIRA = Object.freeze([
  "/api/esteira/criar", "/api/esteira/responder", "/api/esteira/mensagem", "/api/esteira/na-frente", "/api/esteira/parar", "/api/esteira/aprovar", "/api/esteira/mudar",
  "/api/esteira/cancelar", "/api/esteira/main", "/api/esteira/arrumar", "/api/esteira/decidir", "/api/esteira/retomar",
  "/api/esteira/comentario", "/api/esteira/nivel", "/api/esteira/conferido", "/api/esteira/publicar", "/api/esteira/esforco", "/api/esteira/conta", "/api/esteira/ordem", "/api/esteira/confirmacao", "/api/esteira/plano-visto",
  ...ROTAS_POST_DO_APP,
]);
const NADA_ESPERANDO = "Não há nada esperando.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDEM = ["grill", "produto", "design", "aprovacao", "dev", "review", "seguranca", "qa", "pr"];
const SEMPRE = new Set(["aprovacao", "pr"]);
const MAX_AVISOS = 10;
const MAX_ANDAMENTO = 60;
// Only image, simple name, without slash or "..": what the screenshot route serves from inside the card's prints/.
const NOME_DO_PRINT = /^[A-Za-z0-9_][\w.-]{0,79}\.(png|jpe?g|webp)$/i;
const TIPO_DO_PRINT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const LIMITE_PRINT = 20 * 1024 * 1024;
const SEM_TELA = "Este card não tem tela.";
// The events the list reads from each open card: the question, comments, progress, mode and time.
const DA_LISTA = [...new Set(["pergunta", "pergunta-expirou", "resposta", "etapa", "retomado", "comentario-terceiro", "comentario-atendido", "comentario-ignorado",
  "concluida", "aprovado", "entregas", "subcard", "checagem", "gasto", "barrou", "reprovou", "qa", "review", "seguranca", "volta", "mudou", "nivel", "pr", "discordancia", "decisao", "travou", ...TIPOS_DA_VEZ])];
const VALE_O_HISTORICO = 10 * 60_000;
const FECHADOS = ["feito", "cancelado"];

// Card questions without a stored answer, in the order asked. Also holds after a restart (comes from the diary).
function perguntasAbertas(lidos) {
  const respondidas = new Set(lidos.filter((e) => e.tipo === "resposta").map((e) => e.dados?.id));
  return lidos.filter((e) => e.tipo === "pergunta" && !respondidas.has(e.dados?.id))
    .map((e) => ({ id: e.dados?.id, perguntas: e.dados?.perguntas ?? [], ...(e.dados?.expiraEm && { expiraEm: e.dados.expiraEm }) }));
}

// With the card running by itself (`fazendo`), only the current round's question counts: one of a finished round has nobody to hear it.
// Stuck, only the undo question (QA wants to undo what the owner asked): the card waits for it.
function perguntaDo(card, lidos) {
  if (card.estado === "travou") {
    const p = perguntaDeDesfazer(card, lidos);
    return p ? perguntasAbertas([p])[0] : null;
  }
  if (card.estado !== "grill" && card.estado !== "fazendo") return null;
  return perguntasAbertas(card.estado === "grill" ? lidos : lidos.slice(lidos.findLastIndex((e) => e.tipo === "etapa") + 1)).at(-1) ?? null;
}

// The sum of the `gasto` events (one per `claude` process): { ms, entrada, cacheLido, cacheEscrito, saida }, or null without any with a number.
const CAMPOS_DO_GASTO = ["ms", "entrada", "cacheLido", "cacheEscrito", "saida"];
function somaDoGasto(lista) {
  const numero = (v) => Number.isFinite(v) && v >= 0;
  const validos = lista.filter((d) => d && typeof d === "object" && CAMPOS_DO_GASTO.some((c) => numero(d[c])));
  if (!validos.length) return null;
  return Object.fromEntries(CAMPOS_DO_GASTO.map((c) => [c, validos.reduce((s, d) => s + (numero(d[c]) ? d[c] : 0), 0)]));
}

// The same per stage, in the order they appeared, to compare the modes: [{ etapa, ms, tokens }]. `resposta` is what it spent
// answering the owner. There is no cost: `claude` runs on the subscription, and the event brings no price.
function gastoPorEtapa(gastos) {
  const etapas = [...new Set(gastos.map((g) => g?.etapa).filter((e) => typeof e === "string"))];
  return etapas.flatMap((etapa) => {
    const g = somaDoGasto(gastos.filter((x) => x?.etapa === etapa));
    return g ? [{ etapa, ms: g.ms, tokens: g.entrada + g.cacheLido + g.cacheEscrito + g.saida }] : [];
  });
}

// The card with the PR ready (or done) that went back to Dev only to answer the owner's message: the last round is theirs, with the
// messages (`ids`), and no code changed since. The top stays on the real stage; if the round changes code, "changed" is stored,
// the check comes and the card shows Do again. The Send to main conflict comes back without `ids`: it is work, not a reply.
const DE_PRONTO = ["pr-pronta", "conferir", "feito"];
export function respondendoAoDono(card, todos = []) {
  if (card?.etapa !== "dev" || (card.estado !== "na-fila" && card.estado !== "fazendo")) return false;
  const i = todos.findLastIndex((e) => e?.tipo === "volta");
  const v = todos[i]?.dados;
  return v?.origem === "dono" && DE_PRONTO.includes(v.de) && Array.isArray(v.ids) && v.ids.length > 0 && !todos.slice(i + 1).some((e) => e?.tipo === "mudou");
}

// `gastos`: the data of the gasto events; each stage carries the summed `ms` of its processes, when there are. `respondendo`: respondendoAoDono.
// `todos`: the card's events. Review and Security run together: with the card in one of them, each one's state comes from what it already wrote.
export function etapasDoCard(card, esteira, gastos = [], respondendo = false, todos = []) {
  const ligadas = esteira?.etapas ?? {};
  const curto = enxuto(card), rapida = nivelDo(card) === "rapida";
  const atual = ORDEM.indexOf(card.etapa);
  // Check: it is already on main and live, only the owner's look is left. A question answered in the middle leaves the stage in dev, but nothing is missing.
  const terminou = respondendo || card.estado === "feito" || card.estado === "pr-pronta" || card.estado === "conferir";
  const naRevisao = DA_REVISAO.includes(card.etapa);
  const fechou = (etapa) => todos.some((e) => ehFecho(e, etapa));
  const passouAgora = (etapa) => todos.findLast((e) => ehFecho(e, etapa) || (e.tipo === "etapa" && (e.dados?.etapa === etapa || e.dados?.etapa === "dev")))?.tipo === etapa;
  return ORDEM.map((etapa, i) => {
    let estado;
    if (etapa === "seguranca" && i !== atual && !precisa(card, etapa, ligadas)) estado = "pulada";
    // A card finished before the stage existed: it did not run.
    else if (etapa === "seguranca" && terminou && !fechou(etapa)) estado = "pulada";
    else if (etapa !== "seguranca" && !SEMPRE.has(etapa) && ligadas[etapa] !== true) estado = "pulada";
    // The stage the card is in appears even if the level switched mid-stage skips it.
    else if (i !== atual && curto && (etapa === "produto" || etapa === "design")) estado = "pulada";
    else if (i !== atual && rapida && (etapa === "aprovacao" || etapa === "qa")) estado = "pulada";
    else if (etapa === "design" && card.tela === false) estado = "pulada";
    else if (terminou) estado = "feita";
    else if (naRevisao && DA_REVISAO.includes(etapa)) estado = passouAgora(etapa) ? "feita" : "agora";
    else if (i === atual) estado = "agora";
    // A card from before this order reaches QA without the review.
    else if (card.etapa === "qa" && DA_REVISAO.includes(etapa)) estado = fechou(etapa) ? "feita" : "falta";
    else estado = atual >= 0 && i < atual ? "feita" : "falta";
    const ms = somaDoGasto(gastos.filter((g) => g?.etapa === etapa && Number.isFinite(g.ms)))?.ms;
    return { etapa, estado, ...(ms !== undefined && { ms }) };
  });
}

function lerArquivo(pasta, nome) {
  try { return readFileSync(join(pasta, nome), "utf8"); } catch { return ""; }
}

// The image names in prints/ (only those the screenshot route would serve). Without folder, empty list.
function listarPrints(pasta) {
  try { return readdirSync(join(pasta, "prints")).filter((n) => NOME_DO_PRINT.test(n) && !n.includes("..")).sort(); } catch { return []; }
}

// The design.html the design route would serve: a common file up to the cap, without a symbolic link on the path (neither the card
// nor the file). Otherwise null. Read only: does not create the card folder.
function designDoCard(raiz, numero) {
  const base = pastaEsteira(raiz), n = String(numero), arquivo = join(base, n, "design.html");
  try {
    if (lstatSync(join(base, n)).isSymbolicLink()) return null;
    const st = lstatSync(arquivo);
    if (st.isSymbolicLink() || !st.isFile() || st.size > MAX_DESIGN) return null;
    if (realpathSync(arquivo) !== join(realpathSync(base), n, "design.html")) return null;
    return arquivo;
  } catch { return null; }
}

// `arquivo`: the design.html the route would serve, or null. If it vanishes between the check and the stat, there is no screen.
function comTela(arquivo) {
  if (!arquivo) return { design: false };
  try { return { design: true, designVersao: Math.trunc(statSync(arquivo).mtimeMs) }; } catch { return { design: false }; }
}

// The dashboard clock calls this every minute: with the module turned off at runtime, nothing is dispatched.
// Without shell (`terminal: false`: the desktop app without Full access, an installation by terminal where nobody said yes, or Docker where someone turned
// it off) the Developer appears but does not run: the stages use free Bash on this computer. Opening the chat shows the sentence, with the way of this
// installation, and writing returns 409 with it. The dashboard only says how: turning it on is the person's, on the computer.
export function semAcesso(raiz, env = process.env) {
  const { onde, comando } = comoLigarOTerminal({ raiz, env });
  if (onde === "app") return SEM_ACESSO;
  return onde === "docker"
    ? `O Desenvolvedor está desligado, porque o terminal foi desligado neste Docker, e ele roda comandos, testes e git. Para ligar, rode na pasta do docker-compose.yml: ${comando}`
    : `O Desenvolvedor está desligado nesta instalação: ele roda comandos, testes e git no computador do Revy Agents. Para ligar, abra o terminal desse computador e rode: ${comando}`;
}
export const SEM_ACESSO = "O Desenvolvedor precisa do Acesso completo: ele roda comandos, testes e git neste computador. Para ligar, clique no ícone do Revy Agents perto do relógio e escolha \"Acesso completo…\".";
const comAcesso = (raiz) => lerCliente(raiz).terminal === true;

const podeDespachar = (raiz) => moduloLigado("desenvolvedor", raiz) && comAcesso(raiz);
export function tiqueSeLigado(esteira, raiz) {
  if (!esteira || !podeDespachar(raiz)) return null;
  return esteira.tique();
}

// The start: reopens what the restart cut and only then turns on the dispatcher. Without Full access nothing reopens (the pipeline's claude
// has free Bash); the clock tries again when it is turned on, and also if the recovery fails (database down).
export function ligarEsteira(esteira, raiz, { intervalo = 60_000 } = {}) {
  let desligar = null, fechado = false, tentando = false;
  const subir = async () => {
    if (desligar || fechado || tentando || !podeDespachar(raiz)) return;
    tentando = true;
    try {
      await esteira.recuperar();
      if (!fechado) desligar = ligarDespachante(esteira, raiz, { intervalo });
      clearInterval(relogio);
    } catch (e) { console.error(`Painel: a esteira não recuperou: ${e?.message ?? e}`); } finally { tentando = false; }
  };
  const relogio = setInterval(subir, intervalo);
  relogio.unref?.();
  subir();
  return () => { fechado = true; clearInterval(relogio); desligar?.(); };
}

// The dashboard dispatcher, after the recovery: the queue moves at once (the card entering the queue, the slot freeing up) and the 1 min
// clock stays as a net (cards at the limit, PRs, what the immediate round did not catch). Returns what stops both.
export function ligarDespachante(esteira, raiz, { intervalo = 60_000 } = {}) {
  esteira.naHora?.(() => podeDespachar(raiz));
  const relogio = setInterval(() => { tiqueSeLigado(esteira, raiz); }, intervalo);
  relogio.unref?.();
  return () => { clearInterval(relogio); esteira.naHora?.(null); };
}

// Measuring the computer already counts as `folga`, for about a second before the turn comes: a wait this short is not shown.
const MEDINDO_MS = 2000;

// `deploy`: the engine deploy reader ({ repo, situacao, publicarAgora }, ops/operations/deploy-state.mjs); without it there is no "Publish now".
// `vez`: the queue of the heavy turn (ops/pipeline/heavy-turn.mjs), the same the pipeline uses; without it no card waits for it.
export function criarRotasEsteira({ raiz, banco, esteira, claudeCode, deploy = null, env = process.env, apps = null, sino = null, vez = null }) {
  // The wait of a card for its turn to test, read live from the queue: { frase, tipo, desde }, or null. With a question open, the question is what counts.
  // A ready PR only waits while it goes to main.
  const esperaDaVez = (c, pergunta) => {
    if (pergunta || !(["fazendo", "grill"].includes(c.estado) || esteira.fase?.(c.numero)?.nome === "main")) return null;
    const s = vez?.situacao(c.numero), frase = FRASE_DA_ESPERA[s?.espera];
    return frase && !(s.espera === "folga" && Date.now() - s.desde < MEDINDO_MS) ? { frase, tipo: s.espera, desde: s.desde } : null;
  };
  // The commit of the card that went into the engine main and is not live yet; otherwise null (another repo goes through another deploy).
  const commitNoDeploy = async (c, todos) => {
    const i = todos.findLastIndex((e) => e.tipo === "entrou");
    const entrou = todos[i]?.dados;
    if (!deploy || !entrou?.commit || todos.slice(i + 1).some((e) => e.tipo === "no-ar")) return null;
    const motor = await deploy.repo();
    return motor && motor.toLowerCase() === String(entrou.repo ?? c.repo).toLowerCase() ? entrou.commit : null;
  };
  // The wait read live from the deploy (the diary line is written once): the screen decides the button from it. Without a scheduled time
  // (waiting for the tests, tests that failed), the phase comes in place of the time.
  const esperaAoVivo = async (c, todos) => {
    try {
      const commit = await commitNoDeploy(c, todos);
      const s = commit ? await deploy.situacao(commit) : null;
      if (s?.fase === "segurando") return { sha: s.sha, sobeAs: s.sobeAs.toISOString() };
      return ESPERAS_SEM_HORA.has(s?.fase) ? { sha: s.sha, fase: s.fase } : null;
    } catch { return null; }
  };
  // "Publish now": one request at a time, so two clicks together do not put the line twice.
  let filaDoPublicar = Promise.resolve();
  const publicarJa = async (numero) => {
    const c = Number.isSafeInteger(numero) && numero > 0 ? await lerCard(banco, numero) : null;
    if (!c) throw erro(404, "Card não encontrado.");
    const todos = await eventos(banco, c.numero);
    const commit = await commitNoDeploy(c, todos);
    const r = commit ? await deploy.publicarAgora(commit) : { publicou: false };
    if (!r.publicou) throw erro(409, NADA_ESPERANDO);
    const chave = `publicar:${r.sha}`;
    if (!todos.some((e) => e.tipo === "andamento" && e.dados?.chave === chave)) await evento(banco, c.numero, "andamento", { chave, texto: "Publicando agora, pedido do dono." });
    return { card: c, disparou: r.disparou, ...(!r.disparou && { aviso: "Pedido gravado. Sobe na próxima volta do relógio, em até 1 minuto." }) };
  };
  const publicar = (numero) => {
    const vez = filaDoPublicar.then(() => publicarJa(numero));
    filaDoPublicar = vez.catch(() => {});
    return vez;
  };
  // Dashboard attachments (already saved by /api/arquivos/enviar): only a name the server generated, in the requester's area. The pipeline receives paths.
  const comAnexos = (pessoa, nomes) => {
    if (nomes === undefined || nomes === null) return {};
    if (!Array.isArray(nomes) || nomes.length > MAX_ANEXOS || nomes.some((n) => typeof n !== "string" || !NOME_GERADO.test(n))) throw erro(400, "Anexos inválidos.");
    const anexos = [...new Set(nomes)].map((n) => localizarArquivo(raiz, pessoa, n));
    if (anexos.some((a) => !a)) throw erro(400, "Anexos inválidos.");
    return anexos.length ? { anexos: anexos.map((a) => a.caminho) } : {};
  };
  // Third-party comments waiting for Attend or Ignore. Only a ready PR receives them; the tests' fake pipeline may return something else.
  const pendentesDe = async (numero) => { const l = await esteira.comentariosPendentes(numero); return Array.isArray(l) ? l : []; };
  // What each finished card took (perfilDoCard), reread at most every 10 min. After the first time, the reread is in the
  // background. Without it (database failed), the time falls to short, medium or long.
  let historia = null, lendo = null;
  const lerHistorico = () => (lendo ??= (async () => {
    try {
      const feitos = await cardsTerminados(banco), lidos = await eventosDosCards(banco, feitos.map((c) => c.numero), TIPOS_DO_HISTORICO);
      historia = { em: Date.now(), perfis: feitos.map((c) => perfilDoCard(c, lidos.get(c.numero))).filter(Boolean).sort((a, b) => a.fim - b.fim) };
    } catch (e) { console.error(`Painel: não li o histórico dos cards: ${e?.message ?? e}`); } finally { lendo = null; }
    return historia?.perfis ?? [];
  })());
  const historico = () => {
    if (!historia) return lerHistorico();
    if (Date.now() - historia.em > VALE_O_HISTORICO) lerHistorico();
    return historia.perfis;
  };
  // How many parts the plan has, or null. In the list, spec.md is only reread when the card changes (`atualizado`); in the open card, `spec` already came.
  const planos = new Map();
  const partesDoPlano = (c, spec) => {
    if (spec !== undefined) return lerTickets(spec).length || null;
    if (FECHADOS.includes(c.estado) || c.estado === "pr-pronta" || c.etapa === "grill") return null;
    const quando = String(new Date(c.atualizado).getTime());
    if (planos.get(c.numero)?.quando !== quando) planos.set(c.numero, { quando, partes: lerTickets(lerArquivo(join(pastaEsteira(raiz), String(c.numero)), "spec.md")).length || null });
    return planos.get(c.numero).partes;
  };
  // What the bar, mode and time need besides the card and events: the agent's enabled stages, the plan and the history.
  // A cancelled card has no progress.
  const andamentoDoCard = (c, lidos, { bloco, perfis, pergunta, parado, spec, espera }) => {
    const respondendo = respondendoAoDono(c, lidos), fase = esteira.fase?.(c.numero)?.nome ?? null, ligadas = bloco?.etapas;
    const partes = partesDoPlano(c, spec), pesos = new Map();
    const doNivel = (nivel) => { if (!pesos.has(nivel)) pesos.set(nivel, pesosDe(perfis, { nivel, antesDe: c.criado ?? null })); return pesos.get(nivel); };
    return {
      progresso: c.estado === "cancelado" ? null : progressoDoCard({ card: c, eventos: lidos, partes, pesos: doNivel, fase, pergunta, parado, respondendo, espera: espera?.frase }),
      modo: modoDoCard(c, lidos),
      tempo: pergunta || respondendo ? null : tempoDoCard({ card: c, eventos: lidos, ligadas, partes, historico: perfis }),
    };
  };
  // Switching the Claude account: only with more than one, on a task that uses it and has not closed. DeepSeek and Ember do not use it.
  const usaConta = (c) => !ehClaudeCodeOpencode(c.modelo);
  const podeTrocarConta = (c) => usaConta(c) && ESTADOS_COM_ESFORCO.includes(c.estado) && lerContas(raiz).contas.length > 1;
  // What the "Switch account" menu shows: the accounts, each one's login and stored use, like the chat selector.
  const contasDoCard = async (numero, dono) => {
    const c = /^[1-9]\d{0,8}$/.test(numero) ? await lerCard(banco, Number(numero)) : null;
    if (!c || c.pessoa !== dono || !usaConta(c)) throw erro(404, "Card não encontrado.");
    return { atual: c.conta ?? "pessoal", contas: (await claudeCode.contas()).map(({ nome, estado, limites }) => ({ nome, estado, limites })) };
  };
  // `lidos`: the card events, already read (all, or those of the list, DA_LISTA). `comentarios`: the third-party ones waiting for the owner.
  const resumo = (c, lidos, { comentarios, ...mais }) => {
    const pergunta = perguntaDo(c, lidos), parado = c.estado === "travou" && c.motivo === PARADO_PELO_DONO, espera = esperaDaVez(c, pergunta);
    return {
      numero: c.numero, titulo: c.titulo, repo: c.repo, projeto: c.projeto ?? null, modelo: c.modelo ?? null, modeloNome: nomeDoModeloDoCard(c.modelo), esforco: c.esforco ?? null,
      // The effort changes mid-card (the model does not): those of the card model, while it has not closed.
      esforcos: esforcosDoCard(c.modelo), podeTrocarEsforco: ESTADOS_COM_ESFORCO.includes(c.estado), estado: c.estado, etapa: c.etapa, volta: c.volta, conta: c.conta,
      // `contaParada` ('limite' | 'login' | null): the notice gets the switch button.
      podeTrocarConta: podeTrocarConta(c), contaParada: contaParada(c, lidos),
      motivo: c.motivo, retomarEm: c.retomarEm ?? null, pr: c.pr, conversa: c.conversa, atualizado: c.atualizado, agente: c.agente, origem: c.origem ?? null, noChat: nasceuNoChat(c), lugar: lugarNaFila(c),
      // In the queue behind a card that touches the same files: its number.
      esperandoCard: c.estado === "na-fila" ? cardDaEspera(c.motivo) : null,
      // Why it waits: for the heavy turn, with the stage open ({ frase, tipo: "vez" | "folga", desde } in ms), or in the queue, whatever the reason (place.mjs).
      espera: espera ?? (c.estado === "na-fila" && ehEspera(c.motivo) ? { frase: c.motivo } : null),
      // Stopped by the owner's Stop: the screen says "Stopped" and not "Stuck" (the state is the same: the message or Resume go on).
      parado,
      esperandoVoce: c.estado === "spec-para-aprovar" || c.estado === "travou" || c.estado === "conferir" || pergunta !== null || comentarios.length > 0,
      // progresso { pct, corrigindo, frase }, modo { nivel, motivo, por } and tempo { tipo, ... }: ops/pipeline/progress.mjs and time.mjs.
      ...andamentoDoCard(c, lidos, { ...mais, pergunta: pergunta !== null, parado, espera }),
      // Who has the task and what it waits for from the owner (chat-conversation.mjs). `entregou`: the last check that closed, for the ready task to say whom it came from.
      papeis: papeisDe(c, lidos), entregou: lidos.findLast((e) => CONFERENCIAS.includes(e.tipo))?.tipo ?? null,
      acao: acaoDe(c, { pergunta, parado, decidir: c.estado === "travou" && discordanciasAbertas(lidos).length > 0, comentarios: comentarios.length > 0 }),
      podeParar: c.estado !== "cancelado" && esteira.podeParar?.(c.numero, c) === true, podeTrocarNivel: podeTrocarNivel(c) && esteira.fase?.(c.numero)?.nome !== "pr",
    };
  };

  // The events of the list cards, kept between two reads: the screen rereads every 10 s and almost no card changed. Only those
  // with a different `marca` (or without one) go to the database. A closed card brings only the `nivel` ones.
  const guardados = new Map();
  const eventosDaLista = async (lista) => {
    const chave = (c) => (c.marca ? `${FECHADOS.includes(c.estado) ? "fechado" : "aberto"}:${c.marca}` : null);
    const mudaram = lista.filter((c) => !chave(c) || guardados.get(c.numero)?.chave !== chave(c));
    const [fechados, abertos] = [true, false].map((f) => mudaram.filter((c) => FECHADOS.includes(c.estado) === f).map((c) => c.numero));
    const novos = await eventosDosCards(banco, abertos, DA_LISTA, { soNivel: fechados, manter: ["perguntas"] });
    for (const c of mudaram) guardados.set(c.numero, { chave: chave(c), lidos: novos.get(c.numero) });
    return new Map(lista.map((c) => [c.numero, guardados.get(c.numero).lidos]));
  };

  // At most two queries for the whole list, whatever its size: the cards and the events of those that changed.
  async function cards(consulta) {
    const agente = consulta.get("agente");
    const lista = await listarCards(banco, { ...(agente && { agente }), marca: true });
    const [lidos, perfis] = await Promise.all([eventosDaLista(lista), historico()]);
    const agentes = lista.length ? lerAgentes(raiz) : {};
    const saida = lista.map((c) => {
      const doCard = lidos.get(c.numero);
      return resumo(c, doCard, { bloco: agentes[c.agente]?.esteira ?? null, perfis, comentarios: c.estado === "pr-pronta" ? comentariosAbertos(doCard) : [] });
    });
    return { cards: saida, resumo: contagemDosCards(saida) };
  }

  // The tasks requested in a chat conversation and their notices (ops/pipeline/chat-conversation.mjs). Only those of the reader; a conversation
  // without a task returns both lists empty.
  async function conversa(consulta, dono) {
    const id = consulta.get("conversa") ?? "";
    if (!UUID.test(id)) throw erro(400, "Conversa inválida.");
    const lista = await cardsDaOrigem(banco, id.toLowerCase(), { pessoa: dono });
    // The one to approve may be from a task born in another conversation: it does not come in `tarefas`, and the plan goes in the confirmation itself.
    const esperando = await Promise.all((await confirmacoes.abertas({ pessoa: dono, conversa: id.toLowerCase() })).map(async (x) => (
      x.tipo !== "aprovar" || lista.some((c) => c.numero === x.numero) ? x : { ...x, plano: planoNoChat(await lerCard(banco, x.numero), await eventos(banco, x.numero)) })));
    // `agora`: the screen puts the speech that just came from it in time order, and the device clock may be wrong.
    const agora = new Date().toISOString();
    // `deCard`: the conversation is a card's, with its screen.
    if (!lista.length) return { agora, tarefas: [], avisos: [], confirmacoes: esperando, ...((await cardDaConversa(banco, id.toLowerCase())) && { deCard: true }) };
    const [lidos, perfis] = await Promise.all([eventosDosCards(banco, lista.map((c) => c.numero), [...DA_LISTA, "fato", "main", "entrou", "no-ar", "leitura-pr"], { manter: ["perguntas", "respostas", "achados", "daSeguranca"] }), historico()]);
    const agentes = lerAgentes(raiz), regras = lerCliente(raiz).esteira, segredos = segredosPadrao(), limpar = (t) => mascarar(String(t), segredos);
    const tarefas = [], avisos = [];
    for (const c of lista) {
      const doCard = lidos.get(c.numero), pergunta = perguntaDo(c, doCard);
      const comentarios = c.estado === "pr-pronta" ? comentariosAbertos(doCard) : [];
      const r = resumo(c, doCard, { bloco: agentes[c.agente]?.esteira ?? null, perfis, comentarios }), dela = avisosDoCard(c, doCard, { pergunta, limpar });
      tarefas.push({ ...r, desde: desdeQuando(c, doCard, { acao: r.acao, avisos: dela }), motivo: r.motivo ? limpar(r.motivo) : null, ...envioDe(c, doCard, regras), indoParaMain: esteira.fase?.(c.numero)?.nome === "main",
        ...(c.estado === "spec-para-aprovar" && { plano: planoNoChat(c, await eventos(banco, c.numero)) }),
        sobras: sobrasNaTela(c, doCard, agentes[c.agente]?.esteira), travando: c.estado === "travou" && !r.parado ? travandoNaTela(c, await eventos(banco, c.numero)) : null });
      avisos.push(...dela);
    }
    return { agora, tarefas, avisos: avisos.sort((a, b) => new Date(a.quando) - new Date(b.quando)), confirmacoes: esperando, ...(apps && { apps: await apps.dosCards(lista, dono) }) };
  }
  // The ready PR for the screen: { prCommit, lida, testes, conflito } and whether "Send to main" shows, the same rule in every place that has the button.
  // `aceitaMain`: does this repo take a direct push. The commit goes back in the tap; the pipeline reads GitHub again there.
  function envioDe(c, lidos, regras) {
    const s = situacaoDaPR(c, lidos), aceitaMain = podeMandarNaMain(c.repo, regras);
    return { ...s, aceitaMain, podeMandarNaMain: Boolean(s.prCommit) && aceitaMain && s.conflito === "limpo" && s.testes.pode };
  }
  // What was left from the review on the ready PR (sobrasDaPR), for the owner to decide: { commit, total, itens }, those worth fixing first.
  function sobrasNaTela(c, lidos, bloco) {
    const s = sobrasDaPR(c, lidos, bloco?.etapas);
    if (!s) return null;
    const ordem = [true, null, false], itens = paraODono(s.leves.flatMap((l) => l.itens));
    return { commit: s.commit, total: s.total, itens: itens.sort((a, b) => ordem.indexOf(a.vale) - ordem.indexOf(b.vale)) };
  }
  // Findings as the owner reads them: the reviewer's line for them; without it (`vale` null), the finding text as it was written.
  function paraODono(achados) {
    const limpar = semSegredo();
    return achados.map(({ texto, dono }) => (dono ? { texto: limpar(dono.texto), vale: dono.vale, motivo: limpar(dono.motivo) } : { texto: limpar(texto), vale: null, motivo: null }));
  }
  function semSegredo() { const segredos = segredosPadrao(); return (t) => mascarar(limpo(t), segredos); }
  // What holds the stuck task (achadosQueTravam): { discorda, texto, falta }. `falta`: Dev's reason when it contests the review; null when it tried
  // and could not close it, and the screen says what to do.
  function travandoNaTela(c, todos) {
    const r = achadosQueTravam(c, todos); if (!r) return null;
    return { discorda: r.discorda, texto: paraODono(r.itens).map((i) => i.texto).join("\n"), falta: r.itens.map((i) => i.porque).filter(Boolean).map(semSegredo()).join("\n") || null };
  }
  // What Dev is solving alone now, for the popup: the conflict with main ({ arquivos, sobras }: how many small findings wait) or what the review found.
  function corrigindoNaTela(c, todos, bloco) {
    const v = voltaAberta(c, todos), itens = Array.isArray(v?.itens) ? v.itens : [];
    if (v?.origem === "conflito") return { origem: "conflito", arquivos: itens.map(semSegredo()), sobras: sobrasDaPR({ ...c, estado: "pr-pronta" }, todos, bloco?.etapas)?.total ?? 0 };
    if (v?.origem !== "review" || !itens.length) return null;
    const graves = itens.filter((i) => i?.bloqueante !== false);
    return { origem: "review", pedido: v.soLeves === true, itens: paraODono(graves.length ? graves : itens) };
  }
  // The chat card shows only the parts of the plan waiting for the owner. The `versao`, the same as the popup's, is what the card's Approve sends back:
  // it comes from the same read of the parts and of all the task events (`lidos`). Without plan text in the folder there is no version, nor anything to approve.
  function planoNoChat(c, lidos) {
    const p = planoDoDono({ raiz, card: c, lidos }), { spec, decisoes } = p.arquivos;
    return { partes: lerTickets(spec ?? "").map(tituloDaEntrega), ...((spec || decisoes) && { versao: versaoDoPlano(p) }) };
  }
  // What the chat proposed and waits for the owner to confirm. Fulfilling uses the same routes below.
  const confirmacoes = criarConfirmacoes({ raiz, banco, duvidaDe: async (c) => perguntaDo(c, await eventos(banco, c.numero)), escrever: (...a) => rotas.escrever(...a) });

  // The plan Approve counts for, whole (owner-plan.mjs): the popup shows everything here. `comentariosNaTela`: what the Designer's screen
  // has written in comments and does not show. Only while it waits for the owner.
  function planoParaAprovar(c, pasta, lidos) {
    if (c.estado !== "spec-para-aprovar" || !pasta) return null;
    const p = planoDoDono({ raiz, card: c, lidos });
    return { versao: versaoDoPlano(p), pedido: p.pedido, decisoes: p.arquivos.decisoes ?? "", spec: p.arquivos.spec ?? "", anexos: p.anexos.map((a) => ({ nome: soVisivel(a.nome), tamanho: a.tamanho })), comentariosNaTela: comentariosDoHtml(p.arquivos.design),
      instrucoes: p.instrucoes ?? "", falas: p.falas, voltas: p.voltas };
  }
  // The yes counts for the version of the plan that was on screen, in the popup or chat card. Without a version, only a task not born from chat passes.
  async function conferirPlano(d) {
    const n = Number(d.numero), c = Number.isSafeInteger(n) && n > 0 ? await lerCard(banco, n) : null;
    if (!c || c.estado !== "spec-para-aprovar" || (d.versao === undefined && !nasceuNoChat(c))) return;
    if (d.versao === undefined) throw erro(409, ABRA_O_PLANO(n));
    if (d.versao !== versaoDoPlano(planoDoDono({ raiz, card: c, lidos: await eventos(banco, n) }))) throw erro(409, PLANO_MUDOU);
  }

  // By `conversa` (the card conversation) or by `numero` (the board and the task popup).
  async function card(consulta) {
    const conversa = consulta.get("conversa") ?? "", numero = consulta.get("numero") ?? "";
    if (numero ? !/^[1-9]\d{0,8}$/.test(numero) : !UUID.test(conversa)) throw erro(400, numero ? "Card inválido." : "Conversa inválida.");
    const c = numero ? await lerCard(banco, Number(numero)) : await cardDaConversa(banco, conversa.toLowerCase());
    if (!c) throw erro(404, numero ? "Card não encontrado." : "Conversa não encontrada.");
    const bloco = lerAgentes(raiz)[c.agente]?.esteira ?? null;
    // Read only: the folder is not created by a query.
    const caminho = join(pastaEsteira(raiz), String(c.numero));
    const pasta = !c.limpoEm && existsSync(caminho) ? caminho : null;
    const qa = pasta ? lerArquivo(pasta, "qa.md") : "", review = pasta ? lerArquivo(pasta, "review.md") : "", seguranca = pasta ? lerArquivo(pasta, "seguranca.md") : "";
    const prints = pasta ? listarPrints(pasta) : [];
    const todos = await eventos(banco, c.numero);
    const abertas = c.estado === "travou" ? discordanciasAbertas(todos) : [];
    // The same text goes only once (the watcher may repeat a notice between two reads): the newest occurrence stays.
    const vistos = new Set();
    // "Could not run the tests of X" leaves the screen when QA passes after it: it tested by another path, and the PR still says so.
    const doQa = todos.findLastIndex((e) => e.tipo === "qa");
    const naoRodou = new Set(todos.slice(0, doQa + 1).filter((e) => e.tipo === "checagem").flatMap((e) => (e.dados?.avisos ?? []).map(fraseDoAviso)));
    const avisos = todos.filter((e, i) => e.tipo === "aviso" && typeof e.dados?.texto === "string" && !(i < doQa && naoRodou.has(e.dados.texto))).reverse()
      .filter((e) => !vistos.has(e.dados.texto) && vistos.add(e.dados.texto)).slice(0, MAX_AVISOS);
    const segredos = avisos.length ? segredosPadrao() : [];
    const andamento = todos.filter((e) => e.tipo === "andamento" && typeof e.dados?.texto === "string").slice(-MAX_ANDAMENTO);
    const fase = c.estado === "cancelado" ? null : esteira.fase?.(c.numero);
    const gastos = gastosSemEspera(todos);
    // When each report came out: the screen puts it there in the conversation, and what came after stays below it. The round is how many times
    // the stage closed: the screen keeps per round whether the block was open, and the new round with failure opens by itself.
    const fechos = (etapa) => todos.filter((e) => ehFecho(e, etapa));
    const saiuEm = (etapa) => fechos(etapa).at(-1)?.quando ?? null;
    const spec = pasta ? lerArquivo(pasta, "spec.md") : "";
    const respondendo = respondendoAoDono(c, todos);
    const comentarios = await pendentesDe(c.numero);
    return {
      // `respondendo`: the ready card is only answering the owner; the screen says "Answering" at the end of the trail, not "Do".
      card: { ...resumo(c, todos, { bloco, perfis: await historico(), spec, comentarios: c.estado === "pr-pronta" ? comentarios : [] }), respondendo },
      etapas: etapasDoCard(c, bloco, gastos, respondendo, todos),
      // Where the time went, piece by piece, for the strip in the popup; null with too little to draw.
      timeStrip: timeStrip(c, todos),
      // design: only whether there is a screen; the HTML goes by the design route, never in the JSON. designVersao (only with a screen): the mtime of
      // design.html in ms, which changes when Design rewrites; the package screen swaps the iframe by it.
      arquivos: { decisoes: pasta ? lerArquivo(pasta, "decisoes.md") : "", spec, qa, review, seguranca, ...comTela(pasta && designDoCard(raiz, c.numero)) },
      plano: planoParaAprovar(c, pasta, todos),
      voltas: bloco?.freios?.voltas ?? ESTEIRA_PADRAO.freios.voltas, // the maximum, for the "round 2 of 5"
      // The same files already read by the engine (lerQa/lerReview), so the screen does not reread the text.
      // The screenshots of each criterion are those that exist (a name with * counts for those matching it).
      criterios: qa ? lerQa(qa, { prints }).criterios : [],
      // The deliveries of the plan ("## Entregas" of the spec) with each one's state: { total, feitas, itens }; null on a card without the section.
      // Only answering the owner, no delivery is "doing": the list stays as it was with the PR ready.
      entregas: entregasDoCard({ spec, eventos: todos, card: respondendo ? { ...c, estado: "pr-pronta" } : c, juntos: bloco?.freios?.ticketsJuntos ?? TICKETS_JUNTOS }),
      achados: review ? lerReview(review).achados : [],
      achadosSeguranca: relidosDaSeguranca(todos) ?? (seguranca ? lerReview(seguranca, "seguranca").achados : []),
      prints,
      // Whether each check ever barred the card (barrou event); null when the stage never closed.
      barrou: Object.fromEntries(CONFERENCIAS.map((et) => { const l = todos.filter((e) => e.tipo === "barrou" && e.dados?.etapa === et); return [et, l.length ? l.some((e) => e.dados.barrou === true) : null]; })),
      relatorios: { qa: saiuEm("qa"), review: saiuEm("review"), seguranca: saiuEm("seguranca"), rodadaQa: fechos("qa").length, rodadaReview: fechos("review").length, rodadaSeguranca: fechos("seguranca").length },
      discordancias: abertas.map((a) => ({ achado: a.achado, motivo: a.motivo ?? "", local: a.local ?? "", texto: a.texto ?? "" })),
      // The last card notices (project tie, account, missing skill, without tests...), newest to oldest.
      // Masked: a notice may carry the error message of a push (publish to brain), with a token in the URL.
      // `interno`: what the pipeline resolved by itself (goes inside the work block); without it, it asks the owner (voice.mjs).
      avisos: avisos.map((e) => ({ texto: mascarar(e.dados.texto, segredos), em: e.quando, interno: avisoInterno(e.dados) })),
      // The server lines, oldest to newest, and what it is doing now (`desde` in ms), between one process and another.
      // `etapa`: the line tells the work of a stage (tests, QA, Review) and goes inside the work block.
      andamento: andamento.map((e) => ({ id: e.id, texto: e.dados.texto, quando: e.quando, ...(e.dados.link && { link: e.dados.link }), ...(linhaDaEtapa(e.dados.chave) && { etapa: true }) })),
      fase: typeof fase?.texto === "string" ? { nome: fase.nome, texto: fase.texto, desde: fase.desde } : null,
      // There is something to stop on the card (the stage, the server phase, the queue, a reply turn): without a live stage on screen, Stop and
      // the conversation Esc go through here (/api/esteira/parar, /api/esteira/na-frente).
      podeParar: c.estado !== "cancelado" && esteira.podeParar?.(c.numero, c) === true,
      // How many times the card answered the owner (respondida events). A read-only reply (card stuck, queued, between stages)
      // goes into the conversation without changing the card: the screen rereads the messages when this number changes.
      respostas: todos.filter((e) => e.tipo === "respondida").length,
      // With the PR opening the pipeline already refuses the switch.
      nivel: nivelDo(c),
      podeTrocarNivel: podeTrocarNivel(c) && fase?.nome !== "pr",
      // Tokens and work time of the whole card, summed from the processes (gasto events); null without data.
      gasto: somaDoGasto(gastos),
      gastoPorEtapa: gastoPorEtapa(gastos),
      podeRetomar: c.estado === "travou" && abertas.length === 0,
      perguntaAberta: perguntaDo(c, todos),
      comentarios,
      ...envioDe(c, todos, lerCliente(raiz).esteira),
      sobras: sobrasNaTela(c, todos, bloco),
      travando: travandoNaTela(c, todos),
      sozinho: corrigindoNaTela(c, todos, bloco),
      // `{ sha, sobeAs }` only while the card commit waits the 10 min of the engine deploy: the "Publish now" button.
      esperaAoVivo: await esperaAoVivo(c, todos),
    };
  }

  // The ready PR without comment also comes (type `pr-pronta`): the bell shows it until it goes to main or closes. Team and the
  // bar count only the types they know (list-bar.mjs, team.js), so it does not change their count.
  // `pessoa`: whose × marks count. The bell ignores the mark; the Team page and the sidebar skip marked items.
  async function esperando(pessoa) {
    let gone = new Map(); try { gone = new Map((await sino.listar(pessoa)).map((d) => [d.chave, d.versao])); } catch { /* store down: everything shows */ }
    const itens = [], lista = await listarCards(banco, { estados: ["grill", "fazendo", "spec-para-aprovar", "travou", "pr-pronta", "conferir"] });
    const lidos = await eventosDosCards(banco, lista.map((c) => c.numero), ["pergunta", "resposta", "etapa", "retomado", "comentario-terceiro", "comentario-atendido", "comentario-ignorado"]);
    for (const c of lista) {
      const tipo = c.estado === "spec-para-aprovar" ? "aprovar" : c.estado === "travou" ? "travou" : c.estado === "conferir" ? "conferir"
        : c.estado === "pr-pronta" ? (comentariosAbertos(lidos.get(c.numero)).length ? "comentario" : "pr-pronta")
        : perguntaDo(c, lidos.get(c.numero)) ? "pergunta" : null;
      if (!tipo) continue;
      const item = { numero: c.numero, titulo: c.titulo, tipo, conversa: c.conversa, agente: c.agente, atualizado: c.atualizado ?? null };
      // Stopped by the owner: it stuck because they stopped it. The bell does not show it (not an alarm); Team and the bar go on as before.
      if (tipo === "travou" && c.motivo === PARADO_PELO_DONO) item.parado = true;
      if (tipo === "aprovar") item.comTela = !c.limpoEm && designDoCard(raiz, c.numero) !== null;
      if (gone.get(teamKey(c.numero)) === teamVersion(item.atualizado)) item.dismissed = true;
      itens.push(item);
    }
    // The task born in chat opens there, with its popup (ops/pipeline/path.mjs). Without that, the card conversation.
    let links = new Map(); try { links = await caminhosDasTarefas({ raiz, banco }, lista); } catch { /* the notice matters more than the shortcut */ }
    return { itens: itens.map((i) => (links.has(i.numero) ? { ...i, link: links.get(i.numero) } : i)) };
  }

  async function vps(dono) {
    let rotinas = [];
    try { rotinas = (await banco.consultar("select sessao, cron, pessoa, criada from rotinas_em_execucao order by criada")).rows; } catch { /* database down: only the conversations */ }
    return { conversas: claudeCode.andamento(dono), rotinas };
  }

  // An error without status (cycle, gh) becomes 409 with its sentence; those with status (403 of a repo without direct push) pass as they are.
  const como409 = (e) => { throw e?.status ? e : erro(409, mascarar(e?.message ?? "Não consegui concluir.", segredosPadrao())); };

  const rotas = {
    confirmacoes,
    /** What the apps the owner requested have to say to the Developer (pipeline-apps.mjs, paraANota). */
    notaDosApps: (cards) => apps?.paraANota(cards) ?? [],
    /** The last plan version the popup showed this person, if it is the current one; otherwise null. */
    async planoVisto({ pessoa, numero }) {
      const c = await lerCard(banco, numero);
      return c?.estado === "spec-para-aprovar" ? versaoVista({ raiz, card: c, lidos: await eventos(banco, numero), pessoa }) : null;
    },
    // GET /api/esteira/print: { tipo, dados } or error. Without mkdir (a GET creates no folder) and without reading outside prints/.
    print(consulta) {
      const n = consulta.get("numero") ?? "", nome = consulta.get("nome") ?? "";
      if (!/^[1-9]\d{0,9}$/.test(n)) throw erro(400, "Card inválido.");
      if (!NOME_DO_PRINT.test(nome) || nome.includes("..")) throw erro(400, "Nome de imagem inválido.");
      const base = pastaEsteira(raiz), pasta = join(base, n, "prints"), arquivo = join(pasta, nome);
      let dados;
      try {
        // A symbolic link does not count anywhere on the path (QA writes in the card folder): neither the card, nor prints/, nor the file.
        for (const trecho of [join(base, n), pasta]) if (lstatSync(trecho).isSymbolicLink()) throw new Error("link");
        const st = lstatSync(arquivo);
        if (st.isSymbolicLink() || !st.isFile() || st.size > LIMITE_PRINT) throw new Error("fora do limite");
        if (realpathSync(arquivo) !== join(realpathSync(base), n, "prints", nome)) throw new Error("fora do lugar");
        dados = readFileSync(arquivo);
      } catch { throw erro(404, "Imagem não encontrada."); }
      return { tipo: TIPO_DO_PRINT[nome.split(".").pop().toLowerCase()], dados };
    },
    // The data of the /card/<n>/prints page. Without mkdir (a GET creates no folder). A cleaned card (7 days after the end): without folder, `limpo`.
    async prints(numero) {
      const n = String(numero);
      if (!/^[1-9]\d{0,8}$/.test(n)) throw erro(404, "Card não encontrado.");
      const c = await lerCard(banco, Number(n));
      if (!c) throw erro(404, "Card não encontrado.");
      const caminho = join(pastaEsteira(raiz), n), pasta = !c.limpoEm && existsSync(caminho) ? caminho : null;
      const qa = pasta ? lerArquivo(pasta, "qa.md") : "";
      const prints = pasta ? listarPrints(pasta) : [];
      return { numero: c.numero, titulo: c.titulo, criterios: qa ? lerQa(qa, { prints }).criterios : [], prints, limpo: Boolean(c.limpoEm) };
    },
    // GET /api/esteira/design: the card's design.html (Buffer) or 404. A cleaned card has no screen, even with the file there.
    async design(consulta) {
      const n = consulta.get("numero") ?? "";
      // Up to 9 digits: fits in the database integer (a bigger number would be pg's error 500, not 404).
      if (!/^[1-9]\d{0,8}$/.test(n)) throw erro(400, "Card inválido.");
      const c = await lerCard(banco, Number(n));
      const arquivo = c && !c.limpoEm ? designDoCard(raiz, n) : null;
      try { if (arquivo) return Buffer.from(comFontes(readFileSync(arquivo, "utf8"))); } catch { /* vanished between the check and the read */ }
      throw erro(404, SEM_TELA);
    },
    // The common Claude Code route refuses a card conversation (even a queued card one, which has not yet gone through rodarEtapa).
    // Database down: false; the card mark in the cycle state still holds those that already ran a stage.
    async ehDeCard(conversa) {
      if (typeof conversa !== "string" || !UUID.test(conversa)) return false;
      try { return Boolean(await cardDaConversa(banco, conversa.toLowerCase())); } catch { return false; }
    },
    // Response body, or undefined if the path is not this screen's.
    async ler(caminho, consulta, { dono, pessoa }) {
      if (caminho === "/api/esteira/cards") return cards(consulta);
      if (caminho === "/api/esteira/card") return card(consulta);
      if (caminho === "/api/esteira/arquivos") {
        const n = consulta.get("numero") ?? "";
        if (!/^[1-9]\d{0,8}$/.test(n)) throw erro(400, "Card inválido.");
        // It is the popup's: with the chat off the route does not exist.
        const c = await lerCard(banco, Number(n));
        if (c && !chatLigado(raiz, c.agente)) throw erro(404, "Card não encontrado.");
        return { arquivos: await esteira.arquivosMudados(Number(n)) };
      }
      if (caminho === "/api/esteira/conversa") return conversa(consulta, dono);
      if (caminho === "/api/esteira/contas") return contasDoCard(consulta.get("numero") ?? "", dono);
      if (caminho === "/api/esteira/esperando") return esperando(pessoa);
      if (caminho === "/api/esteira/app") return apps?.ler(consulta.get("numero"), dono);
      if (caminho === "/api/esteira/vps") return vps(dono);
      if (caminho === "/api/esteira/opcoes") {
        const registro = lerContas(raiz);
        return { modelos: modelosDaEsteira(env), contas: registro.contas.map((c) => c.nome), semAcesso: comAcesso(raiz) ? null : semAcesso(raiz, env), padrao: { conta: registro.padrao, modelo: CLAUDE_CODE.ref, esforco: CLAUDE_CODE.padrao } };
      }
      return undefined;
    },
    // `doChat`: only the server passes it (chat-tasks-api.mjs), never the request body: the source conversation, the card mode and the mark of who asked.
    // `pedinte`: where the request came from, for the app address (pipeline-apps.mjs).
    async escrever(caminho, d, { dono, doChat = null, pedinte = null }) {
      // Opening the app also runs a command on this computer; closing is always allowed.
      if (!comAcesso(raiz) && caminho !== "/api/esteira/app/parar") throw erro(409, semAcesso(raiz, env));
      if (ROTAS_POST_DO_APP.includes(caminho)) return pedinte ? apps?.escrever(caminho, d, { dono, pedinte }) : undefined;
      switch (caminho) {
        case "/api/esteira/criar": return { card: await esteira.criarCard({ pessoa: dono, agente: d.agente, repo: d.repo ?? null, pedido: d.pedido, conta: d.conta ?? null, modelo: d.modelo ?? null, esforco: d.esforco ?? null, ...(doChat && { exigePlano: true, origem: doChat.origem ?? null, nivel: doChat.nivel ?? null, marca: doChat.marca ?? null }), ...comAnexos(dono, d.anexos) }) };
        case "/api/esteira/responder": {
          const r = await esteira.responder({ numero: d.numero, id: d.id, respostas: d.respostas, ...comAnexos(dono, d.anexos) });
          if (r?.reaberta) tiqueSeLigado(esteira, raiz); // a reply that arrived after the deadline and became a message
          return r;
        }
        case "/api/esteira/mensagem": {
          const r = await esteira.mensagem({ numero: d.numero, texto: d.texto, pessoa: dono, agora: d.agora === true, ...comAnexos(dono, d.anexos) });
          if (r?.reaberta) tiqueSeLigado(esteira, raiz); // the stopped card went back to the queue: starts now, without waiting for the clock
          return r;
        }
        case "/api/esteira/na-frente": return esteira.passarNaFrente(d.numero);
        // Stop: the same as every agent. The card stops and waits for the owner; cancels nothing.
        case "/api/esteira/parar": return { card: await esteira.parar(d.numero) };
        case "/api/esteira/aprovar": {
          await conferirPlano(d);
          const card = await esteira.aprovar(d.numero, { versao: d.versao });
          if (algumChatLigado(raiz)) await confirmacoes.planoAprovado(card?.numero ?? Number(d.numero)).catch(() => { /* the plan was already approved; the confirmation falls by itself */ });
          // Does not wait for the clock (up to 1 min): the tick starts now, in the background. It never rejects.
          tiqueSeLigado(esteira, raiz);
          return { card };
        }
        // The popup showed this plan to the owner: their "approve #N" counts for this version. Another than the current one is refused.
        case "/api/esteira/plano-visto": {
          const n = Number(d.numero), c = Number.isSafeInteger(n) && n > 0 ? await lerCard(banco, n) : null;
          if (!c) throw erro(404, "Card não encontrado.");
          const lidos = await eventos(banco, n);
          if (c.estado !== "spec-para-aprovar" || d.versao !== versaoDoPlano(planoDoDono({ raiz, card: c, lidos }))) throw erro(409, PLANO_MUDOU);
          if (versaoVista({ raiz, card: c, lidos, pessoa: dono }) !== d.versao) await evento(banco, n, "plano-visto", { pessoa: dono, versao: d.versao });
          return { visto: true };
        }
        case "/api/esteira/mudar": {
          const etapa = d.etapa === undefined ? "produto" : d.etapa;
          if (etapa !== "produto" && etapa !== "design") throw erro(400, "Etapa inválida.");
          return { card: await esteira.pedirMudanca(d.numero, d.texto, { etapa }) };
        }
        case "/api/esteira/cancelar": return { card: await esteira.cancelar(d.numero) };
        case "/api/esteira/main": {
          try {
            const card = await esteira.mandarNaMain({ numero: d.numero, commit: d.commit });
            if (card?.estado === "na-fila") tiqueSeLigado(esteira, raiz); // conflict with main: the agent already went to fix it
            return { card };
          } catch (e) { return como409(e); }
        }
        case "/api/esteira/arrumar": {
          try {
            const card = await esteira.arrumarSobras({ numero: d.numero, commit: d.commit });
            tiqueSeLigado(esteira, raiz);
            return { card };
          } catch (e) { return como409(e); }
        }
        case "/api/esteira/conferido": {
          try { return { card: await esteira.conferido(d.numero) }; } catch (e) { return como409(e); }
        }
        case "/api/esteira/decidir": {
          if (d.decisao !== "manter" && d.decisao !== "descartar") throw erro(400, "Decisão inválida.");
          return { card: await esteira.decidirAchado({ numero: d.numero, achado: d.achado, decisao: d.decisao, texto: d.texto }) };
        }
        case "/api/esteira/comentario": {
          if (d.acao !== "atender" && d.acao !== "ignorar") throw erro(400, "Ação inválida.");
          const decidir = d.acao === "atender" ? esteira.atenderComentario : esteira.ignorarComentario;
          try { return { card: await decidir({ numero: d.numero, id: d.id }) }; } catch (e) { return como409(e); }
        }
        case "/api/esteira/nivel": return { card: await esteira.trocarNivel({ numero: d.numero, nivel: d.nivel }) };
        // Only the card's owner: another person's card answers 404, like a vanished card.
        case "/api/esteira/esforco": return { card: await esteira.trocarEsforco({ numero: d.numero, esforco: d.esforco, pessoa: dono }) };
        case "/api/esteira/conta": {
          const card = await esteira.trocarConta({ numero: d.numero, conta: d.conta, pessoa: dono });
          tiqueSeLigado(esteira, raiz);
          return { card };
        }
        case "/api/esteira/retomar": return { card: await esteira.retomar({ numero: d.numero, texto: d.texto }) };
        case "/api/esteira/publicar": return publicar(d.numero);
        // The owner decided a chat confirmation: { id, sim, conversa }. What is stored counts; from the body only come which one, whether yes and the
        // open conversation, which has to be the confirmation's. The Telegram one (without conversation) is only decided there.
        case "/api/esteira/confirmacao": {
          if (!algumChatLigado(raiz)) return undefined;
          return confirmacoes.decidir({ pessoa: dono, id: d.id, sim: d.sim, conversa: d.conversa ?? "" });
        }
        // The place in the queue: "primeira", "ultima" or { antesDe: <number> }.
        case "/api/esteira/ordem": {
          const card = await esteira.reordenar({ numero: d.numero, lugar: d.lugar });
          tiqueSeLigado(esteira, raiz);
          return { card };
        }
        default: return undefined;
      }
    },
  };
  return rotas;
}
