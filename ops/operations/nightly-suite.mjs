// Engine nightly suite: the .github/workflows/nightly-suite.yml workflow runs the whole suite (`node --test`) once a
// night on GitHub Actions, never on the VPS (.github/workflows/README.md). This module is the VPS side:
//
//   - `falhasDoTap`: reads the suite's TAP output and returns "file › test" for each failure. The workflow calls it to build the
//     small artifact (falhas.txt) the card cites.
//   - `olharSuiteNoturna`: the slow timer step. With the server gh, looks at the last finished run on main; red
//     and not yet handled, opens ONE card for the Developer in the engine repo, through the same path as the dashboard (conversation +
//     card in the database), already in the queue: the pipeline tick opens the Grill when the owner's slot is free.
//
// A red one where no job got to run a step (quota, payment or runner) is not work for the Developer: it becomes an
// alert to the owner, at most one a day.
//
// Never duplicates: the handled run is kept in <workspace git-dir>/brain-suite-noturna.json and, with a "Suíte noturna
// vermelha" card still open, does not open another. Only acts where the engine auto deploy runs (the engine checkout's
// brain-deploy.json): the PC and friends' installations never open this card. Nothing here throws on the common path: a failing gh just
// postpones to the next run.
//
// By hand (what the workflow runs): node ops/operations/nightly-suite.mjs falhas <output.tap> [--raiz <folder>]
//                                 node ops/operations/nightly-suite.mjs arquivos sem-tela|inteira [--raiz <folder>]
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { lerAgentes } from "../agent/agents.mjs";
import { ehClaudeCodeOpencode } from "../agent/model.mjs";
import { pastaDeEstado } from "../approval/crons.mjs";
import { ambienteGit } from "../claude-code/safe-git.mjs";
import { contaEfetiva, lerContas } from "../claude-code/accounts.mjs";
import { executar as executarPadrao } from "../claude-code/proc.mjs";
import { gravarAtomico, lerJson } from "../common/util.mjs";
import { primeiroDono } from "../company/learning.mjs";
import { registrar } from "../company/conversations.mjs";
import { criarCard, listarCards, mudar } from "../pipeline/cards.mjs";
import { escolhaDoCard } from "../pipeline/config.mjs";
import { projetoDoRepo } from "../pipeline/folder.mjs";
import { alertar as alertarDeVerdade } from "./alert.mjs";
import { criarLeitorDoDeploy } from "./deploy-state.mjs";
import { falhasDosJobs, vermelha } from "./github-tests.mjs";
import { fuso } from "../common/timezone.mjs";

export const WORKFLOW = "nightly-suite.yml";
// gh's `--branch main` also brings the PR that came from a fork's main: its failure list is a stranger's text and would become the
// owner's request to the Developer.
const EVENTOS_DA_CASA = new Set(["schedule", "workflow_dispatch"]);
export const PREFIXO_DO_TITULO = "Suíte noturna vermelha";
export const ARQUIVO_DO_ESTADO = "brain-suite-noturna.json";
// The artifact of each workflow part: suite-falhas-<part>, with falhas.txt inside.
export const PADRAO_DO_ARTIFACT = "suite-falhas-*";
// A card in these states has already left the Developer's hands: the next red night opens another.
const FECHADOS = new Set(["feito", "cancelado", "conferir"]);
const MAX_NO_PEDIDO = 30;
const MAX_FALHAS = 200;

// The `node --test` TAP entries: each `ok`/`not ok N - name`, at any level, with what its YAML block says
// (the `location:` file, which only a failure brings, and `failureType`).
function entradasDoTap(saida) {
  const linhas = String(saida ?? "").split(/\r?\n/);
  const entradas = [];
  for (let i = 0; i < linhas.length; i++) {
    const m = /^(\s*)(not )?ok \d+ - (.+?)(?: # .*)?$/.exec(linhas[i]);
    if (!m) continue;
    const recuo = m[1].length;
    let arquivo = null, tipo = null;
    for (let j = i + 1; j < linhas.length; j++) {
      const l = linhas[j];
      if (l.trim() && l.search(/\S/) <= recuo) break;
      const loc = /^\s*location: '(.+?):\d+:\d+'\s*$/.exec(l);
      if (loc && !arquivo) arquivo = loc[1].replace(/\\\\/g, "\\");
      const ft = /^\s*failureType: '(\w+)'\s*$/.exec(l);
      if (ft && !tipo) tipo = ft[1];
    }
    entradas.push({ recuo, falhou: Boolean(m[2]), nome: m[3].replace(/\\\\/g, "\\").replace(/\\#/g, "#").trim(), arquivo, tipo });
  }
  return entradas;
}

// Path relative to `raiz`, with forward slashes; outside it, whole.
const curtoDe = (raiz) => (f) => {
  const rel = raiz ? relative(raiz, f) : "";
  return (rel && !rel.startsWith("..") ? rel : f).replace(/\\/g, "/");
};

// "file › test" for each failure. A parent that only failed because a child failed (failureType subtestsFailed) goes: the child already says.
// The whole file that failed (did not load, exited with error) has its own path as name and goes only once.
export function falhasDoTap(saida, { raiz = null } = {}) {
  const curto = curtoDe(raiz);
  const itens = [];
  for (const e of entradasDoTap(saida)) {
    if (!e.falhou || e.tipo === "subtestsFailed") continue;
    const arquivo = e.arquivo ? curto(e.arquivo) : null;
    const n = e.nome.replace(/\\/g, "/");
    const mesmo = arquivo && (n === arquivo || n.endsWith(`/${arquivo}`) || arquivo.endsWith(`/${n}`) || curto(e.nome) === arquivo);
    const linha = !arquivo ? e.nome : mesmo ? arquivo : `${arquivo} › ${e.nome}`;
    if (!itens.includes(linha)) itens.push(linha);
  }
  return itens.slice(0, MAX_FALHAS);
}

// The two workflow modes: "inteira" (Sunday and by hand) and "sem-tela" (the other nights). A screen test is the file that
// opens a browser: imports playwright, looks for Chrome with encontrarChrome or is called *-layout (the browser may come from a shared file). The criterion lives only here; the workflow asks for
// the list with `arquivos <mode>`.
export const MODOS = Object.freeze(["sem-tela", "inteira"]);
export const ABRE_NAVEGADOR = /from\s*['"]playwright['"]|import\(\s*['"]playwright['"]\s*\)|encontrarChrome\(/;
const TESTE = /\.test\.[cm]?js$/, TELA_NO_NOME = /-layout(-\d+)?\.test\.[cm]?js$/;
const FORA = new Set(["node_modules", ".git"]);

// The test files `node --test` would find by itself (*.test.mjs/js/cjs outside node_modules), relative to the root.
export function arquivosDeTeste(raiz) {
  const achados = [];
  const andar = (rel) => {
    for (const d of readdirSync(join(raiz, rel), { withFileTypes: true })) {
      const caminho = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (!FORA.has(d.name)) andar(caminho); }
      else if (TESTE.test(d.name)) achados.push(caminho);
    }
  };
  andar("");
  return achados.sort();
}

export const ehDeTela = (texto) => ABRE_NAVEGADOR.test(String(texto ?? ""));

export function arquivosDaSuite(raiz, modo) {
  if (!MODOS.includes(modo)) throw new Error(`modo inválido: ${modo} (${MODOS.join(" ou ")})`);
  const todos = arquivosDeTeste(raiz);
  return modo === "inteira" ? todos : todos.filter((f) => !TELA_NO_NOME.test(f) && !ehDeTela(readFileSync(join(raiz, f), "utf8")));
}

// The run that counts: the newest already finished (one still running waits for the next timer run).
export function ultimaTerminada(lista) {
  const terminadas = (Array.isArray(lista) ? lista : []).filter((r) => r?.status === "completed" && r.databaseId);
  terminadas.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return terminadas[0] ?? null;
}

export { vermelha };

// The run date in the Brasília time zone (the night it ran), YYYY-MM-DD.
export function dataDoRun(run) {
  const d = new Date(run?.createdAt ?? NaN);
  if (Number.isNaN(d.getTime())) return "?";
  return new Intl.DateTimeFormat("en-CA", { timeZone: fuso(), year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export const tituloDoCard = (run) => `${PREFIXO_DO_TITULO}: ${dataDoRun(run)}`;

export function pedidoDoCard(run, falhas) {
  const lista = Array.isArray(falhas) ? falhas : null;
  const sha = String(run?.headSha ?? "").slice(0, 7);
  const partes = [
    tituloDoCard(run),
    "",
    `A suíte inteira do motor (node --test) ficou vermelha no GitHub Actions, na main${sha ? ` em ${sha}` : ""}.`,
    `Run: ${run?.url ?? "(sem link)"}`,
    "",
  ];
  if (!lista) partes.push("Não consegui ler a lista de testes que falharam: ela está no artifact suite-falhas do run.");
  else if (!lista.length) partes.push("Nenhum teste aparece como falho: a falha foi na montagem (banco, Chromium, npm) ou no tempo. Veja o log do run.");
  else {
    partes.push(`Testes que falharam (${lista.length}):`);
    for (const f of lista.slice(0, MAX_NO_PEDIDO)) partes.push(`- ${f}`);
    if (lista.length > MAX_NO_PEDIDO) partes.push(`- (e mais ${lista.length - MAX_NO_PEDIDO}, no artifact suite-falhas do run)`);
  }
  partes.push("", "Conserte o que quebrou. Para conferir antes da próxima noite: Actions > suite-noturna > Run workflow (.github/workflows/README.md). Nunca rode a suíte inteira na VPS.");
  return partes.join("\n");
}

const abertoDaSuite = (c) => !FECHADOS.has(c.estado) && String(c.titulo ?? "").startsWith(PREFIXO_DO_TITULO);

// The Developer: the agent with a pipeline (the one with id "desenvolvedor" first, if there is more than one).
export function agenteDaEsteira(raiz) {
  const comEsteira = Object.entries(lerAgentes(raiz)).filter(([, a]) => a?.esteira).map(([id]) => id);
  return comEsteira.includes("desenvolvedor") ? "desenvolvedor" : (comEsteira[0] ?? null);
}

// The card through the pipeline's criarCard path (ops/pipeline/pipeline.mjs): the conversation with the request as first message,
// default account and model, the repo project. Instead of opening the Grill here (the timer does not run `claude`), the card goes to the
// queue with the grill stage: the dashboard tick opens it as it would open a card the owner created.
export async function abrirCard(banco, { raiz, agente, pessoa, repo, pedido, env = process.env }) {
  const escolha = escolhaDoCard({}, env);
  const conta = ehClaudeCodeOpencode(escolha.modelo) ? null : contaEfetiva({ registro: lerContas(raiz) }).conta;
  const { projeto } = projetoDoRepo(raiz, repo);
  const titulo = pedido.trim().split(/\r?\n/)[0].trim().slice(0, 70);
  const conversa = randomUUID();
  await registrar(banco, pessoa, { id: conversa, agente, titulo, mensagens: [{ role: "user", texto: pedido }] });
  const card = await criarCard(banco, { agente, pessoa, repo, projeto, conta, ...escolha, titulo, pedido, conversa });
  return (await mudar(banco, card.numero, { estado: "na-fila" }, { de: ["grill"] })) ?? card;
}

const lerEstado = (arquivo) => lerJson(arquivo, {}) ?? {};

// The engine origin's owner/name, as the dashboard reads it for "It's live": the ssh host alias also counts
// (git@github-motor:owner/name.git, the VPS one).
async function slugDoMotor(motor) {
  try { return await criarLeitorDoDeploy({ motor }).repo(); } catch { return null; }
}

function deployDoMotor(motor) {
  try { return existsSync(join(pastaDeEstado(motor), "brain-deploy.json")); } catch { return false; }
}

// The falhas.txt of each part, downloaded to a temporary folder. null: gh did not download (the card goes with just the link).
async function falhasDoRun({ gh, slug, id }) {
  const pasta = mkdtempSync(join(tmpdir(), "suite-noturna-"));
  try {
    const r = await gh(["run", "download", String(id), "--repo", slug, "--pattern", PADRAO_DO_ARTIFACT, "--dir", pasta], { tempo: 120_000 });
    if (!r) return null;
    const achadas = [];
    const andar = (dir) => {
      for (const nome of readdirSync(dir)) {
        const p = join(dir, nome);
        if (statSync(p).isDirectory()) andar(p);
        else if (nome === "falhas.txt") achadas.push(...readFileSync(p, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
      }
    };
    andar(pasta);
    return [...new Set(achadas)];
  } catch { return null; } finally { rmSync(pasta, { recursive: true, force: true }); }
}

function ghDe(executar) {
  return async (args, extra = {}) => {
    try {
      const r = await executar("gh", args, { ambiente: ambienteGit({ GIT_TERMINAL_PROMPT: "0" }), ...extra });
      return r.status === 0 ? r : null;
    } catch { return null; }
  };
}

// One look. Returns what it did ({ pulou }, { verde }, { jaTratado }, { naoRodou }, { cardAberto }, { card }), for the log and tests.
// `motor`/`slug`/`noDeploy`/`agente`/`pessoa` come from the environment; tests pass their own.
export async function olharSuiteNoturna({
  raiz, motor = raiz, abrirBanco, executar = executarPadrao, env = process.env,
  slug, noDeploy, agente, pessoa, arquivoDoEstado, abrir = abrirCard, alertar = (o) => alertarDeVerdade(raiz, o),
}) {
  // In order, and only what is needed: outside the deploy VPS, nothing beyond an existsSync.
  if (!(noDeploy ?? deployDoMotor(motor))) return { pulou: "sem deploy automático do motor aqui" };
  slug ??= await slugDoMotor(motor);
  if (!slug) return { pulou: "o motor não tem origin no GitHub" };
  agente ??= agenteDaEsteira(raiz);
  if (!agente) return { pulou: "nenhum agente com esteira" };
  pessoa ??= primeiroDono(raiz);
  if (!pessoa) return { pulou: "sem dono" };
  arquivoDoEstado ??= join(pastaDeEstado(raiz), ARQUIVO_DO_ESTADO);
  const gh = ghDe(executar);
  const r = await gh(["run", "list", "--repo", slug, "--workflow", WORKFLOW, "--branch", "main", "--limit", "30", "--json", "databaseId,attempt,status,conclusion,event,headSha,createdAt,url"]);
  let lista = null;
  try { lista = r ? JSON.parse(r.stdout) : null; } catch { lista = null; }
  if (!Array.isArray(lista)) return { pulou: "o gh não leu as execuções" };
  const run = ultimaTerminada(lista.filter((x) => EVENTOS_DA_CASA.has(x?.event)));
  if (!run) return { pulou: "nenhuma execução terminada" };
  if (!vermelha(run)) return { verde: run.databaseId };
  const estado = lerEstado(arquivoDoEstado);
  // Per attempt: rerun after fixing billing, the same run may turn really red.
  const tentativa = `${run.databaseId}:${run.attempt ?? 1}`;
  if (estado.run === run.databaseId || estado.naoRodou === tentativa) return { jaTratado: run.databaseId };
  let jobs = null;
  try { jobs = JSON.parse((await gh(["run", "view", String(run.databaseId), "--repo", slug, "--json", "jobs"])).stdout).jobs; } catch { /* without reading the jobs, the card stands */ }
  const { nomes, rodou } = falhasDosJobs(jobs);
  if (nomes.length && !rodou) {
    const saiu = await alertar({ chave: "suite-noturna:nao-rodou", assunto: "suíte noturna não rodou", linhas: ["Os testes da noite não rodaram: o GitHub recusou. Confira Billing.", run.url] });
    if (saiu !== "falhou") gravarAtomico(arquivoDoEstado, JSON.stringify({ naoRodou: tentativa, quando: new Date().toISOString() }) + "\n");
    return { naoRodou: run.databaseId };
  }
  const banco = await abrirBanco();
  const aberto = (await listarCards(banco, { agente })).find(abertoDaSuite);
  if (aberto) {
    gravarAtomico(arquivoDoEstado, JSON.stringify({ run: run.databaseId, card: aberto.numero, quando: new Date().toISOString() }) + "\n");
    return { cardAberto: aberto.numero, run: run.databaseId };
  }
  const falhas = await falhasDoRun({ gh, slug, id: run.databaseId });
  const card = await abrir(banco, { raiz, agente, pessoa, repo: slug, pedido: pedidoDoCard(run, falhas), env });
  gravarAtomico(arquivoDoEstado, JSON.stringify({ run: run.databaseId, card: card.numero, quando: new Date().toISOString() }) + "\n");
  return { card: card.numero, run: run.databaseId, falhas: falhas?.length ?? null };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [comando, arquivo] = process.argv.slice(2);
  const i = process.argv.indexOf("--raiz");
  const raiz = i > 0 ? resolve(process.argv[i + 1]) : process.cwd();
  if (comando === "arquivos") {
    for (const f of arquivosDaSuite(raiz, arquivo)) console.log(f);
    process.exit(0);
  }
  if (comando !== "falhas" || !arquivo) {
    console.error("uso: nightly-suite.mjs falhas <saida.tap> [--raiz <pasta>]  |  arquivos sem-tela|inteira [--raiz <pasta>]");
    process.exit(1);
  }
  const texto = existsSync(arquivo) ? readFileSync(arquivo, "utf8") : "";
  for (const l of falhasDoTap(texto, { raiz })) console.log(l);
}
