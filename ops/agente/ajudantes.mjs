// Rule for helpers (subagents): who can open them, what a helper does not do, the OpenClaw defaults and the guidance
// that goes into the instructions. Pure, no I/O: the `brain-tetos` plugin, the gateway config and Claude Code call from here.
// Measurements backing the rule: probe of pipeline card 4 (13/12/2026).

// `agents_wait` waits within the turn; `sessions_yield` would end the turn and the dashboard would get an empty reply.
export const TOOLS_DE_AJUDANTE = ["sessions_spawn", "agents_wait"];
export const LIMITE = 4;

const SO_PAINEL = "Ajudantes só na conversa pelo painel.";

export const ehAjudante = (chave) => /^agent:[^:]+:subagent:/.test(String(chave ?? ""));

// Dashboard, timer routine and delegation have the same key shape (`explicit`): the caller says whether it is a routine or a delegation.
export const doPainel = (s) => /^agent:[^:]+:explicit:/.test(String(s?.chave ?? "")) && !s.jobId && !/^(cron|heartbeat)$/.test(String(s.gatilho ?? "")) && !s.rotina && !s.delegada;

// sessao: { chave, jobId?, gatilho?, rotina?, delegada? }; sim: null or { titulo } when the tool would ask for the "yes".
export function decidir({ ligado, tool, params, sessao, sim = null }) {
  if (TOOLS_DE_AJUDANTE.includes(tool)) {
    if (!ligado) return { ok: false, motivo: SO_PAINEL };
    if (ehAjudante(sessao?.chave)) return { ok: false, motivo: "Ajudante não abre outro ajudante." };
    if (!doPainel(sessao)) return { ok: false, motivo: SO_PAINEL };
    // Without collect, the result only arrives in a later turn, which the dashboard does not read.
    if (tool === "sessions_spawn" && params?.collect !== true) return { ok: false, motivo: "Abra o ajudante com collect: true e espere com agents_wait." };
    return { ok: true };
  }
  // The helper has no conversation to show the approval card in: the caller asks for the "yes".
  if (sim && ehAjudante(sessao?.chave)) return { ok: false, motivo: `Precisa do sim do dono: ${sim.titulo}. Não faça. Devolva a quem te chamou o que faltou fazer.` };
  return { ok: true };
}

// `runTimeoutSeconds` below the turn's 600 s, to leave time to answer. No `model` (inherited from the caller) and
// no `allowAgents` (only the same agent, with the same tools).
export const configOpenClaw = () => ({ maxSpawnDepth: 1, maxChildrenPerAgent: LIMITE, maxConcurrent: LIMITE, thinking: "max", runTimeoutSeconds: 480 });

// With a provider, a `haiku` requested by the agent would go to OpenCode with an Anthropic id: FORCE makes the variable beat the request.
export const ambienteDoAjudante = (provedor) => (provedor?.modelo
  ? { CLAUDE_CODE_SUBAGENT_MODEL: provedor.modelo, CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1", CLAUDE_CODE_SUBAGENT_EFFORT: "max" }
  : {});

const BASE = `Ajudantes: para um pedido grande com partes independentes (ler várias pastas, comparar documentos, buscar em vários lugares), abra até ${LIMITE} ajudantes ao mesmo tempo, espere todos e responda tudo de uma vez. Pedido simples, faça sozinho. O ajudante tem as suas permissões e não abre outro ajudante.`;
const MESMO = "O ajudante usa o mesmo modelo desta conversa, no esforço máximo.";
const TEXTOS = {
  assinatura: `${BASE} No \`model\` da tool Agent, use haiku para busca, leitura e resumo, e sonnet para a parte difícil. Se o dono pedir um modelo na mensagem (haiku, sonnet ou opus), use o que ele pediu; se pedir outro, use o padrão e avise o dono.`,
  provedor: `${BASE} ${MESMO} Se o dono pedir outro modelo, diga que aqui o ajudante usa o mesmo.`,
  // shortcut: the agent does not know which models the gateway has; it finds out from the sessions_spawn error.
  openclaw: `${BASE} ${MESMO} Se o dono pedir outro modelo na mensagem, passe o nome dele no \`model\` do sessions_spawn; se der erro de modelo, abra de novo sem \`model\` e avise o dono. Abra cada ajudante com sessions_spawn e collect: true, e espere com agents_wait em chamadas curtas (30 a 120 s) até todos voltarem, sem passar do tempo do turno. Se um não voltar a tempo, responda com o que tem e diga o que ficou de fora. O ajudante não pede o sim do dono: se ele devolver uma ação que precisa do sim, peça você, do jeito de sempre, e faça a ação.`,
};

// Helper model name for the owner, in the steps ("haiku", "claude-haiku-5-5" -> Haiku). Unknown ones come out as they came.
const NOMES = [[/haiku/i, "Haiku"], [/sonnet/i, "Sonnet"], [/opus/i, "Opus"], [/deepseek/i, "DeepSeek"], [/ember/i, "Ember"]];
export const nomeDoModelo = (id) => { const s = String(id ?? "").trim(); return NOMES.find(([re]) => re.test(s))?.[1] ?? s; };

export function orientacao(caminho) {
  if (!Object.hasOwn(TEXTOS, caminho)) throw new Error(`caminho de ajudante desconhecido: ${caminho}`);
  return TEXTOS[caminho];
}
