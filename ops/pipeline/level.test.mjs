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

// Issue 81 gave the folders English names. Every file that was sensitive before it, and where it lives now.
const RENOMEADOS = [
  [".github/workflows/README.md", ".github/workflows/README.md"],
  [".github/workflows/desktop-release.yml", ".github/workflows/desktop-release.yml"],
  [".github/workflows/imagem.yml", ".github/workflows/image.yml"],
  [".github/workflows/mac-local-teste.yml", ".github/workflows/mac-local-test.yml"],
  [".github/workflows/suite-noturna.yml", ".github/workflows/nightly-suite.yml"],
  [".github/workflows/testes.yml", ".github/workflows/testes.yml"],
  [".github/workflows/windows-atualizacao-teste.yml", ".github/workflows/windows-update-test.yml"],
  ["desktop/local/sessao.mjs", "desktop/local/session.mjs"],
  ["ops/aprovacao/aprovacao.mjs", "ops/approval/approval.mjs"],
  ["ops/aprovacao/arquivo-do-trabalho.mjs", "ops/approval/work-file.mjs"],
  ["ops/aprovacao/autonomia-banco.mjs", "ops/approval/autonomy-database.mjs"],
  ["ops/aprovacao/autonomia-dos-outros.mjs", "ops/approval/others-autonomy.mjs"],
  ["ops/aprovacao/autonomia.mjs", "ops/approval/autonomy.mjs"],
  ["ops/aprovacao/conta-da-acao.mjs", "ops/approval/action-account.mjs"],
  ["ops/aprovacao/crons.mjs", "ops/approval/crons.mjs"],
  ["ops/aprovacao/destinos-do-cartao.mjs", "ops/approval/card-recipients.mjs"],
  ["ops/aprovacao/dicas.mjs", "ops/approval/hints.mjs"],
  ["ops/aprovacao/envios-do-motor.mjs", "ops/approval/engine-sends.mjs"],
  ["ops/aprovacao/escolha-do-sim.mjs", "ops/approval/approval-choice.mjs"],
  ["ops/aprovacao/fora-da-conversa.mjs", "ops/approval/outside-conversation.mjs"],
  ["ops/aprovacao/permissoes.mjs", "ops/approval/permissions.mjs"],
  ["ops/aprovacao/retomar-pedido.mjs", "ops/approval/resume-request.mjs"],
  ["ops/aprovacao/rotinas.mjs", "ops/approval/routines.mjs"],
  ["ops/aprovacao/sim-no-canal.mjs", "ops/approval/channel-approval.mjs"],
  ["ops/aprovacao/tres-casos-comando.mjs", "ops/approval/three-cases-command.mjs"],
  ["ops/aprovacao/tres-casos-palavras.mjs", "ops/approval/three-cases-words.mjs"],
  ["ops/aprovacao/tres-casos.mjs", "ops/approval/three-cases.mjs"],
  ["ops/aprovacao/troca.mjs", "ops/approval/reply-swap.mjs"],
  ["ops/canal/sessoes.mjs", "ops/channel/sessions.mjs"],
  ["ops/claude-code/aprovacao-espera.mjs", "ops/claude-code/approval-wait.mjs"],
  ["ops/claude-code/aprovacao-hook.mjs", "ops/claude-code/approval-hook.mjs"],
  ["ops/claude-code/login.mjs", "ops/claude-code/login.mjs"],
  ["ops/claude-code/permissoes.mjs", "ops/claude-code/permissions.mjs"],
  ["ops/conexoes/mcp-login.mjs", "ops/connections/mcp-login.mjs"],
  ["ops/conexoes/whatsapp-pessoal/sessao.mjs", "ops/connections/personal-whatsapp/session.mjs"],
  ["ops/operacao/cifra.mjs", "ops/operations/crypto.mjs"],
  ["ops/operacao/deploy.mjs", "ops/operations/deploy.mjs"],
  ["ops/operacao/estado-do-deploy.mjs", "ops/operations/deploy-state.mjs"],
  ["ops/pessoas/senha.mjs", "ops/people/password.mjs"],
  ["site/publico/claude-login-espera.mjs", "site/public/claude-login-wait.mjs"],
  ["site/publico/criar-senha.mjs", "site/public/create-password.mjs"],
  ["site/publico/decidir-aprovacao.mjs", "site/public/decide-approval.mjs"],
  ["site/publico/entrar-sem-senha.html", "site/public/signin-without-password.html"],
  ["site/servidor/claude-login.mjs", "site/server/claude-login.mjs"],
  ["site/servidor/github-login.mjs", "site/server/github-login.mjs"],
  ["site/servidor/google-login.mjs", "site/server/google-login.mjs"],
  ["site/servidor/sessoes.mjs", "site/server/sessions.mjs"],
  ["site/servidor/teste/sem-senha.mjs", "site/server/fixtures/without-password.mjs"],
  ["vendor/superpowers/hooks/session-start", "vendor/superpowers/hooks/session-start"],
  ["ops/comum/banco/migracoes/001-conversas.sql", "ops/common/database/migrations/001-conversas.sql"],
];
test("sensiveis: what was sensitive under the Portuguese names still is under the English ones", () => {
  const [antigos, novos] = [0, 1].map((i) => RENOMEADOS.map((par) => par[i]));
  assert.deepEqual(sensiveis(antigos), antigos);
  assert.deepEqual(sensiveis(novos), novos);
  assert.deepEqual(novos.filter((a) => !existsSync(join(raizDoMotor(), a))), []);
});
test("sensiveis: a project prefix with the old folder name still covers the renamed folder", () => {
  for (const [antes, arquivo] of [
    ["ops/esteira/", "ops/pipeline/queue.mjs"], ["ops/esteira", "ops/pipeline/queue.mjs"], ["./ops/Esteira/", "ops/pipeline/queue.mjs"], ["ops\\esteira\\", "ops/pipeline/queue.mjs"],
    ["site/publico/idiomas/", "site/public/languages/en.mjs"], ["ops/conexoes/whatsapp-pessoal/", "ops/connections/personal-whatsapp/reader.mjs"],
    ["modelos/demo/skills/", "templates/demo/skills/x/SKILL.md"], ["entrar/", "signin/worker.mjs"],
    ["ops/operacao/servico.mjs", "ops/operations/service.mjs"], // a file: its own name changed too, so the whole folder counts
    ["ops/esteira/nivel", "ops/pipeline/level.mjs"], ["ops/este", "ops/pipeline/level.mjs"], ["site/publico/pers", "site/public/characters/revy.png"], // stops partway through the name
    ["desktop/local/sessao.mjs", "desktop/local/session.mjs"], ["desktop/local/sess", "desktop/local/session.mjs"], ["ops/claude-code/trava-hook.mjs", "ops/claude-code/lock-hook.mjs"], // a renamed file in a folder that kept its name
    ["ops/claude-code/trava.test.mjs", "ops/claude-code/lock.test.mjs"], ["vendor/superpowers/ORIGEM.md", "vendor/superpowers/ORIGIN.md"],
  ]) assert.deepEqual(sensiveis([arquivo], [antes]), [arquivo], antes);
  assert.deepEqual(sensiveis(["ops/esteira/fila.mjs"], ["ops/esteira/"]), ["ops/esteira/fila.mjs"], "a repo that still has the old name");
  assert.deepEqual(sensiveis(["ops/channel/queue.mjs", "site/public/team.js"], ["ops/esteira/", "site/publico/idiomas/", "ops/esteiras/"]), [], "only that folder");
  assert.deepEqual(sensiveis(["ops/claude-code/lock-hook.mjs", "desktop/local/paths.mjs"], ["ops/claude-code/trava.mjs", "desktop/local/sessao.mjs"]), [], "only that file");
});
