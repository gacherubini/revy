// Fills a freshly installed workspace with the fictional story of templates/demo: people, agents, projects, memory, routines,
// skills, proposals waiting for the "yes", conversations and spend. Used to record video and show the product without anyone's data.
//
// Everything goes in through the functions the dashboard and agents use, so what the demo writes goes through the same validations.
//
//   node ops/operations/demo.mjs --workspace <folder>      (guide: docs/demo.md)
//
// Each step skips what is already there and the mark (config/demo.json) is the last thing written: if it crashes midway, just run again.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { criarAgente, lerAgentes } from "../agent/agents.mjs";
import { PADRAO_CONVERSA } from "../agent/model.mjs";
import { lerCrons } from "../approval/crons.mjs";
import { abrir, urlDoBanco } from "../common/database.mjs";
import { lerCliente } from "../common/client.mjs";
import { diaDe } from "../common/errors.mjs";
import { ambienteDeAutor, identidadeDe } from "../common/identity.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { aprovar, pendentes, propor, proporCron, proporSkill, usarFila } from "../company/brain.mjs";
import { salvar } from "../company/conversations.mjs";
import { criarFila } from "../company/queue.mjs";
import { criarProjeto, listarProjetos, slugDe } from "../company/projects.mjs";
import { donoDe, gravarPessoas, lerPessoas, registrar, sincronizar } from "../people/person.mjs";
import { diarioNoBanco } from "./spending.mjs";
import { lerConteudo, pastaDaDemo } from "./demo-content.mjs";
import { criarGastos } from "./usage-log.mjs";
import { instanteLocal } from "../common/timezone.mjs";

const DIA_MS = 24 * 3_600_000;
const marcaDaDemo = (raiz) => join(raiz, "config", "demo.json");
const textoDe = (arquivo) => (existsSync(arquivo) ? readFileSync(arquivo, "utf8") : "");

// A conversation's time, in the installation time zone.
export const quandoFoi = ({ diasAtras, hora }, agora) => instanteLocal(diaDe(agora), hora) - diasAtras * DIA_MS;

// Which day the story is told from: today, or yesterday if some conversation of today would not have happened yet (demo created
// in the small hours). Moves the whole story together, so the conversation order does not change.
export const fimDaHistoria = (conversas, agora) => (conversas.every((c) => quandoFoi(c, agora) < agora) ? agora : agora - DIA_MS);

// Read only. Any doubt that the workspace belongs to someone real refuses here, before the first write.
async function conferir(raiz, { banco, conteudo }) {
  const dono = donoDe(lerPessoas(raiz));
  if (dono !== conteudo.dono) throw new Error(`Este workspace não é de demonstração: o dono é ${dono ?? "ninguém"}, e a demo é da ${conteudo.dono}.`);
  if (lerCliente(raiz).local !== true) throw new Error("A demo só roda numa instalação local, no seu computador; esta não é.");
  if (existsSync(marcaDaDemo(raiz))) throw new Error("A demo já foi semeada neste workspace.");
  const { rows } = await banco.consultar("select 1 from conversas where id <> all($1::uuid[]) limit 1", [conteudo.conversas.map((c) => c.id)]);
  if (rows.length) throw new Error("Este workspace já tem conversas que não são da demo. Não mexi em nada.");
}

function ligarModulos(raiz, nomes) {
  const arquivo = join(raiz, "config", "cliente.json");
  const atual = JSON.parse(readFileSync(arquivo, "utf8"));
  gravarAtomico(arquivo, JSON.stringify({ ...atual, modulos: { ...atual.modulos, ...Object.fromEntries(nomes.map((n) => [n, true])) } }, null, 2) + "\n");
}

function semearPessoas(raiz, pessoas) {
  for (const pessoa of Object.keys(pessoas)) if (!Object.hasOwn(lerPessoas(raiz), pessoa)) registrar(raiz, { pessoa });
  const registro = lerPessoas(raiz);
  gravarPessoas(raiz, { ...registro, ...Object.fromEntries(Object.entries(pessoas).map(([p, ficha]) => [p, { ...registro[p], ...ficha }])) });
}

// An already known fact: the owner told it and said "yes" that day. `emDias` is a deadline's expiry.
async function semearFato(raiz, { dono, caminho, diasAtras, emDias, texto, tipo, agora }) {
  if (textoDe(join(raiz, caminho)).includes(`: ${texto} (via @`)) return;
  const quando = agora - diasAtras * DIA_MS;
  const ate = emDias === undefined ? undefined : diaDe(agora + emDias * DIA_MS);
  const { id } = await propor(raiz, { pessoa: dono, caminho, texto, tipo, ate, agora: quando });
  await aprovar(raiz, id, { por: dono, agora: quando });
}

async function semearProjetos(raiz, { conteudo, agora }) {
  for (const { memoria, ...dados } of conteudo.projetos) {
    const slug = slugDe(dados.nome);
    if (!listarProjetos(raiz).some((p) => p.slug === slug)) criarProjeto(raiz, dados, new Date(agora));
    for (const fato of memoria) await semearFato(raiz, { ...fato, dono: conteudo.dono, caminho: `Projects/${slug}/MEMORY.md`, agora });
  }
}

// `semParecer`: the model review is paid, and the demo does not even have a model connected yet.
async function semearSkills(raiz, { conteudo, agora }) {
  for (const skill of conteudo.skills) {
    if (existsSync(join(raiz, "Skills", skill.nome, "SKILL.md"))) continue;
    const { id } = await proporSkill(raiz, { ...skill, pessoa: conteudo.dono, agora, semParecer: true });
    await aprovar(raiz, id, { por: conteudo.dono, agora });
  }
}

async function semearRotinas(raiz, { conteudo, agora }) {
  for (const rotina of conteudo.rotinas) {
    if (lerCrons(raiz).some((c) => c.nome === rotina.nome)) continue;
    const { id } = await proporCron(raiz, { ...rotina, pessoa: conteudo.dono, agora });
    await aprovar(raiz, id, { por: conteudo.dono, agora });
  }
}

async function semearPropostas(raiz, { conteudo, agora }) {
  const jaNaFila = (await pendentes(raiz)).map((p) => p.linha ?? "");
  for (const p of conteudo.propostas) if (!jaNaFila.some((l) => l.includes(p.texto))) await propor(raiz, { ...p, agora });
}

async function semearConversas(banco, { conversas, agora }) {
  const gastos = criarGastos(async () => banco);
  for (const { id, pessoa, titulo, agente, projeto, mensagens, custo, ...hora } of conversas) {
    const quando = new Date(quandoFoi(hora, agora));
    await salvar(banco, pessoa, { id, titulo, agente, projeto, mensagens, ...PADRAO_CONVERSA }, { inteira: true });
    await banco.consultar("update conversas set criada = $2, atualizada = $2 where id = $1", [id, quando]);
    if (!(await banco.consultar("select 1 from gastos where conversa = $1", [id])).rows.length) await gastos.registrar({ pessoa, conversa: id, modelo: PADRAO_CONVERSA.modelo, custo });
    await banco.consultar("update gastos set criado = $2 where conversa = $1", [id, quando]);
  }
}

// Today's usage in the diary the dashboard reads, in a "demo" session per person: real usage adds next to it.
// `quando: 0` if the diary did not exist yet: the dashboard redoes the count instead of thinking it just read.
async function semearConsumo(banco, { consumo, agora }) {
  const diario = diarioNoBanco(async () => banco), dia = diaDe(agora), modelo = PADRAO_CONVERSA.modelo;
  const { quando = 0, pessoas = {} } = (await diario.ler(dia)) ?? {};
  for (const [pessoa, c] of Object.entries(consumo)) {
    const demo = { chamadasModelo: c.respostas, chamadasTool: c.tools, turnos: c.turnos, tokensEntrada: c.entrada, tokensSaida: c.saida, tokensCache: c.cache, custoUsd: c.usd, semPreco: 0, modelos: { [modelo]: { usd: c.usd, respostas: c.respostas } } };
    pessoas[pessoa] = { ultimo: { modelo, quando: agora }, ...pessoas[pessoa], sessoes: { ...pessoas[pessoa]?.sessoes, demo } };
  }
  await diario.gravar({ dia, quando, pessoas });
}

function commitar(raiz) {
  let autor = {};
  try { autor = ambienteDeAutor(identidadeDe(raiz)); } catch { /* without a saved identity, the git config counts */ }
  for (const args of [["add", "-A"], ["-c", "commit.gpgsign=false", "commit", "-q", "-m", "Seed demo workspace"]]) {
    const r = spawnSync("git", args, { cwd: raiz, env: { ...process.env, ...autor }, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`A demo está pronta, mas o git não fez o commit: ${String(r.stderr ?? "").trim() || r.error?.code || "sem detalhe"}`);
  }
}

export async function semearDemo(raiz, { banco, agora = Date.now(), conteudo = lerConteudo(pastaDaDemo(lerCliente(raiz).idioma)), git = true }) {
  await conferir(raiz, { banco, conteudo });
  usarFila(raiz, criarFila(async () => banco));
  ligarModulos(raiz, conteudo.modulos);
  semearPessoas(raiz, conteudo.pessoas);
  const nomes = new Set(Object.values(lerAgentes(raiz)).map((a) => a.nome));
  for (const agente of conteudo.agentes) if (!nomes.has(agente.nome)) criarAgente(raiz, agente, agora);
  for (const [nome, texto] of Object.entries(conteudo.arquivos)) writeFileSync(join(raiz, nome), texto);
  const fim = fimDaHistoria(conteudo.conversas, agora);
  await semearProjetos(raiz, { conteudo, agora: fim });
  for (const fato of conteudo.memoria) await semearFato(raiz, { ...fato, dono: conteudo.dono, caminho: "MEMORY.md", agora: fim });
  await semearSkills(raiz, { conteudo, agora });
  await semearRotinas(raiz, { conteudo, agora });
  await semearPropostas(raiz, { conteudo, agora });
  await semearConversas(banco, { conversas: conteudo.conversas, agora: fim });
  await semearConsumo(banco, { consumo: conteudo.consumo, agora });
  sincronizar(raiz); // the copies of each person's area, already with the new USER.md and team
  gravarAtomico(marcaDaDemo(raiz), JSON.stringify({ semeadaEm: new Date(agora).toISOString() }, null, 2) + "\n");
  if (git) commitar(raiz);
  return {
    pessoas: Object.keys(conteudo.pessoas).length, agentes: conteudo.agentes.length, projetos: conteudo.projetos.length,
    skills: conteudo.skills.length, rotinas: conteudo.rotinas.length, propostas: conteudo.propostas.length, conversas: conteudo.conversas.length,
  };
}

// ---- command line ----

const USO = "uso: node ops/operations/demo.mjs --workspace <pasta>";

// Without an explicit workspace there is no default: the demo never picks on its own where to write.
function workspacePedido(argv) {
  try {
    const { workspace } = parseArgs({ args: argv, options: { workspace: { type: "string" } } }).values;
    return workspace?.trim() ? resolve(workspace) : null;
  } catch { return null; }
}

export async function principal(argv, { log = console.log, erro = console.error, abrirBanco = abrir } = {}) {
  const raiz = workspacePedido(argv);
  if (!raiz) { erro(USO); return 2; }
  // `env: {}`: only this workspace's .env database. The environment one may be another brain's on this machine.
  const url = existsSync(join(raiz, "config", "cliente.json")) ? urlDoBanco({ raiz, env: {} }) : null;
  if (!url) { erro(`${raiz} ainda não é um workspace instalado. Rode antes: node ops/operations/install.mjs --workspace "${raiz}" --dono marina`); return 1; }
  const banco = abrirBanco(url);
  try {
    const n = await semearDemo(raiz, { banco });
    log(`Demo pronta em ${raiz}: ${Object.entries(n).map(([nome, total]) => `${total} ${nome}`).join(", ")}.`);
    log("Agora rode node ops/operations/install.mjs para subir os serviços.");
    log(`Se eles já estavam no ar: node ops/operations/service.mjs reiniciar gateway painel --raiz "${raiz}"`);
    return 0;
  } catch (e) {
    erro(e.message);
    return 1;
  } finally { await banco.fechar(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = await principal(process.argv.slice(2));
