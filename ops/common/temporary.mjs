// A temporary folder of its own for each run that executes code Revy did not write (the check, the run on main, a card stage), given to
// the process as TMPDIR and deleted when it ends. Tests leave thousands of folders behind, and where /tmp is a RAM disk each one takes memory.
// The name says who made it: revy-<pid of the dashboard>-<6 characters>. It is the only name `varrerTemporarias` touches, and it is short on
// purpose: Unix sockets (Postgres, Chrome, tsx) are created below it, and their whole path fits in 104 bytes on macOS and 108 on Linux.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { chmod, lstat, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NOME = /^revy-(\d+)-\w{6}$/;
// Any path below one of those folders, inside a text: the name changes at every run, so whoever compares two outputs takes it out.
export const CAMINHO_TEMPORARIO = /[^\s'"]*\brevy-\d+-\w{6}\b[^\s'"]*/g;
// Older than this it goes even if the pid in the name exists: after a restart the number may belong to another program. No run lasts that long.
const VELHA_MS = 3 * 24 * 60 * 60_000;
const EM_MEMORIA = new Set(["tmpfs", "ramfs"]);
const meuUid = process.getuid?.();
const vivas = new Set(); // the folders this process has in use

const lerMontagens = () => { try { return readFileSync("/proc/self/mounts", "utf8"); } catch { return ""; } };
function montagemDe(pasta, montagens) {
  let achada = null;
  for (const linha of montagens.split("\n")) {
    const [, onde, tipo, opcoes = ""] = linha.split(" ");
    if (!tipo || !(onde === "/" || pasta === onde || pasta.startsWith(`${onde}/`))) continue;
    if (!achada || onde.length >= achada.onde.length) achada = { onde, tipo, opcoes: opcoes.split(",") };
  }
  return achada;
}

// Where the folders are born, best first; the system's own is always the last resort.
// Linux: /var/tmp when the system's is a RAM disk (never if a program cannot run from there). macOS: /private/tmp, on disk like the per-user
// folder but 40 characters shorter and with no link in the path.
export function basesDasTemporarias({ plataforma = process.platform, sistema = tmpdir(), montagens = lerMontagens } = {}) {
  if (plataforma === "darwin" && /^(?:\/private)?\/var\/folders\//.test(sistema)) return ["/private/tmp", sistema];
  if (plataforma !== "linux") return [sistema];
  const texto = montagens(), disco = montagemDe("/var/tmp", texto);
  const serve = EM_MEMORIA.has(montagemDe(sistema, texto)?.tipo) && disco && !EM_MEMORIA.has(disco.tipo) && !disco.opcoes.some((o) => o === "noexec" || o === "ro");
  return serve ? ["/var/tmp", sistema] : [sistema];
}

// A symbolic link, a file or another user's folder with our name is not ours.
const eMinha = (s) => s.isDirectory() && !s.isSymbolicLink() && (meuUid === undefined || s.uid === meuUid);

// A test may leave a folder nobody can write to, and what is inside it does not go. Links are neither opened nor followed.
async function liberar(pasta) {
  await chmod(pasta, 0o700).catch(() => {});
  for (const i of await readdir(pasta, { withFileTypes: true }).catch(() => [])) if (i.isDirectory()) await liberar(join(pasta, i.name));
}
// `rm` deletes a link itself, never what it points to. The retries are for what a process that is just dying still writes, and for Windows locks.
async function apagarPasta(pasta) {
  const some = () => rm(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  try {
    if (!eMinha(await lstat(pasta))) return false;
    await some().catch(async () => { await liberar(pasta); await some(); });
    return true;
  } catch (e) { return e?.code === "ENOENT"; }
}

function nascer(base, chave) {
  const inicio = join(base, `revy-${process.pid}-`);
  if (/^\w{6}$/.test(chave ?? "")) try { mkdirSync(inicio + chave, { mode: 0o700 }); return inicio + chave; } catch { /* taken: any other name */ }
  return mkdtempSync(inicio);
}

/**
 * Never throws: with no folder, `pasta` is null and `env` empty, and the run uses the system's as before.
 * `env` goes last over the child's environment. `apagar` belongs in a `finally`, with the processes already stopped; it never rejects, and what
 * it cannot delete (a Windows lock) goes in the next `varrerTemporarias`.
 * `chave` (6 characters): the same name again while this dashboard lives, for a session that is resumed and knows the old path.
 */
export function criarTemporaria({ chave = null, bases = basesDasTemporarias(), plataforma = process.platform } = {}) {
  let pasta = null;
  for (const base of bases) try { pasta = nascer(base, chave); break; } catch { /* the next one */ }
  if (!pasta) return { pasta, env: {}, apagar: async () => false };
  vivas.add(pasta);
  return {
    pasta, env: plataforma === "win32" ? { TEMP: pasta, TMP: pasta } : { TMPDIR: pasta },
    apagar: async () => { try { return await apagarPasta(pasta); } finally { vivas.delete(pasta); } },
  };
}

const existe = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e?.code === "EPERM"; } };
/** Deletes what a dashboard that crashed left: only our name, only this user's, and only without a living owner. Returns how many went. */
export async function varrerTemporarias({ bases = basesDasTemporarias(), agora = Date.now(), vivo = existe } = {}) {
  let apagadas = 0;
  for (const base of new Set(bases)) {
    let nomes = [];
    try { nomes = readdirSync(base); } catch { /* the folder does not exist here */ }
    for (const nome of nomes) {
      const pid = Number(NOME.exec(nome)?.[1] ?? NaN), pasta = join(base, nome);
      if (Number.isNaN(pid) || vivas.has(pasta)) continue;
      try {
        // This process's own number, and not in use: a container gives the new dashboard the number the old one had.
        const s = lstatSync(pasta);
        if (!eMinha(s) || (pid !== process.pid && vivo(pid) && agora - s.mtimeMs < VELHA_MS)) continue;
      } catch { continue; }
      if (await apagarPasta(pasta)) apagadas++;
    }
  }
  return apagadas;
}
