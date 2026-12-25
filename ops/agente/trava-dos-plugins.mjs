// A gateway killed in the middle of startup (the app crashed, the PC turned off, a restart) leaves in OpenClaw's state database the lock
// `core:plugin-lifecycle`. It does not say which process took it (null payload_json), so OpenClaw does not know the owner died:
// the next gateway silently waits the 5 minutes of its deadline, without listening on the port (2026.9.6, measured on 24 Dec 2026 on a
// clean Windows: desktop/windows-gateway-interrompido.mjs). `core:agent-database-maintenance` is born the same way, ownerless: with it the
// gateway gives up starting until its minute expires. The migrations one, beside it, carries the owner and OpenClaw releases it by itself.
//
// Killed while OpenClaw is writing to the database (the case seen was while creating it), it leaves the write half done in a journal,
// openclaw.sqlite-journal. OpenClaw opens the database read-only when starting; so SQLite cannot undo it, and it exits with
// "attempt to write a readonly database" every time. Opening for writing is enough: SQLite itself undoes it, and what was already
// saved stays. Nothing here deletes a journal or a database.
//
// gateway.sh calls this before starting. It only acts if no running OpenClaw is older than the lock, or than the last write:
// whoever was born later cannot be the owner. When in doubt (could not list processes) it does not act, and the gateway starts as before.
//
//   node ops/agente/trava-dos-plugins.mjs <OpenClaw state folder>      (profile in BRAIN_PERFIL)
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const TRAVAS = "scope in ('core:plugin-lifecycle', 'core:agent-database-maintenance') and lease_key = 'global' and payload_json is null";
// The openclaw program, by any path, or the title it gives its own process on Mac and Linux (openclaw-gateway).
const OPENCLAW = /(^|[\\/"\s])openclaw(-[a-z]+|\.mjs|\.cmd|\.exe)?"?(\s|$)/i;

const executarDeVerdade = (comando, args) => spawnSync(comando, args, { encoding: "utf8", windowsHide: true, timeout: 20_000, maxBuffer: 64e6, env: { ...process.env, LC_ALL: "C" } });

// [{ desde (ms), linha }] or null if it could not be read. The command itself always shows in the list: empty is a failure.
function processos(plataforma, executar) {
  const windows = plataforma === "win32";
  const r = windows
    ? executar("powershell", ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop'; Get-CimInstance Win32_Process -Filter 'CommandLine LIKE ''%openclaw%''' | ForEach-Object { '{0} {1}' -f ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.CommandLine }"])
    : executar("ps", ["-axwwo", "lstart=,command="]);
  if (r.status !== 0) return null;
  const lista = r.stdout.split(/\r?\n/).map((l) => (windows ? /^(\d{12,}) (.*)$/ : /^\w{3} +(\w{3} +\d+ +[\d:]{8} +\d{4}) +(.*)$/).exec(l)).filter(Boolean)
    .map(([, desde, linha]) => ({ desde: windows ? Number(desde) : Date.parse(desde), linha }));
  return lista.length ? lista : null;
}

// An OpenClaw that may have taken the lock, or started the write. Another profile has another database. The dashboard validator
// (validador-config.mjs) has the openclaw path on its command line, stays open and takes no lock.
function podeSerDono({ desde, linha }, { instante, perfil, folga }) {
  if (desde > instante + folga || !OPENCLAW.test(linha) || /validador-config\.mjs/.test(linha)) return false;
  const outro = /--profile[\s=]+"?([^\s"]+)/.exec(linha)?.[1];
  return !outro || outro === perfil;
}

// true only with certainty that whoever wrote up to `instante` has already died.
function donoMorreu(instante, { perfil, plataforma, executar }) {
  const vivos = processos(plataforma, executar);
  // ps cuts the time at the second and, on Linux, its math may be off by one more.
  return !!vivos && !vivos.some((p) => podeSerDono(p, { instante, perfil, folga: plataforma === "win32" ? 0 : 2000 }));
}

const bancoDe = (estado) => join(estado, "state", "openclaw.sqlite");
function noBanco(arquivo, readOnly, usar) {
  const db = new DatabaseSync(arquivo, { readOnly, timeout: 5000 });
  try { return usar(db); } finally { db.close(); }
}
const lerVersao = (db) => db.prepare("pragma user_version").get();

// true if there was a half write and SQLite undid it. A healthy database, or in WAL (which reading recovers by itself), is not even opened
// for writing. Throws if it did not act because the owner may be alive, or if the database does not open for another reason.
export function desfazerGravacaoPelaMetade({ estado, perfil = "", plataforma = process.platform, executar = executarDeVerdade }) {
  const arquivo = bancoDe(estado);
  if (!existsSync(arquivo)) return false;
  try { noBanco(arquivo, true, lerVersao); return false; } catch (e) { if ((e.errcode & 0xff) !== 8) throw e; } // 8 = SQLITE_READONLY; the journal one is 776
  const ultima = Math.max(...["", "-journal", "-wal"].map((s) => statSync(arquivo + s, { throwIfNoEntry: false })?.mtimeMs ?? 0));
  if (!donoMorreu(ultima, { perfil, plataforma, executar })) throw new Error("há uma gravação pela metade, e quem a começou pode estar de pé");
  noBanco(arquivo, false, lerVersao);
  return true;
}

// true if it released any. Throws if the database does not open or changed schema: the caller goes on without it.
export function soltarTravaDosPlugins({ estado, perfil = "", plataforma = process.platform, agora = Date.now(), executar = executarDeVerdade }) {
  const arquivo = bancoDe(estado);
  if (!existsSync(arquivo)) return false;
  const presas = noBanco(arquivo, true, (db) => db.prepare(`select owner, created_at as criada from state_leases where ${TRAVAS} and expires_at > ?`).all(agora));
  // By the newest: whoever is not older than it is not the owner of any.
  if (!presas.length || !donoMorreu(Math.max(...presas.map((p) => p.criada)), { perfil, plataforma, executar })) return false;
  return noBanco(arquivo, false, (db) => {
    const soltar = db.prepare(`delete from state_leases where ${TRAVAS} and owner = ?`);
    return presas.map((p) => soltar.run(p.owner).changes).some(Boolean);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opcoes = { estado: process.argv[2], perfil: process.env.BRAIN_PERFIL };
  try {
    if (desfazerGravacaoPelaMetade(opcoes)) console.error("o SQLite desfez a gravação pela metade de um gateway que morreu no banco de estado");
    if (soltarTravaDosPlugins(opcoes)) console.error("a trava de um gateway que morreu na subida foi solta");
  } catch (e) {
    console.error(`aviso: não conferi o banco de estado do OpenClaw: ${e.message}`);
  }
}
