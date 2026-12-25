// Event routine: the trigger instead of the time. Here only the shape of trigger and executor; who queries
// the source and runs the items are the other files in this folder.
import { ehLeituraComposio } from "../approval/approval.mjs";
import { ID_CONTA, ehObjeto as objeto } from "../common/util.mjs";
import { lerContas, NOME as NOME_CONTA } from "../claude-code/accounts.mjs";
import { repoValido } from "../pipeline/config.mjs";
import { ehDono } from "../connections/composio-owners.mjs";
import { nomeToolkit } from "../connections/composio.mjs";
import { REVY } from "../agent/agents.mjs";
import { acharSegredos } from "../company/git-sync.mjs";

const CAMINHO = /^[A-Za-z_][\w.]{0,80}$/;
const TOOLKIT = /^[A-Z][A-Z0-9_]{1,40}$/;
const ALVOS_GITHUB = ["prs", "issues"];
const CAMPOS = {
  github: ["tipo", "alvo", "consulta", "semRascunho", "semBot"],
  composio: ["tipo", "toolkit", "tool", "args", "lista", "campoId", "resumo", "conta"],
};

export const ehDeEvento = (cron) => objeto(cron?.gatilho);

function soCampos(obj, permitidos, nome) {
  // The field name comes from the model: it may be a secret pasted as a key. It does not come back whole in the error.
  for (const k of Object.keys(obj)) if (!permitidos.includes(k)) throw new Error(`${nome}: campo "${acharSegredos(k).length ? "(campo com segredo)" : k.slice(0, 40)}" não existe`);
}

// Returns the normalized trigger or throws Error with the cause in Portuguese.
export function validarGatilho(gatilho) {
  if (!objeto(gatilho)) throw new Error("o gatilho precisa ser um objeto");
  const campos = CAMPOS[gatilho.tipo];
  if (!campos) throw new Error('o tipo do gatilho precisa ser "github" ou "composio"');
  soCampos(gatilho, campos, "gatilho");
  if (gatilho.tipo === "github") {
    if (!ALVOS_GITHUB.includes(gatilho.alvo)) throw new Error('o alvo do gatilho do GitHub precisa ser "prs" ou "issues"');
    const c = gatilho.consulta;
    if (typeof c !== "string" || c.length < 1 || c.length > 256) throw new Error("a consulta do GitHub precisa ter de 1 a 256 caracteres");
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(c)) throw new Error("a consulta do GitHub não pode ter caractere de controle");
    if (c.startsWith("-")) throw new Error('a consulta do GitHub não pode começar por "-"');
    const filtros = {};
    for (const k of ["semRascunho", "semBot"]) {
      if (gatilho[k] === undefined) continue;
      if (typeof gatilho[k] !== "boolean") throw new Error(`o campo ${k} do gatilho precisa ser verdadeiro ou falso`);
      if (gatilho[k]) filtros[k] = true;
    }
    return { tipo: "github", alvo: gatilho.alvo, consulta: c, ...filtros };
  }
  const { toolkit, tool, args, lista, campoId, resumo, conta } = gatilho;
  if (typeof toolkit !== "string" || !TOOLKIT.test(toolkit)) throw new Error("o toolkit da Composio é inválido");
  if (!ehLeituraComposio(tool, toolkit)) throw new Error("a fonte da Composio precisa ser uma leitura");
  if (!objeto(args)) throw new Error("os argumentos da fonte precisam ser um objeto");
  if (JSON.stringify(args).length > 2048) throw new Error("os argumentos da fonte passam de 2 KB");
  if (typeof lista !== "string" || (lista !== "" && !CAMINHO.test(lista))) throw new Error("o caminho da lista é inválido");
  if (typeof campoId !== "string" || !CAMINHO.test(campoId)) throw new Error("o campo do id é inválido");
  if (!Array.isArray(resumo) || resumo.length > 5 || !resumo.every((r) => typeof r === "string" && CAMINHO.test(r)) || new Set(resumo).size !== resumo.length) {
    throw new Error("o resumo precisa ter até 5 caminhos, sem repetir");
  }
  if (typeof conta !== "string" || !ID_CONTA.test(conta)) throw new Error("a conta da Composio é inválida");
  return { tipo: "composio", toolkit, tool, args, lista, campoId, resumo, conta };
}

// The routine executor: the agent (default) or Claude Code on an account and repo, owner only.
export function validarExecutor(raiz, executor, pessoa) {
  if (executor === undefined || executor === null) return { tipo: "agente" };
  if (!objeto(executor)) throw new Error('o executor precisa ser "agente" ou "claude-code"');
  if (executor.tipo === "agente") {
    soCampos(executor, ["tipo"], "executor");
    return { tipo: "agente" };
  }
  if (executor.tipo !== "claude-code") throw new Error('o executor precisa ser "agente" ou "claude-code"');
  soCampos(executor, ["tipo", "conta", "repo"], "executor");
  if (!ehDono(raiz, pessoa)) throw new Error("o Claude Code numa rotina é só o dono");
  const { conta } = executor;
  if (typeof conta !== "string" || !NOME_CONTA.test(conta) || !lerContas(raiz).contas.some((c) => c.nome === conta)) {
    throw new Error("a conta do Claude Code não existe");
  }
  const repo = repoValido(executor.repo);
  if (!repo) throw new Error("o repo precisa ser dono/nome do GitHub");
  return { tipo: "claude-code", conta, repo };
}

// The routine delivery: none (the final text goes to the owner) or "review", which only exists for GitHub PRs run by
// Claude Code. Throws outside this combination: the routine stays stopped as invalid.
export function validarEntrega({ entrega, gatilho, executor }) {
  if (entrega === undefined || entrega === null) return null;
  if (entrega !== "review") throw new Error('a entrega precisa ser "review" ou nenhuma');
  if (!objeto(gatilho) || gatilho.tipo !== "github" || gatilho.alvo !== "prs" || !objeto(executor) || executor.tipo !== "claude-code") {
    throw new Error("a entrega review é só para PRs do GitHub com o Claude Code");
  }
  return "review";
}

// Shape of the already stored executor. Anything not absent, valid agent or valid claude-code becomes "invalido": neither agent nor
// claude-code, so no executor takes the routine.
export function executorDe(cron) {
  const e = cron?.executor;
  if (e === undefined || e === null) return { tipo: "agente" };
  if (!objeto(e)) return { tipo: "invalido" };
  const chaves = Object.keys(e);
  if (e.tipo === "agente" && chaves.length === 1) return { tipo: "agente" };
  if (e.tipo === "claude-code" && chaves.every((k) => ["tipo", "conta", "repo"].includes(k))
    && typeof e.conta === "string" && NOME_CONTA.test(e.conta) && repoValido(e.repo) === e.repo) {
    return { tipo: "claude-code", conta: e.conta, repo: e.repo };
  }
  return { tipo: "invalido" };
}

// Third-party text (repo name, account, search) on one line: no bidi/invisible (Cf), no control or line break, cut.
// Where it is shown to the model (the crons tool), it goes inside a CONTEXTO block with the rule before.
export const umaLinha = (s, max) => {
  const t = String(s ?? "").replace(/[\p{Cf}]/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const filtrosDoGatilho = (g) => {
  const partes = [];
  if (g.semRascunho === true) partes.push("sem rascunho");
  if (g.semBot === true) partes.push("sem bot");
  return partes.length ? ` (${partes.join(" e ")})` : "";
};
const PEDIDO_DE_REVIEW = /(?:^|\s)review-requested:@me(?=\s|$)/;
const reposDaConsulta = (consulta) => [...consulta.matchAll(/(?:^|\s)repo:(\S+)/g)].map((m) => repoValido(m[1])).filter(Boolean);

// The trigger in words, as the owner reads it on screen and the model reads it in the crons tool.
export function descreverGatilho(gatilho) {
  if (!objeto(gatilho)) return "Gatilho inválido";
  if (gatilho.tipo === "github") {
    const consulta = typeof gatilho.consulta === "string" ? gatilho.consulta : "";
    const filtros = filtrosDoGatilho(gatilho);
    const repos = [...new Set(reposDaConsulta(consulta))];
    if (gatilho.alvo === "prs" && PEDIDO_DE_REVIEW.test(consulta) && repos.length === 1) {
      return `Quando pedirem seu review numa PR de ${repos[0]}${filtros}`;
    }
    const alvo = gatilho.alvo === "prs" ? "PR nova" : "issue nova";
    return `Quando aparecer ${alvo} na busca ${JSON.stringify(umaLinha(consulta, 256))}${filtros}`;
  }
  if (gatilho.tipo === "composio") {
    const app = umaLinha(nomeToolkit(String(gatilho.toolkit ?? "").toLowerCase()), 80);
    const conta = umaLinha(gatilho.conta, 120);
    return `Quando chegar item novo em ${app}${conta ? ` (conta ${conta})` : ""}`;
  }
  return "Gatilho inválido";
}

// Who executes the routine: Revy, one of its agents (by the config/agentes.json name) or Claude Code on an account and repo.
export function descreverExecutor(cron, agentes = {}) {
  const ex = executorDe(cron);
  if (ex.tipo === "invalido") return "Quem faz: executor inválido";
  if (ex.tipo === "claude-code") {
    return `Quem faz: Claude Code, conta ${umaLinha(ex.conta, 80)}, repo ${umaLinha(ex.repo, 200)}`;
  }
  const id = cron?.agente;
  if (id === undefined || id === null || id === REVY) return "Quem faz: Revy";
  const achado = Array.isArray(agentes) ? agentes.find((a) => a?.id === id) : agentes?.[id];
  const bruto = typeof achado === "string" ? achado : achado?.nome;
  return `Quem faz: o agente ${umaLinha(bruto ?? id, 80)}`;
}

// What the routine delivers: the final text (default) or the pending review the owner tells to send.
export function descreverEntrega(cron) {
  return cron?.entrega === "review" ? "Entrega: review pendente para o dono enviar" : "Entrega: o texto final da rotina";
}
