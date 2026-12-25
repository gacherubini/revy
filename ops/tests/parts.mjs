// A file with hundreds of screen tests runs one at a time and holds the suite alone. Here cases sit in a module and each
// test file takes a part, for `node --test` to run parts at once:
//   cases.mjs            const test = testeDaParte(import.meta.url);
//   casos-1.test.mjs     await rodarParte(1, 4, new URL("./cases.mjs", import.meta.url));
import test from "node:test";

const partes = new Map();

export const daParte = (i, parte, total) => i % total === parte - 1;

export async function rodarParte(parte, total, url) {
  if (!(Number.isInteger(parte) && Number.isInteger(total) && parte >= 1 && parte <= total)) throw new Error(`parte ${parte} de ${total} não existe`);
  partes.set(String(url), { parte, total });
  await import(String(url));
}

export function testeDaParte(url) {
  const p = partes.get(String(url));
  if (!p) throw new Error("rode pelos arquivos .test.mjs, que dizem qual é a parte");
  let i = 0;
  // before and after count for each part: browser opens and closes in them.
  return Object.assign((...args) => (daParte(i++, p.parte, p.total) ? test(...args) : undefined), { before: test.before, after: test.after });
}
