// Reads a Mac binary header (Mach-O, one architecture or "fat"), for resources.mjs to take only libraries
// Postgres uses and packaging to check and sign each binary. Pure: runs and is tested on any system.
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from "node:fs";
import { basename, join } from "node:path";

const FAT = 0xcafebabe, MACHO64 = 0xfeedfacf;
const ARQUITETURAS = { 0x01000007: "x64", 0x0100000c: "arm64" };
const DYLIB = new Set([0x0c, 0x18, 0x1f]); // LOAD_DYLIB, LOAD_WEAK_DYLIB, REEXPORT_DYLIB (without LC_REQ_DYLD bit)

// [{ arch, dylibs }] per slice, or null if not 64-bit Mach-O. (0xcafebabe also opens a Java .class: there
// "number of slices" is Java version, always above 40.)
export function lerMachO(b) {
  if (b.length < 32) return null;
  let inicios = [0];
  if (b.readUInt32BE(0) === FAT) {
    const n = b.readUInt32BE(4);
    if (n < 1 || n > 8 || b.length < 8 + 20 * n) return null;
    inicios = Array.from({ length: n }, (_, i) => b.readUInt32BE(8 + 20 * i + 8));
  }
  const fatias = [];
  for (const o of inicios) {
    if (b.length < o + 32 || b.readUInt32LE(o) !== MACHO64) return null;
    const dylibs = [];
    let p = o + 32;
    for (let i = b.readUInt32LE(o + 16); i > 0 && p + 8 <= b.length; i--) {
      const [comando, tamanho] = [b.readUInt32LE(p) & 0x7fffffff, b.readUInt32LE(p + 4)];
      if (tamanho < 8) return null;
      if (DYLIB.has(comando)) dylibs.push(b.toString("utf8", p + b.readUInt32LE(p + 8), p + tamanho).split("\0")[0]);
      p += tamanho;
    }
    fatias.push({ arch: ARQUITETURAS[b.readUInt32LE(o + 4)] ?? "outra", dylibs });
  }
  return fatias;
}

function pareceMachO(arquivo) {
  const fd = openSync(arquivo, "r");
  try {
    const b = Buffer.alloc(8);
    if (readSync(fd, b, 0, 8, 0) < 8) return false;
    return b.readUInt32LE(0) === MACHO64 || (b.readUInt32BE(0) === FAT && b.readUInt32BE(4) <= 8);
  } finally { closeSync(fd); }
}

// All Mach-O inside `pasta` (symlinks do not count: target already enters).
export function binariosEm(pasta) {
  const achados = [];
  const andar = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) andar(p);
      else if (e.isFile() && lstatSync(p).size > 32 && pareceMachO(p)) achados.push(p);
    }
  };
  andar(pasta);
  return achados;
}

// Names of libraries `programas` load from `lib` (by @rpath or @loader_path), directly or through another library.
// Throws if one is not there: the program would die on opening on the person's Mac.
export function bibliotecasDe(programas, lib, { ler = readFileSync } = {}) {
  const precisa = new Set(), fila = [...programas];
  while (fila.length) {
    const arquivo = fila.pop();
    for (const { dylibs } of lerMachO(ler(arquivo)) ?? []) {
      for (const nome of dylibs.filter((d) => d.startsWith("@")).map((d) => basename(d))) {
        if (precisa.has(nome)) continue;
        precisa.add(nome);
        const caminho = join(lib, nome);
        try { ler(caminho); } catch { throw new Error(`${basename(arquivo)} precisa de ${nome}, que não está em ${lib}`); }
        fila.push(caminho);
      }
    }
  }
  return [...precisa].sort();
}
