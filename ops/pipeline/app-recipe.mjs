// How a repo's app opens in the browser (the "Open the app" button): the recipe QA writes in `app.json` after starting the app, or the one that
// comes from the repo's simple cases. Kept per repo in estado/apps/<owner>__<name>/receita.json, outside git: card cleanup does not take it.
// The commands are of the same kind as the card tests: repo code, run in the closed environment (open-app.mjs). The validation here guarantees the
// shape (one line, size, no hidden character), not that the command is good.
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pastaApps, pastaEsteira } from "../common/paths.mjs";
import { soVisivel } from "../common/invisible.mjs";
import { ehObjeto, gravarAtomico, lerJson } from "../common/util.mjs";
import { ehOBrain, repoValido } from "./config.mjs";
import { preparoDoPacote } from "./programming-languages.mjs";

export const ARQUIVO_DA_RECEITA = "app.json";
const MAX_ARQUIVO = 16 * 1024, MAX_COMANDO = 2000, MAX_CAMINHO = 300, MAX_ACESSO = 200, MAX_ACESSOS = 5;

// What QA reads (stages.mjs). A single block, so the stage does not have two versions of the format.
export const pedirReceita = (pasta) => [
  `Depois de provar que a app sobe, grave ${join(pasta, ARQUIVO_DA_RECEITA)}: com ele o dono abre a app num clique, sem terminal, quando o card entrar na main. Só JSON, neste formato:`,
  '{ "preparo": "<instala o que falta e cria o banco; \\"\\" se nada>", "comando": "./rodar.sh --porta {porta}", "caminho": "/", "acesso": [{ "usuario": "helena", "senha": "exemplo-2026" }] }',
  "`comando` sobe a app e fica rodando, escutando só em 127.0.0.1 na porta {porta} (a mesma vai em PORT, e HOST é 127.0.0.1): a que atende em 0.0.0.0 o painel fecha, porque a rede inteira a usaria sem entrar. O dono a vê por outro endereço, então ela aceita os nomes localhost e 127.0.0.1 com qualquer porta e monta link absoluto com o Host do pedido, nunca com localhost:{porta}. Os dois comandos têm uma linha, partem da raiz de um clone limpo do repo, rodam no sh (Git Bash no Windows), não fazem pergunta e podem rodar de novo por cima dos dados da vez anterior. `acesso`: só os logins de exemplo que a própria app documenta, nunca uma senha de verdade; sem eles, []. Se o projeto não abre no navegador, grave só { \"abre\": false }. Rode esses mesmos comandos uma vez antes de gravar.",
].join("\n");

const umaLinha = (v, max) => typeof v === "string" && v.length <= max && soVisivel(v) === v && !/[\n\t]/.test(v);
const CAMPOS = new Set(["abre", "preparo", "comando", "caminho", "acesso"]);

/** The checked recipe: { abre: false }, { preparo, comando, caminho, acesso } or null if not valid. */
export function validarReceita(d) {
  if (!ehObjeto(d) || Object.keys(d).some((k) => !CAMPOS.has(k))) return null;
  if (d.abre === false) return Object.keys(d).length === 1 ? { abre: false } : null;
  if (d.abre !== undefined && d.abre !== true) return null;
  const { preparo = "", comando, caminho = "/", acesso = [] } = d;
  if (!umaLinha(comando, MAX_COMANDO) || !comando.trim() || !(preparo === null || umaLinha(preparo, MAX_COMANDO))) return null;
  // "//x" and "/\x" are another site's address to the browser.
  if (!umaLinha(caminho, MAX_CAMINHO) || !/^\/(?![/\\])[^\s\\]*$/.test(caminho)) return null;
  if (!Array.isArray(acesso) || acesso.length > MAX_ACESSOS) return null;
  const contas = acesso.map((a) => (ehObjeto(a) && Object.keys(a).every((k) => k === "usuario" || k === "senha") && umaLinha(a.usuario, MAX_ACESSO) && a.usuario.trim() && (a.senha === undefined || umaLinha(a.senha, MAX_ACESSO)) ? { usuario: a.usuario, senha: a.senha ?? "" } : null));
  if (contas.includes(null)) return null;
  return { preparo: (preparo ?? "").trim(), comando: comando.trim(), caminho, acesso: contas };
}

// Only a regular, small file: whoever writes the card folder is the model.
function lerArquivoCurto(arquivo) {
  let f = null;
  try {
    if (!lstatSync(arquivo).isFile()) return null;
    f = openSync(arquivo, "r");
    const { size } = fstatSync(f);
    if (size > MAX_ARQUIVO) return null;
    const b = Buffer.alloc(size);
    return b.toString("utf8", 0, readSync(f, b, 0, size, 0));
  } catch { return null; } finally { if (f !== null) closeSync(f); }
}
/** The recipe QA left in the card folder, or null (no file, malformed, big). */
export function lerReceitaDoCard(raiz, numero) {
  const texto = lerArquivoCurto(join(pastaEsteira(raiz), String(Number(numero)), ARQUIVO_DA_RECEITA));
  try { return texto === null ? null : validarReceita(JSON.parse(texto.replace(/^\uFEFF/, ""))); } catch { return null; }
}

// ---------- the simple cases, without a recipe ----------

// The script that starts the app, with the port in the form its tool understands. The others read PORT.
// Only when it is the start of the script: with `concurrently "vite" ...` the port would go to concurrently.
const NO_COMECO = (ferramenta) => new RegExp(`^(?:cross-env\\s+)?(?:\\w+=\\S+\\s+)*${ferramenta}(?=\\s|$)`);
const PORTA_NA_LINHA = [
  [NO_COMECO("vite"), "--port {porta} --strictPort --host 127.0.0.1"],
  [NO_COMECO("astro"), "--port {porta} --host 127.0.0.1"],
  [NO_COMECO("next"), "-p {porta} -H 127.0.0.1"],
  [NO_COMECO("ng serve"), "--port {porta} --host 127.0.0.1"],
];
/** The recipe of an app that opens the usual way: package.json with `dev` or `start`, or a loose index.html. Otherwise, null. */
export function detectarReceita(pasta) {
  const pkg = lerJson(join(pasta, "package.json"));
  const script = ehObjeto(pkg?.scripts) ? ["dev", "start"].find((s) => typeof pkg.scripts[s] === "string" && pkg.scripts[s].trim()) : null;
  if (script) {
    const { gerenciador, preparo } = preparoDoPacote(pasta, pkg), extra = PORTA_NA_LINHA.find(([re]) => re.test(pkg.scripts[script].trim()))?.[1];
    return { preparo, comando: `${gerenciador} run ${script}${extra ? `${gerenciador === "npm" ? " --" : ""} ${extra}` : ""}`, caminho: "/", acesso: [], detectada: true };
  }
  // With package.json and no script, index.html is usually the source of a build, not the finished page.
  if (!pkg && existsSync(join(pasta, "index.html"))) return { estatico: true, preparo: "", comando: "", caminho: "/", acesso: [], detectada: true };
  return null;
}

// ---------- per repo ----------

export const chaveDoRepo = (repo) => { const r = repoValido(repo); return r ? r.toLowerCase().replace("/", "__") : null; };
export const pastaDoApp = (raiz, repo) => { const k = chaveDoRepo(repo); return k ? join(pastaApps(raiz), k) : null; };
const arquivoDoRepo = (raiz, repo) => { const p = pastaDoApp(raiz, repo); return p ? join(p, "receita.json") : null; };

/** The repo's saved recipe, with `numero` (the card it came from), or null. */
export function receitaDoRepo(raiz, repo) {
  const a = arquivoDoRepo(raiz, repo), d = a ? lerJson(a) : null;
  if (!ehObjeto(d)) return null;
  const { numero, detectada, estatico, ...resto } = d;
  if (estatico === true) return { estatico: true, preparo: "", comando: "", caminho: "/", acesso: [], detectada: true, numero };
  const r = validarReceita(resto);
  return r ? { ...r, ...(detectada === true && { detectada: true }), numero } : null;
}

/**
 * The card entered main: saves its recipe for the repo. QA's beats the detected one, and that of an earlier card. "Does not open" only
 * counts while the repo has no recipe: a card that does not touch the screen does not erase the one that already opens the app. Returns the one that stood.
 */
export function guardarReceita({ raiz, card, codigo = null }) {
  const arquivo = arquivoDoRepo(raiz, card?.repo);
  if (!arquivo || ehOBrain(card.repo)) return null;
  const antes = receitaDoRepo(raiz, card.repo), abria = antes && antes.abre !== false;
  const doCard = lerReceitaDoCard(raiz, card.numero);
  const nova = doCard && !(doCard.abre === false && abria) ? doCard : !antes || antes.detectada ? (codigo ? detectarReceita(codigo) : null) : null;
  if (!nova) return antes;
  gravarAtomico(arquivo, `${JSON.stringify({ ...nova, numero: card.numero }, null, 2)}\n`, 0o600);
  return { ...nova, numero: card.numero };
}

// The owner asked the Developer to fix the app, or to find out how to open it: { tipo: "arrumar" | "descobrir", numero }. Holds until it opens
// again or another card enters. While it holds, the repo's QA writes the recipe even on a card without a screen: the fix may be only that.
const arquivoDoPedido = (raiz, repo) => { const p = pastaDoApp(raiz, repo); return p ? join(p, "pedido.json") : null; };
export function pedidoDoRepo(raiz, repo) {
  const a = arquivoDoPedido(raiz, repo), d = a ? lerJson(a) : null;
  return ehObjeto(d) && ["arrumar", "descobrir"].includes(d.tipo) && Number.isSafeInteger(d.numero) ? { tipo: d.tipo, numero: d.numero } : null;
}
export function guardarPedido(raiz, repo, pedido) {
  const a = arquivoDoPedido(raiz, repo);
  if (!a) return;
  if (pedido) gravarAtomico(a, `${JSON.stringify(pedido)}\n`, 0o600); else rmSync(a, { force: true });
}
