// Per-VPS names: the engine is the same for every client, and what changes from machine to machine (service prefix,
// database project, data folder, branch prefix) comes from config/cliente.json in the workspace. Without the file,
// generic defaults apply. An invalid field takes the default and becomes an error in the monthly log; reading never throws.
// `ocultar` removes from the dashboard what the client does not use: screens listed in OCULTAVEIS leave the menu and the route returns 404; "telegram"
// leaves the map and Health (a client that does not talk over Telegram).
// `terminal: false` removes the owner's shell: no exec/process/Code Mode on the agent, files only in the private area and no
// Claude Code in the Chat. A value that is neither true nor false also removes it: whoever wrote the key wanted a choice, and the safe one applies.
// For running outside a dedicated VPS (the client's PC), where the shell reads the whole disk.
// `claudeSemTerminal: true` (desktop app) gives Claude Code back to the Chat even with `terminal: false`, without Bash and with
// files only in the conversation's worktree and the agent's folder (claudeNoChat; the mode is set in site/server/claude-code.mjs).
// `local: true` marks an installation on the client's PC (no VPS); `perfil` is the OpenClaw profile name (`~/.openclaw-<perfil>`),
// which BRAIN_PERFIL, when present, overrides; except in the local installation's services (ops/operations/service.mjs).
// `repos` (ops/claude-code/read-only.mjs and repos.mjs): `soLeitura` are third-party `owner/name` repos the chat only reads (push
// disabled, no gh, fetch done by the server); `donos` are the accounts whose repos a regular conversation accepts. Both empty: no
// read-only repo, and any valid `owner/name` that the person's gh/git can clone.
// `esperarTestes: true` (channel `main`, separate folders): the commit only goes out with `testes.yml` green on GitHub, without the 10 min wait.
// `voltarSozinho: true` (separate folders): a deploy that takes down the dashboard or the gateway rolls back to the previous commit. ops/operations/deploy.mjs.
// `modulos` turns on the phase 2 pieces, one by one ({ "pessoas": true }); anything not there, or not true, stays off. A new workspace
// starts with the ones in templates/workspace/config/cliente.json; an existing file is never completed from there.
import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { registrarErro } from "./errors.mjs";
import { raizDoWorkspace } from "./roots.mjs";
import { FUSO_PADRAO, fusoValido } from "./timezone.mjs";

export const MODULOS = Object.freeze([
  "pessoas", "fila", "whatsapp", "telegramMultipessoa", "memoriaProjetos", "coletaFontes",
  "entrevista", "voz", "rotinas", "promocaoMemoria", "contasClaude", "desenvolvedor", "telegramAgentes", "subagentes",
  // Turned on by the dashboard when someone connects their own WhatsApp (ops/connections/personal-whatsapp); `false` written by hand hides the connection.
  "whatsappPessoal", "rotinasEvento", "guardarSkill", "prospeccao",
  // Agent that watches a public GitHub repository (ops/open-source).
  "openSource",
]);

export const OCULTAVEIS = Object.freeze(["tela", "whatsapp", "telegram"]);

export const PADRAO_CLIENTE = Object.freeze({
  nome: "Brain",
  prefixoUnits: "brain-",
  rotuloMac: "dev.brain.",
  projetoBanco: "brain-banco",
  pastaDados: ".local/share/brain",
  prefixoBranch: "claude",
  canalMotor: "estavel",
  esperarTestes: false,
  voltarSozinho: false,
  usuarioSsh: null,
  ocultar: Object.freeze([]),
  terminal: true,
  claudeSemTerminal: false,
  local: false,
  perfil: null,
  idioma: "pt",
  // The timezone reader is ops/common/timezone.mjs. null: new installation, waiting for the timezone of the owner's device (site/public/timezone.mjs).
  fuso: FUSO_PADRAO,
  modulos: Object.freeze({}),
  repos: Object.freeze({ soLeitura: Object.freeze([]), donos: Object.freeze([]) }),
  // `donosMain`: owners whose card can go straight to main; `orgsBarradas`: owners that never do; `qaBarrado`: repos whose card stops
  // when it reaches QA (decision 1 of 10 Dec: a read-only repo waits for the test environment). Empty by default: the client says.
  // `sensivel` (optional): path prefixes that, when touched by a card, call for the full check (ops/pipeline/level.mjs).
  esteira: Object.freeze({ donosMain: Object.freeze([]), orgsBarradas: Object.freeze([]), qaBarrado: Object.freeze([]) }),
});

const texto = (v) => typeof v === "string" && v.trim() !== "";
const listaDeTextos = (v) => Array.isArray(v) && v.every(texto);
// Same format as the pipeline's `repoValido` (without importing the pipeline here): GitHub owner and name without "..", without a leading "-".
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const DONO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const slugs = (v) => Array.isArray(v) && v.every((s) => typeof s === "string" && SLUG.test(s) && !s.includes("..") && s.split("/")[1] !== ".");
const donos = (v) => Array.isArray(v) && v.every((d) => typeof d === "string" && DONO.test(d));
const REGRAS = {
  nome: texto,
  prefixoUnits: (v) => typeof v === "string" && /^[a-z][a-z0-9-]*-$/.test(v),
  rotuloMac: (v) => typeof v === "string" && /^[a-z][a-z0-9.-]*\.$/.test(v),
  projetoBanco: (v) => typeof v === "string" && /^[a-z0-9][a-z0-9_-]*$/.test(v),
  pastaDados: (v) => texto(v) && !posix.isAbsolute(v) && !/^[A-Za-z]:/.test(v) && !v.split(/[\\/]/).includes(".."),
  prefixoBranch: (v) => typeof v === "string" && /^[a-z0-9][a-z0-9-]*$/.test(v),
  canalMotor: (v) => v === "estavel" || v === "main",
  esperarTestes: (v) => typeof v === "boolean",
  voltarSozinho: (v) => typeof v === "boolean",
  terminal: (v) => typeof v === "boolean",
  claudeSemTerminal: (v) => typeof v === "boolean",
  local: (v) => typeof v === "boolean",
  perfil: (v) => typeof v === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(v),
  idioma: (v) => v === "pt" || v === "en",
  fuso: (v) => v === null || fusoValido(v),
  ocultar: (v) => Array.isArray(v) && v.every((x) => OCULTAVEIS.includes(x)),
  repos: (v) => v !== null && typeof v === "object" && !Array.isArray(v) && (v.soLeitura === undefined || slugs(v.soLeitura)) && (v.donos === undefined || donos(v.donos)),
  esteira: (v) => v !== null && typeof v === "object" && !Array.isArray(v) && listaDeTextos(v.donosMain) && listaDeTextos(v.orgsBarradas) && (v.qaBarrado === undefined || listaDeTextos(v.qaBarrado)) && (v.sensivel === undefined || listaDeTextos(v.sensivel)),
  usuarioSsh: (v) => v === null || (typeof v === "string" && /^[^@\s]+@[^@\s]+$/.test(v)),
};

const copiarRepos = (v) => ({ soLeitura: [...(v.soLeitura ?? [])], donos: [...(v.donos ?? [])] });
const copiarEsteira = (v) => ({ donosMain: [...v.donosMain], orgsBarradas: [...v.orgsBarradas], qaBarrado: [...(v.qaBarrado ?? PADRAO_CLIENTE.esteira.qaBarrado)], ...(v.sensivel && { sensivel: [...v.sensivel] }) });

export function lerCliente(raiz = raizDoWorkspace(), { registrar = registrarErro } = {}) {
  const { cliente, problemas } = analisarCliente(raiz);
  for (const { frase } of problemas) {
    try { registrar(raiz, { origem: "agente", tipo: "cliente-invalido", frase, unico: true }); } catch { /* log unavailable */ }
  }
  return cliente;
}

// What is wrong in config/cliente.json, one item per field replaced by the default ({ campo, frase }); `campo` is "arquivo"
// when the whole file is unusable. No file is not a problem. The watchdog and the dashboard's Health read this (ops/operations/watchdog.mjs).
export const problemasDoCliente = (raiz = raizDoWorkspace()) => analisarCliente(raiz).problemas;

// The problem in plain words, with the file and the field. `repos` and an unreadable file come first: with them the lock on read-only
// repos is off (repos.soLeitura empty), and that is security.
const CONSEQUENCIA = {
  repos: "a trava dos repos só leitura está desligada",
  esteira: "as regras da esteira (o que vai direto na main, o que nunca vai, o que trava no QA) voltaram ao padrão",
  modulos: "as peças com erro ficaram desligadas",
  terminal: "o terminal do dono ficou desligado",
};
export const campoDeSeguranca = (campo) => campo === "arquivo" || campo === "repos";
export function avisoDoCliente(campo) {
  if (campo === "arquivo") return "A config do cliente (config/cliente.json) não abre: tudo voltou ao padrão e a trava dos repos só leitura está desligada.";
  return `A config do cliente (config/cliente.json) tem um erro no campo ${campo}: ${CONSEQUENCIA[campo] ?? "ele voltou ao padrão"}.`;
}

function analisarCliente(raiz) {
  const problemas = [];
  const avisar = (campo, frase) => { if (!problemas.some((p) => p.campo === campo && p.frase === frase)) problemas.push({ campo, frase }); };
  let dado = {};
  try {
    dado = JSON.parse(readFileSync(join(raiz, "config", "cliente.json"), "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") avisar("arquivo", `config/cliente.json não é JSON válido: ${e.message}`);
    return { cliente: { ...PADRAO_CLIENTE }, problemas };
  }
  if (!dado || typeof dado !== "object" || Array.isArray(dado)) {
    avisar("arquivo", "config/cliente.json não é um objeto");
    return { cliente: { ...PADRAO_CLIENTE }, problemas };
  }
  const cliente = { ...PADRAO_CLIENTE };
  for (const [campo, valido] of Object.entries(REGRAS)) {
    if (!(campo in dado)) continue;
    if (valido(dado[campo])) cliente[campo] = campo === "esteira" ? copiarEsteira(dado[campo]) : campo === "repos" ? copiarRepos(dado[campo]) : dado[campo];
    else {
      if (campo === "terminal") cliente.terminal = false;
      avisar(campo, `config/cliente.json: ${campo} inválido (${JSON.stringify(dado[campo])}); vale ${JSON.stringify(cliente[campo])}`);
    }
  }
  cliente.modulos = lerModulos(dado.modulos, (frase) => avisar("modulos", frase));
  return { cliente, problemas };
}

function lerModulos(bruto, avisar) {
  if (bruto === undefined) return {};
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) {
    avisar(`config/cliente.json: modulos inválido (${JSON.stringify(bruto)}); vale tudo desligado`);
    return {};
  }
  const ligados = {};
  for (const [nome, valor] of Object.entries(bruto)) {
    if (!MODULOS.includes(nome)) avisar(`config/cliente.json: módulo desconhecido (${JSON.stringify(nome)}); ignorado`);
    else if (typeof valor !== "boolean") avisar(`config/cliente.json: modulos.${nome} não é true nem false (${JSON.stringify(valor)}); fica desligado`);
    else if (valor) ligados[nome] = true;
  }
  return ligados;
}

// The Chat has Claude Code: with a shell (terminal) or in the desktop app's no-shell mode.
export const claudeNoChat = (c) => c.terminal === true || c.claudeSemTerminal === true;

export const moduloLigado = (nome, raiz = raizDoWorkspace()) => lerCliente(raiz).modulos[nome] === true;

export const containerDoBanco = (c) => `${c.projetoBanco}-banco-1`;
export const pastaNavegador = (c, casa) => posix.join(casa, c.pastaDados, "navegador");
// Working folder of the Prospecting agent: search, screenshots and previews, outside git.
export const pastaDaProspeccao = (c, casa, agente) => posix.join(casa, c.pastaDados, "prospeccao", agente);
export const pastaNavegadorClaudeCode = (c, casa) => posix.join(casa, c.pastaDados, "navegador-claude-code");

// OpenClaw profile of this installation: BRAIN_PERFIL, otherwise cliente.json's, otherwise empty (default profile).
export function perfilDoOpenClaw({ env = process.env, raiz } = {}) {
  return env.BRAIN_PERFIL || lerCliente(raiz ?? raizDoWorkspace({ env })).perfil || "";
}
