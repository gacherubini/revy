import { test } from "node:test";
import assert from "node:assert/strict";
import { ALIASES_ANTIGOS, ESCRITA, ESTEIRA_PADRAO, ETAPAS, MSG_REPO_RECUSADO, TICKETS_JUNTOS, aliasAntigo, definirBrain, ehOBrain, escolhaDoCard, esforcoDaEtapa, modeloDaEtapa, modelosDaEsteira, nomeDoModeloDoCard, podeMandarNaMain, qaBarrado, repoRecebePush, repoValido, reposDoPedido, slugDoRemote, validarEsteira } from "./config.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerCliente } from "../common/client.mjs";
import { comChat } from "./tasks-tools.mjs";

const regras = { donosMain: ["gustavocardoso"], orgsBarradas: ["AcmeLabs"] };
const status400 = (msg) => (e) => e.status === 400 && (!msg || e.message === msg);

test("ETAPAS in pipeline order", () => assert.deepEqual(ETAPAS, ["grill", "produto", "design", "dev", "qa", "review", "seguranca"]));
test("validarEsteira({}) gives default", () => assert.deepEqual(validarEsteira({}), ESTEIRA_PADRAO));
test("default has no repo list", () => assert.deepEqual(Object.keys(ESTEIRA_PADRAO).sort(), ["etapas", "freios"]));
test("old esteira.repos, any form, read and ignored without error", () => {
  for (const repos of ["lixo", [{ repo: "semdono" }], [{ repo: "a/b", projeto: "p", conta: "gh1" }], Array.from({ length: 31 }, (_, i) => ({ repo: `a/b${i}`, projeto: "p" })), null, 7]) {
    const e = validarEsteira({ repos });
    assert.deepEqual(e, { etapas: ESTEIRA_PADRAO.etapas, freios: ESTEIRA_PADRAO.freios }, JSON.stringify(repos));
    assert.equal("repos" in e, false);
  }
  assert.deepEqual(validarEsteira({ repos: "lixo", freios: { voltas: 7 } }).freios.voltas, 7);
});
test("chat: on without the key; a written true stays; false or a strange value is off and does not take the block down", () => {
  for (const v of [{}, undefined, { chat: undefined }]) { assert.equal("chat" in validarEsteira(v), false); assert.equal(comChat({ esteira: validarEsteira(v) }), true); }
  assert.deepEqual(validarEsteira({ chat: true }), { ...ESTEIRA_PADRAO, chat: true }); assert.equal(comChat({ esteira: { chat: true } }), true);
  for (const chat of [false, "sim", "false", 0, 1, null]) {
    assert.deepEqual(validarEsteira({ chat }), { ...ESTEIRA_PADRAO, chat: false });
    assert.equal(comChat({ esteira: validarEsteira({ chat }) }), false);
  }
  for (const ficha of [undefined, null, {}, { esteira: null }]) assert.equal(comChat(ficha), false, "only the Developer has the chat");
});
test("terminal: on without the key, so only the off is stored; a strange value is off and does not take the block down", () => {
  for (const terminal of [undefined, true]) assert.deepEqual(validarEsteira({ chat: true, terminal }), { ...ESTEIRA_PADRAO, chat: true });
  for (const terminal of [false, null, "true", "false", 0, 1, {}]) assert.deepEqual(validarEsteira({ chat: true, terminal }), { ...ESTEIRA_PADRAO, chat: true, terminal: false });
});
test("brakes out of range give 400; processes go up to 10", () => {
  assert.throws(() => validarEsteira({ freios: { voltas: 0 } }), status400());
  assert.throws(() => validarEsteira({ freios: { processos: 11 } }), status400());
  assert.throws(() => validarEsteira({ freios: { voltas: 1.5 } }), status400());
  for (const processos of [1, 2, 4, 5, 10]) assert.equal(validarEsteira({ freios: { voltas: 20, processos } }).freios.processos, processos);
});
test("processes: no default, and the old 3 the save used to write reads as no choice", () => {
  for (const freios of [undefined, {}, { processos: 3 }, { voltas: 5, semProgresso: 2, mesmaFalha: 3, processos: 3 }]) {
    const lido = validarEsteira({ freios });
    assert.deepEqual(lido.freios, ESTEIRA_PADRAO.freios);
    assert.equal("processos" in validarEsteira(lido).freios, false, "salvar o que foi lido não o traz de volta");
  }
});
test("ticketsJuntos: 1 to 6, only when written; default is 2 and does not enter saved block", () => {
  assert.equal(TICKETS_JUNTOS, 2);
  assert.equal(validarEsteira({ freios: { ticketsJuntos: 4 } }).freios.ticketsJuntos, 4);
  assert.equal("ticketsJuntos" in validarEsteira({}).freios, false);
  assert.throws(() => validarEsteira({ freios: { ticketsJuntos: 0 } }), status400());
  assert.throws(() => validarEsteira({ freios: { ticketsJuntos: 7 } }), status400());
});
test("default turns on qa, review and design", () => {
  const e = validarEsteira({});
  assert.equal(e.etapas.qa, true);
  assert.equal(e.etapas.review, true);
  assert.equal(e.etapas.design, true);
});
test("unknown stage gives 400; partial stages complete with default", () => {
  assert.throws(() => validarEsteira({ etapas: { voo: true } }), status400());
  assert.equal(validarEsteira({ etapas: { qa: true } }).etapas.qa, true);
  assert.equal(validarEsteira({ etapas: { qa: true } }).etapas.dev, true);
});
test("podeMandarNaMain: owner allowed, barred org no, case-insensitive", () => {
  assert.equal(podeMandarNaMain("gustavocardoso/x", regras), true);
  assert.equal(podeMandarNaMain("AcmeLabs/caixa-de-ferramentas", regras), false);
  assert.equal(podeMandarNaMain("acmelabs/foo", regras), false);
  assert.equal(podeMandarNaMain("outro/x", regras), false);
  assert.equal(podeMandarNaMain("gustavocardoso/x", { donosMain: ["gustavocardoso"], orgsBarradas: ["gustavocardoso"] }), false);
});
test("ehOBrain: injected brain or defined; without brain nothing is brain", () => {
  assert.equal(ehOBrain("Dono/Meu-Brain", { brain: "dono/meu-brain" }), true);
  assert.equal(ehOBrain("dono/x", { brain: "dono/meu-brain" }), false);
  assert.equal(ehOBrain("dono/meu-brain", { brain: null }), false);
  assert.equal(ehOBrain(undefined, { brain: "dono/meu-brain" }), false);
  definirBrain("dono/meu-brain");
  assert.equal(ehOBrain("DONO/meu-brain"), true);
  definirBrain(null);
  assert.equal(ehOBrain("dono/meu-brain"), false);
  definirBrain();
});

test("slugDoRemote: github https and ssh", () => {
  assert.equal(slugDoRemote("https://github.com/Dono/Brain.git\n"), "dono/brain");
  assert.equal(slugDoRemote("git@github.com:dono/brain.git"), "dono/brain");
  assert.equal(slugDoRemote("ssh://git@github.com/dono/brain"), "dono/brain");
  assert.equal(slugDoRemote("https://exemplo.com/x/y.git"), null);
});
test("slugDoRemote: ssh host alias, port 443 and credential in URL; disk path and other site are not GitHub repo", () => {
  for (const url of ["git@github-x:Dono/Brain.git", "github-x:dono/brain", "ssh://git@github-x/dono/brain.git", "ssh://git@ssh.github.com:443/dono/brain.git", "ssh://git@github.com:22/dono/brain", "https://x-access-token:abc@github.com/dono/brain.git"]) assert.equal(slugDoRemote(url), "dono/brain", url);
  for (const url of ["git@gitlab.com:dono/brain.git", "ssh://git@exemplo.com/dono/brain.git", "C:/dono/brain", "C:dono/brain", "/srv/dono/brain.git", "../dono/brain", "file:///dono/brain", "", null]) assert.equal(slugDoRemote(url), null, String(url));
});
test("ehOBrain: workspace remote by ssh alias is brain too", (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "brain-remoto-")), antes = process.env.BRAIN_RAIZ;
  t.after(() => { if (antes === undefined) delete process.env.BRAIN_RAIZ; else process.env.BRAIN_RAIZ = antes; definirBrain(); rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); });
  const git = (...a) => assert.equal(spawnSync("git", ["-C", raiz, ...a]).status, 0);
  git("init", "-q"); git("remote", "add", "origin", "git@github-zq:zq-dono/zq-brain.git");
  process.env.BRAIN_RAIZ = raiz;
  definirBrain();
  assert.equal(ehOBrain("ZQ-dono/zq-brain"), true);
  assert.equal(ehOBrain("zq-dono/outro"), false);
});
test("repeated repo in old list gives no error: list ignored", () => {
  assert.deepEqual(validarEsteira({ repos: [{ repo: "a/b", projeto: "p" }, { repo: "A/B", projeto: "q" }] }), validarEsteira({}));
});

// The reach in ciclo.alcancaRepo format: { ok, privado, dono, permissao, arquivado, slug }.
const alcance = (permissao, extra = {}) => ({ ok: true, privado: true, dono: "acme", permissao, arquivado: false, slug: "acme/app", ...extra });

test("ESCRITA: GitHub permissions that let push", () => assert.deepEqual(ESCRITA, ["ADMIN", "MAINTAIN", "WRITE"]));
test("repoRecebePush: WRITE, MAINTAIN and ADMIN pass, public or private, any owner", () => {
  for (const p of ["WRITE", "MAINTAIN", "ADMIN"]) {
    assert.equal(repoRecebePush(alcance(p)), true, p);
    assert.equal(repoRecebePush(alcance(p, { privado: false })), true, `${p} público`);
    assert.equal(repoRecebePush(alcance(p, { dono: "AcmeLabs", slug: "AcmeLabs/caixa-de-ferramentas" })), true, `${p} de org`);
  }
});
test("repoRecebePush: two real VPS repos (ADMIN and MAINTAIN, private) get push", () => {
  const doGh = (j) => ({ ok: true, privado: j.isPrivate, dono: j.nameWithOwner.split("/")[0], permissao: j.viewerPermission, arquivado: j.isArchived, slug: j.nameWithOwner });
  assert.equal(repoRecebePush(doGh({ isArchived: false, isPrivate: true, nameWithOwner: "gustavocardoso/esteira-teste", viewerPermission: "ADMIN" })), true);
  assert.equal(repoRecebePush(doGh({ isArchived: false, isPrivate: true, nameWithOwner: "AcmeLabs/caixa-de-ferramentas", viewerPermission: "MAINTAIN" })), true);
});
test("repoRecebePush: READ, TRIAGE, no permission, archived and errored reach do not pass", () => {
  for (const p of ["READ", "TRIAGE", null, undefined, "", "write"]) assert.equal(repoRecebePush(alcance(p)), false, String(p));
  assert.equal(repoRecebePush(alcance("ADMIN", { arquivado: true })), false);
  assert.equal(repoRecebePush({ erro: "gh: Could not resolve to a Repository" }), false);
  assert.equal(repoRecebePush({ ok: false, permissao: "ADMIN" }), false);
  assert.equal(repoRecebePush(null), false);
  assert.equal(repoRecebePush(undefined), false);
});
test("MSG_REPO_RECUSADO: cites permission, or says archived", () => {
  assert.equal(MSG_REPO_RECUSADO("a/b", { permissao: "READ" }), "O GitHub do servidor não pode empurrar para a/b (permissão: READ).");
  assert.equal(MSG_REPO_RECUSADO("a/b", { permissao: null }), "O GitHub do servidor não pode empurrar para a/b (permissão: desconhecida).");
  assert.equal(MSG_REPO_RECUSADO("a/b", undefined), "O GitHub do servidor não pode empurrar para a/b (permissão: desconhecida).");
  assert.equal(MSG_REPO_RECUSADO("a/b", { permissao: "ADMIN", arquivado: true }), "O repo a/b está arquivado no GitHub: não sai PR.");
});

test("repoValido: only GitHub owner/name; nothing becoming option, path or other host reaches gh/git", () => {
  for (const ruim of ["-x/y", "a/../b", "a/..", "a/.", "../a", "a/b c", "a/b --upload-pack=x", "a/b\n--upload-pack=x", "git@x:a/b", "git@evil:x/y",
    "https://github.com/a/b", "site/public/conversation.js", "a/b/c", "a", "/a/b", "a/", "a/-b", "a-/b", "a\\b", "a/b;rm", "a/b$(x)", "", "   ", "a/b\u0000",
    `${"a".repeat(40)}/b`, `a/${"b".repeat(101)}`]) {
    assert.equal(repoValido(ruim), null, JSON.stringify(ruim));
  }
  for (const ruim of [null, undefined, 7, {}, ["a/b"]]) assert.equal(repoValido(ruim), null, String(ruim));
  assert.equal(repoValido(" acme/app "), "acme/app");
  assert.equal(repoValido("AcmeLabs/caixa-de-ferramentas"), "AcmeLabs/caixa-de-ferramentas");
  assert.equal(repoValido("acme/.github"), "acme/.github");
  assert.equal(repoValido("a-b/c_d.e"), "a-b/c_d.e");
  assert.equal(repoValido(`${"a".repeat(39)}/${"b".repeat(100)}`), `${"a".repeat(39)}/${"b".repeat(100)}`);
});

test("reposDoPedido: GitHub URL always counts, with or without .git, /pull or /tree", () => {
  assert.deepEqual(reposDoPedido("conserta o login em https://github.com/acme/app/pull/3"), ["acme/app"]);
  assert.deepEqual(reposDoPedido("clona https://github.com/acme/app.git e roda"), ["acme/app"]);
  assert.deepEqual(reposDoPedido("veja https://www.github.com/acme/app/tree/main/src."), ["acme/app"]);
  assert.deepEqual(reposDoPedido("(https://github.com/acme/app)"), ["acme/app"]);
  assert.deepEqual(reposDoPedido("em https://github.com/acme/app."), ["acme/app"]);
});
test("reposDoPedido: loose owner/name only with known owner, surrounded by space, punctuation or backtick", () => {
  const conhecidos = ["dono1"];
  assert.deepEqual(reposDoPedido("no dono1/x e em src/app.mjs", { conhecidos }), ["dono1/x"]);
  assert.deepEqual(reposDoPedido("no `Dono1/x`, por favor", { conhecidos }), ["Dono1/x"]);
  assert.deepEqual(reposDoPedido("arruma dono1/x.", { conhecidos }), ["dono1/x"]);
  assert.deepEqual(reposDoPedido("muda site/public/conversation.js", { conhecidos }), []);
  assert.deepEqual(reposDoPedido("muda ops/pipeline", { conhecidos }), []);
  assert.deepEqual(reposDoPedido("no a/b", { conhecidos }), []);
  assert.deepEqual(reposDoPedido("no dono1/x/src/app.mjs", { conhecidos }), []);
  assert.deepEqual(reposDoPedido("em pasta/dono1/x", { conhecidos }), []);
  assert.deepEqual(reposDoPedido("em https://gitlab.com/dono1/x", { conhecidos }), []);
  assert.deepEqual(reposDoPedido("no dono1/x", {}), []);
});
test("reposDoPedido: two different repos give both, in text order, without repeating", () => {
  const conhecidos = ["dono1"];
  assert.deepEqual(reposDoPedido("leva de https://github.com/acme/app para dono1/site", { conhecidos }), ["acme/app", "dono1/site"]);
  assert.deepEqual(reposDoPedido("dono1/site e https://github.com/acme/app", { conhecidos }), ["dono1/site", "acme/app"]);
  assert.deepEqual(reposDoPedido("https://github.com/Acme/App/pull/1 e https://github.com/acme/app/pull/2 e acme/app", { conhecidos: ["acme"] }), ["Acme/App"]);
});
test("reposDoPedido: hostile slug does not come out", () => {
  const conhecidos = ["dono1"];
  assert.deepEqual(reposDoPedido("https://github.com/-x/y e https://github.com/a/..", { conhecidos }), []);
  assert.deepEqual(reposDoPedido("git@evil:dono1/x --upload-pack=y", { conhecidos: [] }), []);
  assert.deepEqual(reposDoPedido(undefined), []);
});

test("modelosDaEsteira: Claude and, only with OpenCode key, DeepSeek and Ember (all in Claude Code); never OpenClaw", () => {
  assert.deepEqual(modelosDaEsteira({}), [{ ref: "claude-code", nome: "Claude", esforcos: ["low", "medium", "high", "xhigh", "max"], padrao: "high" }]);
  assert.deepEqual(modelosDaEsteira({ OPENCODE_API_KEY: "  " }).map((m) => m.ref), ["claude-code"]);
  const com = modelosDaEsteira({ OPENCODE_API_KEY: "oc" });
  assert.deepEqual(com.map((m) => [m.ref, m.nome, m.padrao]), [["claude-code-deepseek", "DeepSeek", "high"], ["claude-code-ember", "Ember", "high"], ["claude-code", "Claude", "high"]]);
  assert.deepEqual(com[1].esforcos, ["low", "medium", "high", "xhigh", "max"]);
});

test("escolhaDoCard: without model, Claude Code at default effort; outside list, 400; DeepSeek without key, 400 with key sentence", () => {
  const env = { OPENCODE_API_KEY: "oc" };
  assert.deepEqual(escolhaDoCard({}, {}), { modelo: "claude-code", esforco: "high" });
  assert.deepEqual(escolhaDoCard({ modelo: null, esforco: null }, {}), { modelo: "claude-code", esforco: "high" });
  assert.deepEqual(escolhaDoCard({ modelo: "claude-code", esforco: "max" }, {}), { modelo: "claude-code", esforco: "max" });
  assert.deepEqual(escolhaDoCard({ modelo: "claude-code-deepseek" }, env), { modelo: "claude-code-deepseek", esforco: "high" });
  assert.deepEqual(escolhaDoCard({ modelo: "claude-code-deepseek", esforco: "low" }, env), { modelo: "claude-code-deepseek", esforco: "low" });
  for (const modelo of ["opus", "fable", "opencode-go/deepseek-v4.1-flash", "anthropic/claude-opus-5-5", "", "Claude-Code", 7, {}]) {
    assert.throws(() => escolhaDoCard({ modelo }, env), status400("Modelo inválido."), String(modelo));
  }
  for (const esforco of ["off", "minimal", "", "MAX", 3]) {
    assert.throws(() => escolhaDoCard({ modelo: "claude-code", esforco }, env), status400("Esforço indisponível para esse modelo."), String(esforco));
  }
  assert.deepEqual(escolhaDoCard({ modelo: "claude-code-ember" }, env), { modelo: "claude-code-ember", esforco: "high" });
  assert.throws(() => escolhaDoCard({ modelo: "claude-code-deepseek" }, {}), status400("Este modelo precisa da OPENCODE_API_KEY no .env da VPS."));
  assert.throws(() => escolhaDoCard({ modelo: "claude-code-ember" }, {}), status400("Este modelo precisa da OPENCODE_API_KEY no .env da VPS."));
});

test("nomeDoModeloDoCard: selector name; old card without model ran in Claude Code, with alias says which", () => {
  assert.equal(nomeDoModeloDoCard("claude-code"), "Claude");
  assert.equal(nomeDoModeloDoCard("claude-code-deepseek"), "DeepSeek");
  assert.equal(nomeDoModeloDoCard("claude-code-ember"), "Ember");
  assert.equal(nomeDoModeloDoCard(null), "Claude");
  assert.equal(nomeDoModeloDoCard("opus"), "Claude (Opus)");
  assert.equal(nomeDoModeloDoCard("haiku"), "Claude (Haiku)");
  assert.equal(nomeDoModeloDoCard("<b>x</b>"), "Claude");
});

test("aliasAntigo: card aliases from before 11 Dec still count in execution only", () => {
  assert.deepEqual(ALIASES_ANTIGOS, ["fable", "opus", "sonnet", "haiku"]);
  for (const m of ["fable", "opus", "sonnet", "haiku"]) assert.equal(aliasAntigo(m), true, m);
  for (const m of [null, undefined, "claude-code", "claude-code-deepseek", "gpt", "", "Sonnet", " sonnet", "--model", 7, {}]) assert.equal(aliasAntigo(m), false, String(m));
});

test("esforcoDaEtapa: QA below cuidadosa drops to medium; lower one, no effort, cuidadosa and other stages stay", () => {
  for (const modelo of ["claude-code", "claude-code-deepseek", null, "opus"]) {
    for (const nivel of [null, "normal"]) {
      for (const [esforco, qa] of [["max", "medium"], ["high", "medium"], ["medium", "medium"], ["low", "low"], [null, null]]) {
        assert.equal(esforcoDaEtapa({ modelo, nivel, esforco }, "qa"), qa, `${modelo} ${esforco}`);
        for (const etapa of ["grill", "dev", "review"]) assert.equal(esforcoDaEtapa({ modelo, nivel, esforco }, etapa), esforco);
      }
    }
    assert.equal(esforcoDaEtapa({ modelo, nivel: "cuidadosa", esforco: "max" }, "qa"), "max");
  }
});

test("esforcoDaEtapa: Dev mechanical ticket drops to medium, never rises; in cuidadosa and outside Dev, stays", () => {
  for (const modelo of ["claude-code", "claude-code-deepseek", null]) {
    for (const [esforco, dev] of [["max", "medium"], ["high", "medium"], ["medium", "medium"], ["low", "low"], [null, null]]) {
      assert.equal(esforcoDaEtapa({ modelo, nivel: "normal", esforco }, "dev", { mecanico: true }), dev, `${modelo} ${esforco}`);
      assert.equal(esforcoDaEtapa({ modelo, nivel: "normal", esforco }, "dev", { mecanico: false }), esforco);
      for (const etapa of ["grill", "review"]) assert.equal(esforcoDaEtapa({ modelo, nivel: "normal", esforco }, etapa, { mecanico: true }), esforco);
    }
    assert.equal(esforcoDaEtapa({ modelo, nivel: "cuidadosa", esforco: "max" }, "dev", { mecanico: true }), "max");
  }
});

test("qaBarrado: listed repo (case-insensitive) gives reason with its name; outside list, null", () => {
  // Owner client fixture: the cliente.json default is empty.
  const regras = { donosMain: ["gustavocardoso"], orgsBarradas: ["AcmeLabs"], qaBarrado: ["AcmeLabs/caixa-de-ferramentas"] };
  assert.equal(qaBarrado("AcmeLabs/caixa-de-ferramentas", lerCliente(mkdtempSync(join(tmpdir(), "qa-barrado-"))).esteira), null, "sem cliente.json, nada barrado");
  assert.equal(qaBarrado("acmelabs/caixa-de-ferramentas", regras), "O QA do caixa-de-ferramentas precisa do ambiente de teste na VPS (ponto 6 do spec de 8 dez), que ainda não existe. Quando existir, tire o repo de esteira.qaBarrado em config/cliente.json e clique em Retomar.");
  assert.equal(qaBarrado("AcmeLabs/caixa-de-ferramentas", regras), qaBarrado("acmelabs/caixa-de-ferramentas", regras));
  assert.equal(qaBarrado("gustavocardoso/x", regras), null);
  assert.equal(qaBarrado("AcmeLabs/outro", regras), null);
  assert.match(qaBarrado("Dono/Loja", { qaBarrado: ["dono/loja"] }), /^O QA do loja precisa do ambiente de teste na VPS \(ponto 6/);
  assert.equal(qaBarrado("gustavocardoso/x", { qaBarrado: [] }), null);
  assert.equal(qaBarrado("gustavocardoso/x", undefined), null);
  assert.equal(qaBarrado("", regras), null);
});

test("modeloDaEtapa: grill, QA and review run on Sonnet; dev and who chose other model stay as is", () => {
  for (const etapa of ["grill", "qa", "review"]) {
    for (const modelo of [undefined, null, "", "claude-code"]) assert.equal(modeloDaEtapa({ modelo }, etapa), "sonnet", `${etapa} ${modelo}`);
    assert.equal(modeloDaEtapa({}, etapa), "sonnet");
    for (const modelo of ["claude-code-deepseek", "claude-code-ember", "opus"]) assert.equal(modeloDaEtapa({ modelo }, etapa), modelo, `${etapa} ${modelo}`);
  }
  assert.equal(modeloDaEtapa({}, "dev"), undefined);
  assert.equal(modeloDaEtapa({ modelo: "claude-code" }, "dev"), "claude-code");
  assert.equal(modeloDaEtapa({ modelo: "claude-code-deepseek" }, "dev"), "claude-code-deepseek");
});

test("Claude version on card: stored on creation; counts everywhere but questions, tests and review, which stay on Sonnet", () => {
  for (const [versao, nome] of [["opus", "Claude Opus"], ["sonnet", "Claude Sonnet"], ["haiku", "Claude Haiku"], ["fable", "Claude Fable"]]) {
    const modelo = `claude-code:${versao}`;
    assert.deepEqual(escolhaDoCard({ modelo }, {}), { modelo, esforco: "high" });
    assert.deepEqual(escolhaDoCard({ modelo, esforco: "max" }, {}), { modelo, esforco: "max" });
    for (const etapa of ["grill", "qa", "review", "seguranca"]) assert.equal(modeloDaEtapa({ modelo }, etapa), "sonnet", `${etapa} ${versao}`);
    for (const etapa of ["produto", "design", "dev"]) assert.equal(modeloDaEtapa({ modelo }, etapa), modelo, `${etapa} ${versao}`);
    assert.equal(nomeDoModeloDoCard(modelo), nome);
    assert.equal(esforcoDaEtapa({ modelo, esforco: "max" }, "qa"), "medium");
  }
  assert.throws(() => escolhaDoCard({ modelo: "claude-code:gpt-5" }, {}), status400("Modelo inválido."));
});
