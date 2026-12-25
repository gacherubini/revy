// The script person puts in their machine's cron: real git, with fake `docker` noting what was asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { raizDoMotor } from "../comum/raizes.mjs";

const PUBLICADA = "ghcr.io/alguem/revy:latest";
const DOCKER = `#!/bin/sh
echo "$*" >> "$ANOTADO"
case "$*" in
  "compose ps -q revy") [ -z "$PARADA" ] && echo c1 ;;
  "compose config --images preparar") echo "$IMAGEM" ;;
  "inspect -f {{.Image}} c1") echo sha256:velha ;;
  "inspect -f {{.State.Health.Status}} c1") echo "$SAUDE" ;;
  "image inspect -f {{.Id}} $IMAGEM") echo "sha256:$BAIXADA" ;;
  *) case "$*" in *"$FALHA"*) [ -n "$FALHA" ] && exit 1 ;; esac ;;
esac
exit 0
`;

function cenario(t, { imagem = PUBLICADA, baixada = "nova", parada = "", falha = "", saude = "healthy", idioma = "pt" } = {}) {
  const base = mkdtempSync(join(tmpdir(), "atualizar-"));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  const origem = join(base, "origem"), motor = join(base, "motor da pessoa"), bin = join(base, "bin"), anotado = join(base, "anotado");
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: base, GIT_CONFIG_NOSYSTEM: "1", ANOTADO: anotado, IMAGEM: imagem, BAIXADA: baixada, PARADA: parada, FALHA: falha, SAUDE: saude };
  const git = (cwd, ...args) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, env, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
  mkdirSync(join(origem, "ops", "docker"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, "docker"), DOCKER);
  chmodSync(join(bin, "docker"), 0o755);
  copyFileSync(join(raizDoMotor(), "ops", "docker", "atualizar.sh"), join(origem, "ops", "docker", "atualizar.sh"));
  writeFileSync(join(origem, "compose.yml"), "versao 1\n");
  git(origem, "init", "-q", "-b", "main"); git(origem, "add", "."); git(origem, "commit", "-qm", "um");
  git(base, "clone", "-q", origem, motor);
  if (idioma) writeFileSync(join(motor, ".env"), `REVY_IDIOMA=${idioma}\n`);
  writeFileSync(join(origem, "compose.yml"), "versao 2\n");
  git(origem, "commit", "-qam", "dois");
  return {
    motor,
    compose: () => readFileSync(join(motor, "compose.yml"), "utf8").trim(),
    rodar() {
      const r = spawnSync("sh", [join(motor, "ops", "docker", "atualizar.sh")], { cwd: base, env, encoding: "utf8" });
      const pedidos = existsSync(anotado) ? readFileSync(anotado, "utf8").trim().split("\n") : [];
      // Only what changes something, in order.
      return { status: r.status, saida: r.stdout + r.stderr, mudou: pedidos.filter((p) => !/^(inspect|image inspect|compose (ps|config))/.test(p)) };
    },
  };
}

test("without REVY_IDIOMA in .env script speaks English", (t) => {
  assert.match(cenario(t, { idioma: null }).rodar().saida, /Revy Agents updated/);
  assert.match(cenario(t, { idioma: null, parada: "1" }).rodar().saida, /Revy Agents is stopped; nothing was changed/);
});

const SOBE = "compose up -d --wait --wait-timeout 600", BACKUP = "compose exec -T revy revy backup";

test("new version: brings code and image, keeps a backup, starts and only then deletes old image", (t) => {
  const c = cenario(t), r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.equal(c.compose(), "versao 2");
  assert.deepEqual(r.mudou, ["compose pull -q", BACKUP, SOBE, "image rm sha256:velha"]);
  assert.match(r.saida, /atualizado/);
});

test("without new image: applies compose.yml, without backup", (t) => {
  const r = cenario(t, { baixada: "velha" }).rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, ["compose pull -q", SOBE]);
});

test("locally built image: rebuilds instead of pulling", (t) => {
  const r = cenario(t, { imagem: "revy:local" }).rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, ["compose build -q", BACKUP, SOBE, "image rm sha256:velha"]);
});

test("build goes without attestation: with it image would have another identity each round, and Revy would restart needlessly", () => {
  const texto = readFileSync(join(raizDoMotor(), "ops", "docker", "atualizar.sh"), "utf8");
  const [antes] = texto.split("docker compose build");
  assert.match(antes, /^export BUILDX_NO_DEFAULT_ATTESTATIONS=1$/m);
});

test("Revy stopped by its master stays stopped", (t) => {
  const c = cenario(t, { parada: "1" }), r = c.rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, []);
  assert.equal(c.compose(), "versao 1");
  assert.match(r.saida, /parado/);
});

test("without backup does not update", (t) => {
  const r = cenario(t, { falha: "revy backup" }).rodar();
  assert.notEqual(r.status, 0);
  assert.ok(!r.mudou.includes(SOBE), r.mudou.join("\n"));
  assert.match(r.saida, /backup/);
});

// Else broken version would block own fix, or cover good same-day backup with its state.
test("running Revy is broken: installs new version without backing up over last good", (t) => {
  const r = cenario(t, { saude: "unhealthy", falha: "revy backup" }).rodar();
  assert.equal(r.status, 0, r.saida);
  assert.deepEqual(r.mudou, ["compose pull -q", SOBE, "image rm sha256:velha"]);
  assert.match(r.saida, /sem backup novo/);
});

test("failing download does not touch running Revy", (t) => {
  const r = cenario(t, { falha: "compose pull" }).rodar();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.mudou, ["compose pull -q"]);
});

test("hand-changed engine file: stops and says, without losing change", (t) => {
  const c = cenario(t);
  writeFileSync(join(c.motor, "compose.yml"), "a minha versão\n");
  const r = c.rodar();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.mudou, []);
  assert.equal(c.compose(), "a minha versão");
  assert.match(r.saida, /git status/);
});

test("new version did not stay up: warns with error and keeps old image", (t) => {
  const r = cenario(t, { falha: "compose up" }).rodar();
  assert.notEqual(r.status, 0);
  assert.ok(!r.mudou.some((p) => p.startsWith("image rm")));
  assert.match(r.saida, /docker compose logs/);
});
