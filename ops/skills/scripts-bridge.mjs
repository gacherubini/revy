// Help for whoever writes a skill script (company agent spec, section 7).
// The executor (ops/skills/scripts.mjs) passes this file's address in process.argv[2]; the script does not know the path:
//   const { entrada, ponte, responder } = await import(process.argv[2]);
//   const e = await entrada();
//   const r = await ponte("brain_horas", { mes: "2026-09" });   // level 2 only, header tools only
//   responder({ total: 1 });                                         // writes {"saida":...} and exits with 0
//   if (await ensaio()) responder({ faria: [...] });                  // level 3: a rehearsal changes nothing, tells what it would do
// Protocol: JSON lines. Input: 1st stdin line {"entrada":...}; bridge answers come on the following.
import { createInterface } from "node:readline";

const linhas = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const esperando = new Map();
let proximo = 1;
let primeira = null;
let modoEnsaio = false;
let bombeando = false;

async function lerLinha() { const { value, done } = await linhas.next(); return done ? null : value; }

async function bombear() {
  if (bombeando) return;
  bombeando = true;
  for (let l = await lerLinha(); l !== null; l = await lerLinha()) {
    let r; try { r = JSON.parse(l).ponte; } catch { continue; }
    const p = esperando.get(r?.id);
    if (!p) continue;
    esperando.delete(r.id);
    if (!esperando.size) process.stdin.unref?.();
    if (r.erro !== undefined) p.reject(new Error(r.erro)); else p.resolve(r.resultado);
  }
}

export function entrada() {
  primeira ??= lerLinha().then((l) => {
    if (l === null) throw new Error("sem entrada");
    const dado = JSON.parse(l);
    modoEnsaio = dado.ensaio === true;
    process.stdin.unref?.(); // without a pending bridge, reading the input does not keep the process alive
    bombear();
    return dado.entrada;
  });
  return primeira;
}

export async function ensaio() { await entrada(); return modoEnsaio; }

export function ponte(tool, params = {}) {
  const id = proximo++;
  return new Promise((resolve, reject) => {
    esperando.set(id, { resolve, reject });
    process.stdin.ref?.();
    process.stdout.write(JSON.stringify({ ponte: { id, tool, params } }) + "\n");
  });
}

export function responder(saida) {
  process.stdout.write(JSON.stringify({ saida }) + "\n", () => process.exit(0));
}
