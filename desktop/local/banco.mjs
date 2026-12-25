// Mode B Postgres, without Docker: embedded-postgres binaries, governed by pg_ctl.
//
// Why pg_ctl and not embedded-postgres: it starts postgres.exe as a direct child, with output in a node pipe.
// On Windows, when that node exits, the postmaster dies without shutting down and leaves orphans (seen 19 Dec: a
// postgres --forkavlauncher remained), postmaster.pid stays pointing at a dead pid and the next `pg_ctl stop` fails
// ("could not send stop signal" or "server does not shut down"). With `pg_ctl start -l <log>` the server does not depend on the
// app: survives its crash, and `pg_ctl stop` finds the postmaster by the right pid and shuts down with checkpoint.
//
// Mac follows the same path (pg_ctl puts the postmaster in its own session). There the database also opens no Unix socket: dashboard
// talks over TCP, and the socket path has a 104-letter limit. And LC_ALL=C: an app opened by Finder has no LANG, and without it
// macOS creates threads to discover language and the postmaster refuses to start ("became multithreaded during startup").
//
// pg_ctl output goes to file, never pipe: the postmaster inherits handles and node would wait for the pipe to close.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { recursos } from "./caminhos.mjs";

export const pastaDosBinarios = () => recursos().postgres;

export function argumentosDoInitdb({ dados, usuario, arquivoSenha }) {
  // ICU pt-BR: lower(), ilike and sorting handle accents; search uses the 'portuguese' config anyway.
  return ["-D", dados, "-U", usuario, `--pwfile=${arquivoSenha}`, "-A", "scram-sha-256", "-E", "UTF8", "--locale-provider=icu", "--icu-locale=pt-BR", "--locale=C"];
}

export function argumentosDeSubir({ dados, porta, log, plataforma = process.platform }) {
  return ["start", "-D", dados, "-l", log, "-o", `-p ${porta} -c listen_addresses=127.0.0.1${plataforma === "darwin" ? " -c unix_socket_directories=" : ""}`, "-w", "-t", "60"];
}

// Runs and waits, with output in a file. Returns { status, saida }.
function rodar(comando, args, { saida, env = process.env }) {
  return new Promise((ok) => {
    mkdirSync(dirname(saida), { recursive: true });
    const fd = openSync(saida, "w");
    let filho;
    const fim = (status) => {
      try { closeSync(fd); } catch { /* already closed */ }
      let texto = "";
      try { texto = readFileSync(saida, "utf8"); } catch { /* without output */ }
      ok({ status, saida: texto.trim() });
    };
    try {
      filho = spawn(comando, args, { stdio: ["ignore", fd, fd], windowsHide: true, env: { ...env, LC_MESSAGES: "C", ...(process.platform === "darwin" && { LC_ALL: "C" }) } });
    } catch (e) {
      return fim(e.code ?? 1);
    }
    filho.on("error", (e) => fim(e.code ?? 1));
    filho.on("exit", (status) => fim(status ?? 1));
  });
}

const PARADO = 3; // pg_ctl status: "no server running"

// Is the pid a Postgres? After a power cut postmaster.pid stays, and the number may now be another program of the
// person: on Mac `pg_ctl stop` would signal it (on Windows it goes by a pipe only Postgres has).
const ehPostgresNoMac = (pid, dados) => {
  const linha = spawnSync("/bin/ps", ["-ww", "-p", String(pid), "-o", "command="], { encoding: "utf8" }).stdout ?? "";
  return linha.includes("postgres") && linha.includes(dados);
};

export function bancoEmbutido({ bin = pastaDosBinarios(), dados, porta, usuario = "brain", senha, log = () => {}, plataforma = process.platform, ehPostgres = ehPostgresNoMac }) {
  const mac = plataforma === "darwin";
  const exe = (nome) => join(bin, mac ? nome : `${nome}.exe`);
  const arquivoDeLog = join(dirname(dados), "postgres.log");
  const saidaDoPgCtl = join(dirname(dados), "pg_ctl.saida");
  const pgCtl = (args) => rodar(exe("pg_ctl"), args, { saida: saidaDoPgCtl });

  async function rodando() {
    if (!existsSync(join(dados, "PG_VERSION"))) return false;
    if (mac) {
      const pid = pidDoPostmaster();
      if (!pid) return false;
      if (!ehPostgres(pid, dados)) { rmSync(join(dados, "postmaster.pid"), { force: true }); return false; }
    }
    return (await pgCtl(["status", "-D", dados])).status !== PARADO;
  }

  // The postmaster pid, from first line of postmaster.pid; null without file.
  function pidDoPostmaster() {
    try { return Number(readFileSync(join(dados, "postmaster.pid"), "utf8").split(/\r?\n/)[0]) || null; } catch { return null; }
  }

  return {
    arquivoDeLog,
    rodando,
    // initdb the first time. Password goes by a temporary file that leaves right after.
    async criarSeFalta() {
      if (existsSync(join(dados, "PG_VERSION"))) return false;
      rmSync(dados, { recursive: true, force: true }); // initdb cut midway leaves the folder halfway
      mkdirSync(dirname(dados), { recursive: true });
      const arquivoSenha = join(tmpdir(), `revy-pg-${randomBytes(6).toString("hex")}`);
      writeFileSync(arquivoSenha, `${senha}\n`, { mode: 0o600 });
      try {
        const r = await rodar(exe("initdb"), argumentosDoInitdb({ dados, usuario, arquivoSenha }), { saida: join(dirname(dados), "initdb.saida") });
        if (r.status !== 0) throw new Error(`o banco não foi criado (initdb ${r.status}): ${r.saida.split(/\r?\n/).pop()}`);
      } finally {
        rmSync(arquivoSenha, { force: true });
      }
      log("banco: criado");
      return true;
    },
    // A database still up from before (app crashed) leaves first: the port may have changed and .env rules.
    async subir() {
      if (await rodando()) {
        log("banco: havia um de pé de antes; desligando");
        await this.parar();
      }
      const r = await pgCtl(argumentosDeSubir({ dados, porta, log: arquivoDeLog, plataforma }));
      if (r.status !== 0) throw new Error(`o banco não subiu (pg_ctl ${r.status}); veja ${arquivoDeLog}`);
      log(`banco: de pé na porta ${porta}`);
    },
    // fast: drops connections and checkpoints. If it does not leave in 30 s, immediate (recovers by WAL on next
    // start, losing nothing confirmed). Only last kills the postmaster tree.
    async parar() {
      if (!(await rodando())) return { modo: "parado" };
      for (const [modo, prazo] of [["fast", "30"], ["immediate", "15"]]) {
        const r = await pgCtl(["stop", "-D", dados, "-m", modo, "-w", "-t", prazo]);
        if (r.status === 0 && !(await rodando())) {
          log(`banco: desligado (${modo})`);
          return { modo };
        }
        log(`banco: o stop ${modo} não bastou: ${r.saida.split(/\r?\n/).pop()}`);
      }
      const pid = pidDoPostmaster();
      if (pid && mac) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
      else if (pid) await rodar("taskkill", ["/PID", String(pid), "/T", "/F"], { saida: saidaDoPgCtl });
      rmSync(join(dados, "postmaster.pid"), { force: true });
      log("banco: morto à força");
      return { modo: "morto" };
    },
  };
}
