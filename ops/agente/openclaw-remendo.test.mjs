import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REMENDOS, pastaDist, pastasDosPacotes, remendar } from "./openclaw-remendo.mjs";

const trecho = 'shouldPatchModel: (model) => model.provider === "opencode-go" && model.id === "deepseek-v4-flash",';
// The excerpts as they are in OpenClaw 2026.9.6 (builtin-openclaw-*.mjs, transports.mjs and the completions stream).
const STREAMFN = "\t\t\tconst opts = {\n\t\t\t\tonFirstEventTimeout: optionsWithFirstEvent?.onFirstEventTimeout ?? callbacks.onIdleTimeout\n\t\t\t};\n";
const TRANSPORTE = "\t\t\t\tconst o = {\n\t\t\t\t\tsignal,\n\t\t\t\t\tsawStreamDONE: doneDetector.sawDone\n\t\t\t\t};\n";
const STREAM = "const routedDeltas = hasReasoningThinking ? reasoningTagTextPartitioner.push(contentDelta.text) : [contentDelta.text];\n";
// The OpenClaw 2026.9.6 excerpt (dist/classify-core-*.mjs), with the file's tabs.
const trecho410 = [
  "\tif (status === 408) return toReasonClassification(\"timeout\");",
  "\tif (status === 410) {",
  "\t\tif (messageReason === \"session_expired\" || messageReason === \"billing\" || messageReason === \"auth_permanent\" || messageReason === \"auth\") return messageClassification;",
  "\t\treturn toReasonClassification(\"timeout\");",
  "\t}",
  "\tif (status === 404) {",
].join("\n");
// OpenClaw 2026.9.6's batch tool_search (dist/local-model-lean-*.mjs), reduced to the two checks DeepSeek gets wrong,
// with the file's tabs. `ler(codigo, args)` returns the queries with each limit, or throws OpenClaw's error.
const TOOL_SEARCH = [
  "function readBatchToolSearchRequest(searches, config) {",
  "\tconst requestedResults = searches.reduce((total, search) => total + search.limit, 0);",
  "\tif (requestedResults > 50) throw new ToolInputError(`batch queries resolve to ${requestedResults} results, but may request at most 50 in total. An omitted limit counts as ${config.searchDefaultLimit}; set smaller per-query limits and retry.`);",
  "\treturn { kind: \"batch\", searches };",
  "}",
  "function readToolSearchRequest(params, config) {",
  "\tconst batchEntries = params.queries, singleQuery = void 0;",
  "\tif (singleQuery === void 0 && (params.limit != null || params.options !== void 0)) throw new ToolInputError(\"set limit on each batch query, not on the batch request.\");",
  "\tconst searches = batchEntries.map((value, index) => readBatchToolSearchEntry(value, index, config));",
  "\treturn readBatchToolSearchRequest(searches, config);",
  "}",
].join("\n");
const ler = (codigo, args) => new Function("args", `class ToolInputError extends Error {}
const readBatchToolSearchEntry = (v) => ({ query: v.query, limit: Math.min(v.limit ?? 8, 20) });
${codigo}
return readToolSearchRequest(args, { searchDefaultLimit: 8 }).searches;`)(args);
const zerado = () => Object.fromEntries(REMENDOS.map((r) => [r.nome, { aplicado: 0, jaEstava: 0 }]));

// `ai`: "dentro" (npm -g: openclaw/node_modules/@openclaw/ai) or "ao lado" (profile runtime: node_modules/@openclaw/ai).
function instalacao({ ai = "dentro" } = {}) {
  const bin = mkdtempSync(join(tmpdir(), "remendo-"));
  const dist = join(bin, "node_modules/openclaw/dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "stream-abc.mjs"), `const a = 1;\n${trecho}\n`);
  writeFileSync(join(dist, "builtin-openclaw-x.mjs"), STREAMFN);
  writeFileSync(join(dist, "classify-core-abc.mjs"), `${trecho410}\n`);
  writeFileSync(join(dist, "local-model-lean-abc.mjs"), `${TOOL_SEARCH}\n`);
  writeFileSync(join(dist, "outro.mjs"), "nada aqui\n");
  const distAi = ai === "dentro" ? join(bin, "node_modules/openclaw/node_modules/@openclaw/ai/dist") : join(bin, "node_modules/@openclaw/ai/dist");
  mkdirSync(distAi, { recursive: true });
  writeFileSync(join(distAi, "transports.mjs"), TRANSPORTE);
  writeFileSync(join(distAi, "completions-y.mjs"), STREAM);
  return { bin, dist, distAi };
}

test("patch: applies all once and does not repeat", () => {
  const { bin, dist, distAi } = instalacao();
  assert.equal(pastaDist(bin), dist);
  const um = { aplicado: 1, jaEstava: 0 }, feito = { aplicado: 0, jaEstava: 1 };
  assert.deepEqual(remendar(dist), Object.fromEntries(REMENDOS.map((r) => [r.nome, um])));
  const texto = readFileSync(join(dist, "stream-abc.mjs"), "utf8");
  assert.match(texto, /model\.id === "deepseek-v4\.1-flash"/);
  assert.match(readFileSync(join(dist, "builtin-openclaw-x.mjs"), "utf8"), /callbacks\.onIdleTimeout,\n\t+brainRunId: attempt\.runId\n/);
  assert.match(readFileSync(join(distAi, "transports.mjs"), "utf8"), /sawStreamDONE: doneDetector\.sawDone,\n\t+brainRunId: options\?\.brainRunId\n/);
  assert.deepEqual(remendar(dist), Object.fromEntries(REMENDOS.map((r) => [r.nome, feito])));
  assert.equal(readFileSync(join(dist, "stream-abc.mjs"), "utf8"), texto);
});

test("patch: finds @openclaw/ai inside openclaw (npm -g) and beside it (profile runtime)", () => {
  for (const ai of ["dentro", "ao lado"]) {
    const { dist, distAi } = instalacao({ ai });
    assert.deepEqual(pastasDosPacotes(dist), { openclaw: dist, "@openclaw/ai": distAi }, ai);
  }
  const raiz = mkdtempSync(join(tmpdir(), "remendo-"));
  mkdirSync(join(raiz, "openclaw/dist"), { recursive: true });
  assert.deepEqual(pastasDosPacotes(join(raiz, "openclaw/dist")), { openclaw: join(raiz, "openclaw/dist"), "@openclaw/ai": null }, "sem o pacote: os remendos dele ficam de fora");
});

test("patch: patched stream delivers each raw piece with runId and goes on equal; without runId or listener changes nothing", () => {
  const { dist, distAi } = instalacao();
  remendar(dist);
  const codigo = readFileSync(join(distAi, "completions-y.mjs"), "utf8");
  const rodar = (options, hasReasoningThinking) =>
    new Function("options", "hasReasoningThinking", "reasoningTagTextPartitioner", "contentDelta", `${codigo}return routedDeltas;`)(
      options, hasReasoningThinking, { push: (t) => [`segurado:${t}`] }, { text: "olá" });
  const chave = Symbol.for("brain.texto-cru"), antes = globalThis[chave];
  const recebidos = [];
  globalThis[chave] = new Set([(run, t) => recebidos.push([run, t]), () => { throw new Error("ouvinte quebrado"); }]);
  try {
    assert.deepEqual(rodar({ brainRunId: "r1" }, true), ["segurado:olá"]);
    assert.deepEqual(rodar({ brainRunId: "r1" }, false), ["olá"]);
    assert.deepEqual(rodar({}, true), ["segurado:olá"]);
    assert.deepEqual(recebidos, [["r1", "olá"], ["r1", "olá"]]);
    delete globalThis[chave];
    assert.deepEqual(rodar({ brainRunId: "r1" }, true), ["segurado:olá"]);
  } finally { if (antes) globalThis[chave] = antes; else delete globalThis[chave]; }
});

test("patch: version without the snippets changes nothing", () => {
  const { dist, distAi } = instalacao();
  writeFileSync(join(dist, "stream-abc.mjs"), "mudou tudo\n");
  writeFileSync(join(dist, "builtin-openclaw-x.mjs"), "mudou\n");
  writeFileSync(join(dist, "classify-core-abc.mjs"), "mudou\n");
  writeFileSync(join(dist, "local-model-lean-abc.mjs"), "mudou\n");
  writeFileSync(join(distAi, "transports.mjs"), "mudou\n");
  writeFileSync(join(distAi, "completions-y.mjs"), "mudou\n");
  assert.deepEqual(remendar(dist), zerado());
});

test("patch: finds dist by profile runtime", () => {
  const raiz = mkdtempSync(join(tmpdir(), "remendo-"));
  mkdirSync(join(raiz, "node_modules/openclaw/dist"), { recursive: true });
  mkdirSync(join(raiz, "node_modules/.bin"), { recursive: true });
  assert.equal(pastaDist(join(raiz, "node_modules/.bin")), join(raiz, "node_modules/.bin/../openclaw/dist"));
  assert.equal(pastaDist(join(raiz, "vazio")), null);
});

test("patch: provider 410 becomes model offline (no retry), once only, and 408 goes on as was", () => {
  const { dist } = instalacao();
  writeFileSync(join(dist, "classify-core-abc.mjs"), `${trecho410}\n`);
  assert.deepEqual(remendar(dist)["410 definitivo"], { aplicado: 1, jaEstava: 0 });
  const texto = readFileSync(join(dist, "classify-core-abc.mjs"), "utf8");
  assert.match(texto, /status === 410\) \{\n[^\n]*\n\t\treturn toReasonClassification\("model_not_found"\);/);
  assert.match(texto, /status === 408\) return toReasonClassification\("timeout"\)/);
  assert.deepEqual(remendar(dist)["410 definitivo"], { aplicado: 0, jaEstava: 1 });
  assert.equal(readFileSync(join(dist, "classify-core-abc.mjs"), "utf8"), texto);
});

test("patch: tool_search accepts batch limit and divides sum above 50; what already passed goes on equal", () => {
  const { dist } = instalacao();
  const original = readFileSync(join(dist, "local-model-lean-abc.mjs"), "utf8");
  const q = (query, limit) => (limit === undefined ? { query } : { query, limit });
  // DeepSeek's two requests of 21 Dec 2026: the limit in batch and, corrected, 20 on each of the 3 queries.
  assert.throws(() => ler(original, { queries: [q("a"), q("b"), q("c")], limit: 20 }), /set limit on each batch query/);
  assert.throws(() => ler(original, { queries: [q("a", 20), q("b", 20), q("c", 20)] }), /may request at most 50 in total/);
  const contas = remendar(dist);
  assert.deepEqual(contas["limit do lote do tool_search"], { aplicado: 1, jaEstava: 0 });
  assert.deepEqual(contas["soma do lote do tool_search"], { aplicado: 1, jaEstava: 0 });
  const codigo = readFileSync(join(dist, "local-model-lean-abc.mjs"), "utf8");
  assert.deepEqual(ler(codigo, { queries: [q("a"), q("b"), q("c")], limit: 20 }), [q("a", 16), q("b", 16), q("c", 16)]);
  assert.deepEqual(ler(codigo, { queries: [q("a", 20), q("b", 20), q("c", 20)] }), [q("a", 16), q("b", 16), q("c", 16)]);
  assert.deepEqual(ler(codigo, { queries: [q("a"), q("b", 2)], limit: 5 }), [q("a", 5), q("b", 2)], "a consulta com limit próprio fica com o dela");
  assert.deepEqual(ler(codigo, { queries: [q("a")], options: { limit: 4 } }), [q("a", 4)]);
  assert.deepEqual(ler(codigo, { queries: [q("a"), q("b")] }), [q("a", 8), q("b", 8)], "sem limit nenhum, igual a antes");
  const muitas = ler(codigo, { queries: Array.from({ length: 16 }, (_, i) => q(`q${i}`)) });
  assert.ok(muitas.reduce((s, x) => s + x.limit, 0) <= 50 && muitas.every((x) => x.limit >= 1));
  const deNovo = remendar(dist);
  assert.deepEqual(deNovo["limit do lote do tool_search"], { aplicado: 0, jaEstava: 1 });
  assert.deepEqual(deNovo["soma do lote do tool_search"], { aplicado: 0, jaEstava: 1 });
  assert.equal(readFileSync(join(dist, "local-model-lean-abc.mjs"), "utf8"), codigo);
});

test("patch: finds npm global dist (nvm), by binary link target", (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "remendo-"));
  const pacote = join(raiz, "lib/node_modules/openclaw");
  mkdirSync(join(pacote, "dist"), { recursive: true });
  writeFileSync(join(pacote, "openclaw.mjs"), "");
  mkdirSync(join(raiz, "bin"));
  try { symlinkSync(join(pacote, "openclaw.mjs"), join(raiz, "bin/openclaw")); } catch (e) { return t.skip(`sem link simbólico aqui (${e.code})`); }
  assert.equal(pastaDist(join(raiz, "bin")), join(pacote, "dist"));
});
