// Which projects each agent sees. config/projetos-agentes.json: { "<agent>": ["slug", ...] }. An agent outside the file sees
// All, and that is how a new agent is born; in the file, it sees only those on the list (empty: none), and a new project does not get in by itself.
// Revy and the agent that runs the pipeline are fixed at All. The rule adds to the person's (podeVer, projetos.mjs): both
// have to allow. Every point that reads, lists, searches, writes or passes a project on asks here; none redoes the computation.
// When in doubt (unreadable file, unknown agent, no identity) it closes.
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { idValido, lerAgentes, REVY, tipoDoAgente } from "../agente/agentes.mjs";
import { dormirParado, ehObjeto, erro, gravarAtomico } from "../comum/util.mjs";
import { pegarTrava } from "./git-sync.mjs";
import { listarProjetos } from "./projetos.mjs";

export const ARQUIVO_PROJETOS_AGENTES = "config/projetos-agentes.json";
const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
// On Windows "pasta.", "pasta " and "pasta::$DATA" open the same folder under another name; elsewhere they are ordinary names.
const nomeEstranho = (s) => process.platform === "win32" && /[:<>"|?*]|[. ]$/.test(s);
const RAIZES = ["projects", "archives", "resources", "spaces", "skills"];

// A broken file throws: whoever bars closes, and whoever writes refuses instead of overwriting.
export function lerAcesso(raiz) {
  const arquivo = join(raiz, ARQUIVO_PROJETOS_AGENTES);
  let texto;
  try { texto = readFileSync(arquivo, "utf8"); } catch (e) { if (e.code === "ENOENT") return {}; throw e; }
  const dados = JSON.parse(texto);
  if (!ehObjeto(dados)) throw new Error(`${ARQUIVO_PROJETOS_AGENTES} deve ser um objeto.`);
  for (const [id, lista] of Object.entries(dados)) {
    if (!idValido(id) || !Array.isArray(lista) || lista.some((s) => typeof s !== "string")) throw new Error(`${ARQUIVO_PROJETOS_AGENTES}: entrada inválida (${id}).`);
  }
  return dados;
}

// Fixed at All because of what the agent is: Revy looks after everything, the pipeline needs git and the machine.
export const fixoDe = (id, ficha) => (id === REVY ? "revy" : tipoDoAgente(ficha) === "desenvolvedor" ? "esteira" : null);

// The slugs the agent sees; null: All.
export function projetosDoAgente(raiz, agente) {
  if (agente === REVY) return null;
  try {
    const registro = lerAgentes(raiz);
    if (typeof agente !== "string" || !Object.hasOwn(registro, agente)) return [];
    if (fixoDe(agente, registro[agente])) return null;
    const acesso = lerAcesso(raiz);
    return Object.hasOwn(acesso, agente) ? acesso[agente] : null;
  } catch { return []; }
}

// Nobody has a list: there is nothing to check, and everything goes on as before the rule. An unreadable file counts as "there is".
export const haRegra = (raiz) => { try { return Object.keys(lerAcesso(raiz)).length > 0; } catch { return true; } };

// `quem`: an agent, or the whole chain of a passed-on request (what everyone sees counts). With nobody: closes.
const corrente = (quem) => (Array.isArray(quem) ? quem : [quem]);
export function ehRestrito(raiz, quem) {
  const todos = corrente(quem);
  return !todos.length || todos.some((a) => projetosDoAgente(raiz, a) !== null);
}
const slugLiberado = (raiz, quem, slug) => corrente(quem).length > 0 && corrente(quem).every((a) => { const v = projetosDoAgente(raiz, a); return v === null || v.includes(slug); });

// Changes when what the chain sees changes; empty if everyone sees everything. Goes into the between-agents session name: one that already read a project
// does not go on with whoever does not see it.
export const marcaDoAcesso = (raiz, quem) => corrente(quem).map((a) => [a, projetosDoAgente(raiz, a)]).filter(([, l]) => l).map(([a, l]) => `${a}=${[...l].sort().join(",")}`).sort().join(";");

// The real path on disk, with each folder's canonical name (link, case and 8.3 alias resolved). What does not exist yet
// goes in as written, from the folder that exists. A broken link or a folder that does not open: null, cannot know.
function caminhoReal(raiz, rel) {
  const base = realpathSync.native(raiz), resto = [];
  for (let onde = join(raiz, rel); ; onde = dirname(onde)) {
    try { return relative(base, join(realpathSync.native(onde), ...resto)).split(sep).join("/"); } catch {
      let existe = true;
      try { lstatSync(onde); } catch (e) { existe = e.code !== "ENOENT" && e.code !== "ENOTDIR"; }
      if (existe || onde === dirname(onde)) return null;
      resto.unshift(basename(onde));
    }
  }
}

// The project a relative path touches. "": not a project one; null: cannot say (closes). The `_indice.md` of project
// folders passes, and whoever reads it removes the lines (filtrarLinks). The claude.ai harvest brings whole projects under another name:
// no restricted agent reads it. A loose folder or file in Projects/ that is not a project is not on anyone's list either.
function slugDoCaminho(caminho) {
  const segs = String(caminho).replaceAll("\\", "/").split("/").filter((s) => s && s !== ".").map((s) => s.toLowerCase());
  if (segs.some((s) => s === ".." || nomeEstranho(s))) return null;
  const [a, b] = segs;
  if (a === "resources" && b === "claude-projects") return null;
  const dentro = a === "projects" ? segs.slice(1) : a === "archives" && b === "projetos" ? segs.slice(2) : [];
  return !dentro.length || (dentro.length === 1 && dentro[0] === "_indice.md") ? "" : dentro[0];
}

// `caminho` is relative to the workspace ("Projects/obra/x.md") or just the slug.
export function agenteVe(raiz, quem, caminho) {
  if (!ehRestrito(raiz, quem)) return true;
  if (typeof caminho !== "string") return false;
  if (SLUG.test(caminho) && !RAIZES.includes(caminho)) caminho = `Projects/${caminho}`;
  const passa = (rel) => { const slug = rel === null ? null : slugDoCaminho(rel); return slug === "" || (slug !== null && slugLiberado(raiz, quem, slug)); };
  try { return passa(caminho) && passa(caminhoReal(raiz, caminho)); } catch { return false; }
}

// The current projects the agent does not see (active ones).
export const projetosFora = (raiz, quem) => listarProjetos(raiz).map((p) => p.slug).filter((s) => !slugLiberado(raiz, quem, s));

// Who asks, so podeVer adds the agent's rule to the person's in everything running inside `fn`. The brain MCP opens
// one per call; the dashboard and timer, which speak for the owner, open none. Empty `quem` is a request without identity: closes.
const pedido = new AsyncLocalStorage();
export const comAgente = (quem, fn) => pedido.run({ quem: quem ?? [] }, fn);
export const quemPede = () => pedido.getStore()?.quem;
export const veNoPedido = (raiz, caminho) => { const p = pedido.getStore(); return !p || agenteVe(raiz, p.quem, caminho); };
export const restritoNoPedido = (raiz) => { const p = pedido.getStore(); return Boolean(p) && ehRestrito(raiz, p.quem); };
// What a restricted request may see of things owned by a single agent (routine, conversation): it is theirs, and the project, if any, is on the list.
export function doAgenteNoPedido(raiz, { agente, projeto }) {
  const p = pedido.getStore();
  if (!p || !ehRestrito(raiz, p.quem)) return true;
  const restritos = corrente(p.quem).filter((a) => ehRestrito(raiz, a));
  return restritos.length > 0 && restritos.every((a) => a === (agente ?? REVY)) && (!projeto || agenteVe(raiz, p.quem, projeto));
}

// ---------------------------------------------------------------------------
// Gravar
// ---------------------------------------------------------------------------
const TRAVA = "estado/projetos-agentes.lock";
const ESPERA_MS = 20, TENTATIVAS = 100;
// Reads and writes holding the lock: two tabs, or the dashboard and the timer, do not erase each other's change.
function comTrava(raiz, fn) {
  const trava = join(raiz, TRAVA);
  mkdirSync(dirname(trava), { recursive: true });
  // On Windows, opening a lock another process is deleting gives EPERM: it is the same wait.
  const pegar = () => { try { return pegarTrava(trava, Date.now(), 10_000); } catch (e) { if (["EPERM", "EACCES", "EBUSY"].includes(e.code)) return false; throw e; } };
  for (let i = 0; !pegar(); i++) {
    if (i >= TENTATIVAS) throw erro(503, "Outra mudança em quem vê os projetos ainda está gravando. Tente de novo.");
    dormirParado(ESPERA_MS);
  }
  try { return fn(); } finally { rmSync(trava, { force: true }); }
}
function lerParaGravar(raiz) {
  try { return lerAcesso(raiz); } catch { throw erro(409, "O arquivo de quem vê cada projeto (config/projetos-agentes.json) está com erro. Corrija e salve de novo; nada foi salvo."); }
}
// Returns the relative path, for the commit, or null if nothing changed.
function gravar(raiz, antes, depois) {
  const texto = (v) => JSON.stringify(Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, l]) => [id, [...new Set(l)].sort()])), null, 2);
  if (texto(antes) === texto(depois)) return null;
  gravarAtomico(join(raiz, ARQUIVO_PROJETOS_AGENTES), `${texto(depois)}\n`);
  return ARQUIVO_PROJETOS_AGENTES;
}

function exigirMudavel(registro, agente) {
  if (typeof agente !== "string" || !Object.hasOwn(registro, agente)) throw erro(400, "Esse agente não existe mais.");
  if (fixoDe(agente, registro[agente])) throw erro(409, "Esse agente vê todos os projetos, e isso não muda.");
}
const exigirProjeto = (ativos, slug) => { if (typeof slug !== "string" || !ativos.includes(slug)) throw erro(400, "Esse projeto não existe mais."); };

// Changes go on top of what is written now, all or none. Whoever was on All and loses a project gets the
// list of the other active projects; an archived one does not go in, because the screen does not show it.
function mudar(raiz, mudancas) {
  const registro = lerAgentes(raiz), ativos = listarProjetos(raiz).map((p) => p.slug), vistas = new Map();
  for (const { agente, projeto, ve } of mudancas) {
    exigirMudavel(registro, agente);
    exigirProjeto(ativos, projeto);
    if (typeof ve !== "boolean") throw erro(400, "Mudança inválida.");
    const chave = `${agente}/${projeto}`;
    if (vistas.has(chave) && vistas.get(chave) !== ve) throw erro(400, "A mesma mudança veio com valores opostos.");
    vistas.set(chave, ve);
  }
  return comTrava(raiz, () => {
    const antes = lerParaGravar(raiz), depois = { ...antes }, viraram = new Set();
    for (const { agente, projeto, ve } of mudancas) {
      if (!Object.hasOwn(depois, agente)) { if (ve) continue; viraram.add(agente); depois[agente] = ativos; }
      depois[agente] = ve ? [...depois[agente], projeto] : depois[agente].filter((s) => s !== projeto);
    }
    return { arquivo: gravar(raiz, antes, depois), virouEscolhidos: [...viraram] };
  });
}
const listaDe = (v) => { if (!Array.isArray(v) || v.some((m) => !ehObjeto(m))) throw erro(400, "As mudanças devem ser uma lista."); return v; };
// The two sides of the same list: the project says which agents see it; the agent says which projects it sees.
export const definirNoProjeto = (raiz, projeto, mudancas) => { exigirProjeto(listarProjetos(raiz).map((p) => p.slug), projeto); return mudar(raiz, listaDe(mudancas).map(({ agente, ve }) => ({ agente, projeto, ve }))); };
export const definirNoAgente = (raiz, agente, mudancas) => { exigirMudavel(lerAgentes(raiz), agente); return mudar(raiz, listaDe(mudancas).map(({ projeto, ve }) => ({ agente, projeto, ve }))); };

// The agent's whole list: "todos" removes the entry; a list replaces the one there was.
export function definirAcesso(raiz, agente, projetos) {
  exigirMudavel(lerAgentes(raiz), agente);
  if (projetos !== "todos") {
    if (!Array.isArray(projetos)) throw erro(400, "Os projetos devem ser uma lista.");
    const ativos = listarProjetos(raiz).map((p) => p.slug);
    for (const slug of projetos) exigirProjeto(ativos, slug);
  }
  return comTrava(raiz, () => {
    const antes = lerParaGravar(raiz), { [agente]: _antiga, ...resto } = antes;
    return { arquivo: gravar(raiz, antes, projetos === "todos" ? resto : { ...resto, [agente]: projetos }) };
  });
}

// A deleted agent leaves the file: another with the same id is born on All.
export const esquecerAgente = (raiz, agente) => definirSemConferir(raiz, (acesso) => { const { [agente]: _fora, ...resto } = acesso; return resto; });
// A project recreated with a slug that was another's is a new project: it leaves the lists before existing.
export const esquecerProjeto = (raiz, slug) => definirSemConferir(raiz, (acesso) => Object.fromEntries(Object.entries(acesso).map(([id, l]) => [id, l.filter((s) => s !== slug)])));
function definirSemConferir(raiz, fn) {
  if (!existsSync(join(raiz, ARQUIVO_PROJETOS_AGENTES))) return null;
  return comTrava(raiz, () => { const antes = lerParaGravar(raiz); return gravar(raiz, antes, fn(antes)); });
}
