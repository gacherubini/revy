// Orchestrator of the Developer pipeline: creates the card, runs each stage (one `claude` per stage, through claudeCode.rodarEtapa),
// takes questions to the owner and brings answers, and completes the stage. Durable state lives in the database (cards.mjs); here only
// the live processes of this dashboard and the questions waiting for an answer stay in memory.
// `tique` is the dispatcher: takes the background stage from the queue (Dev -> check -> PR), watches PRs closed on GitHub
// and, on the open ones, CI and comments (vigiarPRs); `recuperar` runs on dashboard startup.
// Every write coming from the end of a run passes its `despacho`: if another run already owns the card, nothing changes (decision 29).
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { lerAgentes } from "../agent/agents.mjs";
import { ehClaudeCodeOpencode } from "../agent/model.mjs";
import { contaEfetiva, lerContas, pastaDaConta, prepararPastaDoOpencode } from "../claude-code/accounts.mjs";
import { mensagemDeCommit, resumoDoTurno } from "../claude-code/commit.mjs";
import { lerLimites, limiteDaConta } from "../claude-code/limits.mjs";
import { esperarVaga } from "../claude-code/slots.mjs";
import { PASTA_SUPERPOWERS } from "../claude-code/superpowers.mjs";
import { PASTA_SKILLS_DO_MOTOR, montarPluginDoMotor, temNoMotor } from "./engine-skills.mjs";
import { idiomaDaPessoa } from "../agent/language.mjs";
import { lerCliente } from "../common/client.mjs";
import { mascarar, segredosPadrao } from "../common/mask.mjs";
import { fraseEm, motivoEm, perguntaEm, tx, txPergunta } from "../common/text.mjs";
import { erro, ehObjeto as objeto, gravarAtomico } from "../common/util.mjs";
import { comMensagemPendente, criarCard as novoCard, desfazerResposta, evento, eventos, lerCard, listarCards, lugarNaFila, mudarComAntes, nasceuNoChat, reposUsados } from "./cards.mjs";
import { linkDoCard } from "./notices.mjs";
import { criarNoAr } from "./live.mjs";
import { arquivosQueFalharam, comandoParaRepetir, passouNaRepeticao, rodarNaBase, falhaSoDaBase, testesQueFalharam } from "./base.mjs";
import { FALTOU_MEMORIA } from "../claude-code/scopes.mjs";
import { bancoDaChecagem, checagemDoBrain, rodarChecagem } from "./check.mjs";
import { comandosDoCard, detectarComandos } from "./commands.mjs";
import { marcaDoSpec, oQueFalta, faltaAlgo, achadosDaSeguranca, relidosDaSeguranca, levesDoCommit, relevantesDoCommit, commitDaPR, ultimoFecho } from "./verification.mjs";
import { soVisivel } from "../common/invisible.mjs";
import { modelForDev, onlyCorrections } from "./small-fix.mjs";
import { fraseDoAviso, linhasDosTestes, naoServeAqui } from "./toolchains.mjs";
import { opcaoDoPedido, pedeRepoNovo, tratarRepoNovo } from "./new-repo.mjs";
import { ESTEIRA_PADRAO, ETAPAS, MSG_REPO_RECUSADO, TICKETS_JUNTOS, ehOBrain, escolhaDoCard, esforcoDaEtapa, esforcosDoCard, nomeDoEsforco, modeloDaEtapa, podeMandarNaMain, qaBarrado, repoRecebePush, repoValido, reposDoPedido } from "./config.mjs";
import {
  COM_O_DONO, CONFERENCIAS, DA_REVISAO, EM_SEGUNDO_PLANO, EMBUTIDAS, NOME_DA_CONFERENCIA, SKILLS_DA_ETAPA, ehFecho, juntouComAMain, ligada, precisa, relatorioDaFala, semRelatorio, areaDoLote, blocoDeMensagens, desdeDaChecagem, lerCriterios, linguaDe, linhaDoEstado, loteAtual, pedidoDeContinuacao, lerDiscordancias, lerMarcador, lerQa, lerReview, lerSegurancaDoReview, comSecaoDaSeguranca, lerTickets, mecanicoDoTicket, notaDeQuemNaoMuda, pedidoDaEtapa, pedidoDeRevisarTela,
  falasDoDono, pedeDesfazer, pendentes, pronta, respondidasEm, rodadaAnterior, seguinte, semDescartados, skillsDaEtapa, soResponde, reservaDoTitulo, tituloDaPr, tituloDoPedido, ultimoRetorno, voltaDoReview,
} from "./stages.mjs";
import { assinaturaDaEtapa, avaliarVolta } from "./brakes.mjs";
import { ESTADOS_COM_TROCA, NIVEIS, abaixo, assuntoDe, nivelDo, podeTrocarNivel, sensiveis } from "./level.mjs";
import { anexosDoCard, guardarAnexos, apagarPerfilQueSobrou, pastaDeTrabalho, pastasDoNavegador, projetoDoRepo, projetosComRepos, publicar } from "./folder.mjs";
import { guardarReceita, pedidoDoRepo } from "./app-recipe.mjs";
import { caminhosDoPlano, limparPlano, versaoDoPlano } from "./plan.mjs";
import { copiarFontes, verTela } from "./view-screen.mjs";
import { ABRA_O_PLANO, PLANO_MUDOU, instrucoesDaEtapa, planoDoDono, textoDaEtapa, versaoVista } from "./owner-plan.mjs";
import { numeroDaPR } from "./watchdog.mjs";
import { avaliarCI, estadoDosTestes, separarComentarios } from "./watchdog-rules.mjs";
import { cabeMais, medirRecursos } from "./resources.mjs";
import { ENTRE_PARTIDAS, arquivoEmComum, arquivosDoPlano, cabeOutroCard, cardDaEspera, ehEspera, ESPERA, motivoDaEspera } from "./place.mjs";
import { limitesDaMaquina } from "./machine-limits.mjs";
import { FRASE_DA_ESPERA, SAIU, esperaAberta } from "./heavy-turn.mjs";
import { situacaoAgora } from "./situation.mjs";
import { repoUnico } from "./single-repo.mjs";
import { FASES, LI, LINHAS, comecoDaRapida } from "./voice.mjs";

export const OUTRO_CARD = "Outro card está com você agora. Responda ou pare aquele primeiro.";
export const JA_RESPONDIDA = "Essa pergunta já foi respondida.";
export const PRAZO_DA_PERGUNTA = 30 * 60_000;
export const PERGUNTA_EXPIROU = "A pergunta expirou sem resposta. Clique em Retomar para reabrir a etapa.";
// Card without a repo: the dashboard asks (question event with id repo-<uuid>) and the answer picks the repo before grill.
export const PERGUNTA_DO_REPO = "Em qual repo é este pedido?";
// The dashboard's Stop on a card (the same Stop as every agent): the reason marks the card stopped by the owner, which the screen shows as
// "Parado" and not as "Travou". The card waits for the next message or Resume, in the same session.
export const PARADO_PELO_DONO = "Você parou o card.";
// The owner approves by writing ("top", "tá ótimo, pode fazer"): only when the whole message is a yes. Any word outside this (a
// "só muda", a "mas", a "não") or a question makes it a request, which goes to the agent as always.
const SIM = new Set("sim ok okay okey blz beleza top show perfeito perfeita otimo otima excelente massa fechado fechou aprovo aprova aprovado aprovada aprovar gostei adorei amei bom boa pode manda bora segue".split(" "));
const JUNTO_DO_SIM = new Set("ta esta ficou muito bem demais assim isso e a o de da do agora ja ai entao tela plano fazer faz seguir mandar ver cara mano valeu obrigado obrigada tudo".split(" "));
export function ehUmSim(texto) {
  if (typeof texto !== "string" || texto.includes("?")) return false;
  const palavras = texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return palavras.length <= 8 && palavras.some((p) => SIM.has(p)) && palavras.every((p) => SIM.has(p) || JUNTO_DO_SIM.has(p));
}
// The lock without the opening skill talks to whoever uses the dashboard: nothing about VPS or commands.
export const faltaASkill = (nome) => `Falta a skill ${nome} para esta etapa. Atualize o app ou fale com quem o instalou.`;
// The speech Stop writes in the card conversation: the same text as the chat's Stop (card.mjs recognizes it as stopped).
const PARADO_NA_CONVERSA = "_Parado a pedido._";
// How long the opening stage waits for the between-stages reply still being written.
const ESPERA_DA_RESPOSTA = 60_000;
const NADA_RODANDO = "Não há etapa rodando neste card.";
const PARADO_NA_MAIN = "_O envio para a main já estava acontecendo e não dá para cortar no meio: terminou, e nada mais roda neste card._";
const PREFIXO_DO_REPO = "repo-";
// QA wants to undo what the owner asked after the plan: the pipeline asks them (question event with id desfazer-<uuid>)
// instead of returning to Dev silently. The card waits stuck; Resume without answering counts as Undo.
const PREFIXO_DESFAZER = "desfazer-";
export const MANTER = "Manter o que fiz";
export const DESFAZER = "Desfazer";
export const PERGUNTA_DESFAZER = "O conferente quer desfazer o que você pediu, porque o plano antigo dizia outra coisa. O que eu faço?";
const MOTIVO_DESFAZER = "O conferente quer desfazer o que você pediu. Escolha na pergunta: manter ou desfazer.";
// The undo question (at index `i` of the events) no longer counts when the card went on after it: new stage or Resume.
const seguiuDepois = (lidos, i) => lidos.slice(i + 1).some((e) => e.tipo === "etapa" || e.tipo === "retomado");
// The undo question still waiting for the owner: the card stays stuck on it, with no answer and not having gone on. Otherwise null.
// It is what the screen and Telegram show as the stuck card's open question (site/server/pipeline.mjs).
export function perguntaDeDesfazer(card, lidos) {
  if (card?.estado !== "travou" || !Array.isArray(lidos)) return null;
  const i = lidos.findLastIndex((e) => e.tipo === "pergunta" && String(e.dados?.id ?? "").startsWith(PREFIXO_DESFAZER));
  if (i < 0 || seguiuDepois(lidos, i) || lidos.slice(i + 1).some((e) => e.tipo === "resposta" && e.dados?.id === lidos[i].dados.id)) return null;
  return lidos[i];
}
const REPO_INVALIDO = "Escreva o repo como dono/nome.";
const REPO_NAO_ACHEI = "Não achei esse repo. Escreva o nome dele, dono/nome ou o link do GitHub. Para um repo novo, escreva criar e o nome.";
const REPO_REPETIDO = (slugs) => `Há mais de um repo com esse nome: ${slugs.join(", ")}. Escreva dono/nome.`;
// A loose name in the answer ("meu-app"): searched in the card's and GitHub repos, never sent to gh.
const NOME_SOLTO = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/;
const MAX_REPOS_NA_PERGUNTA = 6;
// Claude marks the preferred option with "(Recommended)" in the label; in the conversation the mark does not show.
const semRecomendada = (t) => t.replace(/\s*\((?:recommended|recomendad[oa])\)/gi, "");
// The answers with the recommended option of each question, or null if some do not have exactly one marked.
export function recomendadas(perguntas) {
  if (!Array.isArray(perguntas) || !perguntas.length) return null;
  const respostas = {};
  for (const p of perguntas) {
    const marcadas = (p?.options ?? []).filter((o) => typeof o?.label === "string" && semRecomendada(o.label) !== o.label);
    if (marcadas.length !== 1 || typeof p.question !== "string") return null;
    respostas[p.question] = marcadas[0].label;
  }
  return respostas;
}
const CARD_CANCELADO = "Este card foi cancelado. Abra uma Nova conversa para mandar outro pedido.";
const CARD_LIMPO = "Este card terminou há mais de uma semana e o trabalho dele já foi guardado. Abra uma Nova conversa para mandar outro pedido.";
// Agent speech mid-work that goes to the conversation: the first, and then one every 2 min, if short. The rest stays in
// "Ver passos". An answer to the owner and the final speech do not wait.
const ENTRE_FALAS = 2 * 60_000;
const LIMITE_FALA = 400;
const ESCREVEU_NO_MEIO = (idioma) => `[Painel: o dono escreveu enquanto você trabalha. Antes do próximo passo, responda a ele em texto, ${linguaDe(idioma).direto}. Se ele fez uma pergunta, responda primeiro a ela, direto, com os números do estado abaixo quando servirem. Se é um pedido, diga em uma ou duas frases o que entendeu e o que vai fazer. Depois siga o trabalho já contando com isso.]`;
const PAROU_PARA_OUVIR = "[Painel: o dono te interrompeu para ser ouvido. Largue o que estava fazendo. Antes de usar qualquer ferramenta, responda a ele em texto. Se ele fez uma pergunta, responda primeiro a ela, direto; se é um pedido, diga em uma ou duas frases o que entendeu e o que vai fazer. Depois faça o que ele pediu. Só volte ao trabalho de antes se o pedido dele não mudar isso; se ele pediu para parar, pare e espere.]";
// Sessions with known context kept, at most: the number of each one's last call, for the state line.
const MAX_CONTEXTOS = 200;
// Times a stopped card reopens for the same message. Past that (Dev ends without saying anything), the pipeline warns and gives up.
const MAX_REABERTURAS = 2;
// The immediate dispatcher waits this before looking at the queue: what changed together (card in queue, freed slot) goes in one pass.
const ESPERA_DA_FILA = 50;
// Claude account with an expired login: how often the tick checks whether it is back, and the cap on waiting when the login looks
// fine and the stages keep failing because of it.
const ESPERA_DO_LOGIN = 5 * 60_000, TETO_DO_LOGIN = 2 * 3_600_000;
// A card in `fazendo` or `grill` that nothing in this process touches is given up as lost on the second tick it shows like that, and not before
// this deadline: routes also call the tick, and two in a row would fall in the middle of a stage change.
const PRAZO_DO_PERDIDO = 30_000;
// A message to a queued card with nothing ahead gets no line: the stage opens in seconds and answers it. If it does not open within this
// deadline (the computer busy with other conversations, a rare race), the message is answered like that of someone waiting.
export const PRAZO_DO_COMECO = 30_000;
// Last line the answering agent writes when the owner asked the stopped card to go on.
const RETOMAR_NA_RESPOSTA = "[[RETOMAR]]";
// The last line of the reply given with the server in a phase when the owner asked for work: the message stays for the next stage.
const PEDIDO_NA_RESPOSTA = "[[PEDIDO]]";
const PARADOS = ["pr-pronta", "conferir", "feito", "travou", "spec-para-aprovar"];
// States in which the card works or will work by itself: Stop holds them in `travou` (stopped by the owner).
const ESTADOS_QUE_PARAM = ["fazendo", "grill", "na-fila"];
const JA_TEM_REPO = "Este card já tem repo.";
const SEM_REPO = "Escolha o repo do card antes.";
const SEM_VAGA = "Já há etapas demais rodando. Espere uma acabar.";
const MUDOU = "O card mudou; recarregue.";
const FECHANDO = "A etapa anterior deste card ainda está fechando. Tente de novo em instantes.";
// The answer that hits these 409s is saved and waits for a slot (guardarAteAVaga).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ESPERA_A_VAGA = [OUTRO_CARD, SEM_VAGA, FECHANDO];
const CONFLITO_NA_MAIN = "A main mudou no mesmo lugar que este card e deu conflito. Vou arrumar e testar de novo. Quando ficar pronto, toque em Mandar na main outra vez.";
const MOTIVO_DO_CONFLITO = "a main mudou no mesmo lugar";
const PR_MUDOU = "A PR mudou desde que você viu. Confira de novo.";
const PR_FECHADA = "Esta PR não está mais aberta no GitHub.";
const RELEVANTE_ABERTO = "Ainda há um achado da revisão que precisa ser corrigido antes de ir para a main.";
const CONFLITO_SEM_LEITURA = "Não consegui conferir se há conflito com a main. Tente de novo em instantes.";
// Why the PR tests do not let it go to main, by state (estadoDosTestes).
const TESTES_NAO_DEIXAM = {
  rodando: "Os testes da PR ainda estão rodando. Mande quando eles terminarem.",
  vermelhos: "Os testes da PR falharam. Vou resolver isso antes de ir para a main.",
  parados: "Os testes da PR não terminaram: foram cancelados ou esperam aprovação no GitHub. Abra a PR para ver.",
  "nao-sei": "Não consegui ler os testes da PR no GitHub. Tente de novo em instantes.",
};
const FORA_DA_PR = "A pasta desta tarefa tem mudanças que não estão na PR. Peça aqui na conversa para incluir na PR ou desfazer.";
const SEM_MAIN = "Este repo não aceita envio direto na main.";
const NIVEL_FECHADO = "A mudança já está pronta. O nível não muda mais.";
// Closed card (done, live waiting for the check, cancelled): the effort no longer changes. In other states it changes.
export const ESTADOS_COM_ESFORCO = Object.freeze(["grill", "spec-para-aprovar", "na-fila", "fazendo", "travou", "pr-pronta"]);
const ESFORCO_FECHADO = "Este card já terminou. O esforço não muda mais.";
const CONTA_FECHADA = "Este card já terminou. A conta não muda mais.";
const SEM_CONTA = "Esta tarefa não usa conta do Claude.";
const CONTA_SUMIU = "Essa conta não existe.";

// Why the card's account holds it: 'limite', 'login' or null. In the queue the reason says; on a stuck card, the `travou` event
// keeps which account the login was.
export function contaParada(card, lidos = []) {
  if (ehClaudeCodeOpencode(card.modelo)) return null;
  const conta = card.conta ?? "pessoal";
  if (card.estado === "na-fila") return card.motivo === `limite da conta ${conta}` ? "limite" : card.motivo === `login da conta ${conta} expirado` ? "login" : null;
  return card.estado === "travou" && lidos.findLast((e) => e.tipo === "travou")?.dados?.semLogin === conta ? "login" : null;
}
const NIVEL_SENSIVEL = (assunto) => `Este card mexe em ${assunto}. Ele precisa da conferência completa.`;
const NIVEL_SEM_LISTA = "Não consegui ver tudo o que este card mudou. Ele precisa pelo menos da conferência normal.";
const MAX_SENSIVEIS = 20;
// Repo without detectable tests (comandosDoCard): the card goes on as green, with this notice on the card and the note in the PR.
export const SEM_TESTES = "Não achei testes automáticos neste repo: a checagem não rodou nada.";
// A ticket that is not the last and the loop touched nothing a test covers: the check stays green without running anything.
export const NADA_LIGADO = "Nenhum teste cobre o que esta volta mudou: a checagem não rodou nada. O último ticket roda os testes do card inteiro.";
const LIMITE_PEDIDO = 20_000;
const LIMITE_MENSAGEM = 4000;
const TETO_DA_REPETICAO_MS = 5 * 60_000;
// The VPS gh reruns CI (`gh run rerun --failed`, workflow scope): checked on the VPS on 11 Dec, delivery 4 gate.
export const RODAR_CI_DE_NOVO = true;
const SEM_RERUN = "O gh da VPS não tem permissão para rodar o CI de novo; a falha voltou direto ao Dev.";
const JA_DECIDIDO = "Esse comentário já foi decidido.";
const SEM_PR_PRONTA = "O card não está com a PR pronta. O comentário continua aqui; mande atender quando ele voltar.";
const COMENTARIOS_DEMAIS = "Os comentários desta PR passam do que o gh do servidor lê de uma vez: o vigia não lê esta PR.";
const DO_VIGIA = ["ci", "comentario", "conflito", "dono"]; // loops of a card that already has a PR (the conflict, also before it)
// Text of a comment that goes to Dev or the message: cut to fit LIMITE_MENSAGEM with the rest of the sentence.
const LIMITE_COMENTARIO = 3000;
const ALCANCE_MS = 60 * 60_000;
const COMENTARIOS_VISTOS = ["comentario-dono", "comentario-terceiro"];
const COMENTARIOS_DECIDIDOS = ["comentario-atendido", "comentario-ignorado"];
function numeroDoCard(numero) {
  const n = Number(numero);
  if (!Number.isInteger(n) || n <= 0) throw erro(400, "Card inválido.");
  return n;
}

// The repo question, in the format of Claude's questions. `slugs`: the repos already used and those the request names, without
// repeats; an empty list counts (the form has the Other field).
function perguntaDoRepo(slugs) {
  const vistos = new Set(), options = [];
  for (const s of slugs) {
    if (vistos.has(s.toLowerCase())) continue;
    vistos.add(s.toLowerCase());
    options.push({ label: s });
  }
  return { header: "Repo", question: PERGUNTA_DO_REPO, options, multiSelect: false };
}

// The answer to the repo question: owner/name or the repo URL on GitHub. Anything else: null.
function repoDaResposta(texto) {
  if (typeof texto !== "string") return null;
  const t = texto.trim();
  const solto = repoValido(t);
  if (solto) return solto;
  const daUrl = /^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(t) ? reposDoPedido(t) : [];
  return daUrl.length === 1 ? daUrl[0] : null;
}

// Claude Code plugin folders (`<account folder>/plugins/installed_plugins.json`), the same reading as the owner's skill kit:
// a record without installPath does not count, a malformed file is worth none.
function pluginsInstalados(pastaConta) {
  try {
    const { plugins } = JSON.parse(readFileSync(join(pastaConta, "plugins", "installed_plugins.json"), "utf8"));
    return Object.values(plugins ?? {}).flatMap((rs) => (Array.isArray(rs) ? rs : [])).map((r) => r?.installPath).filter((p) => typeof p === "string" && p);
  } catch { return []; }
}

// `<base>/**/<name>/SKILL.md`, without going into node_modules or .git.
function achaNoPlugin(base, nome, fundo = 8) {
  let nivel = [base];
  for (let i = 0; i <= fundo && nivel.length; i++) {
    const proximo = [];
    for (const dir of nivel) {
      let itens;
      try { itens = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const d of itens) {
        if (!d.isDirectory() && !d.isSymbolicLink()) continue;
        if (d.name === "node_modules" || d.name === ".git") continue;
        const sub = join(dir, d.name);
        if (d.name === nome && existsSync(join(sub, "SKILL.md"))) return true;
        proximo.push(sub);
      }
    }
    nivel = proximo;
  }
  return false;
}

// The places `claude` without --restricted reads: the account folder skills (the extra one links `skills` to the personal one's,
// accounts.mjs), the --plugin-dir superpowers and the plugins installed in the account. Last, those shipped with the engine
// (vendor/pipeline): a new installation has no kit or plugin. `motor: null` searches only the person's places.
// `pasta`: the stage's Claude folder, when it is not an account's (OpenCode's, on a DeepSeek card).
export function skillExiste(nome, { conta = "pessoal", home = homedir(), superpowers = PASTA_SUPERPOWERS, pasta = null, motor = PASTA_SKILLS_DO_MOTOR } = {}) {
  if (!pasta) try { pasta = pastaDaConta(conta, home); } catch { pasta = pastaDaConta("pessoal", home); }
  if (existsSync(join(pasta, "skills", nome, "SKILL.md"))) return true;
  if (existsSync(join(superpowers, "skills", nome, "SKILL.md"))) return true;
  if (pluginsInstalados(pasta).some((p) => achaNoPlugin(p, nome))) return true;
  return temNoMotor(nome, motor);
}

// The stage skills: `faltam` (nowhere) and `doMotor` (the person does not have it, the engine does; they go to the stage in a plugin with only
// them). The EMBUTIDAS (come in the binary) are never searched. `skills`: those the card level uses, if not all.
export function procurarSkills(etapa, { conta, home, pasta, motor = PASTA_SKILLS_DO_MOTOR, skills = SKILLS_DA_ETAPA[etapa] ?? [], existe = skillExiste } = {}) {
  const semNaPessoa = skills.filter((n) => !EMBUTIDAS.includes(n) && !existe(n, { conta, home, pasta, motor: null }));
  const doMotor = semNaPessoa.filter((n) => temNoMotor(n, motor));
  return { faltam: semNaPessoa.filter((n) => !doMotor.includes(n)), doMotor };
}
export const skillsQueFaltam = (etapa, opcoes) => procurarSkills(etapa, opcoes).faltam;

const turno = (r) => resumoDoTurno(r?.textos?.length ? r.textos : [r?.texto]);
const textoDoResultado = (r) => turno(r).resposta;

// --resume of a session Claude Code does not find: the stage restarts from scratch, once (probe on VPS and PC).
const SEM_CONVERSA = /No conversation found/i;
const VIGIA_MS = 5 * 60_000;
const LIMITE_SEM_HORA = 30 * 60_000;
const noDeepseek = (card) => ehClaudeCodeOpencode(card?.modelo);
const ZERADOS = Object.freeze({ volta: 0, semProgresso: 0, falhas: Object.freeze({}) });
const SEM_DISCORDANCIA = "Não há discordância aberta sobre esse achado.";
// Simple image name inside prints/ (the dashboard route only serves these).
const PRINT = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.(?:png|jpe?g|webp)$/i;
const SECAO_DECISOES = "## Decisões do review";

// "C1", "C1 e C2", "C1, C2 e C3".
const emLista = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs.at(-1)}` : xs[0] ?? "");

// First spec paragraph that is not a title.
function primeiroParagrafo(texto) {
  return String(texto ?? "").replace(/\r\n/g, "\n").split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith("#")) ?? "";
}

// Card PR body, in English and without attribution. `qa` and `review`: the text of qa.md and review.md, or null when the stage
// did not run. `seguranca`: that of seguranca.md, or null; the PR only says how many findings remain, without their text: a public PR cannot
// teach where the code is weak. `relidos`: its findings as the review reread them later (relidosDaSeguranca), which replace that report's. `decisoes`: the findings the owner discarded ({ achado, texto }). `link`: the card's (without it, built from the domain).
const daSeguranca = (x) => /^S\d/i.test(String(x?.achado ?? ""));
export function corpoDaPR(card, { spec = "", qa = null, review = null, seguranca = null, relidos = null, decisoes = [], checagem = null, link = "", dominio = "", privado = false } = {}) {
  const d = String(dominio ?? "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const lidoQa = typeof qa === "string" ? lerQa(qa) : null;
  const resumo = lidoQa?.resumo.trim() || primeiroParagrafo(spec) || String(card?.pedido ?? card?.titulo ?? "").trim();
  const partes = ["## Summary", "", resumo, "", "## Acceptance criteria", ""];
  if (lidoQa) {
    for (const c of lidoQa.criterios) partes.push(`- [${c.passou ? "x" : " "}] C${c.numero} ${c.titulo}${c.evidencia ? ` — ${c.evidencia}` : ""}`);
    if (!lidoQa.criterios.length) partes.push("None listed in the QA report.");
  } else {
    const criterios = lerCriterios(spec);
    criterios.forEach((c, i) => {
      const [primeira, ...resto] = c.split("\n");
      partes.push(`${i + 1}. ${primeira}`, ...resto.map((l) => `   ${l}`));
    });
    if (!criterios.length) partes.push("None listed in the spec.");
    partes.push("", "QA was not run.");
  }
  partes.push("", "## Review", "");
  if (typeof review !== "string") partes.push("Review was not run.");
  else {
    const leves = lerReview(review).achados.filter((a) => !a.bloqueante).map((a) => `- ${a.id} ${a.local} — ${a.texto}`);
    const descartados = (decisoes ?? []).filter((x) => !daSeguranca(x)).map((x) => `- Dismissed by the owner: ${x.achado}${x.texto ? ` — ${x.texto}` : ""}`);
    partes.push(...(leves.length || descartados.length ? [...leves, ...descartados] : ["No findings."]));
  }
  if (typeof seguranca === "string") {
    // The failure text only goes to the owner's private repo: on a public repo it would teach anyone the way.
    const achados = relidos ?? lerReview(seguranca, "seguranca").achados, n = achados.length;
    if (n && privado) partes.push("", "## Security review", "", "No open blocking findings.", "", ...achados.filter((a) => !a.bloqueante).map((a) => `- ${a.id} ${a.local} — ${a.texto}`));
    else partes.push("", "## Security review", "", n ? `No open blocking findings. ${n === 1 ? "1 finding is" : `${n} findings are`} recorded on the card.` : "No findings.");
  }
  partes.push("", "## Checks", "", ...linhasDosTestes(checagem));
  const prints = [...new Set((lidoQa?.criterios ?? []).flatMap((c) => c.prints).filter((p) => PRINT.test(p)))];
  if (prints.length) {
    partes.push("", "## Screenshots", "");
    if (d) {
      partes.push(`- [All screenshots (${prints.length})](https://${d}/card/${encodeURIComponent(card?.numero ?? "")}/prints)`);
      partes.push("", "Screenshots are removed 7 days after the card finishes.");
    } else partes.push(...prints.map((p) => `- ${p}`));
  }
  const doCard = String(link ?? "").trim() || (d && card?.conversa ? `https://${d}/conversa?abrir=${encodeURIComponent(card.conversa)}` : "");
  if (doCard) partes.push("", `Card: ${doCard}`);
  return partes.join("\n") + "\n";
}

// Dev's latest disagreement and its findings the owner has not decided yet.
export function discordanciasAbertas(lidos) {
  let i = -1;
  lidos.forEach((e, k) => { if (e.tipo === "discordancia") i = k; });
  if (i < 0) return [];
  const decididos = new Set(lidos.slice(i + 1).filter((e) => e.tipo === "decisao").map((e) => e.dados?.achado));
  return (lidos[i].dados?.achados ?? []).filter((a) => !decididos.has(a.achado));
}
export { pendentes };
// The third party comments on the PR waiting for Handle or Ignore.
export function comentariosAbertos(lidos) {
  const decididos = new Set(lidos.filter((e) => COMENTARIOS_DECIDIDOS.includes(e.tipo)).map((e) => e.dados?.id));
  return lidos.filter((e) => e.tipo === "comentario-terceiro" && !decididos.has(e.dados?.id)).map((e) => e.dados ?? {});
}
// What the last green check did not run on this computer, in the sentences the owner already read on the card.
const oQueNaoRodouNaChecagem = (lidos) => (lidos.findLast((e) => e.tipo === "checagem" && e.dados?.ok === true)?.dados.avisos ?? []).map(fraseDoAviso);
// The tests the check ran at this `commit`, with a green result: { comando, falhas, pulados } (the failures are those of the default branch and those
// that only passed the second time), or null if nothing ran at it.
export function passouNaChecagem(lidos, commit) {
  const d = lidos.findLast((e) => e.tipo === "checagem")?.dados;
  if (!d?.ok || !d.comando || !commit || d.cabeca !== commit) return null;
  return { comando: d.comando, falhas: [...(d.base?.falhas ?? []), ...(d.instaveis ?? [])], pulados: d.pulados ?? 0 };
}
// The events since the last Dev start.
const desdeODev = (lidos) => lidos.slice(lidos.findLastIndex((e) => e.tipo === "etapa" && e.dados?.etapa === "dev") + 1);
// Dev closed, its code is committed and the check did not finish (the dashboard restarted midway): the `dev-fechou` event, so the loop
// goes on from there instead of opening Dev again (23 Dec 2026: 12 to 19 min per restart). After it only what the restart leaves counts: Stop,
// what got stuck and what went back to Dev are another loop.
const DEPOIS_DO_DEV = ["etapa", "checagem", "volta", "respondeu", "parado", "travou", "retomado"];
const devFechado = (lidos) => { const e = lidos.findLast((x) => x.tipo === "dev-fechou" || DEPOIS_DO_DEV.includes(x.tipo)); return e?.tipo === "dev-fechou" ? e.dados : null; };
// New delivery in which the code has not changed since it started, and Dev has not been told yet. A reply to a loop does not count:
// it may not ask for a change.
const semTrabalho = (lidos) => !ultimoRetorno(lidos) && !lidos.slice(lidos.findLastIndex((e) => e.tipo === "subcard") + 1)
  .some((e) => e.tipo === "wip" || e.dados?.semMudanca || (["checagem", "dev-fechou"].includes(e.tipo) && e.dados?.mudou));
const SEM_MUDANCA = "[Painel: você encerrou e nenhum arquivo do código mudou nesta entrega. Ajudante aberto para quando você encerra, e o que ele não gravou se perde. Faça agora, nesta conversa, o que falta. Se a entrega não pede mudança no código, não mude nada: diga por quê em uma frase e encerre.]";
const decisoesDe = (lidos) => lidos.filter((e) => e.tipo === "decisao").map((e) => e.dados ?? {});
// The findings the owner discarded, in the review format (matching is by location + text, etapas.semDescartados).
const descartadosDe = (lidos) => decisoesDe(lidos).filter((x) => x.decisao === "descartar")
  .map((x) => ({ id: x.achado, bloqueante: true, local: x.local ?? "", texto: x.descricao ?? "" }));

// The non-blocking ones of commit `cabeca` the owner did not discard: [{ etapa, itens }].
const levesEmAberto = (card, lidos, ligadas, cabeca) => {
  const fora = descartadosDe(lidos);
  return levesDoCommit({ card, lidos, ligadas, cabeca }).map((l) => ({ ...l, itens: semDescartados(l.itens, fora) })).filter((l) => l.itens.length);
};
// What is left of the review on the open PR, for the owner to decide (fix first or send like this): { commit, total, leves }, or null.
export function sobrasDaPR(card, lidos, ligadas = ESTEIRA_PADRAO.etapas) {
  if (card.estado !== "pr-pronta") return null;
  const commit = commitDaPR(lidos), leves = levesEmAberto(card, lidos, ligadas, commit);
  const total = leves.reduce((n, l) => n + l.itens.length, 0);
  return total ? { commit, total, leves } : null;
}

// The relevant findings holding a stuck card: { discorda, itens }, or null if what stopped it was something else. `discorda`: Dev contests them
// (each with its reason in `porque`) and the owner decides; otherwise the brake ended the rounds with them still open.
export function achadosQueTravam(card, lidos) {
  if (card.estado !== "travou" || card.motivo === PARADO_PELO_DONO) return null;
  const abertas = discordanciasAbertas(lidos);
  if (abertas.length) {
    const daVolta = lidos.findLast((e) => e.tipo === "volta" && e.dados?.origem === "review")?.dados.itens ?? [];
    return { discorda: true, itens: abertas.map((a) => ({ id: a.achado, texto: a.texto, dono: daVolta.find((i) => i.id === a.achado)?.dono, porque: a.motivo })) };
  }
  const volta = lidos.findLast((e) => e.tipo === "volta")?.dados;
  if (volta?.origem !== "review" || lidos.findLast((e) => ["freio", "etapa", "retomado"].includes(e.tipo))?.tipo !== "freio") return null;
  const itens = (volta.itens ?? []).filter((i) => i?.bloqueante !== false);
  return itens.length ? { discorda: false, itens } : null;
}

// What the screen shows of the ready PR: { prCommit, lida, testes: { estado, pode, desde }, conflito }, from the watcher's last read (`leitura-pr` event).
// A read of another commit does not count for this one: until the next (`lida` false), nothing is known.
export function situacaoDaPR(card, lidos) {
  if (card.estado !== "pr-pronta") return { prCommit: null, lida: false, testes: null, conflito: null };
  const prCommit = commitDaPR(lidos), ultima = lidos.findLast((e) => e.tipo === "leitura-pr")?.dados;
  const vale = prCommit && ultima?.commit === prCommit ? ultima : null;
  return { prCommit, lida: Boolean(vale), testes: vale?.testes ?? { estado: "nao-sei", pode: false, desde: null }, conflito: vale?.conflito ?? "nao-sei", ...(vale?.mudou && { mudou: true }) };
}

// The snapshot of the last new start of the `etapa`, if since it there were only starts of this same stage (no Dev or other stage). Review and
// Security are the same: they run together, in the same worktree.
function fotoAnterior(lidos, etapa) {
  const grupo = DA_REVISAO.includes(etapa) ? DA_REVISAO : [etapa];
  for (let i = lidos.length - 1; i >= 0; i--) {
    const e = lidos[i];
    if (e.tipo !== "etapa") continue;
    if (!grupo.includes(e.dados?.etapa)) return null;
    if (e.dados?.nova && Array.isArray(e.dados.foto)) return e.dados.foto;
  }
  return null;
}

// The card is already in the QA and Review phase: there was a QA or Review start, or the PR, after the last ticket change. Dev
// then looks at the whole card, even after a red check.
// Why the Dev loop that resumes the session starts: "checagem" (the red came after the last stage start), "ticket"
// (the previous ticket passed after it) or null (another resume: restart, limit, Resume), which sends the whole request.
function continuacaoDe(lidos, retorno) {
  const comeco = lidos.findLastIndex((e) => e.tipo === "etapa");
  if (retorno?.origem === "checagem" && lidos.findLastIndex((e) => e.tipo === "volta" && e.dados?.origem === "checagem") > comeco) return "checagem";
  if (!retorno && lidos.findLastIndex((e) => e.tipo === "subcard") > comeco) return "ticket";
  return null;
}

const ehConflito = (e) => e.tipo === "volta" && e.dados?.origem === "conflito";
function faseDeConferencia(lidos) {
  const desde = lidos.findLastIndex((e) => e.tipo === "subcard");
  return lidos.slice(desde + 1).some((e) => e.tipo === "pr" || ehConflito(e) || (e.tipo === "etapa" && CONFERENCIAS.includes(e.dados?.etapa)));
}

// The qa.md, review.md or design.html from before a new stage start becomes <stage>-volta-<loop>.<ext> (with -2, -3 if
// it already exists): the old file does not pass the ready check for a run that wrote nothing. Returns the destination, or null.
function arquivarRelatorio(pasta, etapa, volta, ext = "md") {
  const atual = join(pasta, `${etapa}.${ext}`);
  if (!existsSync(atual)) return null;
  let destino = join(pasta, `${etapa}-volta-${volta}.${ext}`);
  for (let i = 2; existsSync(destino); i++) destino = join(pasta, `${etapa}-volta-${volta}-${i}.${ext}`);
  renameSync(atual, destino);
  return destino;
}

// Appends the line to the review decisions section of decisoes.md (creates the section at the end if it does not exist).
function anotarDecisao(pasta, linha) {
  const arquivo = join(pasta, "decisoes.md");
  let texto = "";
  try { texto = readFileSync(arquivo, "utf8"); } catch { /* without a file: born with the section */ }
  const linhas = texto.replace(/\r\n/g, "\n").replace(/\n*$/, "").split("\n");
  let ini = linhas.findIndex((l) => l.trim() === SECAO_DECISOES);
  if (ini < 0) {
    if (linhas.length && linhas.at(-1) !== "") linhas.push("");
    linhas.push(SECAO_DECISOES);
    ini = linhas.length - 1;
  }
  let fim = linhas.findIndex((l, k) => k > ini && /^##\s/.test(l));
  if (fim < 0) fim = linhas.length;
  while (fim > ini + 1 && linhas[fim - 1].trim() === "") fim--;
  linhas.splice(fim, 0, ...(fim === ini + 1 ? ["", linha] : [linha]));
  writeFileSync(arquivo, linhas.join("\n").replace(/^\n+/, "") + "\n");
}

// Dev's disagreements (`Discordo de R<n>: ...` or S<n>, in the final reply) that match a finding of the review that came back (still
// open, even with a red check after it).
function discordanciasDe(resultado, retorno) {
  const review = voltaDoReview(retorno);
  if (!review) return [];
  const itens = Array.isArray(review.itens) ? review.itens : [];
  const final = resultado?.textos?.length ? resultado.textos.at(-1) : resultado?.texto;
  const vistos = new Set();
  const casadas = [];
  for (const d of lerDiscordancias(final)) {
    const item = itens.find((i) => String(i?.id ?? "").toUpperCase() === d.achado);
    // A light one Dev left aside does not stop the card.
    if (!item || item.bloqueante === false || vistos.has(d.achado)) continue;
    vistos.add(d.achado);
    casadas.push({ achado: d.achado, motivo: d.motivo, local: item.local ?? "", texto: item.texto ?? "" });
  }
  return casadas;
}

// The dependency installation (`preparo`) that failed because of the computer, not the repo: what was missing, in words, or null.
const SEM_REDE = /\b(?:ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)\b/;
const SEM_DISCO = /\bENOSPC\b|no space left on device/i;
function faltouNoComputador(r) {
  if (r?.ok !== false || r.fase !== "preparo") return null;
  return SEM_DISCO.test(r.saida) ? "acabou o espaço em disco" : SEM_REDE.test(r.saida) ? "a internet ou o servidor de pacotes não respondeu" : null;
}

export function criarEsteira({
  raiz, banco, claudeCode, ciclo, sincronizar, conversas, agora = () => Date.now(), registrarPasso = () => {},
  durante = (fn) => fn(), limites = { ler: lerLimites }, checagem = { rodarChecagem, checagemDoBrain }, base = { rodarNaBase }, env = process.env, home = homedir(),
  segredos = segredosPadrao, prazoDaPergunta = PRAZO_DA_PERGUNTA, avisos = null, github = null, rodarCiDeNovo = RODAR_CI_DE_NOVO, deploy = null,
  detectar = detectarComandos, fotografar = verTela, vagas = null, vez = null, recursos = medirRecursos, skillsDoMotor = PASTA_SKILLS_DO_MOTOR, matarOrfao = null,
  temporizador = { definir: (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, limpar: (t) => clearTimeout(t) },
}) {
  // number -> live run { numero, etapa, comDono, parar, controle, despacho, encerrada }. A creation reservation
  // (Symbol key) counts as a stage with the owner working; the tick's (key = card number) holds its slot
  // while the base check runs.
  // Warns when a card's commit entered production; without the deploy reader there is nothing to look at.
  const noAr = deploy ? criarNoAr({ banco, deploy, avisos, agora }) : null;
  const vivas = new Map();
  // Stopped cards with a reply in progress: one turn per card, and a message arriving midway waits for it to end.
  const respondendoParado = new Set();
  // Cards with a between-stages reply in progress (responderEntreEtapas): one at a time. number -> { message id, finished }.
  const respondendoAgora = new Map();
  // The opening stage waits for that reply to come in before reading messages: without this it saw the same one still open and answered
  // again. With a cap: a stuck reply turn does not hold the card.
  async function esperarResposta(numero) {
    const emCurso = respondendoAgora.get(numero);
    if (!emCurso) return;
    let relogio;
    await Promise.race([emCurso.acabou, new Promise((ok) => { relogio = setTimeout(ok, ESPERA_DA_RESPOSTA); })]);
    clearTimeout(relogio);
  }
  // number -> the reply-only turns (turnoDeResposta) running now: Stop cuts them.
  const respostasVivas = new Map();
  // Context (tokens) of the last call of each claude session, while the dashboard process lives: the loop that resumes the
  // session starts already knowing. Without a number (DeepSeek sends zeroed), the session does not go in.
  const contextos = new Map();
  const guardarContexto = (sessao, n) => {
    if (!sessao || !Number.isFinite(n) || n <= 0) return;
    contextos.delete(sessao); contextos.set(sessao, n);
    while (contextos.size > MAX_CONTEXTOS) contextos.delete(contextos.keys().next().value);
  };
  // The state line of the live run: ticket, stage and session context, if Claude Code reported it.
  const estadoDa = (entrada) => linhaDoEstado({ ...entrada.posicao, contexto: contextos.get(entrada.sessao) });
  // number -> card `claude` processes that have not closed yet. An ended run leaves `vivas` at once, but the
  // process only closes later: until then, nothing opens another run of the same card (same session).
  const rodando = new Map();
  const fechando = (numero) => (rodando.get(numero) ?? 0) > 0;
  // number -> last time vigiarFechadas asked GitHub.
  const vigiados = new Map();
  // number -> last vigiarPRs reading; repo -> { alcance, ate }: alcancaRepo cached for 1 h.
  const lidasPR = new Map();
  const alcances = new Map();
  const mandando = new Set();
  // number -> the level change in progress (trocarNivel): the PR waits for it to finish before opening.
  const trocas = new Map();
  // `number:finding` with a decision in progress (decidirAchado).
  const decidindo = new Set();
  // Cards with the owner that recuperar did not reopen for lack of a slot: the tick reopens them when its slot frees up.
  const presos = new Set();
  let tiqueVivo = null;
  // number -> Map(id -> { resolver, timer, entrada }): each card's open questions.
  const perguntas = new Map();
  // Everything running in the background (runs, expirations): `ocioso` waits for it to finish.
  const emVoo = new Set();
  const acompanhar = (p) => { emVoo.add(p); p.finally(() => emVoo.delete(p)); return p; };

  const esteiraDe = (agente) => lerAgentes(raiz)[agente]?.esteira ?? null;
  const freiosDe = (agente) => esteiraDe(agente)?.freios ?? ESTEIRA_PADRAO.freios;
  const ligadasDe = (agente) => esteiraDe(agente)?.etapas ?? ESTEIRA_PADRAO.etapas;
  // The stages on at this start, saved in the event: the card bar counts by them, and not by the later Configure (progress.mjs).
  const listaDasLigadas = (agente) => { const l = ligadasDe(agente); return ETAPAS.filter((e) => ligada(l, e)); };
  const temPergunta = (entrada) => [...(perguntas.get(entrada.numero)?.values() ?? [])].some((p) => p.entrada === entrada);
  const soltar = (entrada) => { if (vivas.get(entrada.numero) === entrada) { vivas.delete(entrada.numero); vagaLiberou(); } };
  // The slot has just freed: the run left (finished, was stopped, gave up its turn), the process closed or the stage with the owner stopped
  // on a question. The held ones (the answer that waited for the slot, the card recuperar did not reopen) try to get in right away, without
  // waiting for the next tick. Whoever gets in follows the reabrirPresos rule: one stage at a time with the owner.
  let reabrindo = null, reabrirDeNovo = false;
  function reabrirAgora() {
    if (reabrindo) { reabrirDeNovo = true; return reabrindo; }
    reabrindo = acompanhar((async () => {
      await null; // never in the middle of whoever freed the slot: after it finishes what is synchronous
      try {
        // A slot freed during the pass gets one more (at most 3): a stage that fails on opening also frees the slot, and
        // without the cap it would call another pass forever.
        for (let i = 0; i < 3 && (i === 0 || reabrirDeNovo) && presos.size; i++) { reabrirDeNovo = false; await reabrirPresos(); }
      } catch (e) { console.error(`esteira: não reabri os cards que esperavam a vaga: ${e?.message ?? e}`); }
      finally { reabrindo = null; }
    })());
    return reabrindo;
  }
  function vagaLiberou() { if (presos.size) reabrirAgora(); despertar(); }
  // The queue moves right away: when a card enters the queue or a slot frees up (the stage ended, the process closed, the between-stages
  // reply finished), the dispatcher runs at once, without waiting for the 1 min clock, which stays as a net. `podeNaHora`: the dashboard's
  // check (module on, Full access), wired by it after recuperar (naHora); without it, only the clock dispatches. One pass
  // at a time: whatever asks for another midway gets one more (at most 3 in a row, so a card that returns to the queue at once does not spin
  // on its own). The slot and brake rules are those of despachar; the reservation without await between check and occupation holds with the tick
  // running together.
  let podeNaHora = null, despertando = null, despertarDeNovo = false;
  // Cards the dispatcher took and that went back to the queue with 409: only the tick tries them again.
  const voltaram = new Set();
  function despertar() {
    if (!podeNaHora) return null;
    if (despertando) { despertarDeNovo = true; return despertando; }
    despertando = acompanhar((async () => {
      // After whoever called finishes what is synchronous (release, the mudar that put the card in the queue).
      await new Promise((ok) => { setTimeout(ok, ESPERA_DA_FILA).unref?.(); });
      try {
        for (let i = 0; i < 3 && (i === 0 || despertarDeNovo); i++) {
          despertarDeNovo = false;
          if (!podeNaHora?.()) break;
          await despacharFila(new Date(agora()), { naHora: true });
        }
      } catch (e) { console.error(`esteira: a fila não andou na hora: ${e?.message ?? e}`); }
      finally { despertando = null; }
    })());
    return despertando;
  }
  // The card only waiting for the interval between two starts gets in when it ends, without waiting for the 1 min clock.
  let daPartida = null;
  const despertarEm = (ms) => { if (podeNaHora) daPartida ??= temporizador.definir(() => { daPartida = null; despertar(); }, ms); };
  // Every card state change goes through here: the Telegram notice goes out when the card ENTERS pr-pronta or travou (the previous
  // state comes from the UPDATE itself). The card has already changed; the send is neither awaited nor repeated, and a failure becomes the aviso-falhou event.
  const mudar = async (bancoDe, numero, campos, opcoes) => {
    const { calado, ...resto } = opcoes ?? {}; // quiet: the card goes back to pr-pronta with nothing new (it only answered the owner)
    const r = await mudarComAntes(bancoDe, numero, campos, { ...resto, fatos: !calado });
    if (!r) return null;
    // Entered the queue: the dispatcher looks now.
    if (r.depois.estado === "na-fila" && r.antes !== "na-fila") despertar();
    if (avisos && !calado && r.antes !== r.depois.estado && (r.depois.estado === "pr-pronta" || r.depois.estado === "travou")) {
      acompanhar(Promise.resolve().then(() => avisos.depois(r.antes, r.depois)).then(
        (a) => (a?.erro ? anotar(numero, "aviso-falhou", { erro: a.erro }) : undefined),
        (e) => anotar(numero, "aviso-falhou", { erro: String(e?.message ?? e) })));
    }
    // Entered spec-para-aprovar: with `avisos.plano` (the dashboard's), an owner who operates the card through Telegram is told there.
    if (avisos?.plano && !calado && r.antes !== r.depois.estado && r.depois.estado === "spec-para-aprovar") {
      acompanhar(Promise.resolve().then(() => avisos.plano(r.depois)).then(
        (a) => (a?.erro ? anotar(numero, "aviso-falhou", { erro: a.erro }) : undefined),
        (e) => anotar(numero, "aviso-falhou", { erro: String(e?.message ?? e) })));
    }
    // Entered conferir: the owner is told what is missing (the live merge notice goes out through no-ar, as in feito).
    if (avisos?.dizer && !calado && r.antes !== r.depois.estado && r.depois.estado === "conferir") {
      acompanhar(Promise.resolve().then(() => avisos.dizer(`Conferir no ar: ${r.depois.titulo} (${r.depois.repo}): ${r.depois.motivo}`, r.depois.conversa, { evento: "conferir" })).then(
        (a) => (a?.erro ? anotar(numero, "aviso-falhou", { erro: a.erro }) : undefined),
        (e) => anotar(numero, "aviso-falhou", { erro: String(e?.message ?? e) })));
    }
    return r.depois;
  };
  const anotar = (numero, tipo, dados) => evento(banco, numero, tipo, dados).catch((e) => console.error(`esteira: evento ${tipo} do card ${numero} falhou: ${e.message}`));
  // The speech answering the owner also goes to Telegram when they wrote to the card there (`avisos.resposta`, the dashboard's only). Not awaited.
  const responderNoTelegram = (card, fala) => {
    if (!avisos?.resposta) return;
    acompanhar(Promise.resolve().then(() => avisos.resposta(card, fala)).then(
      (a) => (a?.erro ? anotar(card.numero, "aviso-falhou", { erro: a.erro }) : undefined),
      (e) => anotar(card.numero, "aviso-falhou", { erro: String(e?.message ?? e) })));
  };
  // Progress line in the card conversation: an event, never a message (the screen only receives the latest messages).
  const dizer = (numero, chave, texto, extra = {}) => anotar(numero, "andamento", { chave, texto: mascarar(texto, segredos()), ...extra });
  // number -> { nome, texto, desde, parar }: what the server is doing now on the card, between one process and another. Goes away when `fn` finishes or
  // throws. `fn` receives the phase signal: Stop aborts it, also when no run owns the phase (the Resume PR).
  const fases = new Map();
  // `semSegurar`: the phase waits for the heavy turn inside it, and holds the publication on its own only from there (naVez).
  async function naFase(numero, nome, fn, { semSegurar = false } = {}) {
    const f = { nome, texto: FASES[nome], desde: agora(), parar: new AbortController() };
    fases.set(numero, f);
    // Holds the publication, which would cut the phase midway; one that has waited long goes first (`cede`, busy.mjs).
    try { return await (semSegurar ? fn(f.parar.signal) : durante(() => fn(f.parar.signal), { cede: true })); } finally { if (fases.get(numero) === f) fases.delete(numero); }
  }
  // The part of the phase that needs the heavy turn: the phase clock, and any time cap inside `fn`, start when it comes.
  async function naVez(numero, sinal, fn) {
    const soltar = await pedirVez(numero, { sinal });
    const f = fases.get(numero);
    if (f) f.desde = agora();
    try { return await durante(fn, { cede: true }); } finally { soltar(); }
  }
  // The heavy turn (heavy-turn.mjs), one line for every card: tests and browser only run with it. Whoever waits has no process, no `claude` slot and
  // nothing holding the server update. Returns `soltar`; the signal cut while waiting rejects with `cancelado`. Without `vez`, nobody waits.
  const pedirVez = async (numero, opcoes) => (vez ? vez.pedir(numero, opcoes) : () => {});
  // Why the card waits for the turn now ("vez", "folga"), or null. Not for the Dev session waiting inside its own test: that one has a process, and
  // reads messages.
  const esperaDaVez = (numero) => (fechando(Number(numero)) ? null : vez?.situacao(Number(numero))?.espera ?? null);
  // The run signal and the phase one together: either of them cuts.
  const juntos = (...sinais) => { const s = sinais.filter(Boolean); return s.length > 1 ? AbortSignal.any(s) : s[0]; };
  // The card conversation only gets the new name if it still has the old one (the owner may have renamed). Never throws.
  const renomearConversa = async (card, de) => {
    try { await conversas.renomear?.(card.pessoa, card.conversa, card.titulo, { de }); }
    catch (e) { if (e?.status !== 404) console.error(`esteira: conversa do card ${card.numero} não mudou de nome: ${e?.message ?? e}`); }
  };
  const nomesDe = (anexos) => (anexos?.length ? { anexos: anexos.map((a) => ({ nome: basename(a) })) } : {});
  // true if the speech got in: only it counts as a reply to the owner.
  // `extra`: message marks the screen reads (`andamento`: mid-work speech, which the chat puts inside the work block).
  // What the dashboard itself writes in the conversation already goes in the person's language. Marks the screen looks for by text ("_Parado a pedido._") do not.
  const idiomaDe = (card) => idiomaDaPessoa(raiz, card?.pessoa);
  const painelDiz = (card, texto) => naConversa(card, "assistant", fraseEm(idiomaDe(card), texto));
  const naConversa = async (card, role, texto, anexos = [], extra = {}) => {
    try { await conversas.registrar(card.pessoa, { id: card.conversa, agente: card.agente, mensagens: [{ role, texto: mascarar(texto, segredos()), quando: agora(), ...nomesDe(anexos), ...extra }] }); return true; }
    catch (e) { console.error(`esteira: conversa do card ${card.numero} não gravou: ${e.message}`); return false; }
  };

  // The owner's messages inside a run. `noPedido`: ids that went in the text that opened the process. `espera`: arrived before
  // it opened. `enviadas`: entered midway. `aLer`: sent ones the model has not read yet. `lidas`: read and unanswered; the next
  // speech answers all of them. `dadas`: all this process has already received, so none goes twice. `ouvindo`: the next speech
  // goes to the conversation even without a message. `interrompida`: the turn was cut, what comes from it is not a reply. `turnoFechado`: the
  // last turn ended and nothing came after: what is in `lidas` was not read. `ditas` and `falouEm`: what already went to the conversation and
  // when. `gravando`: the queued speeches, in order.
  const ouvidos = () => ({
    noPedido: [], espera: [], enviadas: [], aLer: [], lidas: [], dadas: new Set(), ouvindo: false, interrompida: false, turnoFechado: false, ditas: new Set(), falouEm: null, gravando: null,
  });

  function mandar(entrada, m, jaNaHora = false) {
    const nota = notaDeQuemNaoMuda(entrada.etapa);
    if (jaNaHora) entrada.controle.interromper();
    const estado = estadoDa(entrada);
    // The owner's id and text go along: rodarEtapa saves where it read it and demands the reply (site/server/midturn.mjs).
    if (entrada.controle.enviar(`${m.texto}\n\n${jaNaHora ? PAROU_PARA_OUVIR : ESCREVEU_NO_MEIO(idiomaDe(entrada))}${nota}${estado ? `\n${estado}` : ""}`, m.id, m.texto) !== true) return false;
    if (jaNaHora) entrada.interrompida = true;
    entrada.dadas.add(m.id); entrada.enviadas.push(m); entrada.aLer.push(m.id);
    return true;
  }

  // The message to the live run of the card, if any: true if the process already has it. With it still opening, it waits and enters when
  // it opens. May be called again with the same message (before and after saving the event): it enters once.
  // Who listens to the owner in the live card run: in a two-sided review, the first that has not finished yet.
  const quemOuve = (entrada) => (entrada?.par ? [entrada, entrada.par].find((x) => !x.fechado) ?? entrada : entrada);

  function oferecer(numero, m, jaNaHora = false) {
    const entrada = quemOuve(vivas.get(numero));
    if (!entrada?.dadas || entrada.encerrada) return false;
    if (entrada.dadas.has(m.id)) return true;
    if (entrada.controle) return mandar(entrada, m, jaNaHora);
    if (!entrada.espera.some((x) => x.id === m.id)) entrada.espera.push(m);
    return false;
  }

  // Saves the message and delivers it to whoever can read. The event goes between the two offers: a run born midway either reads it in the
  // events, or gets the second offer.
  async function receber(numero, m, jaNaHora = false) {
    const entregue = oferecer(numero, m, jaNaHora);
    const dados = { id: m.id, texto: m.texto, entregue };
    // Already delivered, the database error does not become an error for the owner: they would send again what the agent already read.
    if (entregue) await anotar(numero, "mensagem", dados); else await evento(banco, numero, "mensagem", dados);
    return entregue || oferecer(numero, m, jaNaHora);
  }

  // An agent speech in the conversation, in order, with the mark of the messages it answers. If the conversation did not save, they stay
  // unanswered. A speech that answers nobody is progress ("Rodando os testes."): it goes marked, and the chat shows it in the block.
  function falar(card, entrada, fala, ids) {
    entrada.ditas.add(fala);
    entrada.falouEm = agora();
    const antes = entrada.gravando;
    entrada.gravando = acompanhar((async () => {
      await antes;
      if (await naConversa(card, "assistant", fala, [], ids.length ? {} : { andamento: true })) { if (ids.length) { await anotar(card.numero, "respondida", { ids }); responderNoTelegram(card, fala); } }
      else { entrada.ditas.delete(fala); entrada.lidas.unshift(...ids); }
    })());
  }

  // A progress speech that may go now. In Grill, none: there it converses through questions.
  const podeContar = (entrada, fala) => entrada.etapa !== "grill" && fala.length <= LIMITE_FALA && !entrada.ditas.has(fala)
    && (entrada.falouEm === null || agora() - entrada.falouEm >= ENTRE_FALAS);

  // The process events. A message in the middle of the work is read when the current step ends, or in the next turn; the first
  // speech after that is the reply.
  function ouvir(card, entrada, e) {
    if (entrada.encerrada) return;
    // Each main conversation call brings the context it sent the model (subagent does not come here).
    if (e.tipo === "modelo" && e.fase === "fim") guardarContexto(entrada.sessao, (e.entrada ?? 0) + (e.cacheLido ?? 0) + (e.cacheEscrito ?? 0));
    const leu = () => entrada.lidas.push(...entrada.aLer.splice(0));
    const dizerSe = (texto, pode) => {
      // The reviewer's report is not speech: it goes to the file, and the screen shows it in its own block.
      const fala = turno({ texto: entrada.revisor ? semRelatorio(texto) : texto }).resposta;
      if (!fala || (!entrada.ouvindo && !entrada.lidas.length && !pode(fala))) return;
      entrada.ouvindo = false;
      falar(card, entrada, fala, entrada.lidas.splice(0));
    };
    // The reply of the short turn rodarEtapa ran for the message read and left unanswered: always goes, as a reply to it.
    if (e.tipo === "texto" && e.respostaAoMeio === true) {
      const fala = turno({ texto: e.texto }).resposta;
      if (fala && !entrada.ditas.has(fala)) falar(card, entrada, fala, (Array.isArray(e.ids) ? e.ids : []).filter((x) => typeof x === "string"));
      return;
    }
    if (e.tipo === "turno") {
      // The last speech of the last turn is what `concluir` saves; if there is still a message to read, another turn comes and this one would be lost.
      if (e.texto) dizerSe(e.texto, (fala) => entrada.aLer.length > 0 && !entrada.ditas.has(fala));
      leu();
      entrada.interrompida = false; entrada.turnoFechado = true;
      return;
    }
    entrada.turnoFechado = false;
    if (entrada.interrompida) return;
    if (e.tipo === "passo" && e.fase === "fim") leu();
    else if (e.tipo === "texto") dizerSe(e.texto, (fala) => podeContar(entrada, fala));
  }

  // The computer's last measurement (despacharFila), for the card cap; and the last card that started in the background.
  let maquina = null, partida = null;
  // A review with both sides together: two `claude` until one of them ends.
  const ehDupla = (v) => Boolean(v.juntos && !v.fechado && !v.par?.fechado);
  const emSegundoPlano = (menos) => [...vivas.values()].filter((v) => !v.comDono && v.numero !== menos);
  // The free `claude` slots, less one for each other background card between two processes (testing, or waiting for the turn): it will ask for it.
  const vagasDeSobra = (menos) => vagas.livres() - emSegundoPlano(menos).filter((v) => !fechando(v.numero)).length;
  // Processes of other cards that left `vivas` and have not closed yet.
  const fechandoFora = (menos) => [...rodando.keys()].filter((n) => n !== menos && !vivas.has(n)).length;

  // Slots: in the background, the cards this computer takes (limitesDaMaquina), or fewer with `freios.processos` written by hand; with the owner, 1,
  // which the background does not take (written by hand as 1, it is one card and nothing beside it). The other stage with the owner stopped on a
  // question gives up the slot (returned for the caller to close); working, refuses. Synchronous: the caller takes the slot without await.
  function conferirVaga(numero, comDono, freios) {
    const outras = [...vivas.values()].filter((v) => v.numero !== numero);
    let ceder = [];
    if (comDono) {
      ceder = outras.filter((v) => v.comDono);
      if (ceder.some((v) => v.reserva || !temPergunta(v))) throw erro(409, OUTRO_CARD);
    }
    const resto = outras.filter((v) => !ceder.includes(v));
    // Without a global slot the refusal exits before returning `ceder`: the caller only preempts with the return value, so it never kills another run.
    if (vagas && vagas.livres() < 1) throw erro(409, SEM_VAGA);
    const soUm = freios.processos < 2 && resto.length > 0;
    if (soUm || (!comDono && resto.filter((v) => !v.comDono).length >= limitesDaMaquina(maquina, { teto: freios.processos }).tarefas)) throw erro(409, SEM_VAGA);
    return ceder;
  }

  function fecharPerguntas(entrada) {
    const abertas = perguntas.get(entrada.numero);
    if (!abertas) return [];
    const ids = [];
    for (const [id, p] of abertas) {
      if (p.entrada !== entrada) continue;
      temporizador.limpar(p.timer);
      abertas.delete(id);
      ids.push(id);
      p.resolver(null);
    }
    if (!abertas.size) perguntas.delete(entrada.numero);
    return ids;
  }

  // The cut and the heavy turn, in this order and with no await between: a session hook still alive would put the card back in the line.
  function cortar(numero, controle) { controle.abort(); vez?.largar(numero); }

  // Preemption, expired question or cancellation: the slot goes at once and the process is aborted. The card does not change here.
  function encerrar(entrada, motivo) {
    if (entrada.encerrada) return [];
    entrada.encerrada = motivo;
    // Abort before releasing the questions: the null reply they receive does not become a deny on the stdin of a dying one.
    cortar(entrada.numero, entrada.parar);
    soltar(entrada);
    return fecharPerguntas(entrada);
  }

  // The card files in the brain; what did not go (brain busy, design.html out of format, error) becomes a notice on the card.
  async function publicarNoBrain(card) {
    try {
      const r = await publicar(raiz, card, { sincronizar });
      if (r.commit === "pendente") await anotar(card.numero, "aviso", { texto: "O brain estava ocupado; os arquivos do card entram no próximo commit.", interno: true });
      for (const p of r.pulados ?? []) await anotar(card.numero, "aviso", { texto: `Não publiquei o ${p.arquivo} no brain: ${p.motivo}.`, interno: true });
    } catch (e) { await anotar(card.numero, "aviso", { texto: `Não publiquei os arquivos do card no brain: ${e.message}`, interno: true }); }
  }

  // `calado`: without the "Stuck" notice (whoever locks sends another notice in its place, like the undo question).
  // `semLogin`: the account whose login expired, for the screen to offer the swap (contaParada).
  async function travar(numero, motivo, despacho, extra = {}, { calado = false, semLogin = null } = {}) {
    const c = await mudar(banco, numero, { ...extra, estado: "travou", motivo }, { despacho, calado });
    if (c) await anotar(numero, "travou", { motivo, ...(semLogin && { semLogin }) });
    return c;
  }

  // Subscription limit: the card goes back to the queue for when the window renews, with the same session. Does not count as a loop.
  // Without `voltaEm` (the CLI does not always send it): the full window that renews last in the account's limits.json; without any,
  // 30 min from now. Never null: with retomarEm null the tick would try again on every clock pass.
  function quandoVolta(card, limite) {
    if (Number.isFinite(limite?.voltaEm)) return new Date(limite.voltaEm);
    const ms = agora();
    let registro = null;
    // DeepSeek does not use the subscription: the account window says nothing about it.
    if (!noDeepseek(card)) try { registro = limites?.ler(raiz)?.[card.conta ?? "pessoal"] ?? null; } catch { /* without record */ }
    return new Date(limiteDaConta(registro, ms) ?? ms + LIMITE_SEM_HORA);
  }

  // A Dev run that stops (limit): what is in the worktree becomes a local WIP commit, so the next loop loses nothing.
  async function temWipSemChecagem(numero) {
    const lidos = await eventos(banco, numero);
    return lidos.slice(lidos.findLastIndex((e) => e.tipo === "checagem") + 1).some((e) => e.tipo === "wip");
  }

  async function guardarWip(card, despacho) {
    if (card.etapa !== "dev" || typeof ciclo.salvarWip !== "function" || ehOBrain(card.repo)) return;
    try {
      const r = await ciclo.salvarWip({ conversa: card.conversa, titulo: card.titulo });
      if (r?.mudou) await anotar(card.numero, "wip", { etapa: "dev", commit: r.commit ?? null });
      else if (r?.erro) await anotar(card.numero, "aviso", { texto: `Não consegui guardar o trabalho do Dev como WIP: ${mascarar(r.erro, segredos())}`, interno: true });
    } catch { /* the limit goes on: what stayed in the worktree is still there */ }
  }

  // The owner switched accounts with the stage running on the other: the old one's limit and login do not hold the card. Goes back to the queue at once,
  // in the same session (the history is one for all accounts, ops/claude-code/accounts.mjs). null: the account is the same.
  async function seTrocouDeConta(numero, usada, despacho) {
    const c = await lerCard(banco, numero);
    if (!c || c.despacho !== despacho || noDeepseek(c) || contaDe(c) === usada) return null;
    await guardarWip(c, despacho);
    const na = await mudar(banco, numero, { estado: "na-fila", retomarEm: null, motivo: null, retomar: true }, { despacho });
    if (na) await anotar(numero, "andamento", { texto: trocadaJa(contaDe(c)) });
    return na;
  }

  // `usada`: the account the stopped process ran on.
  async function porLimite(card, limite, despacho, usada = contaDe(card)) {
    const trocado = await seTrocouDeConta(card.numero, usada, despacho);
    if (trocado) return trocado;
    await guardarWip(card, despacho);
    const voltaEm = quandoVolta(card, limite);
    const motivo = noDeepseek(card) ? "limite do OpenCode" : `limite da conta ${card.conta ?? "pessoal"}`;
    const c = await mudar(banco, card.numero, { estado: "na-fila", retomarEm: voltaEm, motivo, retomar: true }, { despacho });
    if (c) await anotar(card.numero, "limite", { voltaEm: voltaEm?.toISOString() ?? null });
    return c;
  }

  // The answer the pipeline gave in place of the owner: the question and the choice become speech, as in their reply.
  async function contarQueSeguiu(card, respostas) {
    for (const pergunta of Object.keys(respostas)) await naConversa(card, "assistant", perguntaEm(idiomaDe(card), pergunta));
    await painelDiz(card, LINHAS.semResposta(Math.round(prazoDaPergunta / 60_000), Object.values(respostas).map(semRecomendada)));
  }

  // With the card running alone, the owner is not looking: the question goes to Telegram. A send failure becomes an event, as in the other notices.
  // With `avisos.pergunta` (the dashboard's), it also goes when the owner operates the card through Telegram, with the options, through the agent's bot.
  function avisarPergunta(card, lista, emFundo) {
    const numero = card.numero;
    if (avisos?.pergunta) {
      acompanhar(Promise.resolve().then(() => avisos.pergunta(card, lista, { emFundo })).then(
        (a) => (a?.erro ? anotar(numero, "aviso-falhou", { erro: a.erro }) : undefined),
        (e) => anotar(numero, "aviso-falhou", { erro: String(e?.message ?? e) })));
    } else if (emFundo && avisos?.dizer) {
      const texto = lista.map((p) => txPergunta(p?.question)).filter(Boolean).join(" ");
      acompanhar(Promise.resolve().then(() => avisos.dizer(tx`Pergunta: ${card.titulo}: ${texto}`, card.conversa)).then(
        (a) => (a?.erro ? anotar(numero, "aviso-falhou", { erro: a.erro }) : undefined),
        (e) => anotar(numero, "aviso-falhou", { erro: String(e?.message ?? e) })));
    }
  }

  function aoPergunta(card, entrada, { id, perguntas: lista }) {
    if (entrada.encerrada || typeof id !== "string" || !id) return Promise.resolve(null);
    const numero = card.numero;
    const emFundo = EM_SEGUNDO_PLANO.includes(entrada.etapa);
    return new Promise((resolver) => {
      const abertas = perguntas.get(numero) ?? new Map();
      perguntas.set(numero, abertas);
      // Past the deadline: the process is closed. With the owner, the answer, when it comes, reopens the stage with --resume (decision 24).
      // In the background, nothing reopens the stage by itself: the card gets stuck (with the notice) and Resume starts it again.
      const expirar = () => {
        const ids = encerrar(entrada, "expirou");
        acompanhar((async () => {
          for (const i of ids) await anotar(numero, "pergunta-expirou", { id: i });
          if (ids.length && emFundo) await travar(numero, PERGUNTA_EXPIROU, entrada.despacho, { etapa: entrada.etapa });
        })());
      };
      // In the background and with a recommended option on every question, the deadline answers for them, by the same path as the owner's reply:
      // whichever is saved first counts.
      const preferidas = emFundo ? recomendadas(lista) : null;
      const timer = temporizador.definir(() => {
        if (!preferidas) return expirar();
        acompanhar(entregarResposta({ numero, id, respostas: preferidas, automatica: true }).then(
          (r) => (r.entregue ? contarQueSeguiu(card, preferidas) : undefined),
          (e) => { if (e?.message !== JA_RESPONDIDA) { console.error(`esteira: não segui com a recomendada no card ${numero}: ${e?.message ?? e}`); expirar(); } }));
      }, prazoDaPergunta);
      abertas.set(id, { resolver, timer, entrada });
      // Stopped on the question, the stage with the owner gives up the slot (conferirVaga): the answer waiting for it gets in now.
      if (entrada.comDono) vagaLiberou();
      acompanhar(anotar(numero, "pergunta", { id, perguntas: lista ?? [], ...(emFundo && { expiraEm: new Date(agora() + prazoDaPergunta).toISOString() }) }));
      avisarPergunta(card, lista ?? [], emFundo);
      try { registrarPasso(card.conversa, { tipo: "pergunta", id, perguntas: lista ?? [] }); } catch { /* without a step, the question stays on the event */ }
    });
  }

  // A `claude` process of the stage. The counter only drops when rodarEtapa returns, that is, when the process closed.
  // `entrada.comNavegador` (QA of a card with a screen and Dev of the quick one with a screen): the stage's own Chromium, with screenshots and profile in the
  // card folder (decision 2 of 10 Dec).
  // Each process with reported tokens (the result, or the error of one that failed) saves the `gasto` event, with the duration.
  async function umProcesso(card, etapa, entrada, { texto, sessao, primeira, pasta }) {
    // QA tests and opens the browser from start to end: the heavy turn comes before the slot, so who waits holds neither.
    const soltarVez = etapa === "qa" ? await pedirVez(card.numero, { sinal: entrada.parar.signal }) : null;
    // The global slot belongs to the process: taken before counting the run and released when rodarEtapa returns (process closed).
    let soltarVaga = null;
    try {
      // The owner may have written while it waited, and an agent answered (responderEntreEtapas): what was answered does not go to QA again.
      if (soltarVez && entrada.espera.length) {
        await esperarResposta(card.numero);
        const respondidas = respondidasEm(await eventos(banco, card.numero));
        entrada.espera = entrada.espera.filter((m) => !respondidas.has(m.id));
      }
      if (vagas) soltarVaga = await esperarVaga(vagas, entrada.parar.signal);
    } catch (e) { soltarVez?.(); throw e; }
    rodando.set(card.numero, (rodando.get(card.numero) ?? 0) + 1);
    const navegador = entrada.comNavegador ? pastasDoNavegador(raiz, card.numero) : null;
    entrada.sessao = sessao;
    const desde = agora();
    let gasto = null;
    try {
      const r = await durante(() => claudeCode.rodarEtapa({
        card: { ...card, esforco: esforcoDaEtapa(card, etapa, { mecanico: entrada.mecanico === true }), modelo: modeloDaEtapa(card, etapa, { light: entrada.light === true }) }, etapa, texto: textoDaEtapa(card, texto), sessao, primeira, extraDirs: [pasta], sinal: entrada.parar.signal, ...(navegador && { navegador }),
        ...(entrada.pluginDoMotor && { pluginDirs: [entrada.pluginDoMotor] }), ...(entrada.alone && { alone: true }),
        aoPergunta: (p) => aoPergunta(card, entrada, p),
        aoControle: (c) => {
          entrada.controle = c;
          for (const m of entrada.espera.splice(0)) if (!entrada.dadas.has(m.id)) mandar(entrada, m);
        },
        aoEvento: (e) => ouvir(card, entrada, e),
        // In review there are two processes on the same card: each pid goes in an event, with its session (matarOrfaoDoCard).
        aoProcesso: entrada.revisor ? ({ pid }) => { anotar(card.numero, "processo", { etapa, pid, sessao, despacho: entrada.despacho }); } : guardarPid(card.numero, entrada.despacho),
      }));
      gasto = r?.gasto ?? null;
      verLogin(card, r);
      guardarContexto(sessao, r?.uso?.contexto);
      return r;
    } catch (e) {
      gasto = e?.gasto ?? null;
      verLogin(card, e);
      throw e;
    } finally {
      if (gasto) await anotar(card.numero, "gasto", { etapa, ms: Math.max(0, Math.round(agora() - desde)), ...gasto });
      entrada.controle = null; entrada.rodou = true;
      const n = (rodando.get(card.numero) ?? 1) - 1;
      if (n > 0) rodando.set(card.numero, n); else rodando.delete(card.numero);
      soltarVaga?.();
      soltarVez?.();
      // With or without a global slot: the card waiting for the slot may be this very one, skipped while its process was closing (reabrirPresos).
      vagaLiberou();
    }
  }

  // A process of the stage, with the restart: the session --resume does not find gives way to a new one, from scratch, once, and only if this run still
  // owns the card. `recomeco`: the stage's whole request. `trocarSessao(nova)`: saves the new session; empty, lost the card.
  // null: the run no longer owns it.
  async function comRecomeco(card, etapa, entrada, { texto, sessao, primeira, pasta, recomeco, trocarSessao = (nova) => mudar(banco, card.numero, { sessao: nova }, { despacho: entrada.despacho }) }) {
    let resultado;
    try { resultado = await umProcesso(card, etapa, entrada, { texto, sessao, primeira, pasta }); }
    catch (e) { if (primeira || entrada.encerrada || !SEM_CONVERSA.test(e?.message ?? "")) throw e; resultado = { erro: e.message }; }
    if (primeira || entrada.encerrada || !SEM_CONVERSA.test(resultado?.erro ?? "")) return resultado;
    const nova = randomUUID();
    if (!(await trocarSessao(nova))) return null;
    await anotar(card.numero, "aviso", { texto: `A sessão da etapa ${etapa} não abriu no Claude Code; a etapa recomeçou do zero, sem o histórico.`, interno: true });
    if (entrada.encerrada) return null;
    // What the process that did not open had received goes again to this one: the request's one is already in `recomeco`.
    await entrada.gravando;
    const respondidas = respondidasEm(await eventos(banco, card.numero));
    Object.assign(entrada, { espera: [...entrada.enviadas, ...entrada.espera].filter((m) => !respondidas.has(m.id)), dadas: new Set(entrada.noPedido), enviadas: [], aLer: [],
      lidas: entrada.noPedido.filter((id) => !respondidas.has(id)), interrompida: false, turnoFechado: false });
    return umProcesso(card, etapa, entrada, { texto: recomeco ?? texto, sessao: nova, primeira: true, pasta });
  }

  function rodada(card, etapa, entrada, pedido) {
    return acompanhar((async () => {
      let resultado;
      try {
        resultado = await comRecomeco(card, etapa, entrada, pedido);
        if (!resultado) { fecharPerguntas(entrada); soltar(entrada); return; }
      } catch (e) {
        fecharPerguntas(entrada);
        soltar(entrada);
        if (entrada.encerrada) return;
        await entrada.gravando;
        if (e?.limite) { await porLimite(card, e.limite, entrada.despacho); return; }
        if (e?.semLogin && await seTrocouDeConta(card.numero, contaDe(card), entrada.despacho)) return;
        await travar(card.numero, e?.message ?? String(e), entrada.despacho, {}, { semLogin: e?.semLogin ? contaDe(card) : null });
        return;
      }
      fecharPerguntas(entrada);
      try { await concluir(card, etapa, resultado, entrada.despacho, entrada); }
      catch (e) { await travar(card.numero, `A etapa ${etapa} não fechou: ${e?.message ?? e}`, entrada.despacho).catch(() => {}); }
      finally { soltar(entrada); }
    })().catch((e) => console.error(`esteira: rodada do card ${card.numero} falhou: ${e?.message ?? e}`)));
  }

  // What the new process needs to know about the question the previous one stopped on (the dashboard restarted, or it expired): the answer the
  // owner gave with nobody to receive it; past the deadline, the recommended one; otherwise, ask again. `rodada`: the events since the
  // start of the stage that stopped.
  async function recadosDaPergunta(card, rodada, retomar) {
    const recados = [];
    const respostaDe = (lidos, id) => lidos.find((e) => e.tipo === "resposta" && e.dados?.id === id)?.dados;
    const respondeu = (r) => recados.push(`O dono respondeu a pergunta que estava aberta: ${JSON.stringify(r.respostas)}. Siga com isso.`);
    for (const { dados } of rodada.filter((e) => e.tipo === "pergunta" && typeof e.dados?.id === "string")) {
      let r = respostaDe(rodada, dados.id);
      if (r) { if (rodada.some((e) => e.tipo === "resposta-guardada" && e.dados?.id === dados.id)) respondeu(r); continue; }
      if (!retomar) continue;
      const preferidas = Date.parse(dados.expiraEm) <= agora() ? recomendadas(dados.perguntas) : null;
      if (preferidas) {
        if (await evento(banco, card.numero, "resposta", { id: dados.id, respostas: preferidas, automatica: true })) {
          await contarQueSeguiu(card, preferidas);
          recados.push(`O dono não respondeu no prazo a pergunta que estava aberta. Siga com a recomendada: ${JSON.stringify(preferidas)}.`);
        } else if ((r = respostaDe(await eventos(banco, card.numero), dados.id))) respondeu(r);
        continue;
      }
      recados.push(`O painel reiniciou antes de o dono responder. Pergunte de novo, com AskUserQuestion: ${(dados.perguntas ?? []).map((p) => p?.question).filter(Boolean).join(" ")}`);
    }
    return recados.map((x) => `[Painel: ${x}]`).join("\n");
  }

  // The stage skills on this card: `abertura`, the ones `faltam` and those that come from the engine.
  function skillsPara(etapa, card) {
    const { abertura, skills } = skillsDaEtapa(etapa, card);
    return { abertura, ...procurarSkills(etapa, { skills, home, motor: skillsDoMotor, ...(noDeepseek(card) ? { pasta: prepararPastaDoOpencode(home) } : { conta: card.conta ?? "pessoal" }) }) };
  }
  // The owner messages a stage receives on opening. `desde`: the start of the previous stage. `abertas`: the unanswered ids.
  // `mensagens`: the ones it answers (old ones, without id, only since `desde`), without those already going inside the loop (`naVolta`).
  // `respondidas`: the note with those an agent already answered between stages (responderEntreEtapas), which go only as context.
  function mensagensAoAbrir(lidos, desde, abertas, naVolta = []) {
    const mensagens = lidos.filter((e, i) => e.tipo === "mensagem" && typeof e.dados?.texto === "string"
      && (e.dados.id ? abertas.includes(e.dados.id) && !naVolta.includes(e.dados.id) : i > desde)).map((e) => e.dados.texto);
    const entre = new Set(lidos.slice(desde + 1).filter((e) => e.tipo === "respondida" && e.dados?.entreEtapas).flatMap((e) => e.dados.ids ?? []));
    const ja = lidos.slice(desde + 1).filter((e) => e.tipo === "mensagem" && entre.has(e.dados?.id) && typeof e.dados.texto === "string").map((e) => e.dados.texto);
    return { mensagens, respondidas: ja.length ? `[Painel: entre a etapa anterior e esta o dono escreveu isto, e ele já teve a resposta no chat. Não responda de novo; se pede alguma mudança, ela vale para esta etapa:\n${ja.map((x) => `- ${x}`).join("\n")}]` : "" };
  }

  // `texto`: the request in place of pedidoDaEtapa (a reply that reopens, reason of an incomplete stage). `substituir`: the run
  // of the card itself that is concluding and passes the slot to the next stage. `dono`: that run's dispatch; with it,
  // every write only counts if it still owns the card (cancelled mid-conclude neither revives nor runs again).
  // Review and Security open through iniciarRevisao, which runs both in the same run.
  async function iniciar(card, etapa, { retomar = false, texto = null, substituir = null, dono } = {}) {
    if (DA_REVISAO.includes(etapa)) return iniciarRevisao(card, { lados: [etapa], retomar, substituir, dono });
    const numero = card.numero;
    // A card without a repo waits for the answer to the repo question (escolherRepo); nothing runs before it.
    if (card.repo == null) throw erro(409, SEM_REPO);
    const atual = vivas.get(numero);
    if (atual && atual !== substituir) throw erro(409, "Este card já tem uma etapa rodando.");
    // The card's previous process (ended, but still closing) and a new one in the same session never run together.
    if (fechando(numero)) throw erro(409, FECHANDO);
    const comDono = COM_O_DONO.includes(etapa);
    // Skills before the slot (synchronous disk read): if the opening one is missing, the card gets stuck without closing another card.
    // Skills are searched in the folder the stage will run with: the account's or, on DeepSeek, OpenCode's, prepared
    // as rodarEtapa prepares it (the personal skills link is born there).
    // Those only the engine has go to the stage in a plugin built in the card folder (umProcesso).
    const { abertura, faltam, doMotor } = skillsPara(etapa, card);
    if (abertura && faltam.includes(abertura)) {
      if (atual) soltar(atual);
      // The card sentence is for users; the technical tip stays in the log.
      console.warn(`Esteira: card ${numero} travou sem a skill ${abertura} (etapa ${etapa}): não está na pasta da conta, no superpowers, nos plugins nem em vendor/pipeline do motor. Com o kit de skills: sync.py link --set esteira.`);
      // With the stage about to start: Resume reopens it, not the previous one.
      await travar(numero, faltaASkill(abertura), dono, { etapa });
      return null;
    }
    // Repo in esteira.qaBarrado (decision 1 of 10 Dec): every path to QA goes through here, and the card gets stuck before the slot and
    // claude. Applies through the chain, the tick, Resume and the card recuperar returned to the queue.
    const barrado = etapa === "qa" ? qaBarrado(card.repo, lerCliente(raiz).esteira) : null;
    if (barrado) {
      if (atual) soltar(atual);
      await travar(numero, barrado, dono, { etapa: "qa" });
      return null;
    }
    // A chat card without an approved plan, wherever it comes from (queue, message, Resume): waits for the owner instead of opening Dev.
    if (etapa === "dev" && (await lerCard(banco, numero))?.exigePlano === true) {
      if (atual) soltar(atual);
      await mudar(banco, numero, { estado: "spec-para-aprovar", etapa: "aprovacao", motivo: null }, { despacho: dono });
      return null;
    }
    for (const outra of conferirVaga(numero, comDono, freiosDe(card.agente))) encerrar(outra, "preemptada");
    const entrada = { numero, etapa, pessoa: card.pessoa, comDono, parar: new AbortController(), controle: null, despacho: null, encerrada: null, ...ouvidos() };
    vivas.set(numero, entrada);
    let pego = null; // this stage's dispatch, after being saved on the card
    try {
      await esperarResposta(numero);
      // The effort comes from the database now: the owner may have changed it mid-card (trocarEsforco) and the `card` that arrived here may be from
      // before. The opening stage uses the new one; the one already running keeps its own.
      const lido = await lerCard(banco, numero);
      if (lido?.esforco && lido.esforco !== card.esforco) card = { ...card, esforco: lido.esforco };
      for (const n of faltam) await anotar(numero, "aviso", { texto: `Falta a skill ${n}; a etapa ${etapa} roda sem ela.` });
      try { entrada.pluginDoMotor = montarPluginDoMotor(doMotor, join(pastaDeTrabalho(raiz, numero), "skills-do-motor"), skillsDoMotor); }
      catch (e) {
        soltar(entrada);
        await travar(numero, `Não consegui preparar as skills desta etapa: ${e.message}`, dono, { etapa });
        return null;
      }
      // The owner's unanswered messages (old ones, without id, only since the start of the previous stage); in Dev, what came back
      // (check, QA, Review or the owner's decision). The message already going inside the loop does not go in the list again.
      const lidos = await eventos(banco, numero);
      const desde = lidos.findLastIndex((e) => e.tipo === "etapa");
      const abertas = pendentes(lidos).map((m) => m.id);
      const comResposta = (r) => (r?.origem === "dono" && r.ids?.length && !r.ids.some((id) => abertas.includes(id)) ? { ...r, respondida: true } : r);
      let retorno = etapa === "dev" ? ultimoRetorno(lidos) : null;
      if (retorno) retorno = comResposta({ ...retorno, ...(retorno.pendente && { pendente: comResposta(retorno.pendente) }) });
      const naVolta = [...(retorno?.ids ?? []), ...(retorno?.pendente?.ids ?? [])];
      const { mensagens, respondidas } = mensagensAoAbrir(lidos, desde, abertas, naVolta);
      Object.assign(entrada, { noPedido: abertas, dadas: new Set(abertas), lidas: [...abertas] });
      // New QA start: the snapshot of the worktree's untracked files; at the end, everything new since it goes.
      const conferencia = etapa === "qa";
      const visto = conferencia ? { commit: await cabecaDe(card), spec: marcaDoSpec(specDo(numero)) } : null;
      let foto = null, arquivado = null;
      if (conferencia && !retomar) {
        foto = await fotoDoWorktree(card, lidos, etapa);
        let falhou = foto ? null : "Não consegui listar os arquivos do worktree antes do QA.";
        // The previous run's qa.md does not count for this one: it is kept with the loop number (the ready check does not find it).
        if (!falhou) {
          try { arquivado = arquivarRelatorio(pastaDeTrabalho(raiz, numero), etapa, card.volta ?? 0); }
          catch (e) { falhou = `Não consegui guardar o ${etapa}.md da rodada anterior: ${e.message}`; }
        }
        if (falhou) {
          soltar(entrada);
          await travar(numero, falhou, dono, { etapa });
          return null;
        }
      }
      // New Design start (Change the screen, or the spec changed): the previous design.html gets out of the way and becomes the base for the new one.
      let designAnterior = null;
      if (etapa === "design" && !retomar) {
        try { designAnterior = arquivarRelatorio(pastaDeTrabalho(raiz, numero), "design", card.volta ?? 0, "html"); }
        catch (e) {
          soltar(entrada);
          await travar(numero, `Não consegui guardar o design.html da rodada anterior: ${e.message}`, dono, { etapa });
          return null;
        }
      }
      // Card that already has a PR, or that came back because of a conflict: the default may have moved and conflict with it. The merge stays open in the worktree for Dev to resolve.
      const junta = etapa === "dev" && (card.pr || lidos.some(ehConflito)) ? await ciclo.trazerPadrao?.({ conversa: card.conversa }) : null;
      if (junta?.erro) console.error(`esteira: não conferi o conflito do card ${numero} com a padrão: ${junta.erro}`);
      const conflitos = junta?.conflitos ?? [];
      const bloco = await situacaoAgora({ card, lidos, deploy, agora: agora() });
      const despacho = randomUUID();
      if (etapa === "dev") {
        const vai = modelForDev({ events: lidos, back: retorno, resume: Boolean(retomar && card.sessao), conflicts: conflitos.length > 0 });
        entrada.light = vai.light;
        // `texto` only makes sense to the session it continues, which keeps its model.
        if (retomar && card.sessao && !vai.resume) { if (texto) entrada.light = true; else retomar = false; }
      }
      const sessao = retomar && card.sessao ? card.sessao : randomUUID();
      const gravado = await mudar(banco, numero, { despacho, sessao, retomar: false, etapa, estado: comDono ? "grill" : "fazendo", motivo: null, retomarEm: null }, { despacho: dono });
      if (!gravado && dono !== undefined) { soltar(entrada); return null; }
      if (!gravado) throw erro(404, "Card não encontrado.");
      pego = despacho;
      await anotar(numero, "etapa", { etapa, despacho, nova: !retomar, ligadas: listaDasLigadas(card.agente), ...(entrada.light && { light: true }), ...(conflitos.length && { juntou: true }), ...visto, ...(foto && { foto }), ...(arquivado && { arquivado: basename(arquivado) }) });
      if (conferencia && !retomar && !entrada.encerrada) await dizer(numero, etapa, LINHAS[etapa]);
      // The same conflict may take more than one loop: the line goes out once since the last PR.
      const desdeAPR = lidos.slice(lidos.findLastIndex((e) => e.tipo === "pr") + 1);
      if (conflitos.length && !desdeAPR.some((e) => e.tipo === "andamento" && e.dados?.chave === "conflito")) await dizer(numero, "conflito", LINHAS.conflito);
      const recados = !comDono && lidos[desde]?.dados?.etapa === etapa ? await recadosDaPergunta(gravado, lidos.slice(desde + 1), retomar) : "";
      const anterior = conferencia ? await conferidoAntes(gravado, etapa, lidos, arquivado) : null;
      if (entrada.encerrada) {
        // Cancelled during preparation: the cancellation may have been saved before this mudar, so it saves again.
        if (entrada.encerrada === "cancelada") return mudar(banco, numero, { estado: "cancelado", despacho: null }, { despacho });
        return gravado;
      }
      entrada.despacho = despacho;
      entrada.comNavegador = gravado.tela === true && (etapa === "qa" || (etapa === "dev" && nivelDo(gravado) === "rapida" && !soResponde({ etapa, retorno, conflitos })));
      const pasta = pastaDeTrabalho(raiz, numero);
      // Only QA uses the commands (the preparation); repo detection reads files and asks about the binary, so it stays in it only.
      const instrucoes = instrucoesDaEtapa({ raiz, card: gravado, lidos, etapa });
      const cmds = etapa === "qa" ? comandosDoCard({ raiz, card: gravado, worktree: ciclo.estadoDe?.(gravado.conversa)?.worktree, detectar, instrucoes }) : null;
      const testes = etapa === "dev" ? testesDaChecagem(gravado, lidos) : null;
      const lote = loteDoCard(gravado);
      const doLote = lote.tickets.slice(lote.inicio, lote.fim);
      entrada.posicao = { etapa, ticket: lote.inicio + 1, ate: lote.fim, tickets: lote.tickets.length };
      // A batch of only (Mecânico) tickets runs at medium effort. Only on the batch loop: answering QA, Review, the owner or a
      // conflict, no.
      entrada.mecanico = etapa === "dev" && !faseDeConferencia(lidos) && !conflitos.length && retorno?.origem !== "dono"
        && doLote.length > 0 && doLote.every(mecanicoDoTicket);
      entrada.sessao = sessao;
      // The screen fonts in the card folder, which Dev reads in any box (the engine stays outside it).
      if (etapa === "dev" && gravado.tela) {
        try { copiarFontes(pasta); } catch (e) { console.error(`esteira: fontes da tela do card ${numero} não copiadas: ${e?.message ?? e}`); }
      }
      const estado = estadoDa(entrada);
      const inicial = pedidoDaEtapa({
        card: gravado, etapa, pasta, comandos: cmds?.checagem ? { checagem: cmds.checagem, preparo: cmds.preparo } : null, mensagens, retorno,
        padrao: ciclo.estadoDe?.(gravado.conversa)?.padrao, designAnterior, anterior,
        instrucoes, anexos: anexosDoCard(raiz, numero), situacao: bloco,
        ...(etapa === "dev" && { cardInteiro: faseDeConferencia(lidos), conflitos, testes, ate: lote.fim }), estado, idioma: idiomaDe(gravado),
        falasDoDono: falasDoDono(lidos), naoRodou: oQueNaoRodouNaChecagem(lidos), passaram: etapa === "qa" ? passouNaChecagem(lidos, visto?.commit) : null,
        abrirApp: etapa === "qa" && pedidoDoRepo(raiz, gravado.repo) !== null,
        ligadas: ligadasDe(gravado.agente),
      });
      // A Dev loop resuming the session right after the red check or the previous ticket of the same area: only what is new.
      const continua = etapa === "dev" && retomar && card.sessao && !texto && !conflitos.length ? continuacaoDe(lidos, retorno) : null;
      let pedido = texto ?? (continua ? pedidoDeContinuacao({ card: gravado, motivo: continua, retorno, mensagens,
        ticket: doLote[0], tickets: doLote, ate: lote.fim, testes, estado, idioma: idiomaDe(gravado) }) : inicial);
      if (texto && mensagens.length) pedido += `\n\n${bloco}\n\n${blocoDeMensagens(etapa, mensagens, estado, idiomaDe(card))}`;
      const comRecados = (x) => [x, recados, respondidas].filter(Boolean).join("\n\n");
      const recomeco = texto ? `${inicial}\n\n${texto}` : inicial;
      rodada(gravado, etapa, entrada, { texto: comRecados(pedido), sessao, primeira: !(retomar && card.sessao), pasta, recomeco: comRecados(recomeco) });
      return gravado;
    } catch (e) {
      soltar(entrada);
      // The card already belongs to this stage: the caller only has the earlier dispatch, and its `travar` would save nothing.
      if (pego) { await travar(numero, `Não consegui abrir a etapa ${etapa}: ${e?.message ?? e}`, pego, { etapa }); return null; }
      throw e;
    }
  }

  const cabecaDe = async (card) => (await ciclo.cabecaDoCard?.({ conversa: card.conversa })) ?? null;
  // The worktree's untracked files before a check, or null. A new start right after a session of the same stage that stopped without
  // cleaning (error, got stuck, Resume): its snapshot counts, otherwise what it created would enter the new snapshot and reach the PR.
  async function fotoDoWorktree(card, lidos, etapa) {
    const foto = fotoAnterior(lidos, etapa) ?? (await ciclo.naoRastreados?.({ conversa: card.conversa }));
    return Array.isArray(foto) ? foto : null;
  }

  // The previous run of this check, so this one looks only at what changed. null asks for the whole check: first run, a card that
  // became careful, a missing report, or its commit outside the branch. `arquivado`: the report this start just saved.
  async function conferidoAntes(card, etapa, lidos, arquivado) {
    const antes = rodadaAnterior(lidos, etapa);
    const nome = antes?.arquivado === undefined ? arquivado : antes.arquivado;
    if (!antes || !nome) return null;
    const arquivo = join(pastaDeTrabalho(raiz, card.numero), basename(nome));
    if (!existsSync(arquivo) || !(await ciclo.naBranch?.({ conversa: card.conversa, commit: antes.commit }))) return null;
    return { ...antes, arquivo };
  }

  // Reopenings for an incomplete stage since the last new (not resumed) start of this stage. In Dev, a loop that resumes the session
  // after a check or a ticket of the same area also starts counting from zero.
  async function jaReabriu(numero, etapa) {
    const lidos = await eventos(banco, numero);
    let desde = -1;
    lidos.forEach((e, i) => {
      if ((e.tipo === "etapa" && e.dados?.etapa === etapa && e.dados?.nova) || (etapa === "dev" && (e.tipo === "checagem" || e.tipo === "subcard"))) desde = i;
    });
    return lidos.slice(desde + 1).filter((e) => e.tipo === "incompleta" && e.dados?.etapa === etapa).length > 1;
  }

  async function concluir(card, etapa, resultado, despacho, entrada = null) {
    const numero = card.numero;
    const dono = await mudar(banco, numero, {}, { despacho });
    if (!dono) return null;
    // The answered mark goes in before the card changes state: whoever looks at the stopped card already sees it.
    await entrada?.gravando;
    if (resultado?.limite) return porLimite(dono, resultado.limite, despacho, contaDe(card));
    if (resultado?.semLogin) {
      const trocado = await seTrocouDeConta(numero, contaDe(card), despacho);
      if (trocado) return trocado;
    }
    // `fraseDoPainel` (expired login, refused key): rodarEtapa already brings the chat sentence, which goes as is.
    if (resultado?.erro) return travar(numero, resultado.fraseDoPainel ? resultado.erro : `O Claude terminou com erro: ${resultado.erro}`, despacho, {}, { semLogin: resultado.semLogin ? contaDe(card) : null });
    const resposta = textoDoResultado(resultado);
    // The speech already sent right away does not go again. The final one answers the messages it received and had not answered yet.
    if (resposta && !entrada?.ditas.has(resposta)) {
      const ids = entrada && !entrada.turnoFechado ? [...entrada.lidas, ...entrada.aLer] : [];
      if (await naConversa(dono, "assistant", resposta) && ids.length) { await anotar(numero, "respondida", { ids }); responderNoTelegram(dono, resposta); }
    }
    if (etapa === "dev") return concluirDev(dono, resultado, despacho, entrada);
    const conferencia = etapa === "qa";
    if (conferencia) {
      const parou = await limparDepoisDa(dono, etapa, despacho);
      if (parou !== undefined) return parou;
    }
    const pasta = pastaDeTrabalho(raiz, numero);
    if (dono.exigePlano === true) limparPlano(pasta);
    const p = pronta(etapa, pasta, { ligadas: ligadasDe(dono.agente), card: dono });
    if (!p.ok) {
      await anotar(numero, "incompleta", { etapa, motivo: p.motivo });
      // What the stage cannot fix (spec with a repeated criterion in QA): locks at once, without reopening.
      if (p.travar) return travar(numero, `A etapa ${etapa} não fechou: ${p.motivo}.`, despacho);
      if (await jaReabriu(numero, etapa)) return travar(numero, `A etapa ${etapa} não fechou duas vezes: ${p.motivo}.`, despacho);
      if (entrada?.encerrada) return null;
      return iniciar(dono, etapa, { retomar: true, substituir: entrada, dono: despacho, texto: `[Painel: a etapa ainda não fechou: ${p.motivo}. Termine o que falta antes de encerrar.]` });
    }
    if (conferencia) return fecharQa(dono, despacho, entrada, pasta);
    if (etapa === "design") {
      const revendo = await verATela(dono, despacho, entrada, pasta);
      if (revendo !== undefined) return revendo;
    }
    // What Grill decided and, if the next one is Dev (quick), its queue entry: a single write. A dashboard crashing midway
    // either reopens Grill, or finds the card in the queue; never a decided and stopped card. The level the owner chose beats Grill's.
    const m = etapa === "grill" ? lerMarcador(readFileSync(join(pasta, "decisoes.md"), "utf8")) : null;
    // The short name Grill gave becomes the card title (and the conversation's, just below).
    // On a chat card, whoever picks quick mode, which skips plan approval, is the owner on screen: Grill's becomes normal.
    const doGrill = (c) => (c.exigePlano != null && m.nivel === "rapida" ? "normal" : m.nivel);
    const decidido = (c) => ({ ...(m && { tipo: m.tipo, tamanho: m.tamanho, tela: m.tela, nivel: c.nivel ?? doGrill(c) }), ...(m?.titulo && { titulo: m.titulo }) });
    const depoisDe = (c) => seguinte({ ...c, ...decidido(c), etapa }, ligadasDe(c.agente));
    const gravado = await sobreONivel(dono, despacho, (c) => ({
      ...decidido(c), ...(depoisDe(c) === "dev" && { estado: "na-fila", etapa: "dev", motivo: null, retomar: false, despacho: randomUUID() }),
    }));
    if (!gravado) return null;
    const atual = gravado.depois, prox = depoisDe(atual);
    if (atual.titulo !== gravado.antes.titulo) await renomearConversa(atual, gravado.antes.titulo);
    // Why Grill chose this level: the mode line on the card (modoDoCard, progress.mjs). The level the owner had already chosen stays.
    if (m?.porque && !gravado.antes.nivel) await anotar(numero, "nivel", { de: null, para: doGrill(gravado.antes), por: "grill", motivo: mascarar(m.porque, segredos()) });
    if (prox === "dev") await painelDiz(atual, comecoDaRapida(atual.titulo));
    await publicarNoBrain(atual);
    await anotar(numero, "concluida", { etapa });
    if (prox === "dev") return atual;
    if (prox === "aprovacao") return mudar(banco, numero, { estado: "spec-para-aprovar", etapa: "aprovacao" }, { despacho });
    if (COM_O_DONO.includes(prox)) {
      if (entrada?.encerrada) return null;
      try { return await iniciar(atual, prox, { substituir: entrada, dono: despacho }); }
      catch (e) { return travar(numero, `Não consegui abrir a etapa ${prox}: ${e.message}`, despacho); }
    }
    return atual;
  }

  // Design draws without a browser: with the file closed, the engine photographs it and resumes the session once for it to check what it did.
  // The `viu-a-tela` event prevents repeating (even after a restart); the next closing only retakes the photos if the screen
  // changed, for QA to compare with the final version. undefined: the stage goes on as closed; another value is concluir's answer.
  async function verATela(card, despacho, entrada, pasta) {
    const numero = card.numero, design = caminhosDoPlano(pasta).design;
    const lidos = await eventos(banco, numero);
    const comeco = lidos.findLastIndex((e) => e.tipo === "etapa" && e.dados?.etapa === "design" && e.dados?.nova);
    const vistas = lidos.slice(comeco + 1).filter((e) => e.tipo === "viu-a-tela");
    let marca;
    try { marca = createHash("sha256").update(readFileSync(design)).digest("hex").slice(0, 16); } catch { return undefined; }
    if (vistas.some((e) => e.dados?.final) || vistas.at(-1)?.dados?.marca === marca) return undefined;
    const antes = new Set(pendentes(lidos).map((m) => m.id));
    let r;
    // The owner is waiting and it takes less than a minute: the photo goes to the front of the line.
    try {
      const soltarVez = await pedirVez(numero, { frente: true, sinal: entrada?.parar.signal });
      try { r = await fotografar({ pasta, sinal: entrada?.parar.signal }); } finally { soltarVez(); }
    } catch (e) { r = { ok: false, motivo: String(e?.message ?? e) }; }
    // Stopped, cancelled or from another run in the middle of the photo: nothing more from here.
    if (entrada?.encerrada || !(await mudar(banco, numero, {}, { despacho }))) return null;
    const final = vistas.length > 0;
    await anotar(numero, "viu-a-tela", { marca, arquivos: (r.arquivos ?? []).map((a) => basename(a)), ...(!r.ok && { motivo: r.motivo }), ...(final && { final }) });
    if (!r.ok || final) return undefined;
    // The owner wrote while the photo was going out: their speech counts more than the check.
    if (pendentes(await eventos(banco, numero)).some((m) => !antes.has(m.id))) return undefined;
    const texto = pedidoDeRevisarTela({ design, fotos: r.arquivos, ajuste: readdirSync(pasta).some((n) => /^design-volta-.*\.html$/.test(n)) });
    try { return await iniciar(card, "design", { retomar: true, substituir: entrada, dono: despacho, texto }); }
    catch (e) {
      console.warn(`esteira: card ${numero} seguiu sem conferir a tela: ${e?.message ?? e}`);
      return undefined;
    }
  }

  // Writes based on the card level. If another write changed the level after the read, reads again and redoes the math.
  // `{ antes, depois }`, or null if the run stopped owning the card.
  async function sobreONivel(card, despacho, campos) {
    for (let antes = card; antes; antes = await aindaDono(card.numero, despacho)) {
      const depois = await mudar(banco, card.numero, campos(antes), { despacho, nivelDe: antes });
      if (depois) return { antes, depois };
    }
    return null;
  }

  // Card check in its worktree: the brain gate in the workspace; in the others, the commands from comandosDoCard (the project's
  // Check line, otherwise what the repo has). `{ travar }`: the tool is missing on the VPS. Repo without tests: green without running anything.
  // Returns `{ pronto }`, the result when nothing runs, or `{ rodar(sinal) }`: only what runs needs the heavy turn. `sinal`: that of the run (or
  // reservation); cancelling the card kills the command tree.
  // The card's spec.md text ("" without it: a single ticket).
  function specDo(numero) {
    try { return readFileSync(join(pastaDeTrabalho(raiz, numero), "spec.md"), "utf8"); } catch { return ""; }
  }
  // The spec tickets and the batch Dev does now (loteAtual): from ticket `subcard` to `fim` (excluded), at most
  // the agent's `freios.ticketsJuntos`. Without "## Tickets", `tickets` is empty and the batch is the whole card.
  function loteDoCard(card, spec = specDo(card.numero)) {
    const tickets = lerTickets(spec);
    return { tickets, ...loteAtual(tickets, card.subcard ?? 0, freiosDe(card.agente).ticketsJuntos ?? TICKETS_JUNTOS) };
  }
  // The commit since which the Dev check looks for tests (desdeDaChecagem): the last green one's, in a batch that is not the last.
  const desdeDoCard = (card, lidos) => {
    const { tickets, fim } = loteDoCard(card);
    return desdeDaChecagem(lidos, { tickets: tickets.length, fim });
  };
  // The test files the check would run now, by the same computation as checar, so Dev knows what it need not run. null: the
  // repo does not use `node --test` with files (brain, project command, another runner) or the computation failed.
  function testesDaChecagem(card, lidos) {
    const worktree = ciclo.estadoDe?.(card.conversa)?.worktree;
    if (!worktree || ehOBrain(card.repo)) return null;
    let cmds;
    try { cmds = comandosDoCard({ raiz, card, worktree, detectar, desde: desdeDoCard(card, lidos), spec: specDo(card.numero), instrucoes: instrucoesDaEtapa({ raiz, card, lidos, etapa: "dev" }) }); } catch { return null; }
    if (cmds?.nadaLigado) return cmds.origem === "linguagens" ? null : [];
    if (!/^node --test\b/.test(cmds?.checagem ?? "")) return null;
    return cmds.checagem.split(/\s+/).filter((p) => /\.test\.[cm]?js$/.test(p));
  }
  // `desde`: the commit of the last green check (a ticket that is not the last): only the tests of what changed after it.
  async function prepararChecagem(card, { desde = null, despacho = null } = {}) {
    const cwd = ciclo.estadoDe?.(card.conversa)?.worktree;
    if (!cwd) throw new Error("Não achei a worktree deste card.");
    if (ehOBrain(card.repo)) return { rodar: async (sinal) => ({ comando: "brain gate", ...(await checagem.checagemDoBrain({ cwd, raiz, sinal })) }) };
    const cmds = comandosDoCard({ raiz, card, worktree: cwd, detectar, desde, spec: specDo(card.numero), instrucoes: instrucoesDaEtapa({ raiz, card, lidos: await eventos(banco, card.numero), etapa: "dev" }) });
    if (cmds.erro) return { pronto: { travar: cmds.erro } };
    // What does not run on this computer (the missing language, submodule or LFS that did not come): goes to the owner and the PR, never to Dev.
    const faltas = ciclo.estadoDe?.(card.conversa)?.faltas ?? [], avisos = [...faltas, ...(cmds.avisos ?? [])], comAvisos = avisos.length ? { avisos } : {};
    if (cmds.semFerramenta) return { pronto: { ok: true, semFerramenta: true, comando: null, saida: cmds.avisos.map(fraseDoAviso).join("\n"), assinatura: "", avisos } };
    if (cmds.semTestes) return { pronto: { ok: true, semTestes: true, comando: null, saida: SEM_TESTES, assinatura: "" } };
    if (cmds.nadaLigado) return { pronto: { ok: true, nadaLigado: true, comando: null, saida: NADA_LIGADO, assinatura: "" } };
    const doTeste = bancoDaChecagem(cwd, { env });
    return { rodar: async (sinal) => {
      const r = await checagem.rodarChecagem({ cwd, preparo: cmds.preparo, checagem: cmds.checagem, banco: doTeste, sinal, marca: despacho, aoProcesso: guardarPid(card.numero, despacho) });
      const feito = { comando: cmds.checagem, preparo: cmds.preparo, cwd, banco: doTeste, ...r, ...comAvisos };
      const falta = naoServeAqui(feito);
      return falta ? { ok: true, semFerramenta: true, comando: null, saida: fraseDoAviso(falta), assinatura: "", avisos: [...avisos, falta] } : feito;
    } };
  }
  // Few tests fell: run only them once more, on the card code. Returns `{ falhas }` if they passed, otherwise null.
  async function repetirNoCard(r, sinal, { numero, despacho }) {
    const de = comandoParaRepetir(r);
    if (!de) return null;
    try {
      const x = await checagem.rodarChecagem({ cwd: r.cwd, preparo: null, checagem: de.comando, banco: r.banco, tempoMs: TETO_DA_REPETICAO_MS, sinal, marca: despacho, aoProcesso: guardarPid(numero, despacho) });
      return passouNaRepeticao(x, de.nomes) ? { falhas: de.nomes } : null;
    } catch { return null; }
  }
  // The card check failed: runs on the repo's default branch (origin/main, origin/master...) only the test files that failed (in `node --test`; otherwise the same command).
  // Returns `{ falhas }` if the failure already exists there, otherwise null. The database is the same as the card check's: without it a test would fail here and skip there.
  async function rodarNaBaseDoCard(card, r, sinal) {
    try {
      const arquivos = arquivosQueFalharam(r.linhasDeFalha ?? r.saida, r.comando);
      const b = await base.rodarNaBase({ repoDir: r.cwd, ref: `origin/${ciclo.estadoDe?.(card.conversa)?.padrao ?? "main"}`, comando: r.comando, preparo: r.preparo, sinal, buscar: true, rodar: (o) => checagem.rodarChecagem({ ...o, banco: r.banco }), arquivos });
      return falhaSoDaBase(r, b) ? { falhas: testesQueFalharam(b.linhasDeFalha ?? b.saida) } : null;
    } catch { return null; }
  }
  // Account whose login expired -> { ate, espera }: the first card locks with the notice and the others of it wait in the queue, instead of locking one by
  // one. Released by a stage that passes on this account or by the owner's Resume.
  const semLogin = new Map();
  const contaDe = (card) => card.conta ?? "pessoal";
  function verLogin(card, r) {
    const conta = contaDe(card);
    if (r?.semLogin) { const antes = semLogin.get(conta), espera = antes ? Math.min(antes.espera * 2, TETO_DO_LOGIN) : ESPERA_DO_LOGIN; semLogin.set(conta, { ate: agora() + espera, espera }); }
    else if (r && !(r instanceof Error) && !r.erro && !noDeepseek(card)) semLogin.delete(conta);
  }
  // Once the wait is over, asks Claude Code: with the login back, only one card tries (the others wait for it to pass).
  async function esperaOLogin(card, ms) {
    const v = noDeepseek(card) ? null : semLogin.get(contaDe(card));
    if (!v) return false;
    if (ms < v.ate) return true;
    const login = await (async () => claudeCode.estado?.({ forcar: true, conta: contaDe(card) }))().catch(() => null);
    const fora = login?.estado === "expirou" || login?.estado === "ausente";
    v.ate = ms + (fora ? ESPERA_DO_LOGIN : v.espera);
    return fora;
  }
  // The pid of the `claude` or check the card has running, so the next start can find what the dead dashboard left (matarOrfaoDoCard).
  // In a systemd scope there is no pid: the start stops the scopes. Without saving, the card goes on.
  const guardarPid = (numero, despacho) => ({ pid }) => { mudar(banco, numero, { pid }, { despacho }).catch(() => {}); };
  // Before reopening the card: its process that survived the dashboard dies, otherwise two would touch the same worktree. Only with the proof on the
  // command line (the claude session, or the check dispatch): a reused pid stays. Returns the pid that did not die, or null.
  // In review there are two, each in its own `processo` event.
  async function matarOrfaoDoCard({ numero, pid, sessao, despacho }) {
    if (!matarOrfao) return null;
    for (const { dados: p } of (await eventos(banco, numero)).filter((e) => e.tipo === "processo" && e.dados?.pid && e.dados.despacho === despacho)) {
      if ((await matarOrfao({ pid: p.pid, marca: p.sessao })) === "nao-morreu") return p.pid;
    }
    if (!pid) return null;
    const doClaude = await matarOrfao({ pid, marca: sessao });
    if (doClaude !== "outro" && doClaude !== "sem-pid") return doClaude === "nao-morreu" ? pid : null;
    return (await matarOrfao({ pid, marca: despacho, nome: "revy-checagem" })) === "nao-morreu" ? pid : null;
  }
  const aindaDono = (numero, despacho) => mudar(banco, numero, {}, { despacho });

  // The check gave no answer because of the computer, not the code: Dev has nothing to fix. The `wip` tells Resume that the
  // loop's code is still unchecked (temWipSemChecagem).
  async function travarSemChecagem(numero, motivo, despacho) {
    const c = await travar(numero, motivo, despacho);
    if (c) await anotar(numero, "wip", { etapa: "dev", parado: true });
    return c;
  }

  // End of a Dev loop: the commit and, once made, `dev-fechou` and the rest (depoisDoCommit).
  async function concluirDev(card, resultado, despacho, entrada) {
    const numero = card.numero;
    const commit = await naFase(numero, "commit", () => ciclo.commitarCard({ conversa: card.conversa, resumo: turno(resultado).resumo, titulo: card.titulo }));
    // Without the commit, the check and QA would look at a worktree QA's stash could still take away: the card stops.
    if (commit?.erro) return travar(numero, `O commit da volta falhou: ${commit.erro}`, despacho);
    if (commit?.conflitos?.length) return conflitoDeNovo(card, commit.conflitos, "ainda há conflito com a main", { despacho });
    // New delivery without a change: Dev is told once, in the same session. It closed again without changing anything, so it did not need to.
    if (!commit?.mudou && !entrada?.encerrada && semTrabalho(await eventos(banco, numero))) {
      await anotar(numero, "incompleta", { etapa: "dev", motivo: "nada mudou no código", semMudanca: true });
      return iniciar(card, "dev", { retomar: true, substituir: entrada, dono: despacho, texto: SEM_MUDANCA });
    }
    // Only the last speech: it is where Dev says whether it disagrees with a finding.
    const fechou = { mudou: commit?.mudou === true, final: mascarar(resultado?.textos?.length ? resultado.textos.at(-1) : resultado?.texto, segredos()) };
    await anotar(numero, "dev-fechou", fechou);
    return depoisDoCommit(card, fechou, despacho, entrada);
  }

  // Check, brakes and, if it passes, the next ticket stage (QA, Review) or its end. Every write carries the dispatch. The slot stays with the
  // card during the check (the caller only releases it when this returns). `fechou`: the data of the `dev-fechou` event.
  async function depoisDoCommit(card, fechou, despacho, entrada) {
    const numero = card.numero;
    // The return this loop was serving is read before the check event: the green one counts it as served (S3).
    const retorno = ultimoRetorno(await eventos(banco, numero));
    const discorda = discordanciasDe({ texto: fechou.final }, retorno);
    // The owner only asked: no loop changed the code since their message. The card goes back to what it was, without a check.
    // The WIP of a run that stopped (limit, restart) is already new code that never went through the check: counts as a change.
    const wipSemChecagem = await temWipSemChecagem(numero);
    const houveMudanca = fechou.mudou || wipSemChecagem;
    if (retorno?.origem === "dono" && houveMudanca) await anotar(numero, "mudou", {});
    const lidos = retorno?.origem === "dono" ? await eventos(banco, numero) : [];
    const desdeODono = lidos.slice(lidos.findLastIndex((e) => e.tipo === "volta" && e.dados?.origem === "dono") + 1);
    if (retorno?.origem === "dono" && !desdeODono.some((e) => e.tipo === "mudou")) {
      const antes = retorno.de === "feito" ? { estado: "feito", motivo: retorno.motivo ?? null, fim: new Date(agora()) }
        : retorno.de === "conferir" ? { estado: "conferir", motivo: retorno.motivo ?? null } : { estado: "pr-pronta", motivo: null };
      const c = await mudar(banco, numero, antes, { despacho, calado: true });
      if (c) await anotar(numero, "respondeu", {});
      return c;
    }
    if (!(await conferirSensiveis(card, despacho))) return null;
    if (discorda.length) {
      // Dev disagrees with a Review finding: no check this loop; the card stops until the owner decides each finding.
      const ids = discorda.map((a) => a.achado);
      const motivo = `O Dev discorda ${ids.length > 1 ? `dos achados ${emLista(ids)}` : `do achado ${ids[0]}`}. Decida no card.`;
      const c = await mudar(banco, numero, { estado: "travou", motivo }, { despacho });
      if (c) {
        await anotar(numero, "discordancia", { achados: discorda, volta: card.volta ?? 0 });
        await anotar(numero, "travou", { motivo });
      }
      return c;
    }
    // A batch that is not the last: the check runs only the tests of what changed since the last green one; the last looks at the whole card.
    const lote = loteDoCard(card);
    const desde = desdeDoCard(card, await eventos(banco, numero));
    // A test that fails now and then (22 Dec 2026: three Dev loops, 25 min each, for three different flaky tests): those that fell
    // run again, alone. If they passed: goes on as green, with the notice of which they were.
    let r, instaveis = null;
    // A failure main also has is not the card's: check against origin/main and, if that is all, go on as green.
    let daBase = null;
    const podeSerDeFora = () => !r.ok && !r.travar && !r.semMemoria && !faltouNoComputador(r) && !ehOBrain(card.repo) && r.comando && r.cwd && !entrada?.parar.signal.aborted && !r.interrompida;
    const passou = () => { r.ok = true; r.saida = ""; r.assinatura = ""; };
    try {
      await naFase(numero, "testes", async (daFase) => {
        const sinal = juntos(entrada?.parar.signal, daFase), { pronto, rodar } = await prepararChecagem(card, { desde, despacho });
        if (pronto) { r = pronto; return; }
        // One turn for everything that runs here: the check, its repetition and the run on main (on 21 Dec it took 20 min). Stop cuts any of them.
        await naVez(numero, sinal, async () => {
          const checar = async () => { await dizer(numero, "testes", LINHAS.testes); return rodar(sinal); };
          r = await checar();
          if (faltouNoComputador(r)) r = await checar();
          if (podeSerDeFora()) { instaveis = await repetirNoCard(r, sinal, { numero, despacho }); if (instaveis) passou(); }
          if (podeSerDeFora()) { daBase = await rodarNaBaseDoCard(card, r, sinal); if (daBase) passou(); }
        });
      }, { semSegurar: true });
    } catch (e) {
      // Stopped or cancelled while waiting for the turn: nothing ran, and whoever cut it already wrote the card.
      if (e?.cancelado) return null;
      throw e;
    }
    if (r.travar) return travar(numero, r.travar, despacho);
    if (r.semMemoria) return travarSemChecagem(numero, `${FALTOU_MEMORIA} Feche o que não usa no computador e retome o card.`, despacho);
    // Dev does not fix the network or the disk: returning to it spent three loops and locked with a reason that was not it.
    const faltou = faltouNoComputador(r);
    if (faltou) return travarSemChecagem(numero, `Não consegui instalar as dependências do projeto: ${faltou}. Retome o card quando isso voltar.`, despacho);
    // The check may take up to 20 min: whoever lost the card in between does not even save the event.
    if (!(await aindaDono(numero, despacho))) return null;
    const mudou = houveMudanca;
    // The HEAD that passed the check: QA and Review cannot change it.
    const cabeca = r.ok ? ((await ciclo.cabecaDoCard?.({ conversa: card.conversa })) ?? null) : null;
    await anotar(numero, "checagem", { ok: r.ok, saida: r.saida, assinatura: r.assinatura, comando: r.comando, volta: card.volta, mudou, ...(cabeca && { cabeca }), ...(r.semTestes && { semTestes: true }), ...(r.nadaLigado && { nadaLigado: true }), ...(r.semFerramenta && { semFerramenta: true }), ...(r.avisos?.length && { avisos: r.avisos }), ...(daBase && { base: { falhas: daBase.falhas } }), ...(instaveis && { instaveis: instaveis.falhas }), ...(r.pulados && { pulados: r.pulados }) });
    if (instaveis) await avisarSoNoCard(numero, `Passou na segunda vez; segui. Teste que falha às vezes: ${instaveis.falhas.join("; ").slice(0, 300)}`, { interno: true });
    if (daBase) await avisarSoNoCard(numero, "Os testes que falharam já falham na main; segui.", { interno: true });
    if (r.semTestes) await avisarSoNoCard(numero, SEM_TESTES, { interno: true });
    if (r.nadaLigado) await avisarSoNoCard(numero, NADA_LIGADO, { interno: true });
    for (const a of r.avisos ?? []) await avisarSoNoCard(numero, fraseDoAviso(a), { interno: false });
    if (!r.ok) await anotar(numero, "volta", { origem: "checagem", itens: [r.saida] });
    // Green without a diff only counts as a loop without progress when Dev was answering QA or Review: the red one already counts through the
    // check, and the owner's decision may ask for no change at all (contarProgresso false).
    const contarProgresso = retorno != null && retorno.origem !== "checagem" && retorno.contarProgresso !== false;
    const v = avaliarVolta(card, { ok: r.ok, mudou, assinatura: r.assinatura, contarProgresso }, freiosDe(card.agente));
    if (v.estado === "travou") {
      if (!r.ok) await dizer(numero, "testes-falharam", LINHAS.testesFalharam(false));
      const c = await mudar(banco, numero, { ...v.campos, estado: "travou", motivo: v.motivo }, { despacho });
      if (c) await anotar(numero, "freio", { motivo: v.motivo });
      return c;
    }
    if (!r.semTestes && !r.nadaLigado && !r.semFerramenta) await dizer(numero, r.ok ? "testes-passaram" : "testes-falharam", r.ok ? LINHAS.testesPassaram : LINHAS.testesFalharam());
    // Failed: the next loop resumes the same session and receives only the check output (iniciar reads the last volta event) and, in
    // the QA and Review phase, the items of their loop not yet closed (ultimoRetorno). Without the session, the restart sends everything.
    if (v.estado === "dev") return mudar(banco, numero, { ...v.campos, estado: "na-fila", retomar: Boolean(card.sessao), motivo: null }, { despacho });
    // Passed: the batch deliveries are done, with the commit that passed (the card delivery board, deliveries.mjs). The loop
    // that answers QA or Review goes through the last batch again: the reader keeps the first time's commit. A spec without
    // deliveries (the quick card, which has no Plan) is a single delivery: number 0.
    const feitas = lote.tickets.length ? { de: lote.inicio, ate: lote.fim, total: lote.tickets.length } : { de: 0, ate: 1, total: 1 };
    await anotar(numero, "entregas", { ...feitas, ...(cabeca && { commit: cabeca }) });
    // Passed. A batch that is not the last closes here, the card jumps to the first ticket after it and the brakes reset (I4); the
    // last one goes on to QA and Review, which look at all criteria, and the brakes keep counting until Review passes.
    if (lote.tickets.length > lote.fim) {
      // Next batch entirely of the same area as the passed one (the spec's `(Área: x)` mark): goes on in the same session, which already read the spec and
      // its code.
      const area = areaDoLote(lote.tickets, lote);
      const prox = loteDoCard({ ...card, subcard: lote.fim });
      const mesma = area !== null && area === areaDoLote(prox.tickets, prox);
      const c = await mudar(banco, numero, { ...ZERADOS, subcard: lote.fim, etapa: "dev", estado: "na-fila", retomar: Boolean(card.sessao) && mesma, motivo: null }, { despacho });
      if (c) await anotar(numero, "subcard", { subcard: lote.fim });
      return c;
    }
    const atual = await mudar(banco, numero, v.campos, { despacho });
    if (!atual) return null;
    return seguir(atual, despacho, entrada);
  }

  // The lock, on every Dev loop: a card that touches a sensitive file goes up to careful and never comes down. Looks at everything it
  // changed since the default branch, not only this loop. Without the list (git failed), quick becomes normal. false: lost the card.
  async function conferirSensiveis(card, despacho) {
    const numero = card.numero;
    const mudados = (await ciclo.arquivosMudados?.({ conversa: card.conversa })) ?? null;
    const arquivos = sensiveis(mudados ?? [], lerCliente(raiz).esteira?.sensivel);
    const minimo = arquivos.length ? "cuidadosa" : mudados ? null : "normal";
    if (!minimo) return true;
    const jaVale = (c) => c.nivelMinimo && !abaixo(c.nivelMinimo, minimo);
    const r = await sobreONivel(card, despacho, (c) => (jaVale(c) ? {} : { nivelMinimo: minimo, ...(abaixo(nivelDo(c), minimo) && { nivel: minimo }) }));
    if (!r) return false;
    if (jaVale(r.antes)) return true;
    const de = nivelDo(r.antes), para = nivelDo(r.depois);
    if (arquivos.length) await anotar(numero, "nivel", { de, para, por: "sensivel", arquivos: arquivos.slice(0, MAX_SENSIVEIS) });
    else if (de !== para) await anotar(numero, "nivel", { de, para, por: "sem-lista" });
    if (de !== para) await dizer(numero, "nivel", arquivos.length ? LINHAS.sensivel(assuntoDe(arquivos)) : LINHAS.semLista);
    return true;
  }

  // What is left to check in the code in the card worktree now (verification.mjs), with its `cabeca`. `semCommit`: there is something to
  // check and HEAD was not read.
  async function oQueConferir(card, lidos) {
    const ligadas = ligadasDe(card.agente), cabeca = await cabecaDe(card);
    const f = await oQueFalta({ card, lidos, ligadas, cabeca, spec: specDo(card.numero), arquivosEntre: async (desde) => (await ciclo.arquivosEntre?.({ conversa: card.conversa, desde })) ?? null, sensitive: lerCliente(raiz).esteira?.sensivel });
    const pedidas = CONFERENCIAS.some((e) => precisa(card, e, ligadas));
    return { ...f, cabeca: pedidas ? cabeca : null, semCommit: pedidas && !cabeca };
  }

  // The code passed the check, or a check ended: opens what is left, in order (the review, with Review and Security
  // together; QA; the PR), passing this card's slot. The card events decide, so it also applies to what came back from the queue,
  // from a restart or from an earlier dashboard version. Without a slot or with the previous process still closing (409), the card waits in the
  // queue at this stage. `retomar`: the sides that stopped midway resume in their session. `daFila`: the dispatcher called.
  async function seguir(card, despacho, entrada, { retomar = false, daFila = false } = {}) {
    if (entrada?.encerrada) return null;
    const lidos = await eventos(banco, card.numero);
    const f = await oQueConferir(card, lidos);
    if (f.semCommit) return travar(card.numero, "Não consegui ler o commit do worktree do card para conferir o código.", despacho);
    if (f.revisao.length) return abrirOuEsperar(card, f.revisao[0], despacho, entrada, { daFila, retomar, abrir: (o) => iniciarRevisao(card, { ...o, lados: f.revisao, retomar }) });
    if (f.reprovados.length) return devolverRevisao(card, f.reprovados, levesEmAberto(card, lidos, ligadasDe(card.agente), f.cabeca), despacho);
    if (f.qa) return abrirOuEsperar(card, "qa", despacho, entrada, { daFila });
    return abrirPR(card, despacho, entrada);
  }

  async function abrirOuEsperar(card, prox, despacho, entrada, { daFila = false, retomar = false, abrir = (o) => iniciar(card, prox, o) } = {}) {
    if (entrada?.encerrada) return null;
    try { return await abrir({ substituir: entrada, dono: despacho }); }
    catch (e) {
      if (e?.status === 409) {
        // The immediate dispatcher does not take it again until the next tick: what gave 409 now would give it again, in a loop.
        if (daFila) voltaram.add(card.numero);
        return mudar(banco, card.numero, { estado: "na-fila", etapa: prox, retomar, motivo: null }, { despacho });
      }
      return travar(card.numero, `Não consegui abrir a etapa ${prox}: ${e.message}`, despacho);
    }
  }

  // The card PR: body with the spec, qa.md, review.md, the discarded findings and the last green check.
  // The brakes only reset on the first PR. After it, the watcher loops (CI, comments) and the following check, QA and Review ones
  // add up until it locks or until Resume: otherwise a red CI would spin endlessly.
  // The phase starts before everything: a level change already in progress ends and is read here, and from then on it is refused.
  async function abrirPR(card, despacho, entrada = null) {
    const numero = card.numero;
    const r = await naFase(numero, "pr", async () => {
      await trocas.get(numero);
      const atual = await aindaDono(numero, despacho);
      if (!atual) return {};
      const lidos = await eventos(banco, numero);
      // The owner may have changed the level with the review running: what they started asking for is still due.
      const f = await oQueConferir(atual, lidos);
      if (f.semCommit || faltaAlgo(f)) return { falta: atual };
      // Before the PR: GitHub does not even start the tests of one that conflicts. Unable to know, it opens anyway and the watcher checks later.
      const j = await conferirConflito(atual, f.cabeca ?? (await cabecaDe(atual)));
      return { fim: j.estado === "conflito" ? await devolverConflito(atual, j, { despacho }) : await entregarPR(atual, despacho, lidos, f.cabeca) };
    });
    return r.falta ? seguir(r.falta, despacho, entrada) : r.fim ?? null;
  }

  // `cabeca`: the commit the checks saw; the PR goes out with it or does not go out. null with all off.
  async function entregarPR(card, despacho, lidos, cabeca = null) {
    const numero = card.numero;
    const pasta = pastaDeTrabalho(raiz, numero);
    const ler = (nome) => { try { return readFileSync(join(pasta, nome), "utf8"); } catch { return null; } };
    const ligadas = ligadasDe(card.agente);
    // A card that became quick along the way may have the qa.md of an earlier loop: it does not speak of this PR's code.
    const comQa = ligada(ligadas, "qa") && (nivelDo(card) !== "rapida" || desdeODev(lidos).some((e) => e.tipo === "qa"));
    const checagemVerde = lidos.filter((e) => e.tipo === "checagem" && e.dados?.ok === true).at(-1)?.dados ?? null;
    // The dashboard address (Card: line and screenshot links) only goes to a private repo of a donosMain owner: on a public repo
    // or another org it would publish the dashboard domain and the card id. Without knowing (gh failed), it does not go.
    const painel = await soDoDono(card.repo);
    // Spec, qa.md and review.md come from the model: no dashboard secret in the public PR body.
    const corpo = mascarar(corpoDaPR(card, {
      spec: ler("spec.md") ?? "",
      qa: comQa ? ler("qa.md") : null,
      review: ligada(ligadas, "review") ? ler("review.md") : null,
      seguranca: precisa(card, "seguranca", ligadas) || ultimoFecho(desdeODev(lidos), "seguranca") ? ler("seguranca.md") : null,
      relidos: relidosDaSeguranca(lidos),
      decisoes: decisoesDe(lidos).filter((x) => x.decisao === "descartar"),
      checagem: checagemVerde,
      dominio: painel ? env?.PAINEL_DOMINIO : "",
      privado: painel === true,
      link: painel ? (linkDoCard(card.conversa, env) ?? "") : "",
    }), segredosPadrao());
    const e = await ciclo.entregarCard({ conversa: card.conversa, titulo: mensagemDeCommit(tituloDaPr(ler("spec.md") ?? "", reservaDoTitulo(card), card.repo)), corpo, ...(cabeca && { cabeca }) });
    // Delivery in the card folder (example site, report): nothing changed in the repo, so there is no PR or merge to wait for.
    if (e?.semMudanca) {
      const motivo = "entrega na pasta do card, sem mudança no repo";
      const c = await mudar(banco, numero, { ...ZERADOS, estado: "feito", motivo }, { despacho });
      if (c) {
        await anotar(numero, "feito", { motivo });
        await dizer(numero, "sem-pr", LINHAS.semPR(pasta));
      }
      return c;
    }
    if (!e?.pr) return travar(numero, e?.erro ?? "A PR não foi aberta.", despacho);
    const c = await mudar(banco, numero, { ...(card.pr ? {} : ZERADOS), estado: "pr-pronta", pr: e.pr, motivo: null }, { despacho });
    if (c) {
      const commit = cabeca ?? (await cabecaDe(card));
      await anotar(numero, "pr", { pr: e.pr, ...(commit && { commit }) });
      lidasPR.delete(numero); // new commit: the watcher reads it on the next tick
      await dizer(numero, "pr", LINHAS.prPronta, { link: e.pr });
    }
    return c;
  }

  // After QA and review: what they left in a tracked file goes to a stash, every untracked file new since the
  // snapshot of the stage start leaves the worktree (none of this reaches the PR), and a commit of theirs locks the card. Without the snapshot or without the
  // HEAD, locks too (fail closed). undefined = go on; otherwise, what concluir returns.
  async function limparDepoisDa(card, etapa, despacho) {
    const numero = card.numero;
    const nome = etapa === "seguranca" ? "agente de Segurança" : NOME_DA_CONFERENCIA[etapa];
    const lidos = await eventos(banco, numero);
    const foto = lidos.findLast((e) => e.tipo === "etapa" && e.dados?.etapa === etapa && e.dados?.nova)?.dados?.foto;
    if (!Array.isArray(foto)) return travar(numero, `Não achei a lista dos arquivos do worktree do começo do ${nome}; não sei o que ele criou.`, despacho);
    const rotulo = `esteira ${numero} ${etapa} volta ${card.volta ?? 0}`;
    const d = await ciclo.descartarMudancas({ conversa: card.conversa, rotulo, manter: foto });
    // Without the stash or without deleting what it created, the worktree is left with what did not pass the check: do not go on.
    if (d?.erro) return travar(numero, `Não consegui limpar o que o ${nome} deixou no worktree: ${d.erro}`, despacho);
    if (d?.descartou) await anotar(numero, "aviso", { texto: `O ${nome} mexeu no código; guardei num stash e segui com o código que passou na checagem.`, rotulo, interno: true });
    if (d?.apagados?.length) {
      const lista = d.apagados.slice(0, 20), mais = d.apagados.length - lista.length;
      await anotar(numero, "apagados", { etapa, arquivos: lista, mais, texto: `Apaguei do worktree os arquivos novos que o ${nome} criou: ${lista.join(", ")}${mais ? ` e mais ${mais}` : ""}.` });
    }
    if (d?.novos?.length) {
      const mais = d.maisNovos ? ` e mais ${d.maisNovos}` : "";
      await anotar(numero, "aviso", { texto: `Já havia arquivos novos no worktree antes do ${nome}; ficaram e entram no próximo commit do Dev: ${d.novos.join(", ")}${mais}.`, arquivos: d.novos, mais: d.maisNovos ?? 0, interno: true });
    }
    const verde = lidos.filter((e) => e.tipo === "checagem" && e.dados?.ok === true).at(-1)?.dados?.cabeca;
    const agoraEm = await ciclo.cabecaDoCard?.({ conversa: card.conversa });
    if (!verde || !agoraEm) return travar(numero, `Não consegui ler o HEAD do worktree do card para conferir se o ${nome} commitou.`, despacho);
    if (agoraEm !== verde) {
      return travar(numero, `O ${nome} fez commit no worktree do card; o código já não é o que passou na checagem. Volte o worktree com git reset --hard ${verde} e clique em Retomar.`, despacho);
    }
    return undefined;
  }

  // QA green: every criterion passed (the ready check already confirmed each one in the spec has a result and evidence). Otherwise, the card goes back to Dev
  // through the brakes.
  async function fecharQa(card, despacho, entrada, pasta) {
    const numero = card.numero;
    const { criterios } = lerQa(readFileSync(join(pasta, "qa.md"), "utf8"));
    const falhos = criterios.filter((c) => !c.passou);
    const lidos = await eventos(banco, numero);
    await anotar(numero, "barrou", { etapa: "qa", barrou: falhos.length > 0, criterios: criterios.length });
    if (!falhos.length) {
      const { commit = null, spec = null } = lidos.findLast((e) => e.tipo === "etapa" && e.dados?.etapa === "qa")?.dados ?? {};
      await anotar(numero, "qa", { criterios, ...(commit && { commit }), ...(spec && { spec }) });
      return seguir(card, despacho, entrada);
    }
    // The loop asks to undo and the owner spoke after the plan: they decide, not the old criterion.
    if (pedeDesfazer(falhos) && falasDoDono(lidos).length) return perguntarSeDesfaz(card, falhos, despacho);
    const ids = falhos.map((c) => `C${c.numero}`);
    return devolver(card, "qa", falhos, `QA: ${ids.length > 1 ? `critérios ${emLista(ids)} falharam` : `critério ${ids[0]} falhou`}`, { despacho });
  }

  // The review: Review (code) and Security, each in its own `claude`, on the same commit. It is a single card run (one dispatch,
  // one entry in `vivas`, one Stop for both); the second side is in `entrada.par`. Each side saves its result in the events
  // as soon as it ends, so a crash, limit or Stop in the middle of one does not lose the other's: whoever comes back runs only what is missing (seguir).
  // `lados`: ["review"], ["seguranca"] or both. `retomar`: the side that stopped midway resumes in its session.
  async function iniciarRevisao(card, { lados, retomar = false, substituir = null, dono } = {}) {
    const numero = card.numero;
    if (card.repo == null) throw erro(409, SEM_REPO);
    const atual = vivas.get(numero);
    if (atual && atual !== substituir) throw erro(409, "Este card já tem uma etapa rodando.");
    if (fechando(numero)) throw erro(409, FECHANDO);
    const skills = new Map(lados.map((etapa) => [etapa, skillsPara(etapa, card)]));
    for (const [etapa, { abertura, faltam }] of skills) {
      if (!abertura || !faltam.includes(abertura)) continue;
      if (atual) soltar(atual);
      console.warn(`Esteira: card ${numero} travou sem a skill ${abertura} (etapa ${etapa}).`);
      await travar(numero, faltaASkill(abertura), dono, { etapa });
      return null;
    }
    for (const outra of conferirVaga(numero, false, freiosDe(card.agente))) encerrar(outra, "preemptada");
    const parar = new AbortController();
    const lado = (etapa) => ({ numero, etapa, pessoa: card.pessoa, comDono: false, revisor: true, parar, controle: null, despacho: null, ...ouvidos() });
    const entrada = { ...lado(lados[0]), encerrada: null };
    entrada.par = lados[1] ? { ...lado(lados[1]), get encerrada() { return entrada.encerrada; } } : null;
    vivas.set(numero, entrada);
    let pego = null;
    const falhar = async (etapa, motivo, despacho) => { soltar(entrada); await travar(numero, motivo, despacho, { etapa }); return null; };
    try {
      await esperarResposta(numero);
      const lido = await lerCard(banco, numero);
      if (lido?.esforco && lido.esforco !== card.esforco) card = { ...card, esforco: lido.esforco };
      const pasta = pastaDeTrabalho(raiz, numero);
      for (const [etapa, { faltam, doMotor }] of skills) {
        for (const n of faltam) await anotar(numero, "aviso", { texto: `Falta a skill ${n}; a etapa ${etapa} roda sem ela.` });
        if (!doMotor.length) continue;
        try { (etapa === entrada.etapa ? entrada : entrada.par).pluginDoMotor = montarPluginDoMotor(doMotor, join(pasta, "skills-do-motor"), skillsDoMotor); }
        catch (e) { return falhar(etapa, `Não consegui preparar as skills desta etapa: ${e.message}`, dono); }
      }
      const lidos = await eventos(banco, numero);
      const cabeca = await cabecaDe(card);
      const foto = await fotoDoWorktree(card, lidos, entrada.etapa);
      if (!foto) return falhar(entrada.etapa, "Não consegui listar os arquivos do worktree antes da revisão.", dono);
      // The reviewer has no terminal: the card diff goes ready, in a file of its folder.
      const completo = join(pasta, "diff-completo.patch");
      const d = await ciclo.diffDoCard({ conversa: card.conversa, arquivo: completo });
      if (d?.erro) return falhar(entrada.etapa, `Não consegui preparar o diff do card para a revisão: ${mascarar(d.erro, segredos())}`, dono);
      const abertas = pendentes(lidos).map((m) => m.id);
      const doDono = mensagensAoAbrir(lidos, lidos.findLastIndex((e) => e.tipo === "etapa"), abertas);
      Object.assign(entrada, { noPedido: abertas, dadas: new Set(abertas), lidas: [...abertas] });
      const bloco = await situacaoAgora({ card, lidos, deploy, agora: agora() });
      const despacho = randomUUID();
      const sessoes = lados.map((etapa) => (retomar ? sessaoQueParou(card, lidos, etapa, cabeca) : null));
      const abrir = lados.map((etapa, i) => ({ retomada: Boolean(sessoes[i]), sessao: sessoes[i] ?? randomUUID() }));
      const gravado = await mudar(banco, numero, { despacho, sessao: abrir[0].sessao, retomar: false, etapa: entrada.etapa, estado: "fazendo", motivo: null, retomarEm: null }, { despacho: dono });
      if (!gravado && dono !== undefined) { soltar(entrada); return null; }
      if (!gravado) throw erro(404, "Card não encontrado.");
      pego = despacho;
      entrada.despacho = despacho;
      if (entrada.par) entrada.par.despacho = despacho;
      if (entrada.encerrada) {
        if (entrada.encerrada === "cancelada") return mudar(banco, numero, { estado: "cancelado", despacho: null }, { despacho });
        return gravado;
      }
      const lote = loteDoCard(gravado);
      // Security did not come back for a correction: the review looks at that side too.
      const comSeguranca = precisa(card, "seguranca", ligadasDe(card.agente)) && (lados.includes("seguranca") || ultimoFecho(lidos, "seguranca")?.commit === cabeca);
      const rodada = { card: gravado, lidos, cabeca, foto, completo, pasta, bloco, doDono, lote, spec: marcaDoSpec(specDo(numero)), comSeguranca };
      const os = [entrada, entrada.par].filter(Boolean).map((l, i) => ({ lado: l, ...abrir[i] }));
      acompanhar(rodarRevisao(rodada, os, entrada, despacho).catch((e) => console.error(`esteira: revisão do card ${numero} falhou: ${e?.message ?? e}`)));
      return gravado;
    } catch (e) {
      soltar(entrada);
      if (pego) { await travar(numero, `Não consegui abrir a revisão: ${e?.message ?? e}`, pego, { etapa: entrada.etapa }); return null; }
      throw e;
    }
  }

  // The session of the side that stopped midway (limit, restart, Stop), if it still counts: it started, did not close, no other stage ran
  // after it and the code is the same. null: starts from scratch. A card from an earlier version has no session in the event: the card's applies.
  function sessaoQueParou(card, lidos, etapa, cabeca) {
    const i = lidos.findLastIndex((e) => e.tipo === "etapa" && e.dados?.etapa === etapa);
    if (i < 0) return null;
    const { commit, sessao } = lidos[i].dados, depois = lidos.slice(i + 1);
    if ((commit && commit !== cabeca) || depois.some((e) => ehFecho(e, etapa) || (e.tipo === "etapa" && !DA_REVISAO.includes(e.dados?.etapa)))) return null;
    return depois.findLast((e) => e.tipo === "sessao" && e.dados?.etapa === etapa)?.dados.sessao ?? sessao ?? (card.etapa === etapa ? card.sessao : null) ?? null;
  }

  // Do both fit at the same time? By the dashboard's `claude` slots and by the free memory now. With other cards in the background, the second side
  // leaves one slot for the chat and one for the stage with the owner. If they do not fit, one runs after the other, with the same result.
  async function cabemDois(card, entrada) {
    const r = await Promise.resolve(recursos()).catch(() => null);
    if (!cabeMais(r, 2)) return false;
    // No await from here on: whoever asks next already counts both.
    const outros = emSegundoPlano(card.numero).length;
    if (vagas && (outros ? vagasDeSobra(card.numero) - 2 : vagas.livres()) < 2) return false;
    entrada.juntos = true;
    return true;
  }

  async function rodarRevisao(rodada, os, entrada, despacho) {
    const { card } = rodada;
    const um = async (o) => {
      try { return { etapa: o.lado.etapa, ...(await rodarLado(rodada, o, entrada)) }; }
      catch (e) { return { etapa: o.lado.etapa, limite: e?.limite ?? null, semLogin: e?.semLogin === true, erro: e?.message ?? String(e) }; }
      finally { fecharPerguntas(o.lado); o.lado.fechado = true; await o.lado.gravando; }
    };
    try {
      const fins = [];
      if (os.length > 1 && (await cabemDois(card, entrada))) fins.push(...await Promise.all(os.map(um)));
      else for (const [i, o] of os.entries()) {
        const fim = await um({ ...o, depois: os.slice(i + 1).map((x) => x.lado.etapa) });
        fins.push(fim);
        // The account stopped: the other side would stop the same way. Any other failure is only this one's: the other runs and its result stays.
        if (entrada.encerrada || fim.perdeu || fim.limite || fim.semLogin) break;
      }
      await fecharRevisao(card, fins, despacho, entrada);
    } catch (e) { await travar(card.numero, `A revisão não fechou: ${e?.message ?? e}`, despacho).catch(() => {}); }
    finally { soltar(entrada); }
  }

  // One side of the review, from start to saved result: `{}`, `{ limite }`, `{ erro, semLogin }` or `{ perdeu }` (stopped, or the card already
  // belongs to another run).
  async function rodarLado({ card, lidos, cabeca, foto, completo, pasta, bloco, doDono, lote, spec, comSeguranca }, { lado, sessao, retomada, depois = [] }, principal) {
    const { numero } = card, { etapa, despacho } = lado, nome = NOME_DA_CONFERENCIA[etapa];
    if (lado.encerrada) return { perdeu: true };
    const daCabeca = lado === principal;
    // The previous run's report does not count for this one: it is kept with the loop number (the ready check does not find it).
    let arquivado = null;
    if (!retomada) {
      try { arquivado = arquivarRelatorio(pasta, etapa, card.volta ?? 0); }
      catch (e) { return { erro: `Não consegui guardar o ${etapa}.md da rodada anterior: ${e.message}` }; }
    }
    const anterior = await conferidoAntes(card, etapa, lidos, arquivado);
    let novo = null;
    // After a merge with main, the diff since the last report has other tasks' work in it: the reviewer reads the card's whole diff, against the new main.
    const joined = ultimoFecho(lidos, etapa)?.depois.some(juntouComAMain) ?? false;
    if (anterior && !joined) {
      novo = join(pasta, `diff-novo-${etapa}.patch`);
      const d = await ciclo.diffDoCard({ conversa: card.conversa, desde: anterior.commit, arquivo: novo });
      if (d?.erro) return { erro: `Não consegui preparar o diff do card para a revisão: ${mascarar(d.erro, segredos())}` };
    }
    // `depois`: the one waiting for this to end, when the two do not run at the same time (the time left adds both).
    await evento(banco, numero, "etapa", { etapa, despacho, nova: !retomada, ligadas: listaDasLigadas(card.agente), ...(depois.length && { depois }), sessao, commit: cabeca, spec, ...(!retomada && { foto }), ...(arquivado && { arquivado: basename(arquivado) }) });
    if (!retomada && !lado.encerrada) await dizer(numero, etapa, LINHAS[etapa]);
    lado.posicao = { etapa, ticket: lote.inicio + 1, ate: lote.fim, tickets: lote.tickets.length };
    lado.sessao = sessao;
    const ligadas = ligadasDe(card.agente);
    // After a correction, one reader for what changed, without helpers.
    lado.alone = Boolean(anterior) && !joined && onlyCorrections(ultimoFecho(lidos, etapa)?.depois);
    // Security does not come back this round: the review answers for its open findings too.
    const securityHere = etapa === "review" && !comSeguranca && precisa(card, "seguranca", ligadas);
    const openSecurity = securityHere ? semDescartados(achadosDaSeguranca(lidos), descartadosDe(lidos)) : [];
    const pedido = [pedidoDaEtapa({
      card, etapa, pasta, alone: lado.alone, mensagens: daCabeca ? doDono.mensagens : [], descartados: descartadosDe(lidos), padrao: ciclo.estadoDe?.(card.conversa)?.padrao,
      anterior, diff: { completo, novo }, segurancaAParte: comSeguranca, securityHere, openSecurity, codigoAParte: precisa(card, "review", ligadas),
      instrucoes: instrucoesDaEtapa({ raiz, card, lidos, etapa }), anexos: anexosDoCard(raiz, numero), situacao: bloco, estado: estadoDa(lado), idioma: idiomaDe(card), falasDoDono: falasDoDono(lidos), naoRodou: oQueNaoRodouNaChecagem(lidos),
    }), daCabeca && doDono.respondidas].filter(Boolean).join("\n\n");
    const trocarSessao = async (nova) => {
      if (!(daCabeca ? await mudar(banco, numero, { sessao: nova }, { despacho }) : await aindaDono(numero, despacho))) return false;
      await evento(banco, numero, "sessao", { etapa, sessao: nova });
      return true;
    };
    let vez = { texto: pedido, sessao, primeira: !retomada };
    for (;;) {
      if (lado.encerrada) return { perdeu: true };
      const r = await comRecomeco(card, etapa, lado, { ...vez, pasta, recomeco: pedido, trocarSessao });
      if (!r || lado.encerrada || !(await aindaDono(numero, despacho))) return { perdeu: true };
      if (r.limite) return { limite: r.limite };
      if (r.erro) return { semLogin: r.semLogin === true, erro: r.fraseDoPainel ? r.erro : `O Claude terminou com erro: ${r.erro}` };
      const relatorio = relatorioDaFala(r.textos?.length ? r.textos : [r.texto]);
      if (relatorio) gravarAtomico(join(pasta, `${etapa}.md`), mascarar(soVisivel(securityHere ? comSecaoDaSeguranca(relatorio) : relatorio), segredos()));
      await lado.gravando;
      const fala = semRelatorio(textoDoResultado(r)).trim();
      if (fala && !lado.ditas.has(fala)) {
        const ids = lado.turnoFechado ? [] : [...lado.lidas, ...lado.aLer];
        if (await naConversa(card, "assistant", fala) && ids.length) { await anotar(numero, "respondida", { ids }); responderNoTelegram(card, fala); }
      }
      const p = pronta(etapa, pasta, { ligadas, card });
      if (p.ok) break;
      await anotar(numero, "incompleta", { etapa, motivo: p.motivo });
      if (await jaReabriu(numero, etapa)) return { erro: `A etapa ${etapa} não fechou duas vezes: ${p.motivo}.` };
      vez = { texto: `[Painel: a etapa ainda não fechou: ${p.motivo}. Sua última mensagem precisa ser o relatório inteiro, com a seção ## Findings.]`, sessao: lado.sessao, primeira: false };
    }
    // Green: zero blocking ones outside those the owner discarded. The result goes in now, without waiting for the other side.
    const lido = readFileSync(join(pasta, `${etapa}.md`), "utf8"), { achados } = lerReview(lido, etapa);
    // Without the section, nobody said Security's findings were solved: they stay.
    const daSeguranca = securityHere ? lerSegurancaDoReview(lido) ?? openSecurity : null;
    const todos = [...achados, ...(daSeguranca ?? [])];
    const itens = semDescartados(todos.filter((a) => a.bloqueante), descartadosDe(await eventos(banco, numero)));
    if (!(await aindaDono(numero, despacho))) return { perdeu: true };
    await anotar(numero, "barrou", { etapa, barrou: itens.length > 0, achados: todos.length });
    await evento(banco, numero, itens.length ? "reprovou" : etapa, { ...(itens.length && { etapa, itens }), achados, ...(daSeguranca && { daSeguranca }), commit: cabeca, spec });
    return {};
  }

  // Both sides ended. If one fell, the card stops because of it (the other's result is already saved); otherwise seguir decides from the events:
  // a single loop to Dev with the findings of both, QA or the PR.
  async function fecharRevisao(card, fins, despacho, entrada) {
    const { numero } = card;
    if (entrada.encerrada || fins.some((f) => f.perdeu)) return null;
    const dono = await aindaDono(numero, despacho);
    if (!dono) return null;
    const limite = fins.find((f) => f.limite);
    const caiu = fins.find((f) => f.erro && !f.limite);
    if (caiu) {
      const trocado = caiu.semLogin ? await seTrocouDeConta(numero, contaDe(card), despacho) : null;
      return trocado ?? travar(numero, caiu.erro, despacho, { etapa: caiu.etapa }, { semLogin: caiu.semLogin ? contaDe(card) : null });
    }
    if (limite) return porLimite(dono, limite.limite, despacho, contaDe(card));
    const parou = await limparDepoisDa(dono, entrada.etapa, despacho);
    if (parou !== undefined) return parou;
    return seguir(dono, despacho, entrada);
  }

  // "Fix first": the small findings left on the PR go back to Dev, and the same PR is updated. `commit`: what the owner saw. With the card
  // outside pr-pronta or on another commit, nothing changes. It leaves pr-pronta once and the brakes reset, because they asked; a light one never
  // counts in them, and if Dev changes nothing the card goes on. Only this sends light ones back alone: what is left afterwards asks again.
  async function arrumarSobras({ numero, commit }) {
    const card = await exigirEstado(numero, ["pr-pronta"], "Este card não está com a PR pronta.");
    const lidos = await eventos(banco, card.numero);
    const sobras = sobrasDaPR(card, lidos, ligadasDe(card.agente));
    if (!sobras) throw erro(409, "Não há mais achados em aberto.");
    if (commit !== sobras.commit) throw erro(409, PR_MUDOU);
    if (mandando.has(card.numero)) throw erro(409, "Este card já está indo para a main.");
    const itens = sobras.leves.flatMap((l) => l.itens), conferentes = sobras.leves.map((l) => l.etapa);
    const c = await mudar(banco, card.numero, { ...ZERADOS, etapa: "dev", retomar: false, estado: "na-fila", motivo: null }, { despacho: card.despacho ?? undefined, de: ["pr-pronta"] });
    if (!c) throw erro(409, MUDOU);
    await anotar(card.numero, "volta", { origem: "review", itens, conferentes, soLeves: true, contarProgresso: false });
    const quem = conferentes.join() === "seguranca" ? "seguranca" : "review";
    await dizer(card.numero, `${quem}-devolveu`, (quem === "seguranca" ? LINHAS.segurancaDevolveu : LINHAS.reviewDevolveu)(itens.length, true));
    return c;
  }

  // One loop to Dev with the blocking ones from everyone who failed this commit: counts once in the brakes. The `leves` go along, because
  // Dev already has the code open, but they weigh neither in the reason nor in the brakes.
  function devolverRevisao(card, reprovados, leves, despacho) {
    const itens = reprovados.flatMap((r) => r.itens), ids = itens.map((a) => a.id), conferentes = reprovados.map((r) => r.etapa);
    const motivo = `${emLista(conferentes.map((e) => NOME_DA_CONFERENCIA[e]))}: ${ids.length > 1 ? `achados ${emLista(ids)} bloqueantes` : `achado ${ids[0]} bloqueante`}`;
    const todos = [...itens, ...leves.flatMap((l) => l.itens)];
    const quem = DA_REVISAO.filter((e) => conferentes.includes(e) || leves.some((l) => l.etapa === e));
    return devolver(card, "review", todos, motivo, { despacho }, reprovados.map((r) => assinaturaDaEtapa(r.etapa, r.itens)), { conferentes: quem });
  }

  // The net for QA wanting to undo: the card locks at the dev stage with the QA loop saved (Resume takes it to Dev, as
  // always) and a question to the owner. Does not count in the brakes: they decide (decidirDesfazer). The notice is the question, with the
  // options (like that of a background stage), and not the "Stuck" line.
  async function perguntarSeDesfaz(card, falhos, despacho) {
    const numero = card.numero;
    // With nobody to send the question (avisos without `pergunta` or `dizer`), the "Stuck" line stays, as before.
    const c = await travar(numero, MOTIVO_DESFAZER, despacho, { etapa: "dev", retomar: false }, { calado: Boolean(avisos?.pergunta || avisos?.dizer) });
    if (!c) return null;
    await anotar(numero, "volta", { origem: "qa", itens: falhos });
    const perguntas = [{
      header: "Desfazer?", question: PERGUNTA_DESFAZER, multiSelect: false, options: [
        { label: MANTER, description: "Fica o que você pediu; atualizo o plano para contar com isso." },
        { label: DESFAZER, description: "Volto ao plano antigo e desfaço o trabalho." },
      ],
    }];
    await anotar(numero, "pergunta", { id: `${PREFIXO_DESFAZER}${randomUUID()}`, painel: true, perguntas });
    avisarPergunta(c, perguntas, true);
    return c;
  }

  // The answer to the perguntarSeDesfaz question. Only counts with the card still stuck on it (Resume already decided). Keep: the
  // owner's decision goes to Dev, which updates the spec and undoes nothing; the check and QA run again (without a change in the repo
  // it does not count in the brakes). Undo: Resume takes the QA loop, as before.
  async function decidirDesfazer({ numero, id, respostas }) {
    const card = await lerCard(banco, numero);
    if (!card) throw erro(404, "Card não encontrado.");
    const lidos = await eventos(banco, numero);
    const i = lidos.findLastIndex((e) => e.tipo === "pergunta" && e.dados?.id === id);
    if (i < 0) throw erro(400, "Essa pergunta não existe neste card.");
    if (card.estado !== "travou" || seguiuDepois(lidos, i)) throw erro(409, "Essa pergunta já não vale: o card já seguiu.");
    if (!(await evento(banco, numero, "resposta", { id, respostas }))) throw erro(409, JA_RESPONDIDA);
    const escolha = semRecomendada(String(Object.values(respostas).find((v) => typeof v === "string" && v.trim()) ?? "")).trim();
    if (/^(?:manter|mantenha|mant[ée]m|keep|leave)\b/i.test(escolha)) {
      const volta = lidos.findLast((e) => e.tipo === "volta" && e.dados?.origem === "qa")?.dados?.itens ?? [];
      const criterios = volta.map((c) => `C${c.numero}${c.titulo ? ` (${c.titulo})` : ""}`).join(", ");
      await anotar(numero, "volta", { origem: "decisao", contarProgresso: false, itens: [
        `[Painel: o QA reprovou ${criterios || "um critério"} pedindo para desfazer o trabalho, e o dono escolheu "${MANTER}".] ` +
          "Não desfaça nada. Atualize o spec.md: o critério que a fala dele contradiz sai como superado pelo dono, com a fala citada, e registre a decisão no decisoes.md com a data.",
      ] });
    }
    try { await retomar({ numero }); }
    catch (e) { await desfazerResposta(banco, numero, id).catch(() => {}); throw e; }
    return { entregue: true, reaberta: true };
  }

  // A loop returned by QA, Review, CI or a PR comment: counts in the brakes and the card goes back to Dev with the
  // items (volta event). Locked by the brake, stays at the dev stage: Resume takes the same items to Dev. `guarda`: the options
  // of mudar (the run's dispatch, or the pr-pronta state for the watcher). `conferentes`: who failed in the review (origin "review").
  async function devolver(card, origem, itens, motivo, guarda, assinatura = assinaturaDaEtapa(origem, itens), { conferentes = null, main = null } = {}) {
    const v = avaliarVolta(card, { ok: false, origem, assinatura }, freiosDe(card.agente));
    const travou = v.estado === "travou";
    if (travou && origem === "conflito") v.motivo = `não consegui resolver o conflito com a main em ${itens.slice(0, 5).join(", ")}`;
    const c = await mudar(banco, card.numero, { ...v.campos, etapa: "dev", retomar: false, estado: travou ? "travou" : "na-fila", motivo: travou ? v.motivo : motivo }, guarda);
    if (!c) return null;
    await anotar(card.numero, "volta", { origem, itens, ...(conferentes && { conferentes }), ...(main && { main }) });
    const quem = conferentes?.join() === "seguranca" ? "seguranca" : origem;
    const linha = { qa: LINHAS.qaDevolveu, review: LINHAS.reviewDevolveu, seguranca: LINHAS.segurancaDevolveu }[quem];
    if (linha) await dizer(card.numero, `${quem}-devolveu`, linha(itens.length, !travou));
    if (travou) await anotar(card.numero, "freio", { motivo: v.motivo });
    return c;
  }

  // Does `commit` conflict with main now? Without knowing, "nao-sei" (cycle.mjs, conflitoComPadrao).
  const conferirConflito = async (card, commit) => (commit && (await ciclo.conflitoComPadrao?.({ conversa: card.conversa, commit }))) || { estado: "nao-sei", main: null, arquivos: [] };
  // The main version of the conflict that already went to Dev and is still not in the card's branch, or null: solved, or never happened.
  async function conflitoAberto(card) {
    const lidos = await eventos(banco, card.numero), i = lidos.findLastIndex((e) => ehConflito(e) && e.dados.main);
    if (i < 0 || lidos.slice(i).some((e) => e.tipo === "pr")) return null;
    const { main } = lidos[i].dados;
    return (await ciclo.naBranch?.({ conversa: card.conversa, commit: main })) ? null : main;
  }
  // The same conflict still there after a correction: counts in the brakes, one failure per main version.
  async function conflitoDeNovo(card, arquivos, motivo, guarda, main) {
    main ??= await conflitoAberto(card);
    return devolver(card, "conflito", arquivos, motivo, guarda, main ? `conflito:${main}` : undefined, { main });
  }
  // The card conflicts with main: goes back to Dev alone, only with the conflict (the open findings stay with the owner). A new version of main is not
  // Dev's failure: it neither counts in the brakes nor resets them.
  async function devolverConflito(card, { arquivos, main }, guarda) {
    const aberto = await conflitoAberto(card);
    if (aberto || !main) return conflitoDeNovo(card, arquivos, MOTIVO_DO_CONFLITO, guarda, aberto);
    const c = await mudar(banco, card.numero, { etapa: "dev", retomar: false, estado: "na-fila", motivo: MOTIVO_DO_CONFLITO }, guarda);
    if (c) await anotar(card.numero, "volta", { origem: "conflito", itens: arquivos, main, novo: true });
    return c;
  }

  // The card's last stage start: whether it was with this dispatch (the saved session is its own) and whether a question was left unanswered.
  async function situacao(numero, despacho) {
    const lidos = await eventos(banco, numero);
    let desde = -1, comecou = false;
    lidos.forEach((e, i) => { if (e.tipo === "etapa") { desde = i; comecou = e.dados?.despacho === despacho; } });
    const respondidas = new Set(lidos.filter((e) => e.tipo === "resposta").map((e) => e.dados?.id));
    const pergunta = lidos.slice(desde + 1).some((e) => e.tipo === "pergunta" && !respondidas.has(e.dados?.id));
    const dev = lidos.some((e) => e.tipo === "etapa" && e.dados?.etapa === "dev");
    return { comecou, pergunta, dev };
  }

  // The card the tick took: opens the stage. The reservation holds the slot until here, and finally always releases it.
  // There is no prior check on refactor: it would run the whole suite on the VPS. A failure that already exists on main is seen later, in the
  // Dev check, running only the file that failed on origin/main (rodarNaBaseDoCard).
  async function partir(card, etapa, reserva, dono) {
    try {
      if (reserva.encerrada) return;
      // Check in the queue: opens what is missing now (the level may have changed, or the card comes from before an order change). QA that
      // stopped midway resumes in its session.
      if (CONFERENCIAS.includes(etapa) && !(etapa === "qa" && card.retomar)) { await seguir(card, dono, reserva, { retomar: card.retomar, daFila: true }); return; }
      const fechou = etapa === "dev" ? devFechado(await eventos(banco, card.numero)) : null;
      if (fechou) { await depoisDoCommit(card, fechou, dono, reserva); return; }
      await iniciar(card, etapa, { retomar: card.retomar, dono, substituir: reserva });
    } catch (e) {
      // No slot (rare race): back to the queue. Another error: lock with the reason.
      // The immediate dispatcher does not take it again until the next tick: what gave 409 now would give it again, in a loop.
      if (e?.status === 409) { voltaram.add(card.numero); await mudar(banco, card.numero, { estado: "na-fila" }, { despacho: dono }).catch(() => {}); }
      else await travar(card.numero, `Não consegui abrir a etapa ${etapa}: ${e?.message ?? e}`, dono).catch(() => {});
    } finally { soltar(reserva); }
  }

  // The title of the card running or waiting before this one in the background, or null.
  async function naFrenteDe(numero) {
    const outro = cardDaEspera((await lerCard(banco, numero))?.motivo);
    if (outro) return (await lerCard(banco, outro))?.titulo ?? null;
    const viva = [...vivas.values()].find((v) => !v.comDono && v.numero !== numero);
    if (viva) return (await lerCard(banco, viva.numero))?.titulo ?? null;
    const na = await listarCards(banco, { estados: ["na-fila"], fila: true }), eu = na.findIndex((c) => c.numero === numero);
    return na.find((c, i) => (eu < 0 ? c.numero < numero : i < eu) && !(c.retomarEm && new Date(c.retomarEm).getTime() > agora()))?.titulo ?? null;
  }

  // Card ready or done with an unanswered message: goes back to Dev with them. null if nothing changed. `emCurso`: the message a
  // reply turn is already answering now; it does not reopen the card.
  async function reabrirParaResponder(card, lidos, emCurso = null) {
    const vezes = (id) => lidos.filter((e) => e.tipo === "volta" && e.dados?.ids?.includes(id)).length;
    const abertas = pendentes(lidos).filter((m) => m.id !== emCurso), perdidas = abertas.filter((m) => vezes(m.id) >= MAX_REABERTURAS);
    if (perdidas.length) {
      await anotar(card.numero, "respondida", { ids: perdidas.map((m) => m.id), desistiu: true });
      await dizer(card.numero, "desisti", LI.desisti);
    }
    const restam = abertas.filter((m) => !perdidas.includes(m));
    return restam.length ? pedirAoDev(card, "dono", restam.map((m) => m.texto), restam.map((m) => m.id)) : null;
  }

  // Stopped card waiting for the owner (stuck, plan to approve): says once that it read and what is missing from them.
  async function dizerOQueFalta(card, lidos) {
    // Stuck: the owner gets a real reply (an agent that sees the card), never "tap Resume" without a reply.
    // Separately: the turn takes minutes, and the tick is the caller.
    if (card.estado === "travou") { responderAParte(card, lidos); return; }
    const chave = `li-parado-${pendentes(lidos).at(-1)?.id}`;
    if (lidos.some((e) => e.tipo === "andamento" && e.dados?.chave === chave)) return;
    await dizer(card.numero, chave, card.estado === "spec-para-aprovar" ? LI.plano : discordanciasAbertas(lidos).length ? LI.decidir : LI.travou);
  }

  const responderAParte = (card, lidos) => acompanhar(responderParado(card, lidos).catch((e) => console.error(`esteira: card ${card.numero} sem resposta: ${e?.message ?? e}`)));
  // A card with no process running (stuck): a single reply-only turn, with the card in view (state, reason, events, folder). It
  // does not touch files or the repo. If the owner asked to go on, the agent's last line is RETOMAR_NA_RESPOSTA and the card resumes;
  // a question never resumes by itself. Without an agent (failed, limit, empty), the reply is the fixed one: the reason and what can be done.
  async function responderParado(card, lidos) {
    const abertas = pendentes(lidos);
    if (!abertas.length) return;
    if (respondendoParado.has(card.numero) || vivas.has(card.numero) || fechando(card.numero)) return;
    respondendoParado.add(card.numero);
    const ids = abertas.map((x) => x.id);
    // The global slot, like a stage's. Without it, the line says it read (once) and the tick tries again (atenderParados).
    const soltarVaga = vagas ? vagas.tentar() : () => {};
    let solta = !soltarVaga;
    const soltarAVaga = () => { if (!solta) { solta = true; soltarVaga(); vagaLiberou(); } };
    try {
      if (!soltarVaga) {
        const chave = `li-${ids.at(-1)}`;
        if (!lidos.some((e) => e.tipo === "andamento" && e.dados?.chave === chave)) await dizer(card.numero, chave, LI.jaRespondo);
        return;
      }
      const pasta = pastaDeTrabalho(raiz, card.numero);
      const recentes = lidos.filter((e) => e.tipo !== "mensagem" && e.tipo !== "gasto").slice(-15)
        .map((e) => `- ${e.tipo}: ${mascarar(JSON.stringify(e.dados ?? {}), segredos()).slice(0, 300)}`).join("\n");
      const pedido = [
        `[Painel: o card "${card.titulo}" está travado e ninguém o executa agora. O dono escreveu no chat dele e precisa de uma resposta de verdade.]`,
        `Estado: ${card.estado}. Etapa: ${card.etapa ?? "?"}. Motivo: ${card.motivo ?? "(sem motivo gravado)"}.`,
        `Eventos recentes do card:\n${recentes}`,
        `A pasta do card (${pasta}) tem spec.md, decisoes.md e os relatórios; leia só o que precisar para responder.`,
        `O que o dono escreveu:\n${abertas.map((x) => `> ${x.texto}`).join("\n")}`,
        `Responda ${linguaDe(idiomaDe(card)).direto}, direto ao que ele escreveu, em texto simples e curto. Se ele perguntou o que aconteceu, explique o motivo sem jargão e diga o que dá para fazer. NÃO altere arquivos, NÃO faça commit, NÃO rode nada que mude o repo: este turno só responde.`,
        `Só se ele pediu claramente para continuar, tentar de novo ou retomar, termine a resposta com uma última linha contendo exatamente ${RETOMAR_NA_RESPOSTA}. Pergunta ou dúvida não retoma o card.`,
      ].join("\n\n");
      let fala = "", retomarAgora = false;
      let texto = await turnoDeResposta(card, pedido, pasta);
      soltarAVaga(); // before Resume: the stage it opens needs it
      // The owner stopped the reply: its messages are not answered again on their own; their next one reopens the conversation.
      if (texto === null) { await anotar(card.numero, "respondida", { ids, parado: true }); return; }
      if (texto.endsWith(RETOMAR_NA_RESPOSTA)) { retomarAgora = true; texto = texto.slice(0, -RETOMAR_NA_RESPOSTA.length).trim(); }
      fala = mascarar(texto, segredos());
      if (!fala) fala = fraseEm(idiomaDe(card), LI.travouComMotivo(motivoEm(idiomaDe(card), card.motivo)));
      if (await naConversa(card, "assistant", fala)) {
        await anotar(card.numero, "respondida", { ids });
        responderNoTelegram(card, fala);
      }
      if (retomarAgora) {
        // What they wrote goes along (it is already in the chat): "you can go on, but change X" takes X to the stage.
        try { await retomar({ numero: card.numero, texto: abertas.map((x) => x.texto).join("\n\n"), mostrar: false }); }
        catch (e) { await painelDiz(card, `Não consegui retomar agora: ${motivoEm(idiomaDe(card), String(e?.message ?? e))}`); }
      }
    } finally { soltarAVaga(); respondendoParado.delete(card.numero); }
    // The message that arrived during the turn: another reply, only if the card is still stopped and there is a message this one did not see.
    const [atual, depois] = [await lerCard(banco, card.numero), await eventos(banco, card.numero)];
    if (atual?.estado === "travou" && pendentes(depois).some((x) => !ids.includes(x.id))) return responderParado(atual, depois);
  }

  // A single reply-only, read-only turn, in a new session, with the card in view in the request. "" when it fails or says nothing; null
  // when the owner stopped it (Stop): the caller puts no line in its place.
  async function turnoDeResposta(card, pedido, pasta) {
    const controle = new AbortController();
    const doCard = respostasVivas.get(card.numero) ?? new Set();
    doCard.add(controle); respostasVivas.set(card.numero, doCard);
    try {
      const r = await claudeCode.rodarEtapa({
        card: { ...card, esforco: esforcoDaEtapa(card, "dev"), modelo: modeloDaEtapa(card, "dev") }, etapa: "resposta", texto: pedido, sessao: randomUUID(), primeira: true,
        extraDirs: [pasta], sinal: controle.signal, aoPergunta: () => {}, aoControle: () => {}, aoEvento: () => {},
      });
      if (controle.signal.aborted) return null;
      return String(r?.erro ? "" : (r?.texto ?? "")).trim();
    } catch (e) {
      if (controle.signal.aborted) return null;
      console.error(`esteira: resposta do card ${card.numero} falhou: ${e?.message ?? e}`); return "";
    } finally { doCard.delete(controle); if (!doCard.size && respostasVivas.get(card.numero) === doCard) respostasVivas.delete(card.numero); }
  }
  // Cuts the card's reply-only turns (Stop). true if there was any.
  function pararRespostas(numero) {
    const doCard = respostasVivas.get(numero);
    if (!doCard?.size) return false;
    for (const c of doCard) c.abort();
    return true;
  }

  // A message with the card moving and no process to read it: "Read it. I'll answer soon." was only fulfilled at the next stage. Now an
  // agent that sees the card answers right away, read only. Also applies to the card waiting in the queue behind another: the reply does not take the
  // slot of the one ahead (that one already runs; this uses a free slot of the computer) and says why it waits (`frente`). The reply marks
  // the message as answered (`entreEtapas`): the next stage receives it as already answered, to do what it asks without answering
  // again. While it runs, the dispatcher does not open this card's stage; when it ends, the queue moves. With the server closing the
  // stage (commit, tests, PR, main) it also answers, saying what is running and that the owner may stop (21 Dec 2026: the line "Li.
  // Estou rodando os testes" stayed 13 min without a reply). With a live or opening process, with the card at the limit, without a slot or with another
  // reply in progress on this card, false: the earlier line stays. If the turn does not run or says nothing, the `linha` (oQueEspera) goes
  // at the end: they are never left with nothing. Stop cuts this turn (pararRespostas) and then nothing goes.
  function responderEntreEtapas(card, m, linha, { frente = null } = {}) {
    const numero = card.numero;
    // The server phase (tests, PR, main) also answers right away: no process reads the message until it ends, and it may take 20 min.
    if (respondendoAgora.has(numero) || fechando(numero) || (vivas.has(numero) && !noServidor(numero))) return false;
    if (card.retomarEm && new Date(card.retomarEm).getTime() > agora()) return false;
    if (vagas && vagas.livres() < 1) return false;
    let acabou;
    respondendoAgora.set(numero, { id: m.id, acabou: new Promise((ok) => { acabou = ok; }) });
    acompanhar((async () => {
      let soltarVaga = null, faltou = true;
      try {
        const atual = await lerCard(banco, numero);
        const f = fase(numero), espera = esperaDaVez(numero);
        if (!atual || !(["fazendo", "grill", "na-fila"].includes(atual.estado) || f)) { faltou = false; return; }
        if (!pendentes(await eventos(banco, numero)).some((x) => x.id === m.id)) { faltou = false; return; }
        soltarVaga = vagas ? vagas.tentar() : () => {};
        if (!soltarVaga) return;
        const pasta = pastaDeTrabalho(raiz, numero);
        const naFila = atual.estado === "na-fila";
        const minutos = f ? Math.max(0, Math.round((agora() - f.desde) / 60_000)) : 0;
        const pedido = [
          `[Painel: o card "${atual.titulo}" está em andamento e nenhum agente o lê agora. O dono escreveu no chat dele e precisa de uma resposta já.]`,
          `Estado: ${atual.estado}. Etapa: ${atual.etapa ?? "?"}.`,
          ...(naFila ? [`O card espera na fila: a etapa ${atual.etapa ?? "dev"} ainda não começou${frente ? ` e começa assim que o card "${frente}" terminar` : " e começa assim que houver vaga"}. Diga isso a ele se couber.`] : []),
          ...(f || espera ? [`${espera ? `Agora o card espera a vez de testar (${FRASE_DA_ESPERA[espera]})` : `Agora o servidor está ${f.texto[0].toLowerCase()}${f.texto.slice(1)} (${minutos ? `há ${minutos} min` : "começou agora"})`}; a etapa seguinte só abre depois. Diga isso a ele e que ele pode parar quando quiser: o botão Parar (ou Esc com a mensagem na tela) corta o que roda, e a mensagem dele reabre o card.`,
            `Se ele pede uma mudança ou um trabalho (não só uma pergunta), diga que ela entra no card logo depois disto e termine a resposta com uma última linha contendo exatamente ${PEDIDO_NA_RESPOSTA}. Pergunta não leva a marca.`] : []),
          `A pasta do card (${pasta}) tem spec.md, decisoes.md e os relatórios; leia só o que precisar para responder.`,
          `O que o dono escreveu:\n> ${m.texto}`,
          `Responda ${linguaDe(idiomaDe(atual)).direto}, direto ao que ele escreveu, em texto simples e curto. Se é uma pergunta, responda. Se é um pedido, diga que ele vai junto para a próxima etapa do card, que o faz. NÃO altere arquivos, NÃO faça commit, NÃO rode nada que mude o repo: este turno só responde.`,
        ].join("\n\n");
        let dita = await turnoDeResposta(atual, pedido, pasta);
        // Stopped by the owner: neither the reply nor the waiting line.
        if (dita === null) { faltou = false; return; }
        // Work request with the server in a phase: the message stays unanswered for the next stage to do it (or, with the card
        // ready, the Dev that reopens for it). The current reply enters the conversation and counts for the screen (`respondida` without ids).
        const pedeTrabalho = Boolean(f || espera) && dita.endsWith(PEDIDO_NA_RESPOSTA);
        if (dita.endsWith(PEDIDO_NA_RESPOSTA)) dita = dita.slice(0, -PEDIDO_NA_RESPOSTA.length).trim();
        const fala = mascarar(dita, segredos());
        if (fala && (await naConversa(atual, "assistant", fala))) {
          faltou = false;
          await anotar(numero, "respondida", pedeTrabalho ? { ids: [], entreEtapas: true, pedido: m.id } : { ids: [m.id], entreEtapas: true });
          responderNoTelegram(atual, fala);
        }
      } finally {
        respondendoAgora.delete(numero); acabou(); soltarVaga?.();
        if (faltou) await dizer(numero, `li-${m.id}`, linha).catch(() => {});
        despertar();
      }
    })().catch((e) => console.error(`esteira: card ${numero} sem resposta: ${e?.message ?? e}`)));
    return true;
  }

  // On every dispatcher pass: the card that stopped with an unanswered message (it arrived as the last phase was ending, the process died
  // before speaking, the dashboard restarted). Cancelled does not get in. The card is read before the events and the write carries its dispatch: if
  // another run answered in between, nothing changes.
  async function atenderParados() {
    for (const lido of await comMensagemPendente(banco, PARADOS)) {
      try {
        if (mandando.has(lido.numero)) continue;
        const card = await comAPRDeHoje(lido);
        if (!card || card.estado === "cancelado") continue;
        // The owner stopped the card: nothing answers on its own. The message left goes along with their next one, or with Resume.
        if (card.estado === "travou" && card.motivo === PARADO_PELO_DONO) continue;
        // A turn is already answering this card: the next pass sees what is left.
        if (respondendoAgora.has(card.numero)) continue;
        const lidos = await eventos(banco, card.numero);
        if (!pendentes(lidos).length) continue;
        if (card.estado === "pr-pronta" || card.estado === "conferir" || card.estado === "feito") await reabrirParaResponder(card, lidos);
        else await dizerOQueFalta(card, lidos);
      } catch (e) { console.error(`esteira: mensagem do card ${lido.numero} ficou para a próxima volta: ${e?.message ?? e}`); }
    }
  }

  // The PR may already have been merged or closed on GitHub without the watcher seeing: the card as it really is.
  async function comAPRDeHoje(card) {
    if (card.estado !== "pr-pronta" || !card.pr) return card;
    const naPagina = await ciclo.estadoDaPR(card.pr);
    if (naPagina !== "mergeada" && naPagina !== "fechada") return card;
    return (await fecharPelaPR(card, naPagina, new Date(agora()))) ?? (await lerCard(banco, card.numero));
  }

  async function despachar(t) {
    await atenderParados();
    voltaram.clear();
    await despacharFila(t);
  }

  // The files the card touches, from what is known now: those the plan cites and those its branch already changed.
  async function arquivosDoCard(card) {
    const mudados = await Promise.resolve(ciclo.arquivosMudados?.({ conversa: card.conversa })).catch(() => null);
    return [...arquivosDoPlano(specDo(card.numero)), ...(Array.isArray(mudados) ? mudados : [])];
  }
  // For the screen only: what the card branch changed so far, with the lines. null without a worktree (cleaned card or one not started yet).
  async function arquivosMudados(numero) {
    const card = await lerCard(banco, numeroDoCard(numero));
    if (!card) throw erro(404, "Card não encontrado.");
    return (await Promise.resolve(ciclo.linhasMudadas?.({ conversa: card.conversa })).catch(() => null)) ?? null;
  }
  // The first of the `outros` touching the same file of the same repo, or null. `lidos`: what this queue pass already read, per card.
  async function quemEstaNoCaminho(card, outros, lidos) {
    const ler = async (numero) => {
      if (!lidos.has(numero)) { const c = numero === card.numero ? card : await lerCard(banco, numero); lidos.set(numero, { repo: String(c?.repo ?? "").toLowerCase(), arquivos: null, card: c }); }
      return lidos.get(numero);
    };
    const comArquivos = async (l) => (l.arquivos ??= await arquivosDoCard(l.card));
    const este = await ler(card.numero);
    for (const numero of outros) {
      const l = await ler(numero);
      if (este.repo && l.repo === este.repo && arquivoEmComum(await comArquivos(este), await comArquivos(l))) return numero;
    }
    return null;
  }

  // The queue moves by arrival order (the card number), or the order the owner set (`ordem`, reordenar). In the background, the first starts as always; the others only with room on the
  // computer now, one at a time. Two that touch the same file do not move together, and whoever arrived later does not get ahead of
  // whoever waits: neither for lack of room (`cheio`), nor for touching what it will touch (`parados`).
  // `naHora`: the wake-up pass (the queue moved off the clock): the card that just came back with 409 waits for the tick.
  async function despacharFila(t, { naHora = false } = {}) {
    const ms = t.getTime();
    const parados = [], arquivos = new Map();
    let cheio = null, medida; // cheio: why no other background card gets in on this pass (ESPERA)
    const esperar = async (card, motivo) => {
      if (card.motivo !== motivo) await mudar(banco, card.numero, { motivo }, { despacho: card.despacho ?? undefined, de: ["na-fila"] });
    };
    // The expired login and the limit explain more than the queue: they stay.
    const segurar = (card) => (card.motivo == null || ehEspera(card.motivo) ? esperar(card, cheio) : null);
    for (const card of await listarCards(banco, { estados: ["na-fila"], fila: true })) {
      if (card.retomarEm && new Date(card.retomarEm).getTime() > ms) continue;
      if (naHora && voltaram.has(card.numero)) continue;
      if (vagas && vagas.livres() < 1) return;
      const etapa = card.etapa && card.etapa !== "aprovacao" ? card.etapa : "dev";
      const comDono = COM_O_DONO.includes(etapa), freios = freiosDe(card.agente);
      if (cheio && !comDono) { await segurar(card); continue; }
      const conta = card.conta ?? "pessoal";
      let registro = null;
      // DeepSeek runs on the OpenCode key: the subscription limit does not hold it.
      if (!noDeepseek(card)) try { registro = limites?.ler(raiz)?.[conta] ?? null; } catch { /* without record: no known limit */ }
      const renova = limiteDaConta(registro, ms);
      if (renova !== null) {
        const voltaEm = new Date(renova);
        const c = await mudar(banco, card.numero, { retomarEm: voltaEm, motivo: `limite da conta ${conta}` }, { despacho: card.despacho ?? undefined, de: ["na-fila"] });
        if (c) await anotar(card.numero, "limite", { voltaEm: voltaEm.toISOString(), conta });
        continue;
      }
      if (await esperaOLogin(card, ms)) {
        await esperar(card, `login da conta ${conta} expirado`);
        continue;
      }
      const emFundo = () => [...vivas.values()].filter((v) => !v.comDono && v.numero !== card.numero).map((v) => v.numero);
      const andando = comDono ? [] : emFundo();
      if (!comDono) {
        const outro = await quemEstaNoCaminho(card, [...andando, ...parados], arquivos);
        if (outro) { await esperar(card, motivoDaEspera(outro)); parados.push(card.numero); continue; }
        if (andando.length) {
          if (medida === undefined) { medida = await Promise.resolve(recursos({ cpu: true })).catch(() => null); if (medida?.total > 0 && medida.nucleos > 0) maquina = medida; }
          // One `claude` slot stays for the chat, and the one a review with both sides took is not the owner's. Whoever just started does not yet use
          // the memory it will use.
          const acabouDePartir = partida && partida.numero !== card.numero && ms - partida.em < ENTRE_PARTIDAS;
          if (andando.length + fechandoFora(card.numero) >= limitesDaMaquina(medida, { teto: freios.processos }).tarefas
            || (vagas && vagasDeSobra(card.numero) < 2 + emSegundoPlano(card.numero).filter(ehDupla).length)) cheio = ESPERA.lugar;
          else if (acabouDePartir) { cheio = ESPERA.partida; despertarEm(ENTRE_PARTIDAS - (ms - partida.em)); }
          else if (!cabeOutroCard(medida)) cheio = ESPERA.folga;
          if (cheio) { await segurar(card); continue; }
        }
      }
      // From here to the reservation there is no await: checking the slots and occupying are one thing.
      const vivos = [...vivas.values()].filter((v) => v.numero !== card.numero);
      // Another card started while this one was being checked (the tick pass and the wake-up one together): stays for the next pass.
      if (!comDono && emFundo().some((n) => !andando.includes(n))) { cheio = ESPERA.partida; await segurar(card); continue; }
      const soUm = freios.processos < 2 && vivos.length > 0;
      if (soUm || (!comDono && emFundo().length + fechandoFora(card.numero) >= (freios.processos ?? Infinity))) { if (!comDono) { cheio = ESPERA.lugar; await segurar(card); } continue; }
      if (vivas.has(card.numero) || fechando(card.numero) || respondendoAgora.has(card.numero)) continue;
      // A stage with the owner only gets in with their slot free: the tick never takes the owner off another card.
      if (comDono && vivos.some((v) => v.comDono)) continue;
      const reserva = { numero: card.numero, etapa, comDono, parar: new AbortController(), controle: null, despacho: null, encerrada: null, reserva: true };
      vivas.set(card.numero, reserva);
      const dono = randomUUID();
      let tomado = null;
      try {
        tomado = await mudar(banco, card.numero, { estado: comDono ? "grill" : "fazendo", despacho: dono, motivo: null, retomarEm: null }, { despacho: card.despacho ?? undefined, de: ["na-fila"] });
      } finally { if (!tomado || reserva.encerrada) soltar(reserva); }
      if (!tomado || reserva.encerrada) continue;
      reserva.despacho = dono;
      if (!comDono) partida = { numero: card.numero, em: ms };
      acompanhar(partir(tomado, etapa, reserva, dono));
    }
  }

  // After the merge: a criterion QA left pending holds the card in `conferir` until the owner ticks Checked.
  async function feitoOuConferir(numero, motivo) {
    const qa = (await eventos(banco, numero)).findLast((e) => e.tipo === "qa");
    const pendentes = (qa?.dados?.criterios ?? []).filter((c) => c?.pendente).map((c) => `C${c.numero}`);
    return pendentes.length ? { estado: "conferir", motivo: `Falta conferir no ar: ${pendentes.join(", ")}.` } : { estado: "feito", motivo };
  }

  // The card code is on main. The "Open the app" recipe (app-recipe.mjs) is saved for the repo before the card folder is cleaned.
  async function entrou(card, dados) {
    try { guardarReceita({ raiz, card, codigo: ciclo.estadoDe?.(card.conversa)?.worktree ?? null }); }
    catch (e) { console.error(`esteira: não guardei como abrir o app do card ${card.numero}: ${e?.message ?? e}`); }
    return anotar(card.numero, "entrou", { commit: dados.commit, repo: card.repo, por: dados.por });
  }

  // A PR closed without merge cancels the card, except when Send to main closed it: during the push (`mandando`) the card is its own, and
  // after a crash the code on main says it went. Unable to check, the card stays as it is.
  async function fecharPelaPR(card, estado, t) {
    let enviado = null;
    if (estado === "fechada") {
      try { enviado = (await ciclo.entrouNaPadrao?.({ conversa: card.conversa })) ?? null; }
      catch (e) { console.error(`esteira: não conferi se o card ${card.numero} entrou na main: ${e?.message ?? e}`); return null; }
    }
    if (mandando.has(card.numero)) return null;
    const fim = enviado ? await feitoOuConferir(card.numero, `enviado na ${enviado.main ?? "main"}`) : estado === "mergeada" ? await feitoOuConferir(card.numero, "merge no GitHub") : { estado: "cancelado", motivo: "PR fechada no GitHub" };
    const c = await mudar(banco, card.numero, { ...fim, fim: t }, { despacho: card.despacho ?? undefined, de: ["pr-pronta"] });
    if (c) {
      vigiados.delete(card.numero);
      await anotar(card.numero, fim.estado, { motivo: fim.motivo, pr: card.pr });
      // gh down: the commit stays null and the card does not wait for deploy.
      if (enviado) await entrou(card, { commit: enviado.commit ?? null, por: "main" });
      if (estado === "mergeada") {
        const merge = await (async () => ciclo.mergeDaPR(card.pr))().catch(() => null);
        await entrou(card, { commit: merge?.commit ?? null, por: "pr" });
        if (!merge?.commit) await anotar(card.numero, "andamento", { chave: "entrou:sem-commit", texto: "Entrou na main." });
      }
    }
    return c;
  }

  // PR merged or closed on GitHub: the card leaves pr-pronta on its own (otherwise the 7-day cleanup never picks it up).
  // At most one question to gh every 5 min per card; null (gh failed) changes nothing.
  async function vigiarFechadas(quando = agora()) {
    const t = new Date(quando instanceof Date ? quando.getTime() : quando);
    const ms = t.getTime();
    const prontas = await listarCards(banco, { estados: ["pr-pronta"] });
    for (const n of vigiados.keys()) if (!prontas.some((c) => c.numero === n)) vigiados.delete(n);
    for (const card of prontas) {
      if (!card.pr || mandando.has(card.numero)) continue;
      const ultima = vigiados.get(card.numero);
      if (ultima !== undefined && ms - ultima < VIGIA_MS) continue;
      vigiados.set(card.numero, ms);
      try {
        const estado = await ciclo.estadoDaPR(card.pr);
        if (estado !== "mergeada" && estado !== "fechada") continue;
        await fecharPelaPR(card, estado, t);
      } catch (e) { console.error(`esteira: vigia da PR do card ${card.numero} falhou: ${e?.message ?? e}`); }
    }
  }

  // Only one still in pr-pronta, with the same dispatch, goes back to Dev through the watcher or Handle.
  const naPR = (card) => ({ despacho: card.despacho ?? undefined, de: ["pr-pronta"] });
  const dadosDoComentario = (c) => ({ id: c.id, autor: c.autor, texto: c.texto, url: c.url, local: c.local ?? null });
  const textoDoComentario = (c) => {
    const s = String(c.texto ?? "").trim();
    return s.length > LIMITE_COMENTARIO ? `${s.slice(0, LIMITE_COMENTARIO)}…` : s;
  };

  // Private repo of a donosMain owner (config/cliente.json), from what the server gh says now.
  async function soDoDono(repo) {
    if (typeof repo !== "string" || !repo) return false;
    const a = await alcanceDoRepo(repo, agora());
    if (a?.ok !== true || a.privado !== true || typeof a.dono !== "string") return false;
    return (lerCliente(raiz).esteira?.donosMain ?? []).some((d) => String(d).toLowerCase() === a.dono.toLowerCase());
  }

  async function alcanceDoRepo(repo, ms) {
    const guardado = alcances.get(repo);
    if (guardado && ms < guardado.ate) return guardado.alcance;
    let alcance;
    try { alcance = await ciclo.alcancaRepo(repo); } catch (e) { alcance = { erro: String(e?.message ?? e) }; }
    alcances.set(repo, { alcance, ate: ms + ALCANCE_MS });
    return alcance;
  }

  // Open PR of a pr-pronta card (delivery 4 spec): new comments and the CI of the head commit, at most one read
  // every 5 min per card. Only reads GitHub; the only write is the rerun of the jobs that failed. A third party comment stays on the
  // card waiting for the owner's Handle or Ignore: its text does not enter any request before that.
  async function vigiarPRs(quando = agora()) {
    if (!github) return;
    const ms = new Date(quando instanceof Date ? quando.getTime() : quando).getTime();
    const prontas = await listarCards(banco, { estados: ["pr-pronta"] });
    for (const n of lidasPR.keys()) if (!prontas.some((c) => c.numero === n)) lidasPR.delete(n);
    for (const card of prontas) {
      // Without a repo there is nobody to ask: the gh reach never sees a null slug.
      if (!card.pr || card.repo == null || mandando.has(card.numero)) continue;
      const ultima = lidasPR.get(card.numero);
      if (ultima !== undefined && ms - ultima < VIGIA_MS) continue;
      lidasPR.set(card.numero, ms);
      try { await vigiarPR(card, ms); }
      catch (e) { console.error(`esteira: vigia do CI e dos comentários do card ${card.numero} falhou: ${e?.message ?? e}`); }
    }
  }

  // The watcher notice that would repeat on every read: only goes in if the card's last notice is not it.
  async function avisarUmaVez(numero, texto) {
    const ultimo = (await eventos(banco, numero)).findLast((e) => e.tipo === "aviso")?.dados?.texto;
    if (ultimo !== texto) await anotar(numero, "aviso", { texto });
  }
  // The notice that counts once in the card's life (repo without tests): does not go in if the card already has a notice with the same text.
  // `extra.interno`: the notice of what the pipeline solved on its own (voice.mjs, avisoInterno).
  async function avisarSoNoCard(numero, texto, extra = {}) {
    if (!(await eventos(banco, numero)).some((e) => e.tipo === "aviso" && e.dados?.texto === texto)) await anotar(numero, "aviso", { texto, ...extra });
  }

  // The PR tests at commit `sha`, read from GitHub now: { runs, testes }.
  async function lerTestes(lidos, { slug, branch, sha }, ms) {
    const runs = await github.runsDoCommit({ slug, branch, sha });
    const semActions = Array.isArray(runs) && runs.every((r) => r.fora !== undefined);
    const configurado = semActions ? (await (runs.length ? github.temWorkflows : github.temTestes)?.({ slug })) ?? null : null;
    const enviado = lidos.find((e) => e.tipo === "pr" && e.dados?.commit === sha) ?? lidos.findLast((e) => e.tipo === "pr");
    return { runs, testes: estadoDosTestes({ runs, configurado, enviadoEm: enviado?.quando ?? null, agora: ms }) };
  }
  // What was read of the PR stays for the screen (situacaoDaPR). Only what changed becomes an event: the watcher reads every 5 min.
  async function guardarLeitura(numero, lidos, { commit, conflito, testes = null, mudou = false }) {
    const dados = { commit, conflito, testes, ...(mudou && { mudou }) };
    if (!isDeepStrictEqual(lidos.findLast((e) => e.tipo === "leitura-pr")?.dados, dados)) await anotar(numero, "leitura-pr", dados);
  }

  // GitHub would not say anything about the PR: without a reading of this commit, the screen would wait for one forever.
  async function semLeitura(card) {
    const lidos = await eventos(banco, card.numero), s = situacaoDaPR(card, lidos);
    if (s.prCommit && !s.lida) await guardarLeitura(card.numero, lidos, { commit: s.prCommit, conflito: "nao-sei", testes: estadoDosTestes({ runs: null }) });
  }

  async function vigiarPR(card, ms) {
    const numero = card.numero;
    if (!ehOBrain(card.repo)) {
      const alcance = await alcanceDoRepo(card.repo, ms);
      if (!alcance?.ok) {
        await avisarUmaVez(numero, `O gh da VPS não alcança ${card.repo}: o vigia não lê esta PR.`);
        return semLeitura(card);
      }
    }
    // The slug of every gh call comes from the PR URL, not from card.repo.
    const alvo = numeroDaPR(card.pr);
    if (!alvo) return;
    const pr = await github.lerPR(alvo);
    if (!pr) return semLeitura(card);
    // Closed or merged: vigiarFechadas takes the card out of pr-pronta.
    if (pr.estado !== "OPEN") return;
    // Without the list or without knowing who the owner is, nothing is marked as seen: the next read tries again. A list cut at the
    // gh cap ({ erro }) becomes a notice on the card. Conflict and tests are read all the same.
    const lista = await github.comentarios(alvo);
    if (lista?.erro) await avisarUmaVez(numero, COMENTARIOS_DEMAIS);
    const eu = Array.isArray(lista) ? await github.quemSouEu() : null;
    const lidos = await eventos(banco, numero);
    if (mandando.has(numero)) return; // the owner sent it to main during the read
    if (eu) {
      const vistos = new Set(lidos.filter((e) => COMENTARIOS_VISTOS.includes(e.tipo)).map((e) => e.dados?.id));
      const { doDono, deTerceiros } = separarComentarios(lista, { vistos, eu });
      for (const c of deTerceiros) {
        const dados = dadosDoComentario(c);
        await evento(banco, numero, "comentario-terceiro", dados);
        try { registrarPasso(card.conversa, { tipo: "comentario", ...dados }); } catch { /* without a step, the comment stays in the event */ }
      }
      if (doDono.length) {
        // All the owner comments of this read in a single loop; CI is left for the next read. They are only seen after the
        // loop is saved: if another write took the card out of pr-pronta during the read, nothing is marked and the next read with
        // the PR ready returns them.
        const itens = doDono.map((c) => `${c.local ? `${c.local} ` : ""}${textoDoComentario(c)} (${c.url})`);
        const c = await devolver(card, "comentario", itens, "comentário seu na PR", naPR(card), assinaturaDaEtapa("comentario", doDono.map((x) => x.id)));
        if (c) for (const x of doDono) await evento(banco, numero, "comentario-dono", dadosDoComentario(x));
        return;
      }
    }
    // Moved outside the dashboard ("Update branch", a pushed suggestion): a reading of the new commit would never match the card's.
    const nosso = commitDaPR(lidos), mudou = Boolean(nosso) && pr.sha !== nosso;
    const guardar = (leitura) => guardarLeitura(numero, lidos, mudou ? { commit: nosso, conflito: "nao-sei", mudou } : { commit: pr.sha, ...leitura });
    // The conflict comes before the tests: with one, GitHub does not start them, and the wait would look like a repo without tests.
    const j = await conferirConflito(card, pr.sha);
    if (j.estado === "conflito") {
      await guardar({ conflito: j.estado });
      // Merged or closed during the read: main has the card's own change.
      if ((await ciclo.estadoDaPR(card.pr)) === "aberta" && !mandando.has(numero)) await devolverConflito(card, j, naPR(card));
      return;
    }
    const { runs, testes } = await lerTestes(lidos, { slug: alvo.slug, branch: pr.branch, sha: pr.sha }, ms);
    await guardar({ conflito: j.estado, testes });
    if (!Array.isArray(runs) || mandando.has(numero)) return;
    const rerun = new Map(lidos.filter((e) => e.tipo === "ci-rerun" && e.dados?.sha === pr.sha).map((e) => [e.dados.id, e.dados.resultado]));
    const ci = avaliarCI({ runs, rerun, podeRodarDeNovo: rodarCiDeNovo });
    if (ci.acao === "rodar-de-novo") {
      for (const id of ci.ids) {
        const r = await github.rodarDeNovo({ slug: alvo.slug, id });
        await anotar(numero, "ci-rerun", { sha: pr.sha, id, resultado: r?.ok ? "ok" : "falhou" });
      }
      return;
    }
    if (ci.acao !== "voltar") return;
    const logs = [];
    for (const id of ci.ids) {
      const r = runs.find((x) => x.id === id);
      logs.push(r.fora === undefined ? await github.logDaFalha({ slug: alvo.slug, id }) : `O teste "${r.nome}" falhou num serviço fora do GitHub Actions, e o log dele fica lá: ${r.fora}`);
    }
    // Reading the log takes time: the PR merged or closed in between does not return the card.
    if ((await ciclo.estadoDaPR(card.pr)) !== "aberta" || mandando.has(numero)) return;
    if (!rodarCiDeNovo && !lidos.some((e) => e.tipo === "aviso" && e.dados?.texto === SEM_RERUN)) await anotar(numero, "aviso", { texto: SEM_RERUN });
    await anotar(numero, "ci-falhou", { sha: pr.sha, ids: ci.ids });
    await devolver(card, "ci", logs, "o CI quebrou de novo depois de uma nova tentativa", naPR(card), assinaturaDaEtapa("ci", logs));
  }

  // Only with the owner's slot free (never preempts), and only if the card is still in grill, with the same owner and no open question
  // (with a question, the answer is what reopens). The card whose answer waited for the slot reopens with it, and also gets in when the
  // card with the owner is stopped on a question: the same rule as for an immediate answer (conferirVaga).
  async function reabrirPresos() {
    const donoOcupado = () => [...vivas.values()].some((v) => v.comDono);
    // In arrival order; with a place chosen by the owner, it applies.
    const lidos = new Map(await Promise.all([...presos].map(async (n) => [n, await lerCard(banco, n)])));
    const naOrdem = [...presos];
    if ([...lidos.values()].some((c) => c?.ordem != null)) naOrdem.sort((a, b) => lugarNaFila(lidos.get(a) ?? { numero: a }) - lugarNaFila(lidos.get(b) ?? { numero: b }));
    // Whoever waited for the slot and found it taken holds those behind until the end of this pass: it may free up while the next one is read, and that one
    // would get ahead. A slot freed midway already asked for another pass (reabrirAgora), which starts with whoever's turn it is.
    let naVez = false;
    for (const numero of naOrdem) {
      if (vivas.has(numero) || fechando(numero)) continue;
      const card = await lerCard(banco, numero);
      if (!card || card.estado !== "grill" || !card.despacho || !COM_O_DONO.includes(card.etapa)
        || (await situacao(numero, card.despacho)).pergunta) { presos.delete(numero); continue; }
      const espera = await respostasQueEsperam(numero);
      // No await from here to the iniciar slot: the check holds.
      if (!espera && (naVez || donoOcupado())) { naVez = true; continue; }
      if (vivas.has(numero) || fechando(numero)) continue;
      const { texto = null } = espera ?? {};
      try { await iniciar(card, card.etapa, texto ? { retomar: true, texto, dono: card.despacho } : { retomar: card.retomar, dono: card.despacho }); presos.delete(numero); }
      catch (e) {
        if (e?.status === 409) continue;
        presos.delete(numero);
        console.error(`esteira: não reabri o card ${numero}: ${e?.message ?? e}`);
      }
    }
  }

  // The dispatcher: one tick at a time. Never rejects (runs on a clock); the error goes to the log.
  function tique(quando = agora()) {
    if (tiqueVivo) return tiqueVivo;
    const t = new Date(quando instanceof Date ? quando.getTime() : quando);
    tiqueVivo = acompanhar((async () => {
      try {
        await vigiarFechadas(t);
        await reabrirAgora();
        await noAr?.olhar();
        await recuperarPerdidos();
        await despachar(t);
        // Last: the card the watcher returns to the queue waits for the next tick.
        await vigiarPRs(t);
      } catch (e) { console.error(`esteira: tique falhou: ${e?.message ?? e}`); }
      finally { tiqueVivo = null; }
    })());
    return tiqueVivo;
  }

  // Dashboard startup: the cards that had a stage running get a new dispatch (the old run, if it comes back, does not write).
  // Background goes back to the queue for the tick to resume; with the owner, waits for the answer or reopens right away, if there is a slot.
  async function recuperar() {
    const feito = { fila: [], esperando: [], reabertos: [], parados: [] };
    for (const card of await listarCards(banco, { estados: ["fazendo", "grill"], fila: true })) {
      if (!card.despacho || vivas.has(card.numero) || fechando(card.numero)) continue;
      await recuperarCard(card, feito);
    }
    return feito;
  }

  // `reserva`: the entry holding the card in `vivas` while it returns (recuperarPerdidos). With another card already with the owner, its Grill
  // waits for the slot in `presos`, without taking anyone out of it.
  async function recuperarCard(card, feito, reserva = null) {
    // The QA Chromium profile the interrupted stage did not delete (S21).
    try { apagarPerfilQueSobrou(raiz, card.numero); } catch (e) { console.error(`esteira: perfil do navegador do card ${card.numero} não saiu: ${e?.message ?? e}`); }
    const sobrou = await matarOrfaoDoCard(card);
    if (sobrou) {
      await travar(card.numero, `O processo ${sobrou} deste card sobreviveu ao reinício do painel e não encerrou. Feche-o no computador e retome o card.`, card.despacho);
      feito.parados.push(card.numero);
      return;
    }
    // The line lives in memory: a wait the diary still shows open died with the dashboard.
    if (esperaAberta(await eventos(banco, card.numero))) await anotar(card.numero, SAIU, { chegou: false });
    const { comecou, pergunta } = await situacao(card.numero, card.despacho);
    // The saved session is only the stage's if it started with this dispatch; otherwise the `retomar` the card already had applies.
    const retomar = comecou || card.retomar === true;
    const novo = randomUUID();
    const comDono = card.estado === "grill" && COM_O_DONO.includes(card.etapa);
    if (!comDono) {
      // Server restart in the middle of Dev: what was left in the worktree becomes WIP before the run is resumed. In the middle of the check, no: its
      // work is already committed, and what is left is what the tests left.
      if (card.etapa !== "dev" || !devFechado(await eventos(banco, card.numero))) await guardarWip(card, card.despacho);
      const c = await mudar(banco, card.numero, { estado: "na-fila", despacho: novo, retomar }, { despacho: card.despacho });
      if (c) { await anotar(card.numero, "recuperado", { etapa: card.etapa, retomar }); feito.fila.push(card.numero); }
      return;
    }
    const dono = await mudar(banco, card.numero, { despacho: novo, retomar }, { despacho: card.despacho });
    if (!dono) return;
    await anotar(card.numero, "recuperado", { etapa: card.etapa, retomar, pergunta });
    if (pergunta) { feito.esperando.push(card.numero); return; }
    if (reserva && [...vivas.values()].some((v) => v.comDono && v !== reserva)) { feito.parados.push(card.numero); presos.add(card.numero); return; }
    // The answer waiting for the slot when the dashboard crashed goes in the text that reopens the stage.
    const texto = (await respostasQueEsperam(card.numero))?.texto ?? null;
    try {
      if (await iniciar(dono, card.etapa, { ...(texto ? { retomar: true, texto } : { retomar }), dono: novo, substituir: reserva })) feito.reabertos.push(card.numero);
      else feito.parados.push(card.numero);
    } catch (e) {
      feito.parados.push(card.numero);
      if (e?.status === 409) presos.add(card.numero);
      else console.error(`esteira: não reabri o card ${card.numero}: ${e?.message ?? e}`);
    }
  }

  // Nothing in this process touches the card: no run, closing process, server phase, going to main, reply, or waiting for a slot or for the heavy turn.
  const semDono = (numero) => !vivas.has(numero) && !fechando(numero) && !fases.has(numero) && !mandando.has(numero) && !presos.has(numero)
    && !respondendoAgora.has(numero) && !respostasVivas.get(numero)?.size && !vez?.situacao(numero);
  // The card left in `fazendo` or `grill` without an owner (the database went down at the end of the stage, the startup recovery failed): without this only a
  // dashboard restart got it out of there. Returns by the recovery path. An open question waits for the answer, which reopens the stage.
  const perdidos = new Map(); // number -> { despacho, desde }: the first time the tick saw it like this
  async function recuperarPerdidos() {
    const cards = await listarCards(banco, { estados: ["fazendo", "grill"] });
    for (const n of perdidos.keys()) if (!cards.some((c) => c.numero === n)) perdidos.delete(n);
    for (const card of cards) {
      const numero = card.numero;
      if (card.repo == null || !card.despacho || !semDono(numero)) { perdidos.delete(numero); continue; }
      const visto = perdidos.get(numero);
      if (visto?.despacho !== card.despacho) { perdidos.set(numero, { despacho: card.despacho, desde: agora() }); continue; }
      if (agora() - visto.desde < PRAZO_DO_PERDIDO) continue;
      const comDono = card.estado === "grill" && COM_O_DONO.includes(card.etapa);
      if (comDono && (await situacao(numero, card.despacho)).pergunta) { perdidos.delete(numero); continue; }
      perdidos.delete(numero);
      // No await from here to the reservation: the check holds, and whoever arrives later finds the card busy.
      if (!semDono(numero)) continue;
      const reserva = { numero, etapa: card.etapa, comDono, parar: new AbortController(), controle: null, despacho: null, encerrada: null, reserva: true };
      vivas.set(numero, reserva);
      try {
        console.error(`esteira: o card ${numero} estava em ${card.estado} sem ninguém; voltou`);
        await recuperarCard(card, { fila: [], esperando: [], reabertos: [], parados: [] }, reserva);
      } catch (e) { console.error(`esteira: não recuperei o card ${numero}: ${e?.message ?? e}`); }
      finally { soltar(reserva); }
    }
  }

  // A card with the PR ready, or already done, goes back to Dev with what the owner wants. Done, what they change becomes a new PR. The brakes reset: they asked. If the card's last session is
  // Dev's (it just answered), the conversation continues in it.
  // `ids`: the owner messages these items are.
  async function pedirAoDev(card, origem, itens, ids = []) {
    const c = await mudar(banco, card.numero, { ...ZERADOS, estado: "na-fila", etapa: "dev", motivo: null, retomarEm: null, fim: null, retomar: card.etapa === "dev" && Boolean(card.sessao) }, { despacho: card.despacho ?? undefined, de: [card.estado] });
    if (c) await anotar(card.numero, "volta", { origem, itens, de: card.estado, ...(ids.length && { ids }), ...(card.motivo && { motivo: card.motivo }) });
    return c;
  }

  // The owner checked live what QA left pending: the card goes to done.
  async function conferido(numero) {
    const card = await exigirEstado(numero, ["conferir"], "Este card não está esperando conferência.");
    const c = await mudar(banco, card.numero, { estado: "feito", motivo: "conferido no ar" }, { despacho: card.despacho ?? undefined, de: ["conferir"] });
    if (!c) throw erro(409, MUDOU);
    await anotar(card.numero, "conferido", {});
    return c;
  }

  // `commit`: that of the PR the owner saw. Whoever calls gets the same rule, read from GitHub now: the screen may be old. A refusal is 409 with the
  // sentence to show; a conflict is not: the card comes back already in the queue.
  async function mandarNaMain({ numero, commit } = {}) {
    const card = await exigirEstado(numero, ["pr-pronta"], "Este card não está com a PR pronta.");
    const cliente = lerCliente(raiz);
    if (!podeMandarNaMain(card.repo, cliente.esteira)) throw erro(403, SEM_MAIN);
    if (mandando.has(card.numero)) throw erro(409, "Este card já está indo para a main.");
    mandando.add(card.numero);
    try {
      const r = await naFase(card.numero, "main", async () => {
        const j = await conferirEnvio(card, commit);
        if (j.estado === "conflito") return { conflito: true, j };
        const enviado = await ciclo.mandarNaPadrao({ conversa: card.conversa, cliente });
        // Main moved between the check and the push.
        return enviado?.conflito ? { conflito: true, j: await conferirConflito(card, commit) } : enviado;
      });
      if (r?.conflito) {
        const c = await devolverConflito(card, r.j, naPR(card));
        if (!c) throw erro(409, MUDOU);
        await painelDiz(card, CONFLITO_NA_MAIN);
        return c;
      }
      if (!r || r.erro) throw erro(409, r?.erro ?? "Não consegui mandar na main.");
      const c = await mudar(banco, card.numero, await feitoOuConferir(card.numero, `enviado na ${r.main ?? "main"}`), { despacho: card.despacho ?? undefined, de: ["pr-pronta"] });
      if (c) {
        await anotar(card.numero, "main", { main: r.main ?? null, commit: r.commit ?? null, ...(r.aviso && { aviso: r.aviso }) });
        await entrou(card, { commit: r.commitInteiro ?? null, por: "main" });
      }
      return c ?? (await lerCard(banco, card.numero));
    } finally { mandando.delete(card.numero); }
  }
  // May this PR go to main now? Throws the refusal; returns the conflict read ("limpo", or "conflito" for the caller to return the card).
  async function conferirEnvio(card, commit) {
    const { numero } = card, lidos = await eventos(banco, numero), alvo = numeroDaPR(card.pr);
    if (typeof commit !== "string" || !commit || commit !== commitDaPR(lidos)) throw erro(409, PR_MUDOU);
    const pr = alvo && (await github?.lerPR(alvo));
    if (pr && pr.estado !== "OPEN") throw erro(409, PR_FECHADA);
    if (pr && pr.sha !== commit) throw erro(409, PR_MUDOU);
    if (semDescartados(relevantesDoCommit({ card, lidos, ligadas: ligadasDe(card.agente), cabeca: commit }), descartadosDe(lidos)).length) throw erro(409, RELEVANTE_ABERTO);
    const j = await conferirConflito(card, commit);
    if (j.estado === "conflito") { await guardarLeitura(numero, lidos, { commit, conflito: j.estado }); return j; }
    const { testes } = pr ? await lerTestes(lidos, { slug: alvo.slug, branch: pr.branch, sha: commit }, agora()) : { testes: estadoDosTestes({ runs: null }) };
    await guardarLeitura(numero, lidos, { commit, conflito: j.estado, testes });
    if (j.estado !== "limpo") throw erro(409, CONFLITO_SEM_LEITURA);
    if (testes.estado === "vermelhos") lidasPR.delete(numero); // the watcher takes it to Dev on the next tick
    if (!testes.pode) throw erro(409, TESTES_NAO_DEIXAM[testes.estado]);
    // The push commits whatever is in the card folder: only what was tested and reviewed may be there.
    if (!(await ciclo.soOCommit({ conversa: card.conversa, commit }))) throw erro(409, FORA_DA_PR);
    // The reads take seconds: the card may have gone back to Dev meanwhile.
    if ((await lerCard(banco, numero))?.estado !== "pr-pronta") throw erro(409, MUDOU);
    return j;
  }

  // The repo the owner named (already through repoValido) against the server gh: it reaches and can push. The brain does not
  // consult. Returns the name gh gives the repo (nameWithOwner): that is what stays on the card.
  async function conferirRepo(slug) {
    if (ehOBrain(slug)) return slug;
    const a = await ciclo.alcancaRepo(slug);
    if (!a?.ok) throw erro(400, a?.dica ?? `O gh da VPS não alcança ${slug}. Sem isso não sai PR.`);
    if (!repoRecebePush(a)) throw erro(400, MSG_REPO_RECUSADO(slug, a));
    return a.slug ?? slug;
  }

  // Notices of the chosen repo: more than one brain project matches it, or its QA is barred (the card is born, but will
  // lock on reaching QA).
  async function avisosDoRepo(card, outros) {
    if (outros.length) await anotar(card.numero, "aviso", { texto: `O repo ${card.repo} casa com mais de um projeto (${[card.projeto, ...outros].join(", ")}); usei ${card.projeto}.` });
    const barrado = ligada(ligadasDe(card.agente), "qa") ? qaBarrado(card.repo, lerCliente(raiz).esteira) : null;
    if (barrado) await anotar(card.numero, "aviso", { texto: barrado });
  }

  // The card repo: that of the body; otherwise, the only one the request names or the only one that exists (single-repo.mjs); otherwise none, and the card is born with the repo question
  // in the log, without a slot and without grill. `conta`, `modelo` and `esforco` stay on the card to the end; DeepSeek uses no account.
  // `origem`: the chat conversation that asked for the task (tasks.mjs). Several requests in one message become several cards: without the slot with the owner,
  // the card is born anyway and its Grill starts when it frees up. `nivel`: the mode the owner asked; Grill does not change it.
  async function criarCard({ pessoa, agente, repo = null, pedido, conta = null, modelo = null, esforco = null, anexos = [], origem = null, nivel = null, exigePlano = null, marca = null }) {
    if (typeof pessoa !== "string" || !pessoa) throw erro(400, "Pessoa inválida.");
    const esteira = typeof agente === "string" ? esteiraDe(agente) : null;
    if (!esteira) throw erro(400, "Este agente não tem esteira.");
    if (typeof pedido !== "string" || !pedido.trim() || pedido.length > LIMITE_PEDIDO) throw erro(400, "Pedido inválido.");
    if (conta !== null && conta !== undefined && (typeof conta !== "string" || !conta.trim())) throw erro(400, "Conta inválida.");
    if (origem !== null && (typeof origem !== "string" || !UUID.test(origem))) throw erro(400, "Conversa inválida.");
    if (nivel !== null && !NIVEIS.includes(nivel)) throw erro(400, "Nível inválido.");
    const escolha = escolhaDoCard({ modelo, esforco }, env);
    const semConta = ehClaudeCodeOpencode(escolha.modelo);
    let slug = null, opcoes = [], sozinho = false;
    if (repo !== null && repo !== undefined && !(typeof repo === "string" && !repo.trim())) {
      slug = repoValido(repo);
      if (!slug) throw erro(400, REPO_INVALIDO);
    } else {
      // a loose owner/name only counts with a known owner: that of the repos already used or one of donosMain.
      const usados = await reposUsados(banco, { agente });
      const conhecidos = [...usados.map((r) => r.split("/")[0]), ...(lerCliente(raiz).esteira?.donosMain ?? [])];
      const candidatos = reposDoPedido(pedido, { conhecidos });
      // New project: the first option is to create the repo, with the name in view. "New project like x/y" does not end up in x/y.
      const criar = await opcaoDoPedido(pedido, ciclo);
      if (candidatos.length === 1 && !(criar.length && pedeRepoNovo(pedido))) slug = candidatos[0];
      else {
        const recentes = await reposRecentes();
        opcoes = [...criar, ...usados, ...candidatos, ...recentes.slice(0, MAX_REPOS_NA_PERGUNTA)];
        // Only one possible repo: starts in it and says which. A gh that does not reach it goes back to the question.
        const unico = criar.length ? null : repoUnico({ pedido, usados, candidatos, recentes, projetos: projetosComRepos(raiz) });
        if (unico) try { slug = await conferirRepo(unico); sozinho = true; } catch { /* the question shows the options */ }
      }
    }
    if (slug && !sozinho) slug = await conferirRepo(slug);
    const { projeto, outros } = slug ? projetoDoRepo(raiz, slug) : { projeto: null, outros: [] };
    // With a repo, the slot is checked before creating and stays reserved until grill occupies it: no loose card or conversation on the 409.
    let chave = slug ? Symbol("reserva") : null;
    if (chave) {
      try { conferirVaga(chave, true, esteira.freios); }
      catch (e) { if (!origem || e?.status !== 409 || !ESPERA_A_VAGA.includes(e.message)) throw e; chave = null; }
    }
    if (chave) {
      vivas.set(chave, { numero: chave, comDono: true, reserva: true });
    }
    let card;
    try {
      const escolhida = semConta ? { conta: null, aviso: null } : contaEfetiva({ registro: lerContas(raiz), escolhida: conta ?? undefined });
      // Without the "No repo dono/nome:" at the start and cut at a whole word; the conversation is born with the same name.
      const titulo = tituloDoPedido(pedido, slug);
      const conversa = randomUUID();
      await conversas.registrar(pessoa, { id: conversa, agente, titulo, mensagens: [{ role: "user", texto: pedido, ...nomesDe(anexos) }] }, { titulo });
      // With a repo, it is born with a dispatch: without it, a Grill that does not open would have nobody to lock or recover it.
      card = await novoCard(banco, { agente, pessoa, repo: slug, projeto, conta: escolhida.conta, ...escolha, titulo, pedido, conversa, ...(slug && { despacho: randomUUID() }), ...(origem && { origem: origem.toLowerCase() }), ...(nivel && { nivel }), ...(exigePlano === true && { exigePlano }), ...(marca && { marca }) });
      guardarAnexos(raiz, card.numero, anexos);
      if (escolhida.aviso) await anotar(card.numero, "aviso", { texto: escolhida.aviso });
      if (sozinho) await dizer(card.numero, "unico-repo", LINHAS.unicoRepo(slug));
      if (slug) await avisosDoRepo(card, outros);
      else await evento(banco, card.numero, "pergunta", { id: `${PREFIXO_DO_REPO}${randomUUID()}`, painel: true, perguntas: [perguntaDoRepo(opcoes)] });
    } catch (e) {
      if (chave) vivas.delete(chave);
      throw e;
    }
    if (!chave) {
      if (slug) { presos.add(card.numero); reabrirAgora(); }
      return card;
    }
    vivas.delete(chave);
    // The card already exists: from here on the error stays on it, not in the response (whoever got the error would ask again).
    try { return (await iniciar(card, "grill", { dono: card.despacho })) ?? (await lerCard(banco, card.numero)); }
    catch (e) {
      if (e?.status === 409 && ESPERA_A_VAGA.includes(e.message)) { presos.add(card.numero); return card; }
      console.error(`esteira: o Grill do card ${card.numero} não abriu: ${e?.message ?? e}`);
      // Not even the lock saved (database down): the card stays in grill, with a dispatch, and the tick reopens it (recuperarPerdidos).
      try { return (await travar(card.numero, `Não consegui abrir a etapa grill: ${e?.message ?? e}`, card.despacho, { etapa: "grill" })) ?? (await lerCard(banco, card.numero)); }
      catch { return card; }
    }
  }

  const reposRecentes = async () => { try { return (await ciclo.reposRecentes?.()) ?? []; } catch { return []; } };
  // "meu-app" → "dono/meu-app": the name, case-insensitive, in the repos already used and those gh reaches. A single one counts.
  async function repoPeloNome(card, escrito) {
    const nome = typeof escrito === "string" ? escrito.trim().toLowerCase() : "";
    if (!NOME_SOLTO.test(nome)) return null;
    const achados = new Map();
    for (const slug of [...(await reposUsados(banco, { agente: card.agente })), ...(await reposRecentes())]) {
      if (slug.split("/")[1]?.toLowerCase() === nome) achados.set(slug.toLowerCase(), slug);
    }
    if (achados.size > 1) throw erro(400, REPO_REPETIDO([...achados.values()]));
    return [...achados.values()][0] ?? null;
  }

  // New repo (new-repo.mjs): { slug } created now, { perguntou } (another question took this one's place) or null. One at a time per card.
  const criandoRepo = new Set();
  async function criarOuPerguntar(card, id, respostas, escrito) {
    const { numero } = card;
    if (criandoRepo.has(numero)) throw erro(409, JA_RESPONDIDA);
    criandoRepo.add(numero);
    try {
      const lidos = await eventos(banco, numero);
      if (lidos.some((e) => e.tipo === "resposta" && e.dados?.id === id)) throw erro(409, JA_RESPONDIDA);
      const r = await tratarRepoNovo({ escrito, aberta: lidos.find((e) => e.tipo === "pergunta" && e.dados?.id === id)?.dados, eventos: lidos, ciclo, ehSim: ehUmSim, anotar: (tipo, dados) => evento(banco, numero, tipo, dados) });
      if (r?.erro) throw erro(400, r.erro);
      if (!r?.pergunta) return r;
      if (!(await evento(banco, numero, "resposta", { id, respostas }))) throw erro(409, JA_RESPONDIDA);
      try { await evento(banco, numero, "pergunta", { id: `${PREFIXO_DO_REPO}${randomUUID()}`, painel: true, novo: true, perguntas: [r.pergunta] }); }
      catch (e) { await desfazerResposta(banco, numero, id).catch(() => {}); throw e; }
      if (avisos?.pergunta) acompanhar(Promise.resolve().then(() => avisos.pergunta(card, [r.pergunta], { emFundo: false })).catch(() => {}));
      return { perguntou: true };
    } finally { criandoRepo.delete(numero); }
  }

  // The answer to the repo question. Nothing is saved before the repo passes gh and the slot with the owner is reserved:
  // an error leaves the question open. After, the answer, the repo and the project go into the card and grill opens.
  async function escolherRepo({ numero, id, respostas }) {
    const card = await lerCard(banco, numero);
    if (!card) throw erro(404, "Card não encontrado.");
    if (!(await eventos(banco, numero)).some((e) => e.tipo === "pergunta" && e.dados?.id === id)) throw erro(400, "Essa pergunta não existe neste card.");
    if (card.estado !== "grill" || card.repo != null) throw erro(409, JA_TEM_REPO);
    const valores = Object.values(respostas);
    const escrito = Object.hasOwn(respostas, PERGUNTA_DO_REPO) ? respostas[PERGUNTA_DO_REPO] : valores.length === 1 ? valores[0] : null;
    const novo = await criarOuPerguntar(card, id, respostas, escrito);
    if (novo?.perguntou) return { entregue: true };
    const pedido = novo?.slug ?? repoDaResposta(escrito) ?? (await repoPeloNome(card, escrito));
    if (!pedido) throw erro(400, REPO_NAO_ACHEI);
    const slug = await conferirRepo(pedido);
    const { projeto, outros } = projetoDoRepo(raiz, slug);
    // The reservation is under the card key (like the tick's): iniciar receives it in `substituir`. Two answers together: the
    // second finds the first one's reservation.
    if (vivas.has(numero)) throw erro(409, JA_RESPONDIDA);
    try { conferirVaga(numero, true, freiosDe(card.agente)); }
    catch (e) {
      if (e?.status !== 409 || !ESPERA_A_VAGA.includes(e.message)) throw e;
      // No slot: the repo is saved and Grill starts when it frees up (reabrirPresos). The answer is never refused.
      if (!(await evento(banco, numero, "resposta", { id, respostas }))) throw erro(409, JA_RESPONDIDA);
      let comRepo;
      try { comRepo = await mudar(banco, numero, { repo: slug, projeto, despacho: randomUUID() }, { de: ["grill"] }); }
      catch (e2) { await desfazerResposta(banco, numero, id).catch(() => {}); throw e2; }
      if (!comRepo) { await desfazerResposta(banco, numero, id); throw erro(409, MUDOU); }
      await avisosDoRepo(comRepo, outros);
      return guardarAteAVaga(numero, id);
    }
    const reserva = { numero, etapa: "grill", comDono: true, parar: new AbortController(), controle: null, despacho: null, encerrada: null, reserva: true };
    vivas.set(numero, reserva);
    try {
      if (!(await evento(banco, numero, "resposta", { id, respostas }))) throw erro(409, JA_RESPONDIDA);
      // The new dispatch owns grill: cancelled midway, iniciar does not revive the card.
      const despacho = randomUUID();
      let comRepo;
      // A mudar that fails (database down) undoes the answer: the question stays open and the card is not stuck in grill without a repo.
      try { comRepo = await mudar(banco, numero, { repo: slug, projeto, despacho }, { de: ["grill"] }); }
      catch (e) { await desfazerResposta(banco, numero, id).catch(() => {}); throw e; }
      if (!comRepo) {
        await desfazerResposta(banco, numero, id);
        throw erro(409, MUDOU);
      }
      await avisosDoRepo(comRepo, outros);
      let aberto = null;
      try { aberto = await iniciar(comRepo, "grill", { substituir: reserva, dono: despacho }); }
      catch (e) { await travar(numero, `Não consegui abrir a etapa grill: ${e?.message ?? e}`, despacho); }
      if (aberto) return { entregue: true, reaberta: true };
      const depois = await lerCard(banco, numero);
      return { entregue: true, reaberta: false, ...(depois?.estado === "travou" && { motivo: depois.motivo }) };
    } finally { soltar(reserva); }
  }

  // The owner's answer, with the question and answer saved as conversation speech (otherwise the question would vanish from the screen on being
  // answered). Attachment: copied to the card and cited in the last answer; on the repo one, the grill request lists it.
  async function responder({ numero, id, respostas, anexos = [] }) {
    numero = numeroDoCard(numero);
    if (typeof id !== "string" || !id || id.length > 200) throw erro(400, "Pergunta inválida.");
    if (!objeto(respostas)) throw erro(400, "Respostas inválidas.");
    const card = await lerCard(banco, numero);
    if (card?.estado === "cancelado") throw erro(409, CARD_CANCELADO);
    const copias = card ? guardarAnexos(raiz, numero, anexos) : [];
    const ultima = Object.keys(respostas).at(-1);
    const completas = copias.length && ultima !== undefined && !id.startsWith(PREFIXO_DO_REPO)
      ? { ...respostas, [ultima]: `${respostas[ultima]}\n\nAnexos (abra com Read): ${copias.join(", ")}` } : respostas;
    let r;
    try { r = await entregarResposta({ numero, id, respostas: completas }); }
    catch (e) {
      // The deadline answered before them: same as what they chose, done; different, goes in as a message.
      const dada = e?.message === JA_RESPONDIDA && card ? (await eventos(banco, numero)).find((x) => x.tipo === "resposta" && x.dados?.id === id && x.dados.automatica)?.dados.respostas : null;
      const ditas = Object.entries(respostas).filter(([, v]) => typeof v === "string" && v.trim());
      if (!dada || !ditas.length) throw e;
      if (!anexos.length && ditas.every(([p, v]) => semRecomendada(v) === semRecomendada(dada[p] ?? ""))) return { entregue: true };
      return mensagem({ numero, texto: ditas.map(([p, v]) => `Sobre "${p}": ${semRecomendada(v)}`).join("\n"), anexos });
    }
    const entradas = Object.entries(respostas).filter(([, v]) => typeof v === "string" && v.trim());
    for (const [i, [pergunta, resposta]] of entradas.entries()) {
      await naConversa(card, "assistant", perguntaEm(idiomaDe(card), pergunta));
      await naConversa(card, "user", perguntaEm(idiomaDe(card), semRecomendada(resposta)), i === entradas.length - 1 ? anexos : []);
    }
    if (r?.guardada && card) await dizer(numero, `li-${id}`, await linhaDaEspera(numero));
    return r;
  }

  // Two answers to the same question: the first saves the event; the second hits the unique index and gets 409.
  // `automatica`: the pipeline's, at the question deadline.
  async function entregarResposta({ numero, id, respostas, automatica = false }) {
    if (typeof id !== "string" || !id || id.length > 200) throw erro(400, "Pergunta inválida.");
    if (!objeto(respostas)) throw erro(400, "Respostas inválidas.");
    if (id.startsWith(PREFIXO_DO_REPO)) return escolherRepo({ numero, id, respostas });
    if (id.startsWith(PREFIXO_DESFAZER)) return decidirDesfazer({ numero, id, respostas });
    let gravou;
    try { gravou = await evento(banco, numero, "resposta", { id, respostas, ...(automatica && { automatica }) }); }
    catch (e) { if (e?.code === "23503") throw erro(404, "Card não encontrado."); throw e; }
    if (!gravou) throw erro(409, JA_RESPONDIDA);
    const abertas = perguntas.get(numero);
    const viva = abertas?.get(id);
    if (viva) {
      abertas.delete(id);
      if (!abertas.size) perguntas.delete(numero);
      temporizador.limpar(viva.timer);
      viva.resolver({ answers: respostas });
      return { entregue: true };
    }
    // A question the card never asked: the answer leaves the registry.
    if (!(await eventos(banco, numero)).some((e) => e.tipo === "pergunta" && e.dados?.id === id)) {
      await desfazerResposta(banco, numero, id);
      throw erro(400, "Essa pergunta não existe neste card.");
    }
    // The process no longer waits for this question (closed after the deadline or yielded to another card): the stage reopens with --resume.
    const texto = `Respostas: ${JSON.stringify(respostas)}`;
    if (vivas.has(numero) && !automatica) return entregar(numero, texto);
    const card = await lerCard(banco, numero);
    // Background stage: the expired question locked the card, or the dashboard restarted. Resume or the tick reopens the stage, and
    // its request carries the answer (recadosDaPergunta).
    if (!card || card.estado !== "grill" || !COM_O_DONO.includes(card.etapa)) {
      await anotar(numero, "resposta-guardada", { id });
      return { entregue: false };
    }
    let reaberto;
    // `dono`: the dispatch read here. If another dispatch (cancel, recover) took the card in between, the stage does not revive.
    try { reaberto = await iniciar(card, card.etapa, { retomar: true, texto, dono: card.despacho ?? undefined }); }
    catch (e) {
      if (vivas.has(numero) && e?.status === 409 && e.message !== OUTRO_CARD) return entregar(numero, texto);
      // No slot (another card with the owner, slots full, the previous process closing): the answer is saved and the stage reopens
      // with it when the slot frees up (reabrirPresos). Answering an open question is never refused.
      if (e?.status === 409 && ESPERA_A_VAGA.includes(e.message)) return guardarAteAVaga(numero, id);
      await desfazerResposta(banco, numero, id);
      throw e;
    }
    if (reaberto) return { entregue: true, reaberta: true };
    // The stage did not reopen (locked on the skill check): says why, without pretending it reopened.
    const depois = await lerCard(banco, numero);
    return { entregue: true, reaberta: false, ...(depois?.estado === "travou" && { motivo: depois.motivo }) };
  }

  // The question answered without a slot: the card gets in when it frees up (reabrirPresos). On Grill's, the answer text goes in the
  // request that reopens the stage; on the repo one, Grill starts from scratch.
  async function guardarAteAVaga(numero, id) {
    await anotar(numero, "resposta-guardada", { id, vaga: true });
    presos.add(numero);
    return { entregue: false, guardada: true };
  }

  // The answers that waited for a slot since the last stage start: null without any; otherwise `{ texto }`, what reopens the
  // stage (null when only the repo one waited).
  async function respostasQueEsperam(numero) {
    const lidos = await eventos(banco, numero);
    const rodada = lidos.slice(lidos.findLastIndex((e) => e.tipo === "etapa") + 1);
    const ids = new Set(rodada.filter((e) => e.tipo === "resposta-guardada" && e.dados?.vaga).map((e) => e.dados.id));
    if (!ids.size) return null;
    const respostas = rodada.filter((e) => e.tipo === "resposta" && ids.has(e.dados?.id) && !String(e.dados.id).startsWith(PREFIXO_DO_REPO))
      .map((e) => `Respostas: ${JSON.stringify(e.dados.respostas)}`);
    return { texto: respostas.length ? respostas.join("\n") : null };
  }

  // The line saying why the answer waits: the card with the owner now, if there is one.
  async function linhaDaEspera(numero) {
    const outro = [...vivas.values()].find((v) => v.comDono && v.numero !== numero && typeof v.numero === "number");
    const titulo = outro ? (await lerCard(banco, outro.numero))?.titulo : null;
    return titulo ? LI.atrasDe(titulo) : LI.jaComeco;
  }

  async function entregar(numero, texto) {
    return (await receber(numero, { id: randomUUID(), texto })) ? { entregue: true } : { entregue: false, guardada: true };
  }

  // The saved message no process received: a ready or done card reopens; in other states it waits, with a line
  // saying what for. The state may change between the read and the write: read again. Answered in between, there is nothing more to do.
  async function encaminhar(numero, m) {
    for (let i = 0; i < 5; i++) {
      const card = await lerCard(banco, numero);
      if (!card || card.estado === "cancelado") throw erro(409, CARD_CANCELADO);
      const emCurso = respondendoAgora.get(numero)?.id; // before reading: one that ends midway still counts as in progress
      const lidos = await eventos(banco, numero);
      if (!pendentes(lidos).some((x) => x.id === m.id)) return { entregue: true };
      if ((card.estado === "pr-pronta" || card.estado === "conferir" || card.estado === "feito") && !mandando.has(numero)) {
        if (!(await reabrirParaResponder(card, lidos, emCurso))) continue;
        const frente = await naFrenteDe(numero);
        if (frente) await dizer(numero, `li-${m.id}`, LI.atrasDe(frente));
        return { entregue: false, reaberta: true };
      }
      if (card.estado === "travou" || card.estado === "spec-para-aprovar") await dizerOQueFalta(card, lidos);
      else if (card.estado === "na-fila") return naFila(card, m);
      else {
        // This card's stage is opening (the dispatcher reservation, or the process not started yet): it reads the message in the
        // request, or as soon as it opens, and answers in seconds. A line now would be a second reply, right before the real one.
        if (vaiLer(numero, m)) return { entregue: false, comecando: true };
        const linha = await oQueEspera(card);
        // The open question (Grill) is answered on its card: there the line already says what to do. Otherwise, without a server phase,
        // the reply comes right away, without the line.
        if (linha !== LI.pergunta && responderEntreEtapas(card, m, linha)) return { entregue: false, respondendo: true };
        await dizer(numero, `li-${m.id}`, linha);
      }
      return { entregue: false };
    }
    return { entregue: false };
  }

  // This card's run will read message `m` by itself: the dispatcher reservation (iniciar reads the pending ones after its event)
  // or the run whose process has not opened yet and already has it (in the request or waiting). With the process already finished, no: what is left is
  // the server closing the stage.
  function vaiLer(numero, m) {
    const e = quemOuve(vivas.get(numero));
    if (!e || e.encerrada || fase(numero) || esperaDaVez(numero)) return false;
    if (e.reserva) return typeof e.numero === "number";
    return !e.rodou && !e.controle && Boolean(e.dadas?.has(m.id) || e.espera?.some((x) => x.id === m.id));
  }

  // Message to the queued card. With nothing ahead and a slot, the stage opens now (the immediate dispatcher) and it answers, in the
  // first turn: no line before. If it does not open within PRAZO_DO_COMECO, a read-only agent answers. With another card
  // ahead, the wait is real: that agent answers right away, saying why it waits, without taking the slot of the one ahead. At the
  // account limit nothing runs: the line with the return time stays, and the stage answers when it opens.
  async function naFila(card, m) {
    const numero = card.numero;
    const linha = await oQueEspera(card);
    if (card.retomarEm && new Date(card.retomarEm).getTime() > agora()) { await dizer(numero, `li-${m.id}`, linha); return { entregue: false }; }
    if (linha === LI.jaComeco && podeNaHora?.() && !(vagas && vagas.livres() < 1)) {
      despertar();
      const t = temporizador.definir(() => { acompanhar(comecouOuResponde(numero, m)); }, PRAZO_DO_COMECO);
      t?.unref?.();
      return { entregue: false, comecando: true };
    }
    // Nothing ahead without the immediate queue (or no slot now): the stage opens on the next tick and answers; the line says so.
    const frente = linha === LI.jaComeco ? null : await naFrenteDe(numero);
    if (frente && responderEntreEtapas(card, m, linha, { frente })) return { entregue: false, respondendo: true };
    await dizer(numero, `li-${m.id}`, linha);
    return { entregue: false };
  }

  // The start deadline expired: if the stage opened or the message already had a reply, nothing; otherwise it takes the path of one waiting.
  async function comecouOuResponde(numero, m) {
    try {
      const card = await lerCard(banco, numero);
      if (!card || card.estado !== "na-fila" || vivas.has(numero)) return;
      if (!pendentes(await eventos(banco, numero)).some((x) => x.id === m.id)) return;
      const linha = await oQueEspera(card);
      if (card.retomarEm && new Date(card.retomarEm).getTime() > agora()) { await dizer(numero, `li-${m.id}`, linha); return; }
      // The stage did not open with nothing ahead: an agent answers (what holds it cannot be known from here).
      if (!responderEntreEtapas(card, m, linha, { frente: await naFrenteDe(numero) })) await dizer(numero, `li-${m.id}`, linha);
    } catch (e) { console.error(`esteira: card ${numero} sem resposta: ${e?.message ?? e}`); }
  }

  async function oQueEspera(card) {
    if (esperaDaVez(card.numero)) return LI.jaRespondo;
    const f = fase(card.numero);
    if (f) return LI.naFase(f.texto);
    if (card.estado === "na-fila") {
      if (card.retomarEm && new Date(card.retomarEm).getTime() > agora()) return LI.noLimite(card.retomarEm, agora());
      const frente = await naFrenteDe(card.numero);
      return frente ? LI.atrasDe(frente) : LI.jaComeco;
    }
    // In Grill the question may be open with no process at all: its answer is what reopens the stage.
    if (card.estado === "grill" && (await situacao(card.numero, card.despacho)).pergunta) return LI.pergunta;
    return LI.jaRespondo;
  }

  async function mensagem({ numero, texto, agora: jaNaHora = false, anexos = [], pessoa = null }) {
    numero = numeroDoCard(numero);
    if (typeof texto !== "string" || !texto.trim() || texto.length > LIMITE_MENSAGEM) throw erro(400, "Texto inválido.");
    let card = await lerCard(banco, numero);
    if (!card) throw erro(404, "Card não encontrado.");
    // Cancelled, or done and already cleaned: there is no more work to resume. Refuse, instead of saving what nobody reads.
    if (card.estado === "cancelado") throw erro(409, CARD_CANCELADO);
    if (card.estado === "feito" && card.limpoEm) throw erro(409, CARD_LIMPO);
    // With the repo question open, nothing else runs: what the owner writes in the conversation field is its answer.
    if (card.estado === "grill" && card.repo == null) {
      const aberta = (await eventos(banco, numero)).findLast((e) => e.tipo === "pergunta" && String(e.dados?.id ?? "").startsWith(PREFIXO_DO_REPO));
      if (aberta) {
        return responder({ numero, id: aberta.dados.id, respostas: { [aberta.dados.perguntas?.[0]?.question ?? PERGUNTA_DO_REPO]: texto.trim() }, anexos });
      }
    }
    // PR closed on GitHub without merge cancels the card: refuse as for a cancelled one. With the card going to main, the message goes in and waits.
    if (!mandando.has(numero)) {
      card = await comAPRDeHoje(card);
      if (!card || card.estado === "cancelado") throw erro(409, CARD_CANCELADO);
    }
    const copias = guardarAnexos(raiz, numero, anexos);
    const completo = copias.length ? `${texto}\n\nAnexos (abra com Read):\n${copias.map((c) => `- ${c}`).join("\n")}` : texto;
    // Stuck or waiting for approval also has nobody reading: the message goes through Resume and the change request. With a screen,
    // it goes to Design, which touches the spec only if it changes what will be done; Product again only through the Change plan button.
    // The message does not resume: an agent that sees the card replies, and only resumes if it asks to go on.
    // Exception: a card the owner THEMSELVES stopped (Stop) has the stage half done and the session saved. Their message is the next speech
    // of the same conversation: reopens the stage in the same session and the agent reads and answers it. If it cannot reopen (open finding), falls to the reply.
    if (card.estado === "travou" && card.motivo === PARADO_PELO_DONO) {
      try { await retomar({ numero, texto: completo, fala: texto, anexos }); return { entregue: false, reaberta: true }; }
      catch (e) { if (!e?.status) throw e; }
    }
    if (card.estado === "travou") {
      const m = { id: randomUUID(), texto: completo };
      await naConversa(card, "user", texto, anexos);
      await evento(banco, numero, "mensagem", { id: m.id, texto: m.texto, entregue: false });
      responderAParte(card, await eventos(banco, numero));
      return { entregue: false, respondendo: true };
    }
    if (card.estado === "spec-para-aprovar") {
      // A yes counts as Approve. Before, it went to Design as a change request: the same screen was redone and shown again.
      if (!anexos.length && ehUmSim(texto)) {
        // Chat card: a yes written here only counts for the plan the popup last showed to whoever wrote it.
        const versao = nasceuNoChat(card) ? versaoVista({ raiz, card, lidos: await eventos(banco, numero), pessoa }) : undefined;
        if (versao === null) throw erro(409, ABRA_O_PLANO(numero));
        await aprovar(numero, { versao });
        await naConversa(card, "user", texto);
        return { entregue: false, reaberta: true, aprovado: true };
      }
      const etapa = existsSync(join(pastaDeTrabalho(raiz, numero), "design.html")) ? "design" : "produto";
      await pedirMudanca(numero, completo, { etapa, fala: texto, anexos });
      return { entregue: false, reaberta: true };
    }
    const m = { id: randomUUID(), texto: completo };
    // The open question holds the agent: it only reads the message after its answer.
    const viva = vivas.get(numero), presa = jaNaHora !== true && viva && !viva.reserva && temPergunta(viva);
    // The owner's speech goes in before delivery: the reply never shows above the question. `meio`: the id the stage's `lida` step
    // carries, for the screen to put the message where it read it (below what it did until then), live and after reload.
    await naConversa(card, "user", texto, anexos, { meio: m.id });
    if (!(await receber(numero, m, jaNaHora === true))) {
      // Esc with the text typed and no process to read it (server phase, stage opening): stops what is running and reopens with it.
      if (jaNaHora === true && noServidorOuAbrindo(numero)) {
        const r = await pararEOuvir(numero);
        if (r.entregue) return { ...r, id: m.id };
      }
      return encaminhar(numero, m);
    }
    if (presa) await dizer(numero, `li-${m.id}`, LI.pergunta);
    return { entregue: true, id: m.id };
  }

  // The message that already entered the stage is read at the agent's next step. Jumping ahead interrupts the turn so it reads now; the
  // note goes along because the interrupted turn needs a new one to go on. Without a live stage, there is nothing to interrupt.
  // Without a process reading now (the server runs tests, opens the PR; the stage opens; an agent only answers), Esc is Stop: cuts
  // what runs and the waiting message reopens the stage in the same session, like the message after Stop (pararEOuvir).
  async function passarNaFrente(numero) {
    numero = numeroDoCard(numero);
    if (!(await lerCard(banco, numero))) throw erro(404, "Card não encontrado.");
    const entrada = quemOuve(vivas.get(numero));
    if (!entrada?.controle || entrada.encerrada) return pararEOuvir(numero);
    // No await between interrupt and send.
    entrada.controle.interromper();
    const entregue = entrada.controle.enviar(PAROU_PARA_OUVIR) === true;
    if (entregue) { entrada.ouvindo = true; entrada.interrompida = true; }
    return { entregue };
  }

  // Esc with the owner's message waiting, without a process to read it: Stop and reopen with it (`iniciar` puts it in the request, which
  // answers it first). Only with the card working (ESTADOS_QUE_PARAM): stopped or ready, the reply turn already running answers,
  // and cutting it would leave the message with nothing. `{ entregue: true }`: the screen shows the full speech, with "thinking" below.
  async function pararEOuvir(numero) {
    const card = await lerCard(banco, numero);
    if (!card || !ESTADOS_QUE_PARAM.includes(card.estado) || !pendentes(await eventos(banco, numero)).length) return { entregue: false };
    // In the queue, the stage has not started: it will read the message in the request, with nothing to cut.
    if (card.estado === "na-fila" && !podeParar(numero)) return { entregue: false };
    try { await parar(numero); } catch (e) { if (e?.status === 409) return { entregue: false }; throw e; }
    // Right after Stop the cut process is still closing; resume waits for it.
    try { await retomar({ numero, mostrar: false }); } catch (e) { if (!e?.status) throw e; return { entregue: false, parado: true }; }
    return { entregue: true, reaberta: true };
  }

  async function exigirEstado(numero, estados, frase) {
    const card = await lerCard(banco, numeroDoCard(numero));
    if (!card) throw erro(404, "Card não encontrado.");
    if (!estados.includes(card.estado)) throw erro(409, frase);
    return card;
  }

  // Approve and request a change write only over the card they read (the read dispatch changes owner): two clicks, or approve and
  // request a change together, and only one counts; the other gets 409.
  // `versao`: that of the plan the person read. On a chat card, what they approved is saved with the yes: the project instructions text.
  async function aprovar(numero, { versao } = {}) {
    const card = await exigirEstado(numero, ["spec-para-aprovar"], "Este card não está esperando aprovação.");
    const plano = nasceuNoChat(card) ? planoDoDono({ raiz, card, lidos: await eventos(banco, card.numero) }) : null;
    if (plano && versao !== undefined && versao !== versaoDoPlano(plano)) throw erro(409, PLANO_MUDOU);
    const c = await mudar(banco, card.numero, { estado: "na-fila", etapa: "dev", motivo: null, despacho: randomUUID(), ...(card.exigePlano != null && { exigePlano: false }) }, { despacho: card.despacho });
    if (!c) throw erro(409, MUDOU);
    await anotar(card.numero, "aprovado", plano ? { instrucoes: plano.instrucoes } : {});
    return c;
  }

  // The owner changes the level up to the first PR. The running stage finishes as it started; the next one already uses the new one. One change
  // at a time per card, and none with the PR opening.
  function trocarNivel({ numero, nivel } = {}) {
    const n = numeroDoCard(numero);
    if (!NIVEIS.includes(nivel)) throw erro(400, "Nível inválido.");
    if (fase(n)?.nome === "pr") throw erro(409, NIVEL_FECHADO);
    const antes = trocas.get(n);
    const esta = (async () => { await antes; return gravarNivel(n, nivel); })();
    // Whoever waits for the change only wants to know it ended.
    const acabou = esta.then(() => {}, () => {});
    trocas.set(n, acabou);
    acabou.then(() => { if (trocas.get(n) === acabou) trocas.delete(n); });
    return esta;
  }

  // The card owner changes the effort; the model stays (changing the model touches session and account). The running stage finishes
  // as it started: `iniciar` rereads the card effort, and the next stage or run already uses the new one. `pessoa`: who asks; another
  // person's card responds as a missing card.
  async function trocarEsforco({ numero, esforco, pessoa } = {}) {
    const n = numeroDoCard(numero);
    for (let i = 0; i < 5; i++) {
      const card = await lerCard(banco, n);
      if (!card || (pessoa !== undefined && card.pessoa !== pessoa)) throw erro(404, "Card não encontrado.");
      if (!ESTADOS_COM_ESFORCO.includes(card.estado)) throw erro(409, card.estado === "cancelado" ? CARD_CANCELADO : ESFORCO_FECHADO);
      if (typeof esforco !== "string" || !esforcosDoCard(card.modelo).includes(esforco)) throw erro(400, "Esforço indisponível para esse modelo.");
      if (card.esforco === esforco) return card;
      const c = await mudar(banco, n, { esforco }, { de: ESTADOS_COM_ESFORCO });
      if (!c) continue; // closed after the read: check again
      await anotar(n, "andamento", { texto: `Esforço trocado para ${nomeDoEsforco(esforco)}; vale a partir da próxima etapa.`, de: card.esforco ?? null, para: esforco });
      return c;
    }
    throw erro(409, MUDOU);
  }

  // The card owner changes its Claude account. The running stage finishes as it started; what the old account held (the limit
  // or the expired login) moves at once, in the same session. `pessoa`: who asks; another person's card responds as a missing card.
  async function trocarConta({ numero, conta, pessoa } = {}) {
    const n = numeroDoCard(numero);
    for (let i = 0; i < 5; i++) {
      const card = await lerCard(banco, n);
      if (!card || (pessoa !== undefined && card.pessoa !== pessoa)) throw erro(404, "Card não encontrado.");
      if (noDeepseek(card)) throw erro(409, SEM_CONTA);
      if (!ESTADOS_COM_ESFORCO.includes(card.estado)) throw erro(409, card.estado === "cancelado" ? CARD_CANCELADO : CONTA_FECHADA);
      if (!lerContas(raiz).contas.some((c) => c.nome === conta)) throw erro(400, CONTA_SUMIU);
      if (contaDe(card) === conta) return card;
      const parada = contaParada(card, await eventos(banco, n));
      semLogin.delete(conta); // the owner chose it: try now, and the wait restarts if it fails
      const c = await mudar(banco, n, { conta, ...(card.estado === "na-fila" && parada && { retomarEm: null, motivo: null }) }, { de: [card.estado] });
      if (!c) continue; // moved after the read: check again
      await anotar(n, "andamento", { texto: parada ? trocadaJa(conta) : `Conta trocada para ${conta}; vale a partir da próxima etapa.`, de: contaDe(card), para: conta });
      if (parada && c.estado === "travou") return retomar({ numero: n, mesmaSessao: true });
      if (parada) despertar();
      return c;
    }
    throw erro(409, MUDOU);
  }
  const trocadaJa = (conta) => `Conta trocada para ${conta}; sigo agora.`;

  async function gravarNivel(numero, nivel) {
    for (let i = 0; i < 5; i++) {
      const card = await lerCard(banco, numero);
      if (!card) throw erro(404, "Card não encontrado.");
      if (!podeTrocarNivel(card)) throw erro(409, card.estado === "cancelado" ? CARD_CANCELADO : NIVEL_FECHADO);
      if (card.nivelMinimo && abaixo(nivel, card.nivelMinimo)) {
        if (card.nivelMinimo !== "cuidadosa") throw erro(409, NIVEL_SEM_LISTA);
        throw erro(409, NIVEL_SENSIVEL(assuntoDe((await eventos(banco, numero)).find((e) => e.tipo === "nivel" && e.dados?.por === "sensivel")?.dados.arquivos)));
      }
      // The owner chose quick mode on screen: the chat card no longer waits for approval. If they go back, it waits.
      const exigePlano = card.exigePlano == null || (nivel !== "rapida" && nivelDo(card) !== "rapida") ? card.exigePlano : nivel !== "rapida";
      if (card.nivel === nivel && card.exigePlano === exigePlano) return card;
      const c = await mudar(banco, numero, { nivel, ...(card.exigePlano !== exigePlano && { exigePlano }) }, { de: ESTADOS_COM_TROCA, nivelDe: card });
      if (!c) continue; // the state or level changed after the read: check everything again
      if (nivelDo(card) !== nivel) await anotar(numero, "nivel", { de: nivelDo(card), para: nivel, por: "dono" });
      return c;
    }
    throw erro(409, MUDOU);
  }

  // `etapa`: "produto" changes the spec (and goes through Design again, if the card has a screen); "design" changes the screen and, if the request changes what
  // will be done, only the part of the spec it touches.
  // `fala` and `anexos`: what goes into the conversation when the request came from its field (`texto` also carries the attachment paths).
  async function pedirMudanca(numero, texto, { etapa = "produto", fala = texto, anexos = [] } = {}) {
    if (typeof texto !== "string" || !texto.trim() || fala.length > LIMITE_MENSAGEM) throw erro(400, "Texto inválido.");
    if (etapa !== "produto" && etapa !== "design") throw erro(400, "Etapa inválida.");
    const card = await exigirEstado(numero, ["spec-para-aprovar"], "Este card não está esperando aprovação.");
    if (etapa === "design" && !existsSync(join(pastaDeTrabalho(raiz, card.numero), "design.html"))) throw erro(400, "Este card não tem tela para mudar.");
    conferirVaga(card.numero, true, freiosDe(card.agente));
    const despacho = randomUUID();
    const dono = await mudar(banco, card.numero, { despacho }, { despacho: card.despacho });
    if (!dono) throw erro(409, MUDOU);
    await receber(card.numero, { id: randomUUID(), texto });
    await naConversa(card, "user", fala, anexos);
    return (await iniciar(dono, etapa, { dono: despacho })) ?? (await lerCard(banco, card.numero));
  }

  // The dashboard's Stop: the same Stop as every agent. Cuts the live stage and leaves the card waiting for the owner, cancelling nothing: the
  // worktree, session and files stay. The dispatch changes before the cut, so the end of the cut run writes nothing.
  // Stops quietly (without the "Stuck" notice on Telegram): the owner stopped it. The next message (or Resume) reopens the stage
  // in the same session, as after a dashboard restart.
  // Applies in every phase the card works in (21 Dec 2026: during the server tests Stop did not show and the API said nothing
  // was running): the stage with `claude`, the opening one (dispatcher reservation), the queued card, the server phase (commit, tests and
  // base, PR) and the reply-only turn. The cut is the run's `parar`: kills `claude` or the test tree (check.mjs and
  // base.mjs listen to the signal). What is a single git or gh step (commit, push and PR) finishes, because cutting midway would leave
  // the repo half done; what it writes afterwards does not count, because the dispatch changed. Resume opens the PR again (abrirOuAtualizarPR
  // finds the one already up). Going to main (pr-pronta, main phase), waits for the push, which takes seconds, and says so.
  async function parar(numero) {
    const card = await lerCard(banco, numeroDoCard(numero));
    if (!card) throw erro(404, "Card não encontrado.");
    if (card.estado === "cancelado") throw erro(409, "Este card já terminou.");
    const f = fase(card.numero);
    if (f?.nome === "main") return pararNaMain(card);
    if (!ESTADOS_QUE_PARAM.includes(card.estado)) {
      // Stopped or ready: only a reply turn may be running. It stops and the card stays as it is.
      if (pararRespostas(card.numero)) return card;
      throw erro(409, card.estado === "feito" ? "Este card já terminou." : NADA_RODANDO);
    }
    const viva = vivas.get(card.numero);
    const { comecou } = await situacao(card.numero, card.despacho);
    const c = await mudar(banco, card.numero, { estado: "travou", motivo: PARADO_PELO_DONO, despacho: randomUUID(), retomar: comecou || card.retomar === true },
      { despacho: card.despacho ?? undefined, calado: true });
    if (!c) throw erro(409, MUDOU);
    // The work done so far stays in the conversation: the screen puts the stage block (the steps the engine already saved) in this speech, marked
    // as stopped, as in the chat's Stop. Without it the live block vanished with the steps. Saves before the cut: when the screen sees the
    // stage end and rereads the conversation, the speech is already there.
    await naConversa(c, "assistant", PARADO_NA_CONVERSA, [], { parado: true });
    // Stopped after Dev's commit and before the check saved: what it did has not passed the tests yet. The mark makes the next
    // loop count as a change (temWipSemChecagem), even if the resumed Dev touches nothing else.
    if (card.etapa === "dev" && (f ? f.nome === "commit" || f.nome === "testes" : viva?.rodou && !viva.controle)) await anotar(card.numero, "wip", { etapa: "dev", parado: true });
    if (viva && vivas.get(card.numero) === viva) encerrar(viva, "parada");
    if (f) cortar(card.numero, f.parar);
    pararRespostas(card.numero);
    await anotar(card.numero, "parado", { etapa: card.etapa, ...(f && { fase: f.nome }) });
    return c;
  }

  // The owner changes the turn of a card still waiting: `lugar` is "primeira", "ultima" or { antesDe: number }. Only changes the order the queue
  // moves in; whoever already runs does not stop, and the usual checks (memory, same file, limit) still apply.
  async function reordenar({ numero, lugar } = {}) {
    numero = numeroDoCard(numero);
    const esperam = (await listarCards(banco, { estados: ["na-fila", "grill"], fila: true })).filter((c) => c.estado === "na-fila" || presos.has(c.numero));
    const card = esperam.find((c) => c.numero === numero);
    if (!card) { if (await lerCard(banco, numero)) throw erro(409, "Este card não está na fila."); throw erro(404, "Card não encontrado."); }
    const outros = esperam.filter((c) => c.numero !== numero).map(lugarNaFila);
    let ordem;
    if (lugar === "primeira") ordem = outros.length ? outros[0] - 1 : lugarNaFila(card);
    else if (lugar === "ultima") ordem = outros.length ? outros.at(-1) + 1 : lugarNaFila(card);
    else {
      const alvo = objeto(lugar) ? esperam.find((c) => c.numero === lugar.antesDe && c.numero !== numero) : null;
      if (!alvo) throw erro(400, "Lugar na fila inválido.");
      const i = outros.indexOf(lugarNaFila(alvo));
      ordem = i > 0 ? (outros[i - 1] + outros[i]) / 2 : outros[i] - 1;
    }
    const c = await mudar(banco, numero, { ordem }, { de: ["na-fila", "grill"] });
    if (!c) throw erro(409, MUDOU);
    await anotar(numero, "ordem", { ordem });
    despertar();
    return c;
  }

  // "Send to main" is a push and the PR closing: there is no safe halfway. Stop waits for it to end (at most 2 min) and says what happened.
  // `mandando` also covers saving "feito", which comes after the phase: without it Stop read the card as still PR ready.
  async function pararNaMain(card) {
    for (let i = 0; i < 1200 && (mandando.has(card.numero) || fase(card.numero)?.nome === "main"); i++) await new Promise((ok) => setTimeout(ok, 100));
    const c = (await lerCard(banco, card.numero)) ?? card;
    await painelDiz(c, PARADO_NA_MAIN);
    return c;
  }

  async function cancelar(numero) {
    const card = await lerCard(banco, numeroDoCard(numero));
    if (!card) throw erro(404, "Card não encontrado.");
    if (card.estado === "feito" || card.estado === "cancelado") throw erro(409, "Este card já terminou.");
    const viva = vivas.get(card.numero);
    if (viva) encerrar(viva, "cancelada");
    // The server phase (tests, base) and the reply turn also stop: nothing of the card keeps running after Cancel.
    const f = fase(card.numero);
    if (f && f.nome !== "main") cortar(card.numero, f.parar);
    pararRespostas(card.numero);
    // Without a dispatch: the end of any old run writes nothing more.
    const c = await mudar(banco, card.numero, { estado: "cancelado", despacho: null, motivo: "cancelado pelo dono" });
    await anotar(card.numero, "cancelado", {});
    return c;
  }

  // The owner decides a finding Dev disagreed with. Once the last one of the disagreement is decided, the card goes back to Dev with the decisions
  // (the loop does not count in the brakes). Two clicks on the same finding: the read dispatch changes owner and only one counts.
  async function decidirAchado({ numero, achado, decisao, texto = "" }) {
    numero = numeroDoCard(numero);
    if (decisao !== "manter" && decisao !== "descartar") throw erro(400, "Decisão inválida.");
    if (typeof achado !== "string" || !/^[RS]\d+$/i.test(achado.trim())) throw erro(400, "Achado inválido.");
    if (texto == null) texto = "";
    if (typeof texto !== "string" || texto.length > LIMITE_MENSAGEM) throw erro(400, "Texto inválido.");
    const id = achado.trim().toUpperCase();
    // Two clicks on the same finding at once: the second gets 409 here, before reading anything.
    const chave = `${numero}:${id}`;
    if (decidindo.has(chave)) throw erro(409, SEM_DISCORDANCIA);
    decidindo.add(chave);
    try {
      const card = await lerCard(banco, numero);
      if (!card) throw erro(404, "Card não encontrado.");
      if (card.estado !== "travou") throw erro(409, SEM_DISCORDANCIA);
      const alvo = discordanciasAbertas(await eventos(banco, numero)).find((a) => a.achado === id);
      if (!alvo) throw erro(409, SEM_DISCORDANCIA);
      const despacho = randomUUID();
      const dono = await mudar(banco, numero, { despacho }, { despacho: card.despacho ?? undefined, de: ["travou"] });
      if (!dono) throw erro(409, SEM_DISCORDANCIA);
      const volta = card.volta ?? 0;
      const nota = texto.trim().replace(/\s+/g, " ");
      // The event comes right after the guarded mudar: whoever reads events from here on already sees the finding decided.
      await evento(banco, numero, "decisao", { achado: id, decisao, texto: nota, local: alvo.local, descricao: alvo.texto, volta });
      anotarDecisao(pastaDeTrabalho(raiz, numero), `- ${id} (volta ${volta}): ${decisao === "manter" ? "mantido" : "descartado"}.${nota ? ` ${nota}` : ""}`);
      await publicarNoBrain(dono);
      // Reread after the event: with two findings decided at once, whoever wrote last sees zero open, and only the
      // owner of the current dispatch returns the card.
      const lidos = await eventos(banco, numero);
      if (discordanciasAbertas(lidos).length || !(await aindaDono(numero, despacho))) return (await lerCard(banco, numero)) ?? dono;
      // The last one: Dev receives each decision of this disagreement, with the finding it closes.
      const desta = decisoesDe(lidos.slice(lidos.findLastIndex((e) => e.tipo === "discordancia") + 1));
      const itens = desta.map((x) => `${x.achado} (${x.local} — ${x.descricao}): ${x.decisao === "manter" ? "mantido; corrija" : "descartado; não corrija"}.${x.texto ? ` ${x.texto}` : ""}`);
      await anotar(numero, "volta", { origem: "decisao", itens, contarProgresso: false });
      const c = await mudar(banco, numero, { estado: "na-fila", etapa: "dev", motivo: null, retomar: false }, { despacho });
      return c ?? (await lerCard(banco, numero));
    } finally { decidindo.delete(chave); }
  }

  // The watcher loop (CI or comment) since the last PR that locked on the brake: Resume takes it to Dev again.
  function voltaDoVigiaTravada(lidos) {
    const desde = lidos.findLastIndex((e) => e.tipo === "pr");
    const i = lidos.findLastIndex((e, k) => k > desde && e.tipo === "volta" && DO_VIGIA.includes(e.dados?.origem));
    return i >= 0 && lidos.slice(i).some((e) => e.tipo === "freio") ? lidos[i] : null;
  }

  // The PR is what is missing: Dev closed with a green check, after its last start and the last loop, on the spec's last batch, and
  // nothing is left to check in the code in the worktree; the card locked afterwards (opening the PR). Resume tries only the PR (C13).
  // Locked by the brake after a watcher loop, no: Dev needs to run with what came back.
  async function soFaltaAPR(card, lidos) {
    if (!EM_SEGUNDO_PLANO.includes(card.etapa) || voltaDoVigiaTravada(lidos)) return false;
    const comeco = lidos.findLastIndex((e) => e.tipo === "etapa" && e.dados?.etapa === "dev");
    if (comeco < 0) return false;
    const ini = Math.max(comeco, lidos.findLastIndex((e) => e.tipo === "volta"));
    if (!lidos.slice(ini + 1).some((e) => e.tipo === "checagem" && e.dados?.ok === true)) return false;
    // Without a spec: a single ticket. The last batch ends at the last ticket.
    const { tickets, fim } = loteDoCard(card);
    if (tickets.length > fim) return false;
    const f = await oQueConferir(card, lidos);
    return !f.semCommit && !faltaAlgo(f);
  }

  // [Resume] of a stuck card: the brakes reset. A background stage goes back to the queue (the tick starts it); with the owner, opens
  // right away. With an open disagreement, the owner decides the findings first.
  // `mesmaSessao`: the account change keeps the stage conversation (trocarConta).
  async function retomar({ numero, texto = "", fala = null, anexos = [], mostrar = true, mesmaSessao = false }) {
    numero = numeroDoCard(numero);
    if (texto == null) texto = "";
    if (typeof texto !== "string" || (fala ?? texto).length > LIMITE_MENSAGEM) throw erro(400, "Texto inválido.");
    const card = await exigirEstado(numero, ["travou"], "Só um card travado pode ser retomado.");
    const lidos = await eventos(banco, numero);
    if (discordanciasAbertas(lidos).length) throw erro(409, "Decida os achados primeiro.");
    const etapa = card.etapa && card.etapa !== "aprovacao" ? card.etapa : "grill";
    const comDono = !EM_SEGUNDO_PLANO.includes(etapa);
    if (comDono) conferirVaga(numero, true, freiosDe(card.agente));
    semLogin.delete(contaDe(card)); // they just logged in again, or the stage fails and the wait restarts
    const pr = !comDono && (await soFaltaAPR(card, lidos));
    const despacho = randomUUID();
    const campos = comDono || pr
      ? { ...ZERADOS, despacho, ...(pr && { estado: "fazendo", motivo: null }) }
      // Stopped by the owner mid-stage: returns in the same session (the `retomar` parar kept). Stuck, starts again.
      : { ...ZERADOS, despacho, estado: "na-fila", etapa, motivo: null, retomar: mesmaSessao ? Boolean(card.sessao) : card.motivo === PARADO_PELO_DONO && card.retomar === true, retomarEm: null };
    const c = await mudar(banco, numero, campos, { despacho: card.despacho ?? undefined, de: ["travou"] });
    if (!c) throw erro(409, MUDOU);
    // The watcher loop the green check already counted as served (Dev changed nothing): goes again, for Dev to receive it.
    const doVigia = !pr && etapa === "dev" ? voltaDoVigiaTravada(lidos) : null;
    if (doVigia && !ultimoRetorno(lidos)) await anotar(numero, "volta", doVigia.dados);
    if (texto.trim()) {
      await receber(numero, { id: randomUUID(), texto: texto.trim() });
      if (mostrar) await naConversa(c, "user", (fala ?? texto).trim(), anexos);
    }
    await anotar(numero, "retomado", { etapa, ...(pr && { pr: true }) });
    if (pr) {
      // A PR that throws (body, read, gh) does not leave the card in fazendo without a run: locks with the reason.
      try { return (await abrirPR(c, despacho)) ?? (await lerCard(banco, numero)); }
      catch (e) { return (await travar(numero, `Não consegui abrir a PR: ${e?.message ?? e}`, despacho)) ?? (await lerCard(banco, numero)); }
    }
    if (!comDono) return c;
    // Right after Stop the cut process is still closing (a few seconds): the message waits for it instead of returning with an error.
    for (let i = 0; i < 150 && fechando(numero); i++) await new Promise((ok) => setTimeout(ok, 100));
    return (await iniciar(c, etapa, { retomar: true, dono: despacho })) ?? (await lerCard(banco, numero));
  }

  // [Handle] and [Ignore] of a third party comment the watcher saved. Two clicks at once: the second gets 409 here;
  // later, the saved event answers with 409.
  async function decidirComentario(numero, id, decidir) {
    numero = numeroDoCard(numero);
    if (typeof id !== "string" || !id || id.length > 200) throw erro(400, "Comentário inválido.");
    const chave = `${numero}:comentario:${id}`;
    if (decidindo.has(chave)) throw erro(409, JA_DECIDIDO);
    decidindo.add(chave);
    try {
      const card = await lerCard(banco, numero);
      if (!card) throw erro(404, "Card não encontrado.");
      const lidos = await eventos(banco, numero);
      if (lidos.some((e) => COMENTARIOS_DECIDIDOS.includes(e.tipo) && e.dados?.id === id)) throw erro(409, JA_DECIDIDO);
      const comentario = lidos.find((e) => e.tipo === "comentario-terceiro" && e.dados?.id === id)?.dados;
      if (!comentario) throw erro(404, "Este card não tem esse comentário.");
      return await decidir(card, comentario);
    } finally { decidindo.delete(chave); }
  }

  // Only with the PR ready (owner's decision): the card goes back to Dev with the comment. In another state, or if the card left
  // pr-pronta midway, 409 without saving anything: the comment stays pending until the PR is ready again. Never goes as
  // a message to a live stage (QA and Review do not change code).
  function atenderComentario({ numero, id } = {}) {
    return decidirComentario(numero, id, async (card, c) => {
      if (card.estado !== "pr-pronta") throw erro(409, SEM_PR_PRONTA);
      const item = `${c.autor}${c.local ? ` em ${c.local}` : ""}: ${textoDoComentario(c)} (${c.url})`;
      const v = await devolver(card, "comentario", [item], `comentário de ${c.autor} que você mandou atender`, naPR(card), assinaturaDaEtapa("comentario", [id]));
      if (!v) throw erro(409, SEM_PR_PRONTA);
      await evento(banco, card.numero, "comentario-atendido", { id });
      return v;
    });
  }

  function ignorarComentario({ numero, id } = {}) {
    return decidirComentario(numero, id, async (card) => {
      await evento(banco, card.numero, "comentario-ignorado", { id });
      return card;
    });
  }

  // The third party comments waiting for Handle or Ignore.
  async function comentariosPendentes(numero) {
    return comentariosAbertos(await eventos(banco, numeroDoCard(numero))).map(dadosDoComentario);
  }

  // Waits for the background runs and expirations (tests and shutdown).
  async function ocioso() { while (emVoo.size) await Promise.allSettled([...emVoo]); }

  const vivo = (numero) => vivas.has(Number(numero));
  // Some pipeline `claude` in the background (a run without the owner, or a card process still closing): the event routine
  // runner (ops/routines/claude-executor.mjs) waits, so as not to have two long `claude` at once (7 Dec OOM).
  const segundoPlanoVivo = () => [...vivas.values()].some((v) => !v.comDono) || [...rodando.keys()].some((n) => !vivas.has(n));
  const fase = (numero) => fases.get(Number(numero)) ?? null;
  // The server works on the card without a process reading messages: its phase (commit, tests, PR, main), the wait for the heavy
  // turn, or the end of a run whose `claude` already closed (concluir still runs).
  function noServidor(numero) {
    if (fase(numero) || esperaDaVez(numero)) return true;
    const e = quemOuve(vivas.get(Number(numero)));
    return Boolean(e && !e.reserva && !e.encerrada && e.rodou && !e.controle);
  }
  const noServidorOuAbrindo = (numero) => noServidor(numero) || Boolean(vivas.get(Number(numero))?.reserva) || Boolean(respostasVivas.get(Number(numero))?.size);
  // The card has something to stop now: the stage or server phase, the stage opening or waiting in the queue, or a reply-only turn.
  // The screen shows Stop because of this when no `claude` of the card is in the progress list (the server phase, the queue).
  const podeParar = (numero, card = null) => {
    const n = Number(numero);
    return Boolean(fase(n) || vivas.has(n) || respostasVivas.get(n)?.size || (card && ESTADOS_QUE_PARAM.includes(card.estado)));
  };
  // The dashboard wires the immediate queue after recuperar (site/server/pipeline.mjs, ligarDespachante); `pode` says whether it may
  // dispatch now (module on, Full access). null turns off: only the clock dispatches.
  const naHora = (pode) => { podeNaHora = typeof pode === "function" ? pode : null; if (podeNaHora) despertar(); };
  const perguntaAberta = (numero) => [...(perguntas.get(Number(numero))?.keys() ?? [])];

  return {
    criarCard, iniciar, concluir, responder, mensagem, passarNaFrente, reordenar, parar, aprovar, pedirMudanca, cancelar, decidirAchado, retomar, tique, vigiarFechadas, vigiarPRs, recuperar,
    mandarNaMain, arrumarSobras, conferido, trocarNivel, trocarEsforco, trocarConta, atenderComentario, ignorarComentario, comentariosPendentes, ocioso, vivo, segundoPlanoVivo, fase, podeParar, perguntaAberta, naHora, arquivosMudados,
  };
}
