import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";
import { NIVEIS, assuntoDe, enxuto, nivelDo, podeTrocarNivel, sensiveis } from "./level.mjs";

test("nivelDo: without level, or unknown value, counts normal", () => {
  for (const n of NIVEIS) assert.equal(nivelDo({ nivel: n }), n);
  for (const c of [null, undefined, {}, { nivel: null }, { nivel: "x" }]) assert.equal(nivelDo(c), "normal");
});
test("lean: rapid, pequeno or refactor", () => {
  for (const c of [{ nivel: "rapida", tamanho: "grande" }, { tamanho: "pequeno" }, { tipo: "refactor", nivel: "cuidadosa" }]) assert.equal(enxuto(c), true);
  assert.equal(enxuto({ tamanho: "medio", tipo: "feature", nivel: "cuidadosa" }), false);
});
test("sensiveis: word counts anywhere in path, with accent, mid uppercase or route group", () => {
  const sim = ["ops/approval/approval.mjs", "site/server/login.mjs", ".github/workflows/ci.yml", ".github/workflows/README.md", "src/userSession.ts", "src/OAuthClient.js", "src/oauth.js",
    "app/(auth)/page.tsx", "ops/common/database/migrations/023-x.sql", "docs/permissões/regra.json", "ops/operations/deploy.mjs", "db/migrations/1.rb", "src/reset_password.py", "src/authentication/index.ts"];
  assert.deepEqual(sensiveis(sim), sim);
});
test("sensiveis: style, image, font, text, test and merely similar word do not count", () => {
  assert.deepEqual(sensiveis(["site/public/revy-tokens.css", "site/public/login.css", "docs/deploy.md", "login.test.mjs", "src/Login.spec.tsx", "test_login.py", "img/login.png", "fonts/auth.woff2",
    "src/autor.mjs", "src/author.js", "src/tokens.mjs", "src/lista.mjs"]), []);
});
test("assuntoDe: says what files are about; project prefix falls to general sentence", () => {
  assert.equal(assuntoDe(["site/server/login.mjs", "src/senha.js"]), "login e senha");
  assert.equal(assuntoDe([".github/workflows/ci.yml"]), "deploy");
  assert.equal(assuntoDe(["db/migrations/1.rb", "ops/approval/a.mjs", "src/auth.js"]), "login e senha, permissões e banco");
  for (const v of [["src/pagamento/card.mjs"], [], undefined]) assert.equal(assuntoDe(v), "uma parte sensível do projeto");
});
test("podeTrocarNivel: with card running and no PR", () => {
  for (const estado of ["grill", "spec-para-aprovar", "na-fila", "fazendo", "travou"]) {
    assert.equal(podeTrocarNivel({ estado }), true, estado);
    assert.equal(podeTrocarNivel({ estado, pr: "https://x/1" }), false, estado);
  }
  for (const estado of ["pr-pronta", "feito", "cancelado"]) assert.equal(podeTrocarNivel({ estado }), false, estado);
});
test("sensiveis: project prefixes count with any file type", () => {
  assert.deepEqual(sensiveis(["src/pagamento/cartao.css", "src/outro.mjs", "docs/legal/termos.md"], ["./src/Pagamento/", "docs/legal"]), ["src/pagamento/cartao.css", "docs/legal/termos.md"]);
  assert.deepEqual(sensiveis(["src/outro.mjs"], ["", "/"]), [], "prefixo vazio não pega o repo inteiro");
});

// Sensitive before the folders got English names (issue 81): the new names have to trip the same check.
const JA_SENSIVEIS = {
  ".github/workflows": "README.md desktop-release.yml image.yml mac-local-test.yml nightly-suite.yml testes.yml windows-update-test.yml",
  "desktop/local": "session.mjs",
  "ops/approval": "action-account.mjs approval-choice.mjs approval.mjs autonomy-database.mjs autonomy.mjs card-recipients.mjs channel-approval.mjs crons.mjs engine-sends.mjs hints.mjs others-autonomy.mjs outside-conversation.mjs permissions.mjs reply-swap.mjs resume-request.mjs routines.mjs three-cases-command.mjs three-cases-words.mjs three-cases.mjs work-file.mjs",
  "ops/channel": "sessions.mjs",
  "ops/claude-code": "approval-hook.mjs approval-wait.mjs login.mjs permissions.mjs",
  "ops/connections": "mcp-login.mjs",
  "ops/connections/personal-whatsapp": "session.mjs",
  "ops/operations": "crypto.mjs deploy-state.mjs deploy.mjs",
  "ops/people": "password.mjs",
  "site/public": "claude-login-wait.mjs create-password.mjs decide-approval.mjs signin-without-password.html",
  "site/server": "claude-login.mjs github-login.mjs google-login.mjs sessions.mjs",
  "site/server/fixtures": "without-password.mjs",
  "vendor/superpowers/hooks": "session-start",
};
test("sensiveis: what was sensitive under the Portuguese names still is, and is still there", () => {
  const todos = [...Object.entries(JA_SENSIVEIS).flatMap(([pasta, nomes]) => nomes.split(" ").map((n) => `${pasta}/${n}`)), "ops/common/database/migrations/001-inicial.sql"];
  assert.deepEqual(todos.filter((a) => !sensiveis([a]).length), []);
  assert.deepEqual(todos.slice(0, -1).filter((a) => !existsSync(join(raizDoMotor(), a))), []);
});
