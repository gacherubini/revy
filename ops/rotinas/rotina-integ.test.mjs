// Guard of the link between pieces of event routine with claude-code executor, end to end:
// executor (watcher) -> rodarRotina (real settings) -> real hook in subprocess (settings command, by `sh -c`, as
// Claude Code runs) -> record in test Postgres -> question to owner -> alvoDoSim -> decidir -> hook exits 0.
// Only `claude` is fake: `rodar` takes settings rodarRotina built and runs hook with them. Skips without database or shell.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { alvoDoSim, decidir, hashDaChamada, lerAprovacao, pendentesDaPessoa, registroNoBanco } from "../aprovacao/aprovacao.mjs";
import { arquivoCrons } from "../comum/caminhos.mjs";
import { bancoDeTeste, semBanco, URL_TESTE } from "../testes/banco-teste.mjs";
import { criarClaudeCode } from "../../site/servidor/claude-code.mjs";
import { criarExecutorDeRotinas } from "./executor-claude.mjs";
import { filaEmMemoria } from "./fila.mjs";

// Hook shell: `sh` on Linux; on Windows, Git bash (without it, skips).
const BASH_DO_GIT = "C:/Program Files/Git/bin/bash.exe";
const SHELL = process.platform === "win32" ? (existsSync(BASH_DO_GIT) ? BASH_DO_GIT : null) : "/bin/sh";
const pular = semBanco || (SHELL ? false : "sem shell para rodar o hook");

const TOKEN = `ghp_${"a1B2".repeat(9)}`;
const GATILHO = { tipo: "github", alvo: "prs", consulta: "is:open review-requested:@me" };
const CRON = { id: "r1", pessoa: "dono1", nome: "Revisar PRs", pedido: "revisar a PR", gatilho: GATILHO, executor: { tipo: "claude-code", conta: "pessoal", repo: "acme/app" } };
const ITEM = { id: "acme/app#7", titulo: "Corrige login", url: "https://github.com/acme/app/pull/7", resumo: { autor: "ana" }, github: { slug: "acme/app", numero: 7, autor: "ana" } };

function rodarHook(command, comando, env) {
  return new Promise((ok) => {
    const p = spawn(SHELL, ["-c", command], { env, stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    p.stdout.on("data", () => {});
    p.stderr.on("data", (d) => { err += d; });
    p.on("close", (code) => ok({ code, err }));
    p.stdin.end(JSON.stringify({ tool_name: "Bash", tool_input: { command: comando }, cwd: "/" }));
  });
}

async function ate(cond, ms = 20_000) {
  const fim = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error("não aconteceu a tempo");
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("real hook -> registry -> watchdog -> alvoDoSim -> yes releases hook", { skip: pular, timeout: 120_000 }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const registro = registroNoBanco(async () => banco);
  const raiz = mkdtempSync(join(tmpdir(), "integ-raiz-")), reposDir = mkdtempSync(join(tmpdir(), "integ-repos-"));
  t.after(() => { for (const p of [raiz, reposDir]) rmSync(p, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
  mkdirSync(join(raiz, "config"), { recursive: true });
  writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ modulos: { rotinasEvento: true } }));
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ dono1: { dono: true }, colab: {} }));
  writeFileSync(arquivoCrons(raiz), JSON.stringify([CRON]));

  // server git and gh, fake: clone, worktree and token.
  const executar = async (cmd, args) => {
    if (cmd === "gh" && args[0] === "auth") return { status: 0, stdout: `${TOKEN}\n`, stderr: "" };
    if (cmd === "gh" && args[0] === "repo" && args[1] === "clone") { mkdirSync(args[3], { recursive: true }); return { status: 0, stdout: "", stderr: "" }; }
    if (cmd === "git" && args.includes("--get")) return { status: 0, stdout: "https://github.com/acme/app.git\n", stderr: "" };
    if (cmd === "git" && args.includes("worktree") && args.includes("add")) { mkdirSync(args[args.indexOf("--detach") + 1], { recursive: true }); return { status: 0, stdout: "", stderr: "" }; }
    if (cmd === "git" && args.includes("worktree") && args.includes("remove")) { rmSync(args[args.indexOf("--force") + 1], { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }); return { status: 0, stdout: "", stderr: "" }; }
    return { status: 0, stdout: "", stderr: "" };
  };

  // Fake `claude`: runs settings hook command, with child env plus test database.
  const visto = {};
  const rodar = async (o) => {
    visto.opcoes = o;
    visto.command = o.settings.hooks.PreToolUse[0].hooks[0].command;
    const env = { ...process.env, ...o.env, BRAIN_DB_URL: URL_TESTE, BRAIN_DB_ESQUEMA: banco.esquema };
    visto.leitura = await rodarHook(visto.command, "gh pr view 7 --repo acme/app", env);
    visto.negar = await rodarHook(visto.command, "gh auth token", env);
    visto.pedir = await rodarHook(visto.command, "gh pr close 7 --repo acme/app", env); // waits for yes
    return { texto: "Tudo certo." };
  };
  const claudeCode = criarClaudeCode({ raiz, env: process.env, estadoPassos: () => null, rodar, reposDir, contas: () => ({ contas: [{ nome: "pessoal" }] }), segredos: () => [] });

  const enviados = [];
  const fila = filaEmMemoria();
  const ex = criarExecutorDeRotinas({ raiz, fila, registro, github: { baseDoRepo: async () => "main" }, executar, reposDir, intervaloPedidosMs: 200, segredos: () => [], claudeCode,
    enviarAoDono: async (texto, opcoes) => { enviados.push({ texto, opcoes }); } });
  await fila.registrar("r1", [ITEM], { estado: "fila", agora: Date.now() });
  const rodando = ex.tique();

  // Watcher found request hook wrote and sent question.
  await ate(() => enviados.length >= 1);
  const pedidos = (await pendentesDaPessoa(registro, "dono1")).filter((r) => r.tool === "github__comando");
  assert.equal(pedidos.length, 1, "o hook gravou um pedido");
  const p = pedidos[0];
  assert.equal(p.canal, "claude-code");
  assert.equal(p.cron, "r1");
  assert.equal(p.chave, `claude-code:${p.sessao}`);
  assert.equal(p.hash, hashDaChamada("github__comando", { comando: "gh pr close 7 --repo acme/app", sessao: p.sessao, cron: "r1" }));
  assert.match(enviados[0].texto, /Responda só sim ou não/);
  assert.deepEqual(enviados[0].opcoes, { cru: true });
  await ate(async () => Number.isFinite((await lerAprovacao(registro, p.id))?.avisadoAoDono));
  const marcado = await lerAprovacao(registro, p.id);

  // The "yes" by owner Telegram: only exact "sim" and only 15 s after notice.
  const chaveTg = "agent:main:telegram:direct:123";
  assert.equal(await alvoDoSim(registro, "dono1", chaveTg, marcado.avisadoAoDono + 1000, "sim"), null, "antes de 15 s não decide");
  assert.equal(await alvoDoSim(registro, "dono1", chaveTg, marcado.avisadoAoDono + 16_000, "ok"), null, "ok não decide");
  const alvo = await alvoDoSim(registro, "dono1", chaveTg, marcado.avisadoAoDono + 16_000, "sim");
  assert.equal(alvo?.id, p.id, "o sim acha o pedido do hook");
  assert.equal((await decidir(registro, { id: alvo.id, agente: "dono1", decisao: "aceitar" })).aprovacao?.estado, "aceito");

  await rodando;
  assert.equal(visto.leitura.code, 0, visto.leitura.err);
  assert.equal(visto.negar.code, 2);
  assert.equal(visto.pedir.code, 0, `o sim libera o hook: ${visto.pedir.err}`);
  assert.equal((await lerAprovacao(registro, p.id)).estado, "usado");
  // --hook cwd/--cabeca are claude cwd and head; target comes from item; token never in command or settings.
  const q = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  assert.ok(visto.command.includes(`--cwd ${q(visto.opcoes.cwd)}`), "--cwd = cwd do claude");
  assert.ok(visto.command.includes(`--cabeca ${q(visto.opcoes.extraDirs[0])}`), "--cabeca = extraDirs[0]");
  assert.ok(visto.command.includes("--repo 'acme/app' --pr '7'"));
  assert.equal(visto.opcoes.env.GH_TOKEN, TOKEN, "o token vai só ao ambiente do claude");
  assert.ok(!visto.command.includes(TOKEN));
  assert.ok(!JSON.stringify(visto.opcoes.settings).includes(TOKEN));
});
