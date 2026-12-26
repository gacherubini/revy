// npm run teste              only tests the change reaches (against origin/main, with uncommitted)
// npm run teste -- --tudo    whole suite, before publishing
// npm run teste -- --lista   only says which would be
// Without BRAIN_DB_URL_TESTE, starts a disposable in-memory Postgres: on disk, each test waits for other's table writes.
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism, freemem } from "node:os";
import { pathToFileURL } from "node:url";
import { raizDoMotor } from "../common/roots.mjs";
import { criarTemporaria } from "../common/temporary.mjs";
import { arquivosDeTeste } from "../operations/nightly-suite.mjs";
import { afetados } from "./affected.mjs";

export const NOME = "revy-teste-rapido", PORTA = 55498, IMAGEM = "pgvector/pgvector:pg16";
export const URL_RAPIDA = `postgres://postgres:teste@127.0.0.1:${PORTA}/brain_teste`;

// One process per two cores and per 1 GB free, so computer stays usable.
export const quantosJuntos = (nucleos = availableParallelism(), livre = freemem()) => Math.max(1, Math.min(Math.floor(nucleos * 0.75), Math.floor(livre / 1024 ** 3)));

const docker = (...args) => spawnSync("docker", args, { encoding: "utf8", windowsHide: true });

export async function ligarBanco(executarDocker = docker) {
  if (process.env.BRAIN_DB_URL_TESTE) return process.env.BRAIN_DB_URL_TESTE;
  if (executarDocker("inspect", "-f", "{{.State.Running}}", NOME).stdout?.trim() !== "true") {
    const r = executarDocker("run", "-d", "--rm", "--name", NOME, "-p", `127.0.0.1:${PORTA}:5432`, "--tmpfs", "/var/lib/postgresql/data:size=3g",
      "-e", "POSTGRES_PASSWORD=teste", "-e", "POSTGRES_DB=brain_teste", IMAGEM, "postgres", "-c", "fsync=off", "-c", "synchronous_commit=off", "-c", "full_page_writes=off",
      // Without this WAL grows to 1 GB, fills container memory and database drops mid suite.
      "-c", "wal_level=minimal", "-c", "max_wal_senders=0", "-c", "max_wal_size=128MB", "-c", "min_wal_size=32MB", "-c", "max_connections=200");
    if (r.status !== 0) {
      const motivo = (r.stderr?.trim() || r.error?.message?.trim() || "").split(/\r?\n/, 1)[0];
      console.log(`Could not start the test database with Docker. Tests that need a database will be skipped.${motivo ? " " + motivo : ""}`);
      return null;
    }
  }
  for (let i = 0; i < 60; i++) {
    // -h: during creation Postgres only serves by socket; by network, only when ready.
    if (executarDocker("exec", NOME, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-d", "brain_teste").status === 0) return URL_RAPIDA;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("the test database did not answer within 30 s");
}

export function mudados(raiz, base = "origin/main") {
  const git = (...a) => { const r = spawnSync("git", a, { cwd: raiz, encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr.trim()); return r.stdout.split("\n").filter(Boolean); };
  const comum = git("merge-base", base, "HEAD")[0];
  return [...new Set([...git("diff", "--name-only", comum), ...git("ls-files", "--others", "--exclude-standard")])];
}

async function principal(args) {
  const raiz = raizDoMotor(), tudo = args.includes("--tudo");
  const r = tudo ? { tudo: true, testes: arquivosDeTeste(raiz), porque: "" } : afetados(raiz, mudados(raiz));
  if (args.includes("--lista")) { console.log(r.testes.join("\n")); return 0; }
  if (!r.testes.length) { console.log("No test uses what you changed, so there is nothing to test."); return 0; }
  const juntos = quantosJuntos();
  console.log(`${r.testes.length} test ${r.testes.length === 1 ? "file" : "files"}, ${juntos} at a time${r.porque ? ` (${r.porque})` : ""}`);
  // Many tests do not delete what they create: all of them write below one folder, and it goes at the end.
  const url = await ligarBanco(), comeco = Date.now(), temporaria = criarTemporaria();
  const env = { ...process.env, ...(url ? { BRAIN_DB_URL_TESTE: url } : {}), ...temporaria.env };
  const codigo = await new Promise((ok) => spawn(process.execPath, ["--test", `--test-concurrency=${juntos}`, "--test-timeout=180000", "--test-reporter=dot", ...r.testes], { cwd: raiz, env, stdio: "inherit" }).on("exit", (c) => ok(c ?? 1)));
  await temporaria.apagar();
  console.log(`${codigo ? "Failed" : "Passed"} in ${Math.round((Date.now() - comeco) / 1000)} s`);
  return codigo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await principal(process.argv.slice(2));
