// Config of the pipeline (request -> PR) of the Developer agent: stages, brakes, models and the repo, push, main and brain rules.
import { spawnSync } from "node:child_process";
import { erro, ehObjeto as objeto } from "../common/util.mjs";
import { CLAUDE_CODE, CLAUDE_CODE_DEEPSEEK, CLAUDE_CODE_EMBER, SEM_CHAVE_DO_DEEPSEEK, ehClaudeCodeOpencode, nomeDaVersao, temClaudeCodeDeepseek, seletorDoTipo, versaoDoClaude } from "../agent/model.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { nivelDo } from "./level.mjs";

export const ETAPAS = Object.freeze(["grill", "produto", "design", "dev", "qa", "review", "seguranca"]);
export const ESTEIRA_PADRAO = Object.freeze({
  etapas: Object.freeze({ grill: true, produto: true, design: true, dev: true, qa: true, review: true, seguranca: true }),
  freios: Object.freeze({ voltas: 5, semProgresso: 2, mesmaFalha: 3 }),
});
// `freios.processos` is the cap of background cards written by hand; without it, the computer decides (machine-limits.mjs). Saving an agent
// used to write the old default into the block, so this value means nobody chose.
const PROCESSOS_SEM_ESCOLHA = 3;
// How many tickets of the same batch Dev does in a single loop (`freios.ticketsJuntos`, not on screen and not in the saved default: only
// whoever writes by hand in agentes.json changes it). Each one is one more subagent in the VPS memory.
export const TICKETS_JUNTOS = 2;
// The maximum of `freios.ticketsJuntos`: the helper cap of the card stage follows this number (claude-code.mjs).
export const TICKETS_JUNTOS_MAX = 6;

// GitHub owner/name. The name does not start with "-" (it would become a git option in the clone folder); `repoValido` also bars
// "." and "..", which would become a path.
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const MAX_DONO = 39, MAX_NOME = 100;
const FREIOS_MAX = { voltas: 20, semProgresso: 20, mesmaFalha: 20, processos: 10, ticketsJuntos: TICKETS_JUNTOS_MAX };

// `chat`: the agent conversation is a chat that creates and follows cards (tasks-tools.mjs), instead of each conversation being a card.
// `terminal`: that chat also runs commands on the machine (terminalDoChat, tasks-tools.mjs).
// Both are on without the key; `false` turns them off, and so does any value that is not a boolean, without an error: a typo here must not take
// the whole block to the default, which would turn them back on.
// `v.repos` (the repo list that existed until 11 Dec) is ignored in any format and disappears on the next Save.
export function validarEsteira(v) {
  if (v === undefined) return structuredClone(ESTEIRA_PADRAO);
  if (!objeto(v)) throw erro(400, "A esteira deve ser um objeto.");
  const etapas = { ...ESTEIRA_PADRAO.etapas };
  if (v.etapas !== undefined) {
    if (!objeto(v.etapas)) throw erro(400, "As etapas da esteira devem ser um objeto.");
    for (const [k, on] of Object.entries(v.etapas)) {
      if (!ETAPAS.includes(k)) throw erro(400, `Etapa desconhecida: ${k}.`);
      if (typeof on !== "boolean") throw erro(400, `A etapa ${k} deve ser ligada ou desligada.`);
      etapas[k] = on;
    }
  }
  const freios = { ...ESTEIRA_PADRAO.freios };
  if (v.freios !== undefined) {
    if (!objeto(v.freios)) throw erro(400, "Os freios da esteira devem ser um objeto.");
    for (const [k, n] of Object.entries(v.freios)) {
      if (!(k in FREIOS_MAX)) throw erro(400, `Freio desconhecido: ${k}.`);
      if (!Number.isInteger(n) || n < 1 || n > FREIOS_MAX[k]) throw erro(400, `O freio ${k} deve ser um inteiro de 1 a ${FREIOS_MAX[k]}.`);
      if (k === "processos" && n === PROCESSOS_SEM_ESCOLHA) continue;
      freios[k] = n;
    }
  }
  return { etapas, freios, ...(v.chat === true && { chat: true }), ...desligados(v) };
}
// The switches someone turned off by hand: they hold even when the rest of the block is invalid and takes the default (esteiraLida, agents.mjs).
export const desligados = (v) => Object.fromEntries(["chat", "terminal"].filter((k) => objeto(v) && v[k] !== undefined && v[k] !== true).map((k) => [k, false]));

const donoDe = (repo) => String(repo).split("/")[0].toLowerCase();

// Every slug that comes from the owner (request, reply, route) goes through here before any gh or git: GitHub owner/name, without
// space, option, path or another host. Returns the trimmed slug, or null.
export function repoValido(slug) {
  if (typeof slug !== "string") return null;
  const s = slug.trim();
  if (!REPO.test(s) || s.includes("..")) return null;
  const [dono, nome] = s.split("/");
  return dono.length <= MAX_DONO && nome.length <= MAX_NOME && nome !== "." ? s : null;
}

// Push of the card branch: the server gh writes to the repo and it is not archived. Public or private, of any owner.
// `alcance`: what ciclo.alcancaRepo returned ({ ok, permissao, arquivado, ... } or { erro }).
export const ESCRITA = Object.freeze(["ADMIN", "MAINTAIN", "WRITE"]);
export function repoRecebePush(alcance) {
  return alcance?.ok === true && ESCRITA.includes(alcance.permissao) && alcance.arquivado !== true;
}
export const MSG_REPO_RECUSADO = (repo, alcance) => alcance?.arquivado === true
  ? `O repo ${repo} está arquivado no GitHub: não sai PR.`
  : `O GitHub do servidor não pode empurrar para ${repo} (permissão: ${alcance?.permissao || "desconhecida"}).`;

// "Send to main" is the only rule that still uses `donosMain` and `orgsBarradas` (config/cliente.json): the push of the card
// branch only looks at the GitHub permission (`repoRecebePush`).
export function podeMandarNaMain(repo, regras) {
  const dono = donoDe(repo);
  if (!dono || !String(repo).includes("/")) return false;
  if ((regras?.orgsBarradas ?? []).some((o) => String(o).toLowerCase() === dono)) return false;
  return (regras?.donosMain ?? []).some((d) => String(d).toLowerCase() === dono);
}

// Card model and effort, saved at creation: the same `claude` ones as the conversation selector. Claude Code runs on the card's
// account, without --model; Claude Code (DeepSeek) only exists with the OpenCode key in the environment. OpenClaw (DeepSeek V4.1
// Flash) does not get in: the pipeline is the `claude` CLI in a worktree.
const DA_ESTEIRA = [CLAUDE_CODE_DEEPSEEK, CLAUDE_CODE_EMBER, CLAUDE_CODE];
// The New request list is the Developer selector's (seletorDoTipo), only with what runs: a single list for every agent.
export const modelosDaEsteira = (env = process.env) =>
  seletorDoTipo("desenvolvedor", { env }).modelos.filter((m) => m.disponivel).map(({ ref, nome, esforcos, padrao }) => ({ ref, nome, esforcos, padrao }));
// Without a model, Claude Code; without effort, the model default. The rest gives 400.
export function escolhaDoCard({ modelo, esforco } = {}, env = process.env) {
  const ref = modelo ?? CLAUDE_CODE.ref;
  const m = versaoDoClaude(ref) ? CLAUDE_CODE : DA_ESTEIRA.find((x) => x.ref === ref);
  if (!m) throw erro(400, "Modelo inválido.");
  if (ehClaudeCodeOpencode(m.ref) && !temClaudeCodeDeepseek(env)) throw erro(400, SEM_CHAVE_DO_DEEPSEEK);
  const e = esforco ?? m.padrao;
  if (!m.esforcos.includes(e)) throw erro(400, "Esforço indisponível para esse modelo.");
  return { modelo: ref, esforco: e };
}
// The efforts the card model accepts: those of the pipeline model, or Claude Code's (old card without a model or with an alias).
export const esforcosDoCard = (modelo) => [...(DA_ESTEIRA.find((m) => m.ref === modelo) ?? CLAUDE_CODE).esforcos];
// The effort name as the selector shows it (site/public/conversation.js), capitalized.
const NOMES_DO_ESFORCO = { off: "Sem raciocínio", minimal: "Mínimo", low: "Baixo", medium: "Médio", high: "Alto", xhigh: "Muito alto", max: "Máximo" };
export const nomeDoEsforco = (e) => NOMES_DO_ESFORCO[e] ?? String(e);
// QA below careful runs with medium effort when the card's is higher. An old card without effort stays as is.
// `mecanico`: the ticket of the Dev loop has the mark (Mecânico). It goes down to medium like QA; it never goes up.
export function esforcoDaEtapa(card, etapa, { mecanico = false } = {}) {
  if (!(etapa === "qa" || (etapa === "dev" && mecanico)) || nivelDo(card) === "cuidadosa") return card.esforco;
  const { esforcos } = DA_ESTEIRA.find((m) => m.ref === card.modelo) ?? CLAUDE_CODE;
  const medio = esforcos.indexOf("medium");
  return medio >= 0 && esforcos.indexOf(card.esforco) > medio ? "medium" : card.esforco;
}
// Grill, QA, review and security run on Sonnet; dev stays on the card model. Only applies to a card on the account's Claude Code (no model,
// `claude-code` or a version of it, `claude-code:haiku`): whoever chose DeepSeek, Ember or an old alias keeps theirs. `undefined` = without `--model`, like today.
// `light`: a Dev round that only corrects small findings (small-fix.mjs) goes to Sonnet too.
export function modeloDaEtapa(card, etapa, { light = false } = {}) {
  const daConta = !card.modelo || versaoDoClaude(card.modelo) !== null;
  return daConta && (["grill", "qa", "review", "seguranca"].includes(etapa) || (etapa === "dev" && light)) ? "sonnet" : card.modelo;
}
// `claude --model` aliases of cards from before 11 Dec: they keep running with them, but they are no longer offered.
export const ALIASES_ANTIGOS = Object.freeze(["fable", "opus", "sonnet", "haiku"]);
export const aliasAntigo = (m) => ALIASES_ANTIGOS.includes(m);
// The name the locked selector shows. An old card without a model ran on the account's Claude Code; with an alias, say which.
export function nomeDoModeloDoCard(modelo) {
  if (modelo === CLAUDE_CODE_DEEPSEEK.ref) return CLAUDE_CODE_DEEPSEEK.nome;
  if (modelo === CLAUDE_CODE_EMBER.ref) return CLAUDE_CODE_EMBER.nome;
  const versao = versaoDoClaude(modelo)?.versao;
  if (versao) return nomeDaVersao(versao);
  if (aliasAntigo(modelo)) return `${CLAUDE_CODE.nome} (${modelo[0].toUpperCase()}${modelo.slice(1)})`;
  return CLAUDE_CODE.nome;
}

// Repos the request names without doubt, in text order and without repeats (case-insensitive):
// - a GitHub URL (https://github.com/owner/name, with or without .git, /pull/<n>, /tree/...) always counts;
// - a loose owner/name only counts with `owner` in `conhecidos` and surrounded by space, punctuation or backtick. A file path
//   (site/public/conversation.js) and owner/name of an unknown owner do not count.
// Every result goes through `repoValido`.
const URL_GITHUB = /(?<![A-Za-z0-9.-])(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)/gi;
const BORDA = String.raw`\s()\[\]{}"'\x60<>,;:!?*`;
const SOLTO = new RegExp(String.raw`(?<=^|[${BORDA}])([A-Za-z0-9-]+)\/([A-Za-z0-9._-]*[A-Za-z0-9_-])(?=$|[${BORDA}]|\.+(?:$|[${BORDA}]))`, "g");
export function reposDoPedido(texto, { conhecidos = [] } = {}) {
  const t = String(texto ?? "");
  const donos = new Set((conhecidos ?? []).map((d) => String(d).toLowerCase()));
  const achados = [];
  for (const m of t.matchAll(URL_GITHUB)) achados.push({ i: m.index, slug: `${m[1]}/${m[2].replace(/\.+$/, "").replace(/\.git$/i, "")}` });
  for (const m of t.matchAll(SOLTO)) if (donos.has(m[1].toLowerCase())) achados.push({ i: m.index, slug: `${m[1]}/${m[2]}` });
  const vistos = new Set(), slugs = [];
  for (const { slug } of achados.sort((a, b) => a.i - b.i)) {
    const s = repoValido(slug);
    if (!s || vistos.has(s.toLowerCase())) continue;
    vistos.add(s.toLowerCase()); slugs.push(s);
  }
  return slugs;
}

// Repo in `esteira.qaBarrado` (cliente.json): the card locks on reaching QA and the stage never starts (decision 1 of 10 Dec).
// Returns the reason for the card, or null outside the list. The pipeline's `iniciar` is the user.
export function qaBarrado(repo, regras) {
  const alvo = String(repo ?? "").toLowerCase();
  const achado = alvo ? (regras?.qaBarrado ?? []).find((r) => String(r).toLowerCase() === alvo) : undefined;
  if (!achado) return null;
  const nome = String(achado).split("/").pop();
  return `O QA do ${nome} precisa do ambiente de teste na VPS (ponto 6 do spec de 8 dez), que ainda não existe. Quando existir, tire o repo de esteira.qaBarrado em config/cliente.json e clique em Retomar.`;
}

// The brain is the workspace's own repo: the "owner/name" slug comes from its origin remote, read once. Without a readable remote,
// nothing is the brain (and warns once). `definirBrain(slug)` swaps the value (test); `definirBrain()` goes back to reading from git.
let brainSlug;
export function definirBrain(slug) { brainSlug = slug === undefined ? undefined : slug === null ? null : String(slug).toLowerCase(); }
// github.com address over https or ssh (ssh.github.com port 443 too), or the ssh host alias: `git@github-x:owner/name.git`,
// a name without a dot, which ~/.ssh/config swaps for the real host. A single letter is a Windows drive, not a host.
const DO_GITHUB = /github\.com(?::\d+(?=\/))?[:/]+([^/\s:]+)\/([^/\s]+?)(?:\.git)?\/?$/i;
const DE_APELIDO = /^(?:ssh:\/\/(?:[^@/\s]+@)?[\w-]{2,}(?::\d+)?\/+|(?:[^@/\s:]+@)?[\w-]{2,}:(?!\/))([^/\s:]+)\/([^/\s]+?)(?:\.git)?\/?$/i;
export function slugDoRemote(url) {
  const u = String(url ?? "").trim(), m = DO_GITHUB.exec(u) ?? DE_APELIDO.exec(u);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}
function brainDoWorkspace() {
  if (brainSlug !== undefined) return brainSlug;
  let slug = null;
  try {
    const r = spawnSync("git", ["-C", raizDoWorkspace(), "remote", "get-url", "origin"], { encoding: "utf8", timeout: 5000 });
    if (r.status === 0) slug = slugDoRemote(r.stdout);
  } catch { /* without git: falls to the warning */ }
  if (!slug) console.warn("esteira: não consegui ler o remote origin do workspace; nenhum repo conta como o brain");
  return (brainSlug = slug);
}
export function ehOBrain(repo, { brain } = {}) {
  if (typeof repo !== "string") return false;
  const alvo = brain === undefined ? brainDoWorkspace() : brain && String(brain).toLowerCase();
  return !!alvo && repo.toLowerCase() === alvo;
}
