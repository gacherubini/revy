import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { raizDoMotor } from "./roots.mjs";
import { aCadaLinha, linhaJson, linhas } from "./lines.mjs";

const COLADO = "antes\u2028meio\u2029fim 👍";
const ler = async (pedacos) => { const r = []; for await (const l of linhas(Readable.from(pedacos))) r.push(l); return r; };

test("line ends only at \\n, wherever text comes split", async () => {
  const msg = JSON.stringify({ a: COLADO }), bytes = Buffer.from(`${msg}\r\n\n${msg}\nfim`);
  assert.deepEqual(await ler([bytes]), [msg, "", msg, "fim"]);
  assert.deepEqual(await ler([...bytes].map((b) => Buffer.from([b]))), [msg, "", msg, "fim"], "byte a byte: o caractere não se parte");
  assert.deepEqual(await ler([`${msg}\n`]), [msg], "sem linha vazia no fim");
  assert.deepEqual(await ler([]), []);
});

test("aCadaLinha does not wait an answer to read next line", async () => {
  const vistas = [];
  let soltar;
  const presa = new Promise((r) => { soltar = r; });
  await aCadaLinha(Readable.from(["a\nb\n"]), async (l) => { vistas.push(l); await presa; });
  assert.deepEqual(vistas, ["a", "b"]);
  soltar();
});

test("linhaJson: one line for any reader, with same value", () => {
  const l = linhaJson({ a: COLADO });
  assert.doesNotMatch(l, /[\u2028\u2029]/);
  assert.deepEqual(JSON.parse(l), { a: COLADO });
});

// The real servers, over stdio: a call with pasted text must get an answer.
const INTEGRACOES = { app: { url: "https://mcp.test/mcp", login: "oauth", tools: ["ler_pagina"] }, composio: { url: "${COMPOSIO_URL}", modo: "leitura", toolkits: {} } };
const SERVIDORES = {
  "ops/company/brain-mcp.mjs": {},
  "ops/prospecting/mcp.mjs": { PROSPECCAO_EXECUCAO: "1", PROSPECCAO_TOKEN: "x", PROSPECCAO_PORTA: "1" },
  "ops/connections/personal-whatsapp/mcp.mjs": {},
  "ops/connections/mcp-connection.mjs": { CONEXAO: "app" },
  "ops/connections/composio-mcp.mjs": { COMPOSIO_URL: "http://127.0.0.1:1/mcp" },
  "ops/claude-code/fixtures/mcp-echo.mjs": {},
};
for (const [arquivo, env] of Object.entries(SERVIDORES)) test(`${arquivo}: U+2028 and U+2029 inside call do not leave it unanswered`, { timeout: 60_000 }, async (t) => {
  const raiz = mkdtempSync(join(tmpdir(), "linhas-"));
  mkdirSync(join(raiz, "config"));
  writeFileSync(join(raiz, "config", "pessoas.json"), JSON.stringify({ ana: { dono: true } }));
  writeFileSync(join(raiz, "config", "integracoes.json"), JSON.stringify(INTEGRACOES));
  const p = spawn(process.execPath, [join(raizDoMotor(), arquivo)], { env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, BRAIN_RAIZ: raiz, BRAIN_PESSOA: "ana", ...env }, stdio: ["pipe", "pipe", "pipe"] });
  t.after(() => p.kill());
  let erro = "";
  p.stderr.on("data", (d) => { erro += d; });
  p.stdin.end([1, 2].map((id) => `${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "nao_existe", arguments: { texto: COLADO } } })}\n`).join(""));
  const ids = [];
  for await (const l of linhas(p.stdout)) { ids.push(JSON.parse(l).id); if (ids.length === 2) break; }
  assert.deepEqual(ids.sort(), [1, 2], erro);
});

// Who reads protocol with `readline` gets the defect back. Left out: the terminal conversation (readline/promises), the validator (only receives
// ids) and the scripts bridge (runs without access to another file; who writes to it uses linhaJson).
test("no server reads stdin with readline", () => {
  const LIVRES = ["ops/agent/config-validator.mjs", "ops/skills/scripts-bridge.mjs"];
  const arquivos = ["ops", "site/server"].flatMap((d) => readdirSync(join(raizDoMotor(), d), { recursive: true }).map((f) => `${d}/${f.replaceAll("\\", "/")}`));
  const achados = arquivos.filter((f) => /\.mjs$/.test(f) && !/\.test\.mjs$|node_modules/.test(f) && /from ["']node:readline["']/.test(readFileSync(join(raizDoMotor(), f), "utf8")));
  assert.deepEqual(achados.sort(), LIVRES);
});
