// The Reddit image post, against a fake Composio and a fake storage. Nothing here reaches Reddit. What asks for the "yes" is in
// ops/aprovacao/post-com-imagem.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import EN from "../../site/servidor/idioma-en.mjs";
import { arquivoDoAgente } from "../arquivos/arquivo-do-agente.mjs";
import { buscaPublica } from "../comum/endereco-publico.mjs";
import { atender, criarLeituras, criarServidor } from "./composio-mcp.mjs";
import { POST_COM_IMAGEM, POST_DE_TEXTO } from "./integracoes.mjs";
import { DEFINICAO, MAX_IMAGEM, PROGRAMAS, codigoDe, criarPostComImagem, leitorDeImagem } from "./reddit-imagem.mjs";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
const CAMPOS = [{ name: "acl", value: "private" }, { name: "key", value: "abc/def_1" }, { name: "policy", value: "SEGREDO-DA-POLITICA" }, { name: "x-amz-signature", value: "SEGREDO-DA-ASSINATURA" }];
const ACTION = "//reddit-uploaded-media.s3-accelerate.amazonaws.com";
const PEDIDO = { subreddit: "ClaudeCode", title: "A title", image: "https://revyapp.com.br/og.png", text: "**Body**" };
const texto = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v) }] });
// Another call's output comes along: the workbench is shared.
const impresso = (v, vez) => texto({ data: { stdout: `noise\nREVY_JSON ${vez} ${JSON.stringify(v)}\nREVY_JSON another-call {"link":"/r/wrong/","erros":[["WRONG"]]}\n`, stderr: "" }, successful: true });
const dadosDo = (codigo) => JSON.parse(Buffer.from(/b64decode\('([A-Za-z0-9+/=]*)'\)/.exec(codigo)[1], "base64").toString("utf8"));
const programaDe = (codigo) => Object.keys(PROGRAMAS).find((k) => codigo.startsWith(PROGRAMAS[k]));

// `passos`: what each program prints (a function may throw or hang). `contas`: the active Reddit accounts in Composio.
function montar({ conferir = {}, enviar = { antes: 1_700_000_000, erros: [], erro: null }, procurar = { link: "/r/ClaudeCode/comments/x1/a_title/", id: "t3_x1" }, contas = ["ca_1"], prepara, baixado = PNG, subiu = 201, lerArquivo, demora = () => 0 } = {}) {
  let t = 1_000_000;
  const feitas = [], envios = [];
  const vale = (v, ...a) => (typeof v === "function" ? v(...a) : v);
  const chamar = async (nome, args) => {
    const qual = nome === "COMPOSIO_REMOTE_WORKBENCH" ? programaDe(args.code_to_execute) : nome;
    const dados = nome === "COMPOSIO_REMOTE_WORKBENCH" ? dadosDo(args.code_to_execute) : null;
    feitas.push({ qual, args, dados });
    t += demora(qual);
    if (nome === "COMPOSIO_MANAGE_CONNECTIONS") return texto({ data: { results: { reddit: { accounts: contas.map((id) => ({ id, status: "active" })) } } } });
    if (nome === "COMPOSIO_MULTI_EXECUTE_TOOL") return prepara ? prepara() : texto({ data: { results: [{ response: { successful: true, data: JSON.stringify({ args: { action: ACTION, fields: CAMPOS }, asset: { asset_id: "a" } }) } }] } });
    if (qual === "conferir") return impresso({ autor: "revy_dev", sub: "ClaudeCode", tipo: "any", imagens: true, ja: null, ...await vale(conferir) }, dados.vez);
    const v = await vale(qual === "enviar" ? enviar : procurar);
    return v?.content ? v : impresso(v, dados.vez);
  };
  const buscar = async (u, o) => { feitas.push({ qual: "baixar", u, o }); return typeof baixado === "function" ? baixado(u) : new Response(baixado); };
  const subir = async (u, o) => { envios.push({ u, corpo: o.body, o }); return new Response(null, { status: subiu }); };
  const postar = criarPostComImagem({ chamar, lerArquivo, buscar, subir, agora: () => t });
  return { feitas, envios, chamar, passar: (ms) => { t += ms; }, quais: () => feitas.map((f) => f.qual), postar: async (p = PEDIDO, conta = "ca_1") => { const r = await postar(p, conta); return { ...r, texto: r.content[0].text }; } };
}

test("posts the image with the body text and answers with the link", async () => {
  const m = montar(), r = await m.postar({ ...PEDIDO, subreddit: " r/ClaudeCode ", title: "  A \n title ", flair_id: "1111-2222" });
  assert.equal(r.isError, undefined); assert.equal(r.texto, "Publicado em r/ClaudeCode: https://www.reddit.com/r/ClaudeCode/comments/x1/a_title/ (id t3_x1).");
  assert.deepEqual(m.quais(), ["baixar", "COMPOSIO_MANAGE_CONNECTIONS", "conferir", "COMPOSIO_MULTI_EXECUTE_TOOL", "enviar", "procurar"]);
  assert.deepEqual(m.feitas[3].args.tools, [{ tool_slug: "REDDIT_PREPARE_MEDIA_UPLOAD", arguments: { filename: "image.png", mime_type: "image/png" }, account: "ca_1" }]);
  assert.deepEqual(m.feitas[4].dados.q, { api_type: "json", sr: "ClaudeCode", kind: "image", title: "A title", url: `https:${ACTION}/abc/def_1`, resubmit: "true", sendreplies: "true", text: "**Body**", flair_id: "1111-2222" });
  const { u, corpo, o } = m.envios[0];
  assert.equal(u, `https:${ACTION}`); assert.equal(o.redirect, "error");
  assert.deepEqual([...corpo.keys()], [...CAMPOS.map((c) => c.name), "file"], "the storage wants the file last");
  assert.equal(corpo.get("file").type, "image/png"); assert.deepEqual(Buffer.from(await corpo.get("file").arrayBuffer()), PNG);
});

test("without text or flair the parameters don't go; a JPEG goes as a JPEG; the only account needs no check", async () => {
  const m = montar({ baixado: JPG }); await m.postar({ subreddit: "x_y", title: "T", image: "https://a.com/x.png" }, null);
  assert.deepEqual(m.quais(), ["baixar", "conferir", "COMPOSIO_MULTI_EXECUTE_TOOL", "enviar", "procurar"]);
  const { q } = m.feitas[3].dados; assert.equal("text" in q || "flair_id" in q, false);
  assert.deepEqual(m.feitas[2].args.tools[0], { tool_slug: "REDDIT_PREPARE_MEDIA_UPLOAD", arguments: { filename: "image.jpg", mime_type: "image/jpeg" } });
});

test("the upload form never leaves: not in the answer, in the program, nor in the console", async () => {
  const ditos = [], velhos = ["log", "error", "warn", "info"].map((k) => [k, console[k]]);
  for (const [k] of velhos) console[k] = (...a) => ditos.push(a.join(" "));
  try {
    for (const o of [{}, { subiu: 403 }, { enviar: { erros: null, erro: `refused https:${ACTION}/abc?sig=SEGREDO-DA-ASSINATURA` }, procurar: null }]) {
      const m = montar(o), r = await m.postar();
      assert.doesNotMatch(r.texto, /SEGREDO/); assert.doesNotMatch(JSON.stringify(m.feitas.map((f) => f.dados)), /SEGREDO/);
    }
  } finally { for (const [k, f] of velhos) console[k] = f; }
  assert.deepEqual(ditos, []);
});

// ---- refuses before the submit ----
const semEnvio = (m) => assert.equal(m.quais().includes("enviar"), false);
for (const [nome, o, pedido, frase] of [
  ["GIF", { baixado: Buffer.from("GIF89a....") }, {}, /GIF.*PNG ou JPEG/],
  ["a page instead of an image", { baixado: Buffer.from("<html>") }, {}, /não é PNG nem JPEG/],
  ["empty file", { baixado: Buffer.alloc(0) }, {}, /não é PNG nem JPEG/],
  ["address that answers an error", { baixado: () => new Response("x", { status: 404 }) }, {}, /erro 404/],
  ["address that says it's too big", { baixado: () => new Response(PNG, { headers: { "content-length": String(MAX_IMAGEM + 1) } }) }, {}, /passa de 20 MB/],
  ["address that sends too much", { baixado: () => new Response(new ReadableStream({ pull(c) { c.enqueue(Buffer.alloc(1024 * 1024)); } })) }, {}, /passa de 20 MB/],
  ["address that fails", { baixado: () => { throw new Error("x"); } }, {}, /baixar a imagem/],
  ["http", {}, { image: "http://a.com/x.png" }, /https:\/\//],
  ["file://", {}, { image: "file:///etc/passwd" }, /https:\/\//],
  ["data:", {}, { image: "data:image/png;base64,AAAA" }, /https:\/\//],
  ["community that only takes text", { conferir: { tipo: "self" } }, {}, /não aceita post com imagem.*texto/],
  ["community without images", { conferir: { imagens: false } }, {}, /não aceita post com imagem/],
  ["community nobody can see", { conferir: { sub: null } }, {}, /Não consegui ver a comunidade/],
  ["account that doesn't answer", { conferir: { autor: null } }, {}, /qual é a conta do Reddit/],
  ["two Reddit accounts", { contas: ["ca_1", "ca_2"] }, {}, /uma conta do Reddit/],
  ["the account in Composio is another", { contas: ["ca_2"] }, {}, /uma conta do Reddit/],
  ["storage that refuses", { subiu: 403 }, {}, /não recebeu a imagem/],
  ["upload form for another site", { prepara: () => texto({ data: { args: { action: "//evil.example/amazonaws.com", fields: CAMPOS } } }) }, {}, /não recebeu a imagem/],
  ["no upload form", { prepara: () => texto({ data: {} }) }, {}, /não recebeu a imagem/],
  ["Composio down in the middle", { prepara: () => { throw new Error("SEGREDO"); } }, {}, /não respondeu a tempo/],
  ["community name with a path", {}, { subreddit: "x/../../api/del" }, /Comunidade inválida/],
  ["community name with a query", {}, { subreddit: "x?limit=1" }, /Comunidade inválida/],
  ["no title", {}, { title: " \n " }, /título/],
  ["long title", {}, { title: "a".repeat(301) }, /título/],
  ["long text", {}, { text: "a".repeat(40_001) }, /texto/],
  ["strange flair", {}, { flair_id: "a&b" }, /Etiqueta/],
  ["no image", {}, { image: "" }, /Faltou a imagem/],
]) test(`nothing is posted: ${nome}`, async () => {
  const m = montar(o), r = await m.postar({ ...PEDIDO, ...pedido });
  assert.match(r.texto, frase); assert.match(r.texto, /Nada foi publicado/); assert.equal(r.isError, true); semEnvio(m);
});

test("the image address: only public https, through a redirect too", async () => {
  const com = async (buscar, image) => { const m = montar(); const r = await criarPostComImagem({ chamar: m.chamar, subir: async () => new Response(), buscar })({ ...PEDIDO, image }); semEnvio(m); return r.content[0].text; };
  const vai = (para) => buscaPublica({ soHttps: true, buscar: async (u) => (u === "https://fora.com/" ? new Response(null, { status: 302, headers: { location: para } }) : new Response(PNG)) });
  for (const u of ["https://localhost/x.png", "https://127.0.0.1/x.png", "https://169.254.169.254/latest", "https://10.0.0.1/x", "https://[::1]/x", "https://nas.lan/x.png", "https://ana:senha@a.com/x.png"]) assert.match(await com(vai(""), u), /https público/, u);
  for (const para of ["http://fora.com/x.png", "https://127.0.0.1/x.png", "https://localhost/x.png"]) assert.match(await com(vai(para), "https://fora.com/"), /https público/, para);
});

test("a post that is already there isn't sent again", async () => {
  const m = montar({ conferir: { ja: { link: "/r/ClaudeCode/comments/old/t/", id: "t3_old" } } }), r = await m.postar();
  assert.match(r.texto, /Já existe.*comments\/old/); semEnvio(m);
});

// ---- after the submit ----
test("refused by Reddit: says why, and a new try is allowed", async () => {
  const m = montar({ enviar: { erros: [["SUBMIT_VALIDATION_FLAIR_REQUIRED", "Your post must contain post flair.", "flair"]], erro: null } }), r = await m.postar();
  assert.equal(r.isError, true); assert.match(r.texto, /SUBMIT_VALIDATION_FLAIR_REQUIRED: Your post must contain post flair\..*Nada foi publicado/);
  assert.equal(m.quais().includes("procurar"), false);
  await m.postar(); assert.equal(m.quais().filter((q) => q === "enviar").length, 2);
});

for (const [nome, o, frase] of [
  ["accepted and not seen", { procurar: null }, /aceitou o post.*NÃO mande de novo/],
  ["accepted, and the search fails", { procurar: () => { throw new Error("x"); } }, /aceitou o post.*NÃO mande de novo/],
  ["accepted, and the search answers with another address", { procurar: { link: "https://evil.example/" } }, /aceitou o post/],
  ["the submit fails on the way", { enviar: () => { throw new Error("x"); }, procurar: null }, /Não sei se o post saiu.*NÃO mande de novo/],
  ["the submit comes back without the answer", { enviar: () => texto({ data: { stdout: "", error: "Traceback" } }), procurar: null }, /Não sei se o post saiu/],
  ["Composio refuses the program", { enviar: () => ({ isError: true, ...texto("no") }), procurar: null }, /Não sei se o post saiu/],
  ["the proxy gives an error", { enviar: { antes: 1, erros: null, erro: "HTTP 403 Forbidden" }, procurar: null }, /Não sei se o post saiu.*\(HTTP 403 Forbidden\)/],
]) test(`never sent twice: ${nome}`, async () => {
  const m = montar(o), r = await m.postar();
  assert.match(r.texto, frase); assert.equal(r.isError, undefined, "an error invites a retry");
  assert.match((await m.postar()).texto, /já foi mandado há pouco/); assert.match((await m.postar({ ...PEDIDO, text: "other", title: " A  title" })).texto, /já foi mandado/);
  assert.equal(m.quais().filter((q) => q === "enviar").length, 1);
  await m.postar({ ...PEDIDO, title: "Another" }); assert.equal(m.quais().filter((q) => q === "enviar").length, 2, "another post goes");
});

test("the submit with no clear answer that did go out: the search finds it", async () => {
  const m = montar({ enviar: () => { throw new Error("x"); } }), r = await m.postar();
  assert.match(r.texto, /^Publicado em r\/ClaudeCode/); assert.equal(m.feitas.at(-1).dados.desde, 1000 - 60);
});

test("two equal calls at the same time: one goes", async () => {
  const m = montar(), [a, b] = await Promise.all([m.postar(), m.postar()]);
  assert.match(a.texto, /Publicado/); assert.match(b.texto, /já foi mandado/); assert.equal(m.quais().filter((q) => q === "enviar").length, 1);
});

test("the time: a submit doesn't start late, and the search stops before the gateway gives up", async () => {
  const tarde = montar({ demora: (q) => (q === "COMPOSIO_MULTI_EXECUTE_TOOL" ? 29_000 : 0) }), r = await tarde.postar();
  assert.match(r.texto, /Nada foi publicado/); semEnvio(tarde);
  assert.match((await montar().postar()).texto, /Publicado/);
  const m = montar({ demora: (q) => (q === "conferir" ? 20_000 : q === "enviar" ? 5000 : 0) }); await m.postar();
  assert.equal(m.feitas.at(-1).dados.segundos, 20);
  const sem = montar({ demora: (q) => (q === "conferir" ? 27_000 : q === "enviar" ? 15_000 : 0), enviar: { erros: [], antes: 1 } }); await sem.postar();
  assert.equal(sem.feitas.at(-1).dados.segundos, 3);
  const nada = montar({ demora: (q) => (q === "conferir" ? 27_000 : q === "enviar" ? 16_000 : 0) });
  assert.match((await nada.postar()).texto, /aceitou o post/); assert.equal(nada.quais().at(-1), "enviar");
});

test("every sentence has English", () => {
  const fonte = readFileSync(new URL("./reddit-imagem.mjs", import.meta.url), "utf8"), frases = [...[...fonte.matchAll(/\btx\("([^"]+)"\)/g)].map((m) => m[1])];
  for (const m of fonte.matchAll(/\btx`((?:[^`$]|\$\{(?:[^{}`]|`[^`]*`|\{[^}]*\})*\})*)`/g)) { let i = 0; frases.push(m[1].replace(/\$\{(?:[^{}`]|`[^`]*`|\{[^}]*\})*\}/g, () => `{${i++}}`)); }
  assert.equal(frases.length, (fonte.match(/\btx[(`]/g) ?? []).length); assert.ok(frases.length > 20);
  assert.deepEqual(frases.filter((f) => !Object.hasOwn(EN, f)), []);
});

// ---- the program ----
const RUIM = `"""'''\\ \n\r\t'); import os; os.system('x') #\u2028 {d} %s \\u0041 ç 🤖 $(id) \`id\``;
test("the values reach the program only as base64, whatever they have", async () => {
  const m = montar(); await m.postar({ ...PEDIDO, title: RUIM, text: RUIM });
  for (const f of m.feitas.filter((x) => x.dados)) {
    const c = f.args.code_to_execute, chama = c.trimEnd().split("\n").at(-1);
    assert.match(chama, /^revy_[a-z]+\(json\.loads\(base64\.b64decode\('[A-Za-z0-9+/=]+'\)\.decode\('utf-8'\)\)\)$/);
    assert.equal(c, `${PROGRAMAS[f.qual]}import base64, json\n${chama}\n`, "the rest is the fixed program");
  }
  assert.equal(m.feitas.find((f) => f.qual === "enviar").dados.q.text, RUIM);
});

const python = ["python3", "python"].find((p) => spawnSync(p, ["-c", "print(1)"], { encoding: "utf8" }).stdout?.trim() === "1");
// Runs the real program with a fake proxy_execute, written in Python too.
function rodar(programa, dados, proxy) {
  const codigo = `import sys\nsys.stdout.reconfigure(encoding='utf-8')\nchamadas = []\n${proxy}\n${codigoDe(programa, { vez: "v1", ...dados })}\nimport json as j\nprint('CHAMADAS ' + j.dumps(chamadas))\n`;
  const r = spawnSync(python, ["-I", "-"], { input: codigo, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const linha = (m) => JSON.parse(r.stdout.split("\n").findLast((l) => l.startsWith(m)).slice(m.length));
  return { saida: linha("REVY_JSON v1 "), chamadas: linha("CHAMADAS ") };
}
const REDDIT = `
import time as tt
def proxy_execute(metodo, caminho, app, query_params=None, body=None, headers=None):
    chamadas.append([metodo, caminho, app, query_params, body])
    if caminho == '/api/v1/me': return {'name': 'Revy_Dev'}, None
    if caminho.endswith('/about'): return {'kind': 't5', 'data': {'display_name': 'ClaudeCode', 'submission_type': 'any', 'allow_images': True}}, None
    if caminho.endswith('/new'): return NOVOS, ''
    return ENVIO
`;
const posts = (...l) => `NOVOS = {'data': {'children': [${l.map(([autor, titulo, ha, id]) => `{'kind': 't3', 'data': {'author': '${autor}', 'title': j2('${Buffer.from(JSON.stringify(titulo)).toString("base64")}'), 'created_utc': tt.time() - ${ha}, 'permalink': '/r/x/comments/${id}/', 'name': 't3_${id}'}}`).join(", ")}]}}`;
const J2 = "import base64 as b2, json as jj\ndef j2(x): return jj.loads(b2.b64decode(x).decode('utf-8'))\n";
test("the real program, in Python: checks, submits and finds the post, with any text in it", { skip: !python && "no Python here" }, () => {
  const titulo = RUIM.toWellFormed().replace(/\s+/g, " ").trim(), sub = "ClaudeCode";
  const a = rodar("conferir", { sub, titulo }, REDDIT + J2 + posts(["outro", titulo, 10, "a"], ["revy_dev", "x", 10, "b"], ["revy_dev", titulo, 90_000, "c"]));
  assert.deepEqual(a.saida, { autor: "Revy_Dev", sub, tipo: "any", imagens: true, ja: null });
  assert.deepEqual(a.chamadas, [["GET", "/api/v1/me", "reddit", null, null], ["GET", "/r/ClaudeCode/about", "reddit", null, null], ["GET", "/r/ClaudeCode/new", "reddit", { limit: "25", raw_json: "1" }, null]]);
  assert.deepEqual(rodar("conferir", { sub, titulo }, REDDIT + J2 + posts(["revy_dev", titulo, 100, "d"])).saida.ja, { link: "/r/x/comments/d/", id: "t3_d" });

  const q = { api_type: "json", sr: sub, kind: "image", title: titulo, text: RUIM };
  const envio = (e) => rodar("enviar", { q }, `${REDDIT}ENVIO = ${e}`);
  const ok = envio("({'json': {'errors': [], 'data': {'user_submitted_page': 'x', 'websocket_url': 'y'}}}, None)");
  assert.deepEqual([ok.saida.erros, ok.saida.erro], [[], null]); assert.ok(Math.abs(ok.saida.antes - Date.now() / 1000) < 60);
  assert.deepEqual(ok.chamadas, [["POST", "/api/submit", "reddit", q, {}]], "the exact text, in query_params, with an empty body");
  assert.deepEqual(envio(`('{"json": {"errors": []}}', None)`).saida.erros, [], "an answer that comes as text");
  assert.deepEqual(envio("({'json': {'errors': [['RATELIMIT', 'wait', 'x']]}}, None)").saida.erros, [["RATELIMIT", "wait", "x"]]);
  assert.deepEqual([envio("(None, 'HTTP 403')").saida.erros, envio("(None, 'HTTP 403')").saida.erro], [null, "HTTP 403"]);
  assert.equal(rodar("enviar", { q }, "def proxy_execute(*a, **k): raise RuntimeError('caiu')").saida.erro, "caiu");

  const busca = { sub, titulo, autor: "Revy_Dev", segundos: 1, desde: Date.now() / 1000 - 300 };
  assert.deepEqual(rodar("procurar", busca, REDDIT + J2 + posts(["Revy_Dev", titulo, 400, "e"], ["Revy_Dev", titulo, 5, "f"])).saida, { link: "/r/x/comments/f/", id: "t3_f" });
  assert.equal(rodar("procurar", busca, REDDIT + J2 + posts(["Revy_Dev", titulo, 400, "e"])).saida, null, "an old post with the same title isn't this one");
  assert.equal(rodar("procurar", busca, "def proxy_execute(*a, **k): return None, 'fora'").saida, null);
  // Two posts at the same time in one workbench: each program keeps its own data.
  const doisNoMesmo = `import threading\ndef proxy_execute(m, c, a, query_params=None, body=None, headers=None):\n    chamadas.append(query_params['title'])\n    if query_params['title'] == 'um': exec(OUTRO, globals())\n    chamadas.append(query_params['title'])\n    return {'json': {'errors': [[query_params['title']]]}}, None\nimport base64 as b3\nOUTRO = b3.b64decode('${Buffer.from(codigoDe("enviar", { vez: "v2", q: { title: "dois" } })).toString("base64")}').decode()\n`;
  const dois = rodar("enviar", { q: { title: "um" } }, doisNoMesmo);
  assert.deepEqual(dois.saida.erros, [["um"]]); assert.deepEqual(dois.chamadas, ["um", "dois", "dois", "um"]);
});

test("the upload on the wire: one body with a known size, the fields in order and the file last", async (t) => {
  let recebido;
  const s = createServer((req, res) => { const p = []; req.on("data", (d) => p.push(d)); req.on("end", () => { recebido = { h: req.headers, corpo: Buffer.concat(p) }; res.writeHead(201).end("<xml/>"); }); });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  const m = montar(), local = `http://127.0.0.1:${s.address().port}/`;
  const r = await criarPostComImagem({ chamar: m.chamar, buscar: async () => new Response(PNG), subir: (_u, o) => fetch(local, o) })(PEDIDO);
  assert.match(r.content[0].text, /Publicado/);
  assert.equal(Number(recebido.h["content-length"]), recebido.corpo.length); assert.equal(recebido.h["transfer-encoding"], undefined, "the storage refuses a chunked body");
  const cru = recebido.corpo.toString("latin1"), nomes = [...cru.matchAll(/form-data; name="([^"]+)"/g)].map((x) => x[1]);
  assert.deepEqual(nomes, [...CAMPOS.map((c) => c.name), "file"]); assert.match(cru, /name="file"; filename="image\.png"\r\nContent-Type: image\/png\r\n\r\n/i); assert.ok(recebido.corpo.includes(PNG));
});

// ---- the local file ----
function casa(t) {
  const fora = mkdtempSync(join(tmpdir(), "post-img-")), raiz = join(fora, "ws"); t.after(() => rmSync(fora, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const por = (rel, dados = PNG) => { const p = join(raiz, rel); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, dados); return p; };
  por("config/pessoas.json", JSON.stringify({ ana: { dono: true }, bia: { agentes: ["com"] } })); por("config/agentes.json", JSON.stringify({ agentes: { com: { nome: "Com", contas: [] }, outro: { nome: "Outro", contas: [] } } }));
  por("Projects/obra/INSTRUCOES.md", "# Obra"); por("Projects/casa/INSTRUCOES.md", "# Casa");
  for (const p of ["Projects/obra/a.png", "Projects/casa/b.png", "privado/ana/agentes/com/img/c.png", "privado/ana/agentes/outro/d.png", "privado/ana/arquivos/e.png", "privado/bia/arquivos/f.png", "privado/bia/agentes/com/g.png", "estado/h.png", "config/i.png"]) por(p);
  por("privado/ana/agentes/com/.env", "X=1"); writeFileSync(join(fora, "fora.png"), PNG);
  return { raiz, fora, por };
}
const ler = (raiz, agente, pessoa = "ana") => (caminho) => arquivoDoAgente({ raiz, pessoa, agente }, caminho).then((p) => (p ? p.split(/[\\/]/).at(-1) : null));

test("a local file: the agent's own folder and the workspace it can read, and nothing else", async (t) => {
  const { raiz, fora } = casa(t), l = ler(raiz, "com");
  for (const [c, nome] of [["img/c.png", "c.png"], ["./img/../img/c.png", "c.png"], [join(raiz, "privado/ana/agentes/com/img/c.png"), "c.png"], ["Projects/obra/a.png", "a.png"], [join(raiz, "Projects/obra/a.png"), "a.png"], ["arquivos/e.png", "e.png"], [join(raiz, "privado/ana/arquivos/e.png"), "e.png"]]) assert.equal(await l(c), nome, c);
  for (const c of ["../outro/d.png", join(raiz, "privado/ana/agentes/outro/d.png"), "privado/ana/agentes/outro/d.png", "../../../bia/arquivos/f.png", "privado/bia/arquivos/f.png", join(raiz, "privado/bia/arquivos/f.png"), "arquivos/../../bia/arquivos/f.png",
    "estado/h.png", "config/i.png", join(raiz, "estado/h.png"), "../../../../estado/h.png", "../../../../../fora.png", join(fora, "fora.png"), ".env", "img", "", " ", "~/x.png", "//srv/x.png", "\\\\srv\\x.png", "img/c.png\0", "nada.png", "/etc/passwd", null, 7]) assert.equal(await l(c), null, String(c));
  assert.equal(await ler(raiz, "com", "bia")("g.png"), "g.png"); assert.equal(await ler(raiz, "com", "bia")("arquivos/e.png"), null, "another person's area");
  assert.equal(await ler(raiz, "com", "")("Projects/obra/a.png"), null, "nobody talking");
});

test("a local file: the agent's project list counts", async (t) => {
  const { raiz, por } = casa(t); por("config/projetos-agentes.json", JSON.stringify({ com: ["obra"] }));
  assert.equal(await ler(raiz, "com")("Projects/obra/a.png"), "a.png");
  for (const c of ["Projects/casa/b.png", "Projects/obra/../casa/b.png", join(raiz, "Projects/casa/b.png")]) assert.equal(await ler(raiz, "com")(c), null, c);
  assert.equal(await ler(raiz, "outro")("Projects/casa/b.png"), "b.png");
});

test("a local file: a link counts by where it leads", async (t) => {
  const { raiz, fora } = casa(t), pasta = join(raiz, "privado/ana/agentes/com");
  try {
    symlinkSync(fora, join(pasta, "sai"), "junction"); symlinkSync(join(raiz, "Projects/obra"), join(pasta, "obra"), "junction"); symlinkSync(join(raiz, "estado"), join(raiz, "Projects/obra/est"), "junction");
  } catch { return t.skip("no links here"); }
  assert.equal(await ler(raiz, "com")("sai/fora.png"), null); assert.equal(await ler(raiz, "com")("sai/ws/estado/h.png"), null); assert.equal(await ler(raiz, "com")("Projects/obra/est/h.png"), null);
});

test("the image comes from the agent's folder; a big or missing one posts nothing", async (t) => {
  const { raiz, por } = casa(t), lerArquivo = leitorDeImagem({ raiz, pessoa: "ana", agente: "com" }), m = montar({ lerArquivo });
  assert.match((await m.postar({ ...PEDIDO, image: "img/c.png" })).texto, /Publicado/); assert.equal(m.quais().includes("baixar"), false);
  truncateSync(por("privado/ana/agentes/com/grande.png"), MAX_IMAGEM + 1);
  for (const [image, frase] of [["grande.png", /passa de 20 MB/], ["../outro/d.png", /Não achei essa imagem/], ["C:\\Windows\\x.png", /Não achei essa imagem/]]) {
    const n = montar({ lerArquivo }), r = await n.postar({ ...PEDIDO, image }); assert.match(r.texto, frase); semEnvio(n);
  }
  assert.match((await montar().postar({ ...PEDIDO, image: "img/c.png" })).texto, /Não achei essa imagem/, "without a reader, only addresses");
});

// ---- in the adapter ----
function adaptador({ tools = [POST_DE_TEXTO, POST_COM_IMAGEM, "REDDIT_GET_NEW"], semDefinicao = [], contas = null, postar } = {}) {
  const pedidos = [];
  const chamar = async (nome, args) => {
    pedidos.push([nome, args]);
    if (nome !== "COMPOSIO_GET_TOOL_SCHEMAS") return texto({ data: {} });
    return texto({ data: { tool_schemas: Object.fromEntries(args.tool_slugs.filter((s) => !semDefinicao.includes(s)).map((s) => [s, { description: `d-${s}`, input_schema: { type: "object", properties: {} } }])) } });
  };
  return { pedidos, leituras: criarLeituras({ tools, chamar, contas, ...(postar && { postar }) }) };
}
test("adapter: the image post shows as an action with effect, next to the text post, and Composio is never asked about it", async () => {
  const { leituras, pedidos } = adaptador(), lista = await leituras.listar(), nossa = lista.find((t) => t.name === POST_COM_IMAGEM);
  assert.deepEqual(lista.map((t) => t.name).sort(), [POST_COM_IMAGEM, POST_DE_TEXTO, "REDDIT_GET_NEW"]);
  assert.deepEqual(nossa.annotations, lista.find((t) => t.name === POST_DE_TEXTO).annotations); assert.equal(nossa.annotations.readOnlyHint, false);
  assert.match(nossa.description, /pede o "sim"/); assert.deepEqual(nossa.inputSchema, DEFINICAO.input_schema);
  assert.doesNotMatch(JSON.stringify(pedidos), new RegExp(POST_COM_IMAGEM));
  assert.equal((await adaptador({ semDefinicao: [POST_DE_TEXTO] }).leituras.listar()).some((t) => t.name === POST_COM_IMAGEM), false);
});

test("adapter: without the text post there is no image post, not even called by name", async () => {
  let chamou = 0; const postar = async () => { chamou++; };
  for (const tools of [[POST_COM_IMAGEM, "REDDIT_GET_NEW"], ["REDDIT_GET_NEW"], [POST_DE_TEXTO]]) {
    const { leituras } = adaptador({ tools, postar });
    assert.equal((await leituras.listar()).some((t) => t.name === POST_COM_IMAGEM), false); await assert.rejects(leituras.executar(POST_COM_IMAGEM, PEDIDO), /permitida/);
  }
  for (const nome of ["COMPOSIO_REMOTE_WORKBENCH", "REDDIT_PREPARE_MEDIA_UPLOAD", POST_COM_IMAGEM.toLowerCase()]) await assert.rejects(adaptador({ postar }).leituras.executar(nome, PEDIDO), /permitida/, nome);
  assert.equal(chamou, 0);
});

test("adapter: the account is the one this entry may use, chosen when there are two", async () => {
  const idas = [], postar = async (args, conta) => { idas.push([args, conta]); return texto("ok"); };
  const com = (contas) => adaptador({ contas: () => contas, postar }).leituras;
  await com([{ id: "ca_1", apelido: "Um" }]).executar(POST_COM_IMAGEM, PEDIDO); assert.deepEqual(idas, [[PEDIDO, "ca_1"]]);
  const duas = com([{ id: "ca_1", apelido: "Um" }, { id: "ca_2", apelido: "Dois" }]);
  assert.ok((await duas.listar()).find((t) => t.name === POST_COM_IMAGEM).inputSchema.required.includes("conta")); assert.equal(DEFINICAO.input_schema.properties.conta, undefined);
  await assert.rejects(duas.executar(POST_COM_IMAGEM, PEDIDO), /mais de uma conta/); await assert.rejects(duas.executar(POST_COM_IMAGEM, { ...PEDIDO, conta: "ca_9" }), /não liberada/);
  await duas.executar(POST_COM_IMAGEM, { ...PEDIDO, conta: "dois" }); assert.deepEqual(idas.at(-1), [PEDIDO, "ca_2"]);
  await assert.rejects(com([]).executar(POST_COM_IMAGEM, PEDIDO), /Nenhuma conta liberada/); assert.equal((await com([]).listar()).length, 0); assert.equal(idas.length, 2);
});

test("adapter: found and run through the search mode of Claude Code", async () => {
  const idas = [], responder = criarServidor({ busca: true, leituras: adaptador({ postar: async (a) => { idas.push(a); return texto("ok"); } }).leituras });
  const chamar = async (name, args) => (await responder({ id: 1, method: "tools/call", params: { name, arguments: args } })).result;
  const achadas = JSON.parse((await chamar("buscar_ferramenta", { consulta: "create reddit image post" })).content[0].text).achadas;
  assert.equal(achadas[0].ferramenta, POST_COM_IMAGEM); assert.equal(achadas[0].efeito, "pede sim");
  await chamar("usar_ferramenta", { ferramenta: POST_COM_IMAGEM, argumentos: PEDIDO }); assert.deepEqual(idas, [PEDIDO]);
});

test("adapter: the other calls don't wait behind an image post, and the rest keeps its order", async () => {
  const ordem = [], soltar = {}, chamada = (id, name, args = {}) => JSON.stringify({ id, method: "tools/call", params: { name, arguments: args } });
  const responder = async (m) => {
    ordem.push(`in ${m.id}`);
    if (m.id < 3) await new Promise((ok) => { soltar[m.id] = ok; }); else await null;
    return { id: m.id };
  };
  const fim = atender((async function* () { yield chamada(1, POST_COM_IMAGEM); yield "{broken"; yield chamada(2, "usar_ferramenta", { ferramenta: POST_COM_IMAGEM }); yield chamada(3, POST_DE_TEXTO); yield chamada(4, "REDDIT_GET_NEW"); })(), responder, (l) => ordem.push(`out ${JSON.parse(l).id}`));
  await fim; soltar[2](); soltar[1](); await new Promise((ok) => setImmediate(ok));
  assert.deepEqual(ordem, ["in 1", "in 2", "in 3", "out 3", "in 4", "out 4", "out 2", "out 1"]);
});

test("the adapter process, as the engines start it: the image comes from the folder of the agent and of who is talking", async (t) => {
  const { raiz, por } = casa(t), pedidos = [];
  por("config/integracoes.json", JSON.stringify({ composio: { url: "${COMPOSIO_MCP_URL}", modo: "leitura", toolkits: { reddit: [POST_DE_TEXTO] } } }));
  por("config/agentes.json", JSON.stringify({ agentes: { com: { nome: "Com", faz: "x", instrucoes: "x", contas: ["ca_1"] } } }));
  por("config/composio-contas.json", JSON.stringify({ migrado: true, contas: { ca_1: { toolkit: "reddit", dona: "ana", apelido: "Reddit" } } }));
  const s = createServer(async (req, res) => {
    let corpo = ""; for await (const p of req) corpo += p;
    const { id, method, params } = JSON.parse(corpo), a = params?.arguments; let result = {};
    if (method === "tools/call") pedidos.push(params.name);
    if (params?.name === "COMPOSIO_GET_TOOL_SCHEMAS") result = texto({ data: { tool_schemas: Object.fromEntries(a.tool_slugs.map((k) => [k, { description: k, input_schema: { type: "object", properties: {} } }])) } });
    if (params?.name === "COMPOSIO_MANAGE_CONNECTIONS") result = texto({ data: { results: { reddit: { accounts: [{ id: "ca_1", status: "active" }] } } } });
    // A community that only takes text: the call stops before anything is uploaded.
    if (params?.name === "COMPOSIO_REMOTE_WORKBENCH") result = impresso({ autor: "revy_dev", sub: "So_Texto", tipo: "self", imagens: true, ja: null }, dadosDo(a.code_to_execute).vez);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise((ok) => s.listen(0, "127.0.0.1", ok)); t.after(() => { s.closeAllConnections(); s.close(); });
  const { PATH, Path, SystemRoot, TEMP, TMP } = process.env;
  const filho = spawn(process.execPath, [fileURLToPath(new URL("./composio-mcp.mjs", import.meta.url))], { stdio: ["pipe", "pipe", "inherit"], env: { PATH: PATH ?? Path, SystemRoot, TEMP, TMP, BRAIN_RAIZ: raiz, BRAIN_PESSOA: "ana", BRAIN_AGENTE: "com", BRAIN_FALANTE: "ana", COMPOSIO_MCP_URL: `http://127.0.0.1:${s.address().port}/mcp` } });
  t.after(() => filho.kill());
  const espera = new Map(); let resto = "";
  filho.stdout.on("data", (d) => { resto += d; const ls = resto.split("\n"); resto = ls.pop(); for (const l of ls) { const r = JSON.parse(l); espera.get(r.id)?.(r.result); } });
  let n = 0; const pedir = (method, params) => new Promise((ok) => { espera.set(++n, ok); filho.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n"); });
  assert.deepEqual((await pedir("tools/list")).tools.map((x) => x.name).sort(), [POST_COM_IMAGEM, POST_DE_TEXTO]);
  const postar = async (image) => (await pedir("tools/call", { name: POST_COM_IMAGEM, arguments: { subreddit: "So_Texto", title: "T", image } })).content[0].text;
  assert.match(await postar("img/c.png"), /r\/So_Texto não aceita post com imagem/); assert.ok(pedidos.includes("COMPOSIO_REMOTE_WORKBENCH"));
  const antes = pedidos.filter((p) => p === "COMPOSIO_REMOTE_WORKBENCH").length;
  for (const fora of ["../outro/d.png", "privado/bia/arquivos/f.png", "estado/h.png"]) assert.match(await postar(fora), /Não achei essa imagem/, fora);
  assert.equal(pedidos.filter((p) => p === "COMPOSIO_REMOTE_WORKBENCH").length, antes); assert.equal(pedidos.includes("COMPOSIO_MULTI_EXECUTE_TOOL"), false);
});
