// Patches on the installed OpenClaw dist, reapplied on every gateway startup. Reinstalling OpenClaw undoes the
// patches; that is why gateway.sh calls this script. A snippet that no longer exists (new version) only produces a warning.
//
// deepseek-v4.1-flash: OpenClaw only returns DeepSeek's reasoning_content to opencode-go when the id is
// exactly deepseek-v4-flash or deepseek-v4-pro. Our deepseek-v4.1-flash is left
// out and the API answers 400 "reasoning_content ... must be passed back" on the request
// following a tool (measured on 22 Oct 2026, same up to 2026.10.10-beta.3).
//
// live text: in openai-completions (DeepSeek, Ember), after reasoning @openclaw/ai holds all the text until the end of the
// message (the reasoning tag partitioner enters strict mode) and so does OpenClaw (`isReasoningCompletionsText`):
// the `assistant` event goes out only once, with everything (OpenClaw 2026.9.6, measured on 20 Dec 2026 on a disposable gateway with a
// fake model that thinks and then writes). Two patches, without changing what OpenClaw delivers to any channel or how it
// reads the text: the attempt's streamFn wrapper puts `brainRunId` in the model options, the completions transport carries it
// forward (it rebuilds the options from a fixed list), and the stream passes each raw text piece, with that runId, to the functions
// the brain plugin puts in globalThis[Symbol.for("brain.texto-cru")] (ops/agente/plugin/index.js). If any of the
// three is missing, nothing changes.
//
// Definitive 410: OpenClaw reads HTTP 410 as "timeout" and retries the same model up to 8 times (~75 s) saying "This is
// usually temporary". The provider's 410 is a model that went offline (20 Dec 2026, 2026.9.6): it now counts as a 404
// (model_not_found), which is not retried. 429 and 5xx are still retried.
//
// batched tool_search: DeepSeek sends `limit` on the whole request ({ queries: [...], limit: 20 }) and OpenClaw refuses ("set
// limit on each batch query"); once fixed, the model puts 20 in each query and the sum goes past 50 ("may request at most 50").
// Each refusal costs a trip to the model (~1 s) and shows as a failed step (21 Dec 2026, 2026.9.6). Two patches: the
// batch `limit` applies to each query that has none of its own, and a sum above 50 is split among the queries instead of
// refused (at most 16 queries: each gets at least 3).
//
//   node ops/agente/openclaw-remendo.mjs <openclaw binary folder>
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REMENDOS = Object.freeze([
  {
    nome: "deepseek-v4.1-flash",
    pacote: "openclaw",
    original: 'model.provider === "opencode-go" && model.id === "deepseek-v4-flash"',
    remendado: 'model.provider === "opencode-go" && (model.id === "deepseek-v4-flash" || model.id === "deepseek-v4.1-flash")',
    aviso: "trecho do opencode-go não encontrado no OpenClaw, remendo do deepseek-v4.1-flash não aplicado (versão nova? ver Resources/opencode-go-limites.md)",
  },
  {
    nome: "runId nas opções do modelo",
    pacote: "openclaw",
    original: "onFirstEventTimeout: optionsWithFirstEvent?.onFirstEventTimeout ?? callbacks.onIdleTimeout\n",
    remendado: "onFirstEventTimeout: optionsWithFirstEvent?.onFirstEventTimeout ?? callbacks.onIdleTimeout,\n\t\t\t\tbrainRunId: attempt.runId\n",
    aviso: "trecho do streamFn da tentativa não encontrado no OpenClaw: no DeepSeek e no Ember o painel mostra o raciocínio ao vivo e a resposta só no fim",
  },
  {
    nome: "runId no stream do completions",
    pacote: "@openclaw/ai",
    original: "\t\t\t\t\tsawStreamDONE: doneDetector.sawDone\n",
    remendado: "\t\t\t\t\tsawStreamDONE: doneDetector.sawDone,\n\t\t\t\t\tbrainRunId: options?.brainRunId\n",
    aviso: "trecho do transporte do completions não encontrado no @openclaw/ai: no DeepSeek e no Ember o painel mostra o raciocínio ao vivo e a resposta só no fim",
  },
  {
    nome: "texto cru ao vivo",
    pacote: "@openclaw/ai",
    original: "const routedDeltas = hasReasoningThinking ? reasoningTagTextPartitioner.push(contentDelta.text)",
    remendado: 'const routedDeltas = ((() => { try { if (options?.brainRunId) for (const f of globalThis[Symbol.for("brain.texto-cru")] ?? []) f(options.brainRunId, contentDelta.text); } catch {} })(), hasReasoningThinking) ? reasoningTagTextPartitioner.push(contentDelta.text)',
    aviso: "trecho do stream do completions não encontrado no @openclaw/ai: no DeepSeek e no Ember o painel mostra o raciocínio ao vivo e a resposta só no fim",
  },
  {
    nome: "410 definitivo",
    pacote: "openclaw",
    original: 'if (status === 410) {\n\t\tif (messageReason === "session_expired" || messageReason === "billing" || messageReason === "auth_permanent" || messageReason === "auth") return messageClassification;\n\t\treturn toReasonClassification("timeout");',
    remendado: 'if (status === 410) {\n\t\tif (messageReason === "session_expired" || messageReason === "billing" || messageReason === "auth_permanent" || messageReason === "auth") return messageClassification;\n\t\treturn toReasonClassification("model_not_found");',
    aviso: "trecho do 410 não encontrado no OpenClaw: modelo que saiu do ar volta a ser repetido até 8 vezes",
  },
  {
    nome: "limit do lote do tool_search",
    pacote: "openclaw",
    original: '\tif (singleQuery === void 0 && (params.limit != null || params.options !== void 0)) throw new ToolInputError("set limit on each batch query, not on the batch request.");\n\tconst searches = batchEntries.map((value, index) => readBatchToolSearchEntry(value, index, config));',
    remendado: '\tconst brainLimiteDoLote = singleQuery === void 0 ? params.limit ?? (params.options !== null && typeof params.options === "object" ? params.options.limit : void 0) : void 0;\n\tconst searches = batchEntries.map((value, index) => readBatchToolSearchEntry(brainLimiteDoLote != null && value !== null && typeof value === "object" && !Array.isArray(value) && value.limit == null ? { ...value, limit: brainLimiteDoLote } : value, index, config));',
    aviso: "trecho do lote do tool_search não encontrado no OpenClaw: o DeepSeek volta a errar o `limit` da busca de ferramentas e repetir",
  },
  {
    nome: "soma do lote do tool_search",
    pacote: "openclaw",
    original: "\tif (requestedResults > 50) throw new ToolInputError(`batch queries resolve to ${requestedResults} results, but may request at most 50 in total. An omitted limit counts as ${config.searchDefaultLimit}; set smaller per-query limits and retry.`);",
    remendado: "\tif (requestedResults > 50) { const brainPorConsulta = Math.max(1, Math.floor(50 / searches.length)); for (const search of searches) search.limit = Math.min(search.limit, brainPorConsulta); }",
    aviso: "trecho da soma do lote do tool_search não encontrado no OpenClaw: lote que pede mais de 50 resultados volta a ser recusado",
  },
]);

// npm with --prefix puts the binary next to node_modules; the profile runtime, in node_modules/.bin.
export function pastaDist(pastaBin) {
  const candidatos = [join(pastaBin, "node_modules/openclaw/dist"), join(pastaBin, "../openclaw/dist")];
  try { candidatos.push(join(dirname(realpathSync(join(pastaBin, "openclaw"))), "dist")); } catch { /* no binary here */ }
  for (const p of candidatos) {
    if (existsSync(p)) return p;
  }
  return null;
}

// The dist of each patched package: openclaw's and @openclaw/ai's, which sits inside it (npm -g) or beside it (runtime).
export function pastasDosPacotes(distOpenclaw) {
  const pacote = dirname(distOpenclaw);
  const ai = [join(pacote, "node_modules/@openclaw/ai/dist"), join(pacote, "../@openclaw/ai/dist")].find((p) => existsSync(p)) ?? null;
  return { openclaw: distOpenclaw, "@openclaw/ai": ai };
}

// { <name>: { aplicado, jaEstava } }: files patched now and files that already were, per patch. `dist`: openclaw's dist
// folder (the @openclaw/ai patches go in its own, beside it) or { <package>: folder }.
export function remendar(dist, remendos = REMENDOS) {
  const pastas = typeof dist === "string" ? pastasDosPacotes(dist) : dist;
  const contas = Object.fromEntries(remendos.map((r) => [r.nome, { aplicado: 0, jaEstava: 0 }]));
  for (const [pacote, pasta] of Object.entries(pastas)) {
    const daqui = remendos.filter((r) => (r.pacote ?? "openclaw") === pacote);
    if (!pasta || !daqui.length) continue;
    for (const nome of readdirSync(pasta)) {
      if (!nome.endsWith(".mjs")) continue;
      const arq = join(pasta, nome);
      let texto = readFileSync(arq, "utf8");
      let mudou = false;
      for (const r of daqui) {
        if (texto.includes(r.remendado)) contas[r.nome].jaEstava++;
        if (!texto.includes(r.original)) continue;
        texto = texto.replaceAll(r.original, r.remendado);
        contas[r.nome].aplicado++;
        mudou = true;
      }
      if (mudou) writeFileSync(arq, texto);
    }
  }
  return contas;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = pastaDist(process.argv[2] ?? dirname(process.execPath));
  if (!dist) {
    console.error("aviso: dist do OpenClaw não encontrado, remendos não aplicados");
  } else {
    const contas = remendar(dist);
    for (const r of REMENDOS) {
      const { aplicado, jaEstava } = contas[r.nome];
      if (aplicado) console.error(`remendo do ${r.nome} aplicado em ${aplicado} arquivo(s) de ${dist}`);
      else if (!jaEstava) console.error(`aviso: ${r.aviso}`);
    }
  }
}
