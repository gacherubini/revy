import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mascarar, segredosDoEnv, segredosDoProcesso } from "./mascara.mjs";

test(".env value becomes •••; short value stays", () => {
  const dir = mkdtempSync(join(tmpdir(), "mascara-"));
  const env = join(dir, ".env");
  writeFileSync(env, '# comentário\n\nPORTA=3000\nSENHA_X="valor-bem-longo-123"\nOUTRO_TOKEN=\'abcdefgh\'\n');
  const segredos = segredosDoEnv(env);
  assert.deepEqual(segredos.sort(), ["abcdefgh", "valor-bem-longo-123"]);
  assert.equal(mascarar("usa valor-bem-longo-123 e abcdefgh na porta 3000", segredos), "usa ••• e ••• na porta 3000");
  assert.deepEqual(segredosDoEnv(join(dir, "nao-existe.env")), []);
});

test("key in format acharSegredos knows becomes •••", () => {
  const chave = "sk-" + "a1B2c3D4e5F6g7H8i9J0k1L2";
  const saida = mascarar(`antes\nANTHROPIC=${chave}\ndepois`, []);
  assert.ok(!saida.includes(chave));
  assert.ok(saida.includes("•••"));
  assert.ok(saida.includes("antes") && saida.includes("depois"));
});

test("PEM private key becomes ••• whole, also without END", () => {
  const corpo = "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nlinha2linha2linha2\n-----END OPENSSH PRIVATE KEY-----";
  const saida = mascarar(`antes\n${corpo}\ndepois`, []);
  assert.ok(!saida.includes("b3BlbnNz") && !saida.includes("linha2"));
  assert.ok(saida.includes("antes") && saida.includes("depois"));
  const solta = mascarar("x\n-----BEGIN RSA PRIVATE KEY-----\nabcdef\nghijkl", []);
  assert.ok(!solta.includes("abcdef") && solta.startsWith("x"));
});

test("process environment secrets enter by variable name", () => {
  const amb = { MINHA_API_KEY: "valor-da-chave-1", PORTA: "12345678900", CURTO_TOKEN: "abc", NOME: "nome-longo-qualquer" };
  assert.deepEqual(segredosDoProcesso(amb), ["valor-da-chave-1"]);
});

test("comment at end of .env line does not enter value", () => {
  const dir = mkdtempSync(join(tmpdir(), "mascara-"));
  const env = join(dir, ".env");
  writeFileSync(env, "KEY=abc12345xyz # prod\n");
  assert.deepEqual(segredosDoEnv(env), ["abc12345xyz"]);
});

test("secret with quotes and slash also vanishes in JSON escaped form", () => {
  const s = 'ab"cd\efgh1234';
  const saida = mascarar(JSON.stringify({ x: s }), [s]);
  assert.ok(!saida.includes("efgh1234"));
});

test(".env: only key looking like secret (or _URL) becomes secret; rest stays visible", () => {
  const dir = mkdtempSync(join(tmpdir(), "mascara-"));
  const env = join(dir, ".env");
  writeFileSync(env, "BRAIN_ENTREGA=telegram\nPAINEL_DOMINIO=painel.exemplo.com.br\nBACKUP_DESTINO=/srv/backup/x\nGITHUB_TOKEN=ghp_abcdefghijk123\nBACKUP_S3_SEGREDO=abcdefgh12345678\nBRAIN_DB_URL=postgres://u:senhaSecreta1@h/db\n");
  const segredos = segredosDoEnv(env);
  assert.deepEqual(segredos.sort(), ["abcdefgh12345678", "ghp_abcdefghijk123", "postgres://u:senhaSecreta1@h/db"]);
  const saida = mascarar("telegram painel.exemplo.com.br /srv/backup/x ghp_abcdefghijk123 abcdefgh12345678", segredos);
  assert.equal(saida, "telegram painel.exemplo.com.br /srv/backup/x ••• •••");
});

test("process GIT_AUTHOR_NAME is not secret", () => {
  assert.deepEqual(segredosDoProcesso({ GIT_AUTHOR_NAME: "gustavocardoso12", GIT_COMMITTER_EMAIL: "gustavocardoso@x.com" }), []);
});

test("_URL that is just a site address is not secret; with password, path or query, is", () => {
  const amb = {
    GITHUB_SERVER_URL: "https://github.com", PAINEL_URL: "http://127.0.0.1:8789/", BRAIN_DB_URL: "postgres://u:senhaSecreta1@h/db",
    SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/T1/B2/abc", ICAL_URL: "https://x.com/?token=abc123", COM_USUARIO_URL: "https://u:p@x.com",
  };
  assert.deepEqual(segredosDoProcesso(amb).sort(), ["https://hooks.slack.com/services/T1/B2/abc", "https://u:p@x.com", "https://x.com/?token=abc123", "postgres://u:senhaSecreta1@h/db"]);
  assert.equal(mascarar("https://github.com/acme/app/pull/7", segredosDoProcesso(amb)), "https://github.com/acme/app/pull/7");
  const dir = mkdtempSync(join(tmpdir(), "mascara-"));
  writeFileSync(join(dir, ".env"), "GITHUB_SERVER_URL=https://github.com\nAPI_KEY=https://github.com\n");
  assert.deepEqual(segredosDoEnv(join(dir, ".env")), ["https://github.com"]); // by the name API_KEY, not the URL
});
