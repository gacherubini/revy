// The row per reply (turnos.mjs) of what runs in Claude Code (site/servidor/claude-code.mjs): chat, card stage, routine and
// summary. Whoever runs the turn sends the same events that go to the steps and what `claude` spent; the row goes out at the end, with nobody
// waiting for it. The raw CLI text picks the reason word and is not stored.
import { ehClaudeCodeOpencode, PROVEDORES_CLAUDE_CODE } from "../agente/modelo.mjs";
import { ficouSemSim } from "../claude-code/aprovacao-espera.mjs";
import { custoDaChamada } from "../operacao/consumo.mjs";
import { criarColetor, FRASES, motivoDaFalha, registrarTurno } from "./turnos.mjs";

// What falhaDoClaude already knows of the failure. `outro` is decided by the raw text.
const MOTIVO_DO_TIPO = { chave: "login", login: "login", modelo: "modelo" };
const CAMPOS = ["entrada", "saida", "cacheLido", "cacheEscrito"];

// The name the price table knows the model by (that of the OpenCode key), or null on the Claude subscription.
export const refDoPreco = (modelo) => (ehClaudeCodeOpencode(modelo) ? `opencode-go/${PROVEDORES_CLAUDE_CODE[modelo].modelo}` : null);
// Dollars of what a process spent; null on the subscription and on a model without price.
export function custoDoGasto(modelo, g) {
  const ref = refDoPreco(modelo);
  return ref && g ? custoDaChamada(ref, { input: g.entrada, output: g.saida, cacheRead: g.cacheLido, cacheWrite: g.cacheEscrito }) : null;
}

/**
 * `base`: { pessoa, agente, canal, modelo, sessao, conversa, rotina, card, etapa }. `canal: null` does not write (the probe).
 */
export function criarTurnoDoClaude({ raiz, base, agora = Date.now, registrar = (t) => registrarTurno(raiz, t) }) {
  let quando = null, fim = null, coletor = null, tokens = null, custo = null, porque = null, resultado = "ok", esquecido = false, comInicio = false;
  const comecar = (t) => { quando = t; coletor = criarColetor({ inicio: t, naoEErro: (e) => ficouSemSim(e.saida) }); };
  const sozinho = (fn) => (...a) => { try { fn(...a); } catch { /* observing never takes down the turn */ } };

  // Why it failed: what whoever ran the turn already said; otherwise, the error. The sentence only goes when it was written for the person.
  function lerFalha(falha, lancou) {
    if (porque) return porque;
    const cru = String((lancou ? falha?.message : falha?.erro) ?? "");
    if (falha?.limite || falha?.status === 429) return { motivo: "limite", frase: falha.status === 429 ? cru : null };
    if (falha?.paraODono === true) return { motivo: falha.status === 503 ? "login" : motivoDaFalha(cru), frase: cru };
    return { motivo: motivoDaFalha(cru), frase: null };
  }

  return {
    // The turn was accepted. The time that counts is the steps' `inicio` line, when it comes.
    abrir: sozinho((t = agora()) => { if (quando === null) comecar(t); }),
    evento: sozinho((e, t = agora()) => {
      if (e?.tipo === "inicio") { comInicio = true; return comecar(t); }
      // The second side of the review goes into the already open block, without its own `inicio`: a moment later, so it is not the same row.
      if (e?.tipo === "etapa" && !comInicio) return comecar(t + 1);
      if (e?.tipo === "fim") fim = t;
      coletor?.evento(e, t);
    }),
    // A `claude` process of the turn ended (the result, or its error).
    gastou: sozinho((r) => {
      const g = r?.gasto;
      if (!g || !CAMPOS.some((k) => g[k] > 0)) return;
      tokens ??= Object.fromEntries(CAMPOS.map((k) => [k, 0]));
      for (const k of CAMPOS) tokens[k] += g[k] > 0 ? g[k] : 0;
      const c = custoDoGasto(base.modelo, g);
      if (Number.isFinite(c)) custo = (custo ?? 0) + c;
    }),
    // The failure already read by falhaDoClaude ({ tipo, frase }), with its raw text.
    porque: sozinho(({ tipo, frase }, cru) => { porque = { motivo: MOTIVO_DO_TIPO[tipo] ?? motivoDaFalha(cru), frase }; }),
    // It was not a reply: the session that vanished, and that the caller starts again.
    esquecer: () => { esquecido = true; },
    acabou: sozinho((r) => {
      if (r?.parado) resultado = "parado";
      else if (r?.limite || r?.erro) { resultado = "falhou"; porque = lerFalha(r, false); }
    }),
    falhou: sozinho((e) => {
      if (e?.cancelado || e?.status === 499) { resultado = "parado"; return; }
      // A refusal is not a reply: the agent is busy, or the request did not even pass the door. No login or no key, yes: the person got no answer.
      if (e?.status === 409 || (quando === null && !(e?.paraODono === true || e?.status === 429))) { esquecido = true; return; }
      resultado = "falhou"; porque = lerFalha(e, true);
    }),
    gravar: sozinho(() => {
      if (esquecido || !base.canal) return;
      if (quando === null) comecar(agora());
      const duracaoMs = Math.max(0, (fim ?? agora()) - quando), motivo = resultado === "falhou" ? porque?.motivo ?? "outro" : null;
      Promise.resolve(registrar({
        ...base, motor: "claude-code", quando, duracaoMs, primeiraMs: coletor.primeira() ?? (resultado === "ok" ? duracaoMs : null), ...(tokens ?? coletor.tokens() ?? {}), custo,
        ferramentas: coletor.ferramentas(), resultado, motivo, erro: motivo && (porque?.frase || FRASES[motivo]),
      })).catch(() => {});
    }),
  };
}
