// Copy of the SQLite databases in use for the backup. tar reads the file while the gateway writes: the .sqlite comes out from one instant and the
// -wal from another, and the restored database comes corrupted or does not even open. Here the copy is SQLite's own, from a single instant.
import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const CABECALHO = Buffer.from("SQLite format 3\0");
// OpenClaw's lock, with no data inside: stays held while it runs and could not be copied. Goes as a plain file.
const TRAVA = /[-.](lock|writer)\.sqlite$/;
const TENTATIVAS = 5;

function eBanco(arquivo) {
  if (TRAVA.test(arquivo)) return false;
  let fd;
  try {
    fd = openSync(arquivo, "r");
    const b = Buffer.alloc(CABECALHO.length);
    return readSync(fd, b, 0, b.length, 0) === b.length && b.equals(CABECALHO);
  } catch { return false; /* vanished or does not open: tar is the one that complains */ } finally { if (fd !== undefined) closeSync(fd); }
}

// The databases of [base, path] (file or folder): { origem, nome }, with the name they have inside tar. Does not follow links.
export function bancosEm(base, caminho, pular) {
  const achados = [];
  const olhar = (nome, pasta) => {
    if (!pasta) { if (eBanco(join(base, nome))) achados.push({ origem: join(base, nome), nome }); return; }
    let itens;
    try { itens = readdirSync(join(base, nome), { withFileTypes: true }); } catch { return; }
    for (const i of itens) if (!pular(i.name) && (i.isDirectory() || i.isFile())) olhar(`${nome}/${i.name}`, i.isDirectory());
  };
  const nome = caminho.replaceAll("\\", "/");
  try { olhar(nome, statSync(join(base, caminho)).isDirectory()); } catch { /* vanished: tar complains */ }
  return achados;
}

// Copies each into `pasta`, with the same tar path. Throws if one does not copy.
export async function copiarBancos(bancos, pasta) {
  const { backup, DatabaseSync } = await import("node:sqlite");
  const copiados = [];
  for (const { origem, nome } of bancos) {
    const destino = join(pasta, nome);
    mkdirSync(dirname(destino), { recursive: true, mode: 0o700 });
    for (let n = 1; ; n++) {
      let db;
      try {
        db = new DatabaseSync(origem, { readOnly: true, timeout: 10_000 });
        // All in one step: in steps, each gateway write would restart the copy.
        await backup(db, destino, { rate: 2 ** 31 - 1 });
        break;
      } catch (e) {
        if (!existsSync(origem)) break;
        if (n === TENTATIVAS) throw e;
        await new Promise((ok) => setTimeout(ok, 500));
      } finally { db?.close(); }
    }
    if (existsSync(destino)) copiados.push({ origem, nome });
  }
  return copiados;
}

// --exclude-from lines: the original database and its side files, only on that path. GNU tar anchors at the start with
// --anchored (which comes before); bsdtar (Windows and Mac), with ^.
export const exclusoes = (bancos, gnu) => bancos.flatMap(({ nome }) => ["", "-wal", "-shm", "-journal"].map((f) => `${gnu ? "" : "^"}${nome.replace(/[\\*?[\]]/g, "\\$&")}${f}`)).join("\n") + "\n";
