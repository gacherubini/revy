import test from "node:test";
import assert from "node:assert/strict";
import { criarGitHub, linhaDoTrecho, tokenDoServidor, TOKEN_GH, termosDaConsulta } from "./github.mjs";
import { MAX_DIFF_BYTES, MAX_ARQUIVO_BYTES } from "./constantes.mjs";

const ok = (stdout) => async () => ({ status: 0, stdout });

test("prs search builds arguments without shell and with -- before query", async () => {
  let visto;
  const gh = criarGitHub({ executar: async (cmd, args, o) => { visto = [cmd, args, o]; return { status: 0, stdout: "[]" }; } });
  await gh.buscar("prs", "repo:a/b is:open");
  assert.deepEqual(visto.slice(0, 2), ["gh", ["search", "prs", "--json", "number,title,url,repository,author,isDraft", "--limit", "50", "--", "repo:a/b", "is:open"]]);
  assert.equal(visto[2].tempo, 30_000);
  assert.equal(visto[2].ambiente.GIT_TERMINAL_PROMPT, "0");
});

test("issues search does not ask isDraft (gh lacks that field)", async () => {
  let visto;
  const gh = criarGitHub({ executar: async (cmd, args) => { visto = args; return { status: 0, stdout: "[]" }; } });
  await gh.buscar("issues", "repo:a/b");
  assert.equal(visto[3], "number,title,url,repository,author");
});

test("unknown target throws without calling gh", async () => {
  let chamou = false;
  const gh = criarGitHub({ executar: async () => { chamou = true; return { status: 0, stdout: "[]" }; } });
  await assert.rejects(gh.buscar("repos", "x"), /alvo/);
  assert.equal(chamou, false);
});

test("buscar throws with short cause when gh fails, times out or returns garbage", async () => {
  const falha = criarGitHub({ executar: async () => ({ status: 1, stdout: "x".repeat(5000), stderr: "boom\nresto" }) });
  await assert.rejects(falha.buscar("prs", "q"), (e) => /GitHub/.test(e.message) && e.message.length < 200 && !/xxxx/.test(e.message));
  const tempo = criarGitHub({ executar: async () => ({ status: null, timeout: true, stdout: "" }) });
  await assert.rejects(tempo.buscar("prs", "q"), /GitHub/);
  const lixo = criarGitHub({ executar: ok("não é json") });
  await assert.rejects(lixo.buscar("prs", "q"), /GitHub/);
  const objeto = criarGitHub({ executar: ok("{}") });
  await assert.rejects(objeto.buscar("prs", "q"), /GitHub/);
  const solta = criarGitHub({ executar: async () => { throw new Error("spawn gh ENOENT"); } });
  await assert.rejects(solta.buscar("prs", "q"), /GitHub/);
});

test("eu() reads login and keeps 1 hour", async () => {
  let n = 0, agora = 1000;
  const gh = criarGitHub({ agora: () => agora, executar: async (cmd, args) => { n++; assert.deepEqual(args, ["api", "user", "--jq", ".login"]); return { status: 0, stdout: "ana\n" }; } });
  assert.equal(await gh.eu(), "ana");
  agora += 59 * 60_000;
  assert.equal(await gh.eu(), "ana");
  assert.equal(n, 1);
  agora += 2 * 60_000;
  await gh.eu();
  assert.equal(n, 2);
});

test("eu() returns null if gh fails", async () => {
  const gh = criarGitHub({ executar: async () => ({ status: 1, stdout: "", stderr: "" }) });
  assert.equal(await gh.eu(), null);
});

test("baseDoRepo reads default branch and validates name", async () => {
  let visto;
  const gh = criarGitHub({ executar: async (cmd, args) => { visto = args; return { status: 0, stdout: "main\n" }; } });
  assert.equal(await gh.baseDoRepo("a/b"), "main");
  assert.deepEqual(visto, ["repo", "view", "a/b", "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"]);
  const ruim = criarGitHub({ executar: ok("--upload-pack=x\n") });
  await assert.rejects(ruim.baseDoRepo("a/b"), /GitHub/);
  await assert.rejects(gh.baseDoRepo("-x/y"), /repositório/);
  await assert.rejects(gh.baseDoRepo("a/b c"), /repositório/);
  const falha = criarGitHub({ executar: async () => ({ status: 1, stdout: "", stderr: "nope" }) });
  await assert.rejects(falha.baseDoRepo("a/b"), /GitHub/);
});

const TOKEN = "gho_" + "a1B2".repeat(9);

test("tokenDoServidor: gh auth token without shell, with git environment, returns token without space", async () => {
  let visto;
  const t = await tokenDoServidor({ executar: async (cmd, args, o) => { visto = [cmd, args, o]; return { status: 0, stdout: `${TOKEN}\n` }; } });
  assert.equal(t, TOKEN);
  assert.deepEqual(visto.slice(0, 2), ["gh", ["auth", "token"]]);
  assert.equal(visto[2].ambiente.GIT_TERMINAL_PROMPT, "0");
  assert.equal(visto[2].ambiente.GH_TOKEN, undefined, "o ambiente é a allowlist do git, não o do painel");
  assert.ok(visto[2].tempo > 0);
  assert.ok(TOKEN_GH.test(TOKEN));
});

test("tokenDoServidor throws without login: status, time, empty, garbage or missing gh; message never carries gh output", async () => {
  const casos = [
    async () => ({ status: 1, stdout: "", stderr: `no oauth token found ${TOKEN}` }),
    async () => ({ status: null, timeout: true, stdout: TOKEN }),
    async () => ({ status: 0, stdout: "  \n" }),
    async () => ({ status: 0, stdout: `${TOKEN}\noutra linha` }),
    async () => ({ status: 0, stdout: "token com espaço e $(x)" }),
    async () => { throw new Error(`spawn gh ENOENT ${TOKEN}`); },
  ];
  for (const executar of casos) {
    await assert.rejects(tokenDoServidor({ executar }), (e) => e.message === "o gh do servidor não está logado" && !e.message.includes(TOKEN) && !String(e.stack).includes(TOKEN) && e.cause === undefined);
  }
});

test("momentoDoPedido reads timeline with --paginate and --jq per page and returns last request to login", async () => {
  let args;
  const saida = ["ana\t2026-12-15T10:00:00Z", "bia\t2026-12-16T10:00:00Z", "Ana\t2026-12-17T08:00:00Z", "\t2026-12-18T08:00:00Z", "ana\t2026-12-16T08:00:00Z", ""].join("\n");
  const gh = criarGitHub({ executar: async (cmd, a) => { args = [cmd, a]; return { status: 0, stdout: saida }; } });
  assert.equal(await gh.momentoDoPedido("a/b", 5, "ana"), "2026-12-17T08:00:00Z");
  assert.deepEqual(args, ["gh", ["api", "repos/a/b/issues/5/timeline", "--paginate", "--jq", '.[] | select(.event == "review_requested") | [.requested_reviewer.login // "", .created_at] | @tsv']]);
  assert.equal(await gh.momentoDoPedido("a/b", 5, "outra"), null);
});

test("momentoDoPedido refuses invalid slug, number and login without calling gh, and throws when gh fails", async () => {
  let chamou = 0;
  const gh = criarGitHub({ executar: async () => { chamou++; return { status: 0, stdout: "" }; } });
  await assert.rejects(gh.momentoDoPedido("a/b/../c", 5, "ana"), /GitHub/);
  await assert.rejects(gh.momentoDoPedido("a/b", "5", "ana"), /GitHub/);
  await assert.rejects(gh.momentoDoPedido("a/b", 5, "--x"), /GitHub/);
  await assert.rejects(gh.momentoDoPedido("a/b", 5, "a b"), /GitHub/);
  assert.equal(chamou, 0);
  const falha = criarGitHub({ executar: async () => ({ status: 1, stdout: "", stderr: "boom" }) });
  await assert.rejects(falha.momentoDoPedido("a/b", 5, "ana"), /GitHub/);
});

const SHA = "a".repeat(40);
function espiao(stdout = "") {
  const chamadas = [];
  const gh = criarGitHub({ executar: async (cmd, args) => { chamadas.push([cmd, args]); return { status: 0, stdout }; } });
  return { gh, chamadas };
}

test("lerPR builds arguments and translates json", async () => {
  const json = JSON.stringify({ state: "OPEN", title: "T", author: { login: "ana" }, baseRefName: "main", headRefOid: SHA, url: "https://x/pull/7", files: [{ path: "a.js" }, { path: "b/c.js" }] });
  const { gh, chamadas } = espiao(json);
  const pr = await gh.lerPR("o/r", 7);
  assert.deepEqual(chamadas[0], ["gh", ["pr", "view", "7", "--repo", "o/r", "--json", "state,title,author,baseRefName,headRefOid,url,files"]]);
  assert.deepEqual(pr, { estado: "OPEN", titulo: "T", autor: "ana", base: "main", cabeca: SHA, url: "https://x/pull/7", arquivos: ["a.js", "b/c.js"] });
});

test("lerPR throws with garbage and does not call gh with invalid input", async () => {
  await assert.rejects(criarGitHub({ executar: ok("nada") }).lerPR("o/r", 1), /GitHub/);
  const { gh, chamadas } = espiao("{}");
  for (const [s, n] of [["o/r;x", 1], ["o/r", 0], ["o/r", 1.5], ["o/r", "7"], [null, 1]]) await assert.rejects(gh.lerPR(s, n), /GitHub/);
  assert.equal(chamadas.length, 0);
});

test("diff uses gh pr diff and cuts at MAX_DIFF_BYTES", async () => {
  const { gh, chamadas } = espiao("d".repeat(MAX_DIFF_BYTES + 500));
  const d = await gh.diff("o/r", 7);
  assert.deepEqual(chamadas[0][1], ["pr", "diff", "7", "--repo", "o/r"]);
  assert.equal(Buffer.byteLength(d), MAX_DIFF_BYTES);
  assert.equal(await criarGitHub({ executar: ok("pequeno") }).diff("o/r", 7), "pequeno");
  await assert.rejects(gh.diff("o/r", -1), /GitHub/);
});

test("arquivoNaCabeca encodes each segment and asks raw content", async () => {
  const { gh, chamadas } = espiao("conteudo");
  assert.equal(await gh.arquivoNaCabeca("o/r", "src/a b/c#d.js", SHA), "conteudo");
  assert.deepEqual(chamadas[0][1], ["api", `repos/o/r/contents/src/a%20b/c%23d.js?ref=${SHA}`, "-H", "Accept: application/vnd.github.raw"]);
});

test("arquivoNaCabeca refuses dangerous path and invalid input without calling gh", async () => {
  const { gh, chamadas } = espiao("x");
  for (const c of ["../x", "a/../b", "/etc/passwd", "a\u0000b", "a\nb", "a\\b", "a//b", "", "a/", "\u007f"]) assert.equal(await gh.arquivoNaCabeca("o/r", c, SHA), null, JSON.stringify(c));
  assert.equal(await gh.arquivoNaCabeca("o/r", "a.js", "abc"), null);
  assert.equal(await gh.arquivoNaCabeca("o/r", "a.js", "g".repeat(40)), null);
  await assert.rejects(gh.arquivoNaCabeca("o r", "a.js", SHA), /GitHub/);
  assert.equal(chamadas.length, 0);
});

test("arquivoNaCabeca returns null for large or binary file", async () => {
  assert.equal(await criarGitHub({ executar: ok("a".repeat(MAX_ARQUIVO_BYTES + 1)) }).arquivoNaCabeca("o/r", "a.bin", SHA), null);
  assert.equal(await criarGitHub({ executar: ok("ab\u0000cd") }).arquivoNaCabeca("o/r", "a.bin", SHA), null);
  assert.equal((await criarGitHub({ executar: ok("a".repeat(MAX_ARQUIVO_BYTES)) }).arquivoNaCabeca("o/r", "a.js", SHA)).length, MAX_ARQUIVO_BYTES);
});

test("pendenteDe finds login's pending review, ignoring case", async () => {
  const { gh, chamadas } = espiao("11\tOutra\tc1\n12\tAna\tc2\n");
  assert.deepEqual(await gh.pendenteDe("o/r", 7, "ana"), { id: 12, commit: "c2" });
  assert.deepEqual(chamadas[0][1], ["api", "repos/o/r/pulls/7/reviews", "--paginate", "--jq", '.[] | select(.state == "PENDING") | [.id, .user.login, .commit_id] | @tsv']);
  assert.equal(await gh.pendenteDe("o/r", 7, "zed"), null);
  assert.equal(await criarGitHub({ executar: ok("") }).pendenteDe("o/r", 7, "ana"), null);
});

test("pendenteDe refuses invalid input without calling gh", async () => {
  const { gh, chamadas } = espiao("");
  for (const [s, n, l] of [["x", 1, "a"], ["o/r", 0, "a"], ["o/r", 1, "a b"], ["o/r", 1, 5]]) await assert.rejects(gh.pendenteDe(s, n, l), /GitHub/);
  assert.equal(chamadas.length, 0);
});

test("comentariosDoPendente reads body and comments", async () => {
  const chamadas = [];
  const gh = criarGitHub({ executar: async (cmd, args) => {
    chamadas.push(args);
    return { status: 0, stdout: args.includes("--jq") && args[args.indexOf("--jq") + 1] === ".body" ? "corpo geral\n" : '{"caminho":"a.js","linha":3,"texto":"ruim"}\n{"caminho":"b.js","linha":null,"texto":"ok"}\n' };
  } });
  const r = await gh.comentariosDoPendente("o/r", 7, 12);
  assert.deepEqual(chamadas[0], ["api", "repos/o/r/pulls/7/reviews/12", "--jq", ".body"]);
  assert.deepEqual(chamadas[1], ["api", "repos/o/r/pulls/7/reviews/12/comments", "--paginate", "--jq", ".[] | {caminho: .path, linha: .line, original: .original_line, trecho: .diff_hunk, texto: .body} | @json"]);
  assert.deepEqual(r, { corpo: "corpo geral", comentarios: [{ caminho: "a.js", linha: 3, texto: "ruim" }, { caminho: "b.js", linha: null, texto: "ok" }] });
  await assert.rejects(gh.comentariosDoPendente("o/r", 7, "12"), /GitHub/);
  await assert.rejects(criarGitHub({ executar: async (c, a) => ({ status: 0, stdout: a.includes(".body") ? "" : "lixo" }) }).comentariosDoPendente("o/r", 7, 12), /GitHub/);
});

// How GitHub returns comment of /reviews/<id>/comments (checked 16 Dec): line, original_line and side null, only
// position and diff_hunk. Before, line came from .line // .original_line and every comment got no line.
test("comentariosDoPendente: without line or original_line, line comes from diff_hunk", async () => {
  const trecho = "@@ -127,6 +127,7 @@ func x()\n \n \t// flags\n \tcmd.Flags()\n+\tnovo()";
  const linhas = [
    { caminho: "cmd/a.go", linha: null, original: null, trecho, texto: "Nova." },
    { caminho: "src/b.ts", linha: null, original: null, trecho: "@@ -10,3 +10,2 @@\n ctx\n-removida", texto: "Lado antigo." },
    { caminho: "src/c.ts", linha: 42, original: 40, trecho, texto: "Com line." },
    { caminho: "src/d.ts", linha: null, original: 8, trecho, texto: "Só original." },
    { caminho: "src/e.ts", linha: null, original: null, trecho: null, texto: "Sem trecho." },
  ].map((c) => JSON.stringify(c)).join("\n");
  const gh = criarGitHub({ executar: async (cmd, args) => ({ status: 0, stdout: args.at(-1) === ".body" ? "Ship.\n" : `${linhas}\n` }) });
  const r = await gh.comentariosDoPendente("o/r", 7, 12);
  assert.deepEqual(r.comentarios.map((c) => [c.caminho, c.linha]), [["cmd/a.go", 130], ["src/b.ts", 11], ["src/c.ts", 42], ["src/d.ts", 8], ["src/e.ts", null]]);
});

test("linhaDoTrecho: last hunk line, on right side", () => {
  assert.equal(linhaDoTrecho("@@ -1,2 +1,3 @@\n a\n+b"), 2);
  assert.equal(linhaDoTrecho("@@ -5 +7 @@\n+x\n+y\n"), 8, "cabeçalho sem contagem e quebra no fim");
  assert.equal(linhaDoTrecho("@@ -20,4 +30,3 @@\n a\n-b\n-c"), 22, "removida leva o número antigo");
  assert.equal(linhaDoTrecho("@@ -1,2 +1,2 @@\n-a\n+b\n\\ No newline at end of file"), 1);
  assert.equal(linhaDoTrecho("@@ -1,9 +1,9 @@\n a\n@@ -50,2 +60,2 @@\n b\n+c"), 61, "o último cabeçalho vale");
  for (const ruim of [null, "", "sem cabeçalho\n+x", "@@ -1 +1 @@", 7]) assert.equal(linhaDoTrecho(ruim), null, String(ruim));
});

test("checksDaCabeca counts pending and failures of check runs and statuses, read only", async () => {
  const sha = "a".repeat(40);
  const chamadas = [];
  const resposta = (runs, status) => criarGitHub({ executar: async (cmd, args) => {
    chamadas.push(args);
    return { status: 0, stdout: args[1].endsWith("/check-runs") ? runs : status };
  } });
  const gh = resposta("completed\tsuccess\nin_progress\t\nqueued\t\ncompleted\tfailure\ncompleted\tskipped\ncompleted\ttimed_out\n", "success\npending\nerror\n");
  assert.deepEqual(await gh.checksDaCabeca("o/r", sha), { pendentes: 3, falharam: 3, total: 9 });
  assert.deepEqual(chamadas[0], ["api", `repos/o/r/commits/${sha}/check-runs`, "--paginate", "--jq", '.check_runs[] | [.status, (.conclusion // "")] | @tsv']);
  assert.deepEqual(chamadas[1], ["api", `repos/o/r/commits/${sha}/status`, "--jq", ".statuses[] | .state"]);
  assert.ok(chamadas.every((a) => !a.includes("-X") && !a.includes("-f") && !a.includes("--input")), "só leitura");
  assert.deepEqual(await resposta("", "").checksDaCabeca("o/r", sha), { pendentes: 0, falharam: 0, total: 0 });
  assert.deepEqual(await resposta("completed\tsuccess\n", "success\n").checksDaCabeca("o/r", sha), { pendentes: 0, falharam: 0, total: 2 });
  await assert.rejects(gh.checksDaCabeca("o/r", "main"), /GitHub/);
  await assert.rejects(gh.checksDaCabeca("../r", sha), /GitHub/);
});

test("enviarPendente posts COMMENT event and throws without leaking output", async () => {
  const { gh, chamadas } = espiao("");
  assert.equal(await gh.enviarPendente("o/r", 7, 12), undefined);
  assert.deepEqual(chamadas[0][1], ["api", "-X", "POST", "repos/o/r/pulls/7/reviews/12/events", "-f", "event=COMMENT"]);
  const falha = criarGitHub({ executar: async () => ({ status: 1, stdout: "ghp_SEGREDO".repeat(3), stderr: "HTTP 422\nghp_SEGREDO" }) });
  await assert.rejects(falha.enviarPendente("o/r", 7, 12), (e) => /GitHub/.test(e.message) && !/SEGREDO/.test(e.message));
  await assert.rejects(gh.enviarPendente("o/r", 7, 1.5), /GitHub/);
  await assert.rejects(gh.enviarPendente("../r", 7, 1), /GitHub/);
  assert.equal(chamadas.length, 1);
});

test("enviarPendente posts asked event only from closed list; any other becomes COMMENT", async () => {
  for (const [dado, posta] of [["APPROVE", "APPROVE"], ["REQUEST_CHANGES", "REQUEST_CHANGES"], ["COMMENT", "COMMENT"], [undefined, "COMMENT"], ["approve", "COMMENT"], ["DISMISS", "COMMENT"], ["APPROVE -f body=x", "COMMENT"], [null, "COMMENT"]]) {
    const { gh, chamadas } = espiao("");
    await gh.enviarPendente("o/r", 7, 12, dado);
    assert.deepEqual(chamadas[0][1], ["api", "-X", "POST", "repos/o/r/pulls/7/reviews/12/events", "-f", `event=${posta}`], String(dado));
  }
});

test("termosDaConsulta: one term per argument; quoted phrase field stays whole", () => {
  assert.deepEqual(termosDaConsulta("repo:AcmeLabs/caixa-de-ferramentas is:open review-requested:@me"), ["repo:AcmeLabs/caixa-de-ferramentas", "is:open", "review-requested:@me"]);
  assert.deepEqual(termosDaConsulta('repo:a/b  label:"needs review" -author:x'), ["repo:a/b", 'label:"needs review"', "-author:x"]);
  assert.deepEqual(termosDaConsulta("   "), []);
});
