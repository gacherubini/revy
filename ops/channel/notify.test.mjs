import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { avisar } from "./notify.mjs";

const pessoas = {
  gustavo: { dono: true, telegram: { id: 1, grupo: -100123, topicos: { alertas: 77 } } },
};
const ambiente = { TELEGRAM_BOT_TOKEN: "000:token-ficticio" };

const buscaQueResponde = (chamadas, resposta = { ok: true, result: { message_id: 5 } }, status = 200) =>
  async (url, opcoes) => {
    chamadas.push({ url, corpo: JSON.parse(opcoes.body) });
    return { ok: status < 400, status, json: async () => resposta };
  };

test("sends to alerts chat and topic with title and text", async () => {
  const chamadas = [];
  const r = await avisar({ titulo: "Servidor", texto: "caiu; \"de novo\"\nlinha 2" }, { env: ambiente, pessoas, buscar: buscaQueResponde(chamadas) });
  assert.deepEqual(r, { ok: true });
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].corpo.chat_id, -100123);
  assert.equal(chamadas[0].corpo.message_thread_id, 77);
  assert.equal(chamadas[0].corpo.text, "Servidor\n\ncaiu; \"de novo\"\nlinha 2");
});

test("without title sends text only", async () => {
  const chamadas = [];
  const r = await avisar({ titulo: "", texto: "só isto" }, { env: ambiente, pessoas, buscar: buscaQueResponde(chamadas) });
  assert.equal(r.ok, true);
  assert.equal(chamadas[0].corpo.text, "só isto");
});

test("empty or space-only text is invalid input, without network", async () => {
  for (const texto of ["", "  \n ", undefined]) {
    const chamadas = [];
    const r = await avisar({ titulo: "T", texto }, { env: ambiente, pessoas, buscar: buscaQueResponde(chamadas) });
    assert.deepEqual(r, { ok: false, erro: "entrada-invalida" });
    assert.equal(chamadas.length, 0);
  }
});

test("without Telegram config returns sem-telegram, without network", async () => {
  const semGrupo = { gustavo: { dono: true, telegram: { id: 1 } } };
  const semTopico = { gustavo: { dono: true, telegram: { id: 1, grupo: -100123, topicos: {} } } };
  const casos = [
    { env: ambiente, pessoas: semTopico },
    { env: {}, pessoas },
    { env: ambiente, pessoas: {} },
    { env: ambiente, pessoas: semGrupo },
  ];
  for (const caso of casos) {
    const chamadas = [];
    const r = await avisar({ titulo: "T", texto: "x" }, { ...caso, buscar: buscaQueResponde(chamadas) });
    assert.deepEqual(r, { ok: false, erro: "sem-telegram" });
    assert.equal(chamadas.length, 0);
  }
});

test("Telegram error becomes falhou, without token", async () => {
  const chamadas = [];
  const r = await avisar({ titulo: "T", texto: "x" }, { env: ambiente, pessoas, buscar: buscaQueResponde(chamadas, { ok: false, description: "Bad Request" }, 400) });
  assert.equal(r.ok, false);
  assert.equal(r.erro, "falhou");
  assert.match(r.detalhe, /Telegram 400/);
  assert.ok(!JSON.stringify(r).includes("token-ficticio"));
});

test("throwing network becomes falhou", async () => {
  const r = await avisar({ titulo: "T", texto: "x" }, { env: ambiente, pessoas, buscar: async () => { throw new Error("boom"); } });
  assert.equal(r.ok, false);
  assert.equal(r.erro, "falhou");
  assert.match(r.detalhe, /falha de rede/);
});

test("as command, from another folder and without shell: empty text exits 1 with one stderr line", () => {
  const script = fileURLToPath(new URL("./notify.mjs", import.meta.url));
  const cwd = mkdtempSync(join(tmpdir(), "avisar-"));
  const env = { ...process.env };
  delete env.TELEGRAM_BOT_TOKEN;
  const r = spawnSync(process.execPath, [script, "Titulo", "   "], { cwd, env, encoding: "utf8" });
  assert.equal(r.status, 1);
  const linhas = r.stderr.split(/\r?\n/).filter((l) => l.trim());
  assert.equal(linhas.length, 1);
  assert.match(linhas[0], /entrada-invalida/);
});
