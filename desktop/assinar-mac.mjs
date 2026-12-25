// Signing of binaries the Mac app carries outside Electron (Postgres, git and the engine's native modules). Apple's
// chip kills an unsigned binary at once. Who already has a valid signature (the project owner's) stays as is; the
// rest get ad-hoc. electron-builder signs the app after and skips these folders (package.json, signIgnore).
import { spawnSync } from "node:child_process";
import { binariosEm } from "./macho.mjs";

const codesign = (args) => spawnSync("codesign", args, { encoding: "utf8" });

export function assinarBinarios(pasta, { rodar = codesign, listar = binariosEm } = {}) {
  const todos = listar(pasta);
  const semAssinatura = todos.filter((b) => rodar(["--verify", "--strict", b]).status !== 0);
  for (const b of semAssinatura) {
    const r = rodar(["--force", "--sign", "-", "--timestamp=none", b]);
    if (r.status !== 0) throw new Error(`codesign não assinou ${b}: ${String(r.stderr ?? "").trim()}`);
  }
  return { total: todos.length, assinados: semAssinatura.length };
}
