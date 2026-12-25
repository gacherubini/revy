import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loginOfKey, readKey, removeKey, saveKey } from "./key.mjs";

const TOKEN = `github_pat_${"a".repeat(40)}`, REPO = "dono/projeto";
function workspace(t) {
  const raiz = mkdtempSync(join(tmpdir(), "open-source-key-")); t.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "estado", "conexoes"), { recursive: true });
  return raiz;
}
/** GitHub for a token: `repo`, `comment` and `code` are the answers to the three proofs. */
const github = ({ repo = 200, comment = 422, code = 403, login = "dona" } = {}, calls = []) => async (url, { method = "GET", headers }) => {
  calls.push(`${method} ${new URL(url).pathname}`);
  assert.equal(headers.authorization, `Bearer ${TOKEN}`);
  if (url.endsWith("/user")) return Response.json({ login });
  return new Response(null, { status: url.endsWith("/git/refs") ? code : url.endsWith("/comments") ? comment : repo });
};

test("a limited token is saved for the owner's eyes only, and comes back only here", async (t) => {
  const raiz = workspace(t);
  assert.equal(readKey(raiz, "porteiro"), null);
  await saveKey(raiz, "porteiro", { login: "Dona", repo: REPO, token: ` ${TOKEN}\n`, fetchImpl: github() });
  assert.equal(readKey(raiz, "porteiro"), TOKEN); assert.equal(readKey(raiz, "outro"), null);
  if (process.platform !== "win32") assert.equal(statSync(join(raiz, "estado/conexoes/open-source-porteiro.json")).mode & 0o777, 0o600);
  removeKey(raiz, "porteiro"); assert.equal(readKey(raiz, "porteiro"), null);
});

test("a token that changes code, that can't comment or that doesn't reach the repository isn't saved", async (t) => {
  const raiz = workspace(t);
  // 422 and 404 are GitHub taking the request: the permission is there.
  for (const [answers, reason] of [[{ code: 422 }, /mexer no código/], [{ code: 404 }, /mexer no código/], [{ code: 201 }, /mexer no código/], [{ comment: 403 }, /Falta permissão/], [{ repo: 404 }, /não alcança/]])
    await assert.rejects(saveKey(raiz, "porteiro", { login: "Dona", repo: REPO, token: TOKEN, fetchImpl: github(answers) }), (e) => e.status === 400 && reason.test(e.message) && !e.message.includes(TOKEN));
  assert.equal(existsSync(join(raiz, "estado/conexoes/open-source-porteiro.json")), false);
});

test("other kinds of token are refused before anything goes out", async (t) => {
  const raiz = workspace(t), calls = [];
  for (const token of ["", "ghp_abc", `gho_${"a".repeat(36)}`, `${TOKEN}\nx: y`, null]) await assert.rejects(saveKey(raiz, "porteiro", { login: "Dona", repo: REPO, token, fetchImpl: github({}, calls) }), { status: 400 });
  await assert.rejects(saveKey(raiz, "../fora", { login: "Dona", repo: REPO, token: TOKEN, fetchImpl: github({}, calls) }), { status: 400 });
  assert.deepEqual(calls, []);
});

test("GitHub down: the error says so, without the token", async (t) => {
  const raiz = workspace(t);
  await assert.rejects(saveKey(raiz, "porteiro", { login: "Dona", repo: REPO, token: TOKEN, fetchImpl: async () => { throw new Error(`Bearer ${TOKEN}`); } }), (e) => e.status === 502 && !`${e.message}${e.stack}`.includes(TOKEN));
});

test("a broken file is the same as no key", (t) => {
  const raiz = workspace(t), file = join(raiz, "estado/conexoes/open-source-porteiro.json");
  for (const text of ["{", "[]", "{}", '{"token":7}', '{"token":"ghp_x"}']) { writeFileSync(file, text); assert.equal(readKey(raiz, "porteiro"), null); }
  assert.ok(readFileSync(file));
});

test("a token of another GitHub account isn't saved", async (t) => {
  const raiz = workspace(t);
  await assert.rejects(saveKey(raiz, "porteiro", { login: "dona", repo: REPO, token: TOKEN, fetchImpl: github({ login: "outra" }) }), (e) => e.status === 400 && /outra conta/.test(e.message));
  await assert.rejects(saveKey(raiz, "porteiro", { repo: REPO, token: TOKEN, fetchImpl: github() }), { status: 409 });
  assert.equal(readKey(raiz, "porteiro"), null);
});

test("only 401 means a bad key: anything else is tried again later", async () => {
  const answer = (status) => async () => new Response("{}", { status });
  assert.equal(await loginOfKey(TOKEN, answer(401)), null);
  for (const status of [403, 429, 500, 200]) await assert.rejects(loginOfKey(TOKEN, answer(status)), { status: 502 });
});
