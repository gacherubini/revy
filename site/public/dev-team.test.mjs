import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { PAPEIS } from "../../ops/pipeline/chat-conversation.mjs";
import { PERSONAGENS } from "./characters.mjs";
import { COLUNAS_DO_TIME, TIME, classeDoPapel, rostoDoPapel } from "./dev-team.mjs";

const css = readFileSync(new URL("./dev-team.css", import.meta.url), "utf8");

test("every server role has same name, project character and color in both themes", () => {
  assert.deepEqual(Object.fromEntries(Object.entries(TIME).map(([id, p]) => [id, p.nome])), { ...PAPEIS });
  for (const [id, p] of Object.entries(TIME)) {
    assert.ok(PERSONAGENS.includes(p.personagem), p.personagem);
    assert.ok(existsSync(new URL(`./characters/${p.personagem}-face.png`, import.meta.url)));
    assert.ok(COLUNAS_DO_TIME.includes(p.coluna));
    assert.equal(css.match(new RegExp(`--td-${p.coluna}:`, "g"))?.length, 2, `${id}: escuro e claro`);
    assert.match(css, new RegExp(`\\.${classeDoPapel(id)}\\b[^{]*\\{[^}]*--td:\\s*var\\(--td-${p.coluna}\\)`));
  }
});

test("unknown role does not break screen", () => {
  for (const id of ["toString", "novo", null, undefined]) assert.equal(classeDoPapel(id) + rostoDoPapel(id), "");
});
