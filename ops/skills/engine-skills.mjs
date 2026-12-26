// Engine skills: the engine Skills/ folder and the workspace one complement each other.
// Resolution is per file: the workspace SKILL.md replaces the engine's; LOGS.md and LEARNINGS.md are always
// the workspace's; the engine is never written. Rule of the 2 Dec spec.
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { lerCliente, moduloLigado } from "../common/client.mjs";
import { gravarAtomico } from "../common/util.mjs";
import { raizDoMotor } from "../common/roots.mjs";

export const SKILLS_DO_MOTOR = Object.freeze({
  anotar: { quando: '"anota", "não esquece"' },
  "captura-aprendizado": { quando: '"deu errado, faz assim": correção de skill' },
  lembretes: { quando: '"me lembra amanhã às 8h": lembrete com hora' },
  "gerar-arquivo": { quando: '"faz um PDF disso", "me manda em planilha"' },
  lint: { quando: "saúde da pasta" },
  entrevista: { quando: '"quero ensinar uma tarefa"', modulo: "entrevista" },
  promover: { quando: "fato repetido da memória vira regra ou skill", modulo: "promocaoMemoria" },
});

// The English index, for the English workspace. The skill name is the same in both.
const QUANDO_EN = Object.freeze({
  anotar: '"note this", "don\'t forget"',
  "captura-aprendizado": '"that went wrong, do it like this": skill correction',
  lembretes: '"remind me tomorrow at 8": reminder with a time',
  "gerar-arquivo": '"make a PDF of this", "send it as a spreadsheet"',
  lint: "health of the folder",
  entrevista: '"I want to teach a task"',
  promover: "repeated fact in memory becomes a rule or a skill",
});
const emIngles = (raiz) => { try { return lerCliente(raiz).idioma === "en"; } catch { return false; } };
const quandoDe = (raiz, nome) => (emIngles(raiz) ? QUANDO_EN[nome] : SKILLS_DO_MOTOR[nome].quando);

export const SO_DO_WORKSPACE = Object.freeze(["LOGS.md", "LEARNINGS.md"]);

// Per-workspace swaps, only for tests (like the brain queue).
const pastas = new Map();

export function usarSkillsDoMotor(raiz, pasta) {
  pastas.set(resolve(raiz), pasta);
}

export function pastaDoMotor(raiz) {
  return pastas.get(resolve(raiz)) ?? join(raizDoMotor(), emIngles(raiz) ? "Skills-en" : "Skills");
}

export function nomeDeSkillDoMotor(nome) {
  return Object.hasOwn(SKILLS_DO_MOTOR, nome);
}

const real = (caminho) => { try { return realpathSync.native(caminho); } catch { return caminho; } };

function ehArquivo(caminho) {
  try { return statSync(caminho).isFile(); } catch { return false; }
}

function ehLink(caminho) {
  try { return lstatSync(caminho).isSymbolicLink(); } catch { return false; }
}

// Skill folder in the engine: a real folder (not a link) with SKILL.md.
function pastaDaSkill(raiz, nome) {
  const pasta = join(pastaDoMotor(raiz), nome);
  let st;
  try { st = lstatSync(pasta); } catch { return null; }
  if (!st.isDirectory() || st.isSymbolicLink()) return null;
  return ehArquivo(join(pasta, "SKILL.md")) ? pasta : null;
}

// A module that throws counts as off.
function moduloAtivo(raiz, nome) {
  try { return moduloLigado(nome, raiz); } catch { return false; }
}

export function skillsDoMotor(raiz) {
  if (!pastas.has(resolve(raiz)) && real(raiz) === real(raizDoMotor())) return [];
  return Object.keys(SKILLS_DO_MOTOR).filter((nome) => {
    if (!pastaDaSkill(raiz, nome)) return false;
    const { modulo } = SKILLS_DO_MOTOR[nome];
    if (modulo && !moduloAtivo(raiz, modulo)) return false;
    return !existsSync(join(raiz, "Skills", nome, "SKILL.md"));
  });
}

export function origemDaSkill(raiz, nome) {
  if (!/^[a-z0-9-]+$/.test(nome)) return null;
  if (existsSync(join(raiz, "Skills", nome, "SKILL.md"))) return "workspace";
  return skillsDoMotor(raiz).includes(nome) ? "motor" : null;
}

export function moduloDesligado(raiz, nome) {
  if (!nomeDeSkillDoMotor(nome)) return null;
  const { modulo } = SKILLS_DO_MOTOR[nome];
  if (!modulo || !pastaDaSkill(raiz, nome)) return null;
  return moduloAtivo(raiz, modulo) ? null : modulo;
}

export function arquivoDoMotor(raiz, rel) {
  const m = /^Skills\/([^/]+)\/(.+)$/.exec(rel);
  if (!m) return null;
  const [, nome, resto] = m;
  if (origemDaSkill(raiz, nome) !== "motor") return null;
  const partes = resto.split("/");
  if (partes.some((p) => p === "" || p === ".." || p.startsWith("."))) return null;
  if (SO_DO_WORKSPACE.includes(resto)) return null;
  const alvo = join(pastaDoMotor(raiz), nome, ...partes);
  if (!ehArquivo(alvo)) return null;
  const raizSkills = real(pastaDoMotor(raiz));
  const realDoAlvo = real(alvo);
  return realDoAlvo.startsWith(join(raizSkills, nome) + sep) ? alvo : null;
}

export function itensDoMotor(raiz, rel) {
  if (rel === "Skills") {
    const nomes = skillsDoMotor(raiz);
    return nomes.length ? nomes : null;
  }
  const m = /^Skills\/([^/]+)$/.exec(rel);
  if (!m) return null;
  const nome = m[1];
  if (origemDaSkill(raiz, nome) !== "motor") return null;
  const pasta = join(pastaDoMotor(raiz), nome);
  let nomes;
  try { nomes = readdirSync(pasta); } catch { return null; }
  return nomes.filter((n) => !n.startsWith(".") && !SO_DO_WORKSPACE.includes(n) && !ehLink(join(pasta, n))).sort();
}

export function linhaNaTabela(texto, linha) {
  const eol = texto.includes("\r\n") ? "\r\n" : "\n";
  const linhas = texto.split(eol);
  const ultima = linhas.findLastIndex((l) => l.startsWith("|"));
  if (ultima < 0) return null;
  linhas.splice(ultima + 1, 0, linha);
  return linhas.join(eol);
}

function citadasNaTabela(texto) {
  const nomes = new Set();
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*\|\s*`([^`]+)`\s*\|/);
    if (m) nomes.add(m[1]);
  }
  return nomes;
}

// Files of an engine skill, relative with "/": recursive, without links, without names starting with a dot,
// without those that are always the workspace's, in order.
function arquivosDaSkill(pasta, rel = "") {
  const arquivos = [];
  for (const nome of readdirSync(pasta).sort()) {
    if (nome.startsWith(".") || (!rel && SO_DO_WORKSPACE.includes(nome))) continue;
    const caminho = join(pasta, nome);
    if (ehLink(caminho)) continue;
    if (lstatSync(caminho).isDirectory()) arquivos.push(...arquivosDaSkill(caminho, `${rel}${nome}/`));
    else arquivos.push(`${rel}${nome}`);
  }
  return arquivos.sort();
}

// Copies the engine skill to the workspace before changing (the workspace copy replaces the engine's).
// Checks everything before touching disk. SKILL.md last: it is what makes the copy count.
// Any failure, in the copy or in `depois`, deletes what this call created and restores the previous SKILLS.md.
export function trazerDoMotor(raiz, nome, { depois } = {}) {
  if (existsSync(join(raiz, "Skills", nome, "SKILL.md"))) throw new Error(`a skill ${nome} já está no workspace`);
  if (origemDaSkill(raiz, nome) !== "motor") throw new Error(`a skill ${nome} não vem do motor`);
  const origem = join(pastaDoMotor(raiz), nome);
  const arquivos = arquivosDaSkill(origem); // relative with "/", recursive, without links, without names starting with a dot, without SO_DO_WORKSPACE, in .sort()
  for (const a of arquivos) {
    if (existsSync(join(raiz, "Skills", nome, a))) throw new Error(`Skills/${nome}/${a} já existe no workspace sem o SKILL.md: resolva antes`);
  }
  const tabela = join(raiz, "SKILLS.md");
  const antes = existsSync(tabela) ? readFileSync(tabela, "utf8") : "";
  const citada = citadasNaTabela(antes).has(nome);
  const novaTabela = citada ? null : linhaNaTabela(antes, `| \`${nome}\` | ${quandoDe(raiz, nome)} |`);
  if (!citada && novaTabela === null) throw new Error("SKILLS.md não tem tabela de skills");

  const criados = [], pastasCriadas = [];
  let tabelaGravada = false;
  const copiar = (a) => {
    const destino = join(raiz, "Skills", nome, a);
    for (let d = dirname(destino); !existsSync(d); d = dirname(d)) pastasCriadas.push(d);
    criados.push(destino);
    gravarAtomico(destino, readFileSync(join(origem, a), "utf8"));
  };
  try {
    for (const a of arquivos) if (a !== "SKILL.md") copiar(a);
    if (novaTabela !== null) { gravarAtomico(tabela, novaTabela); tabelaGravada = true; }
    copiar("SKILL.md");
    depois?.();
  } catch (erro) {
    // Each removal is independent: a path that cannot be deleted (child of a file, for example)
    // must not stop cleaning the rest and leave a half copy in the workspace.
    const limpezas = [];
    const limpar = (fn) => { try { fn(); } catch (e) { limpezas.push(e); } };
    for (const c of criados.reverse()) {
      limpar(() => rmSync(c, { force: true }));
      limpar(() => rmSync(`${c}.tmp`, { force: true }));
    }
    if (tabelaGravada) limpar(() => gravarAtomico(tabela, antes));
    limpar(() => rmSync(`${tabela}.tmp`, { force: true }));
    for (const d of pastasCriadas.sort((x, y) => y.length - x.length)) {
      limpar(() => { if (existsSync(d) && !readdirSync(d).length) rmSync(d, { recursive: true }); });
    }
    if (limpezas.length) erro.message += ` (e a limpeza falhou: ${limpezas[0].message})`;
    throw erro;
  }
  return [...arquivos.map((a) => `Skills/${nome}/${a}`), ...(novaTabela !== null ? ["SKILLS.md"] : [])];
}

// A workspace folder with only files that are always the workspace's: the engine skill still counts.
export function pastaSoComLog(raiz, nome) {
  if (!nomeDeSkillDoMotor(nome)) return false;
  const pasta = join(raiz, "Skills", nome);
  if (!existsSync(pasta)) return false;
  let itens;
  try { itens = readdirSync(pasta); } catch { return false; }
  return itens.every((n) => SO_DO_WORKSPACE.includes(n));
}

export function indiceDeSkills(raiz, texto) {
  const listadas = new Set();
  for (const linha of texto.split(/\r?\n/)) {
    const m = linha.match(/^\s*\|\s*`([^`]+)`\s*\|/);
    if (m) listadas.add(m[1]);
  }
  const visiveis = skillsDoMotor(raiz);
  let saida = texto;
  for (const nome of Object.keys(SKILLS_DO_MOTOR)) {
    if (listadas.has(nome) || !visiveis.includes(nome)) continue;
    const novo = linhaNaTabela(saida, `| \`${nome}\` | ${quandoDe(raiz, nome)} |`);
    if (novo === null) return texto;
    saida = novo;
  }
  return saida;
}
