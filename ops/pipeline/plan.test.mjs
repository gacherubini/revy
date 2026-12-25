import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pedidoDaEtapa } from "./stages.mjs";
import { ARQUIVOS_DO_PLANO, anexosDaPasta, caminhosDoPlano, comentariosDoHtml, lerPlano, limparPlano, versaoDoPlano } from "./plan.mjs";

const nova = () => { const pasta = mkdtempSync(join(tmpdir(), "plano-")); mkdirSync(join(pasta, "anexos")); return pasta; };

// What is born after approval, by Dev, QA, review or server: not of the plan.
// fontes/ and telas/ the server generates from approved design.html (view-screen.mjs); app.json QA writes on proving the app (app-recipe.mjs).
const DEPOIS = /^(?:prints|fontes|telas|app\.json|qa\.md|review\.md|seguranca\.md)/;
test("what post-approval stages are told to read from card folder is all in plan", () => {
  const pasta = nova(), citados = new Set();
  writeFileSync(join(pasta, "anexos", "foto.png"), "x");
  for (const etapa of ["dev", "qa", "review", "seguranca"]) for (const nivel of ["rapida", "normal", "cuidadosa"]) for (const retorno of [undefined, { origem: "dono", de: "pr-pronta", itens: ["muda a cor"] }, { origem: "qa", itens: ["x"] }]) for (const cardInteiro of [false, true]) {
    const texto = pedidoDaEtapa({ card: { titulo: "x", pedido: "y", tela: true, nivel, tamanho: "medio", tipo: "feature" }, etapa, pasta, comandos: {}, mensagens: [], retorno, cardInteiro, anexos: anexosDaPasta(pasta), falasDoDono: ["z"] });
    for (const pedaco of texto.split(pasta).slice(1)) { const nome = /^[\\/]((?:anexos[\\/])?[\w<>.*-]*\w)/.exec(pedaco)?.[1]; if (nome) citados.add(nome.replace("\\", "/")); }
  }
  const doPlano = [...Object.values(ARQUIVOS_DO_PLANO), "anexos/foto.png"];
  assert.deepEqual([...citados].filter((n) => !DEPOIS.test(n)).sort(), doPlano.sort());
});

test("lerPlano: changes with any file, also same-size same-time attachment", () => {
  const pasta = nova(), foto = join(pasta, "anexos", "a.bin"), visto = new Set();
  const outro = (o) => { const x = JSON.stringify(lerPlano(pasta)); assert.ok(!visto.has(x), o); visto.add(x); assert.equal(JSON.stringify(lerPlano(pasta)), x); };
  outro("vazio");
  for (const [k, arquivo] of Object.entries(caminhosDoPlano(pasta))) { writeFileSync(arquivo, ""); outro(`${k} nasceu`); writeFileSync(arquivo, "x"); outro(k); }
  writeFileSync(foto, "aaaa"); outro("anexo");
  const { atime, mtime } = statSync(foto);
  writeFileSync(foto, "bbbb"); utimesSync(foto, atime, mtime); outro("mesmo tamanho e hora");
});

test("limparPlano: leaves what screen does not show; clean file not rewritten", () => {
  const pasta = nova(), { decisoes, spec } = caminhosDoPlano(pasta);
  writeFileSync(decisoes, "azul\u200b ❤️\n"); writeFileSync(spec, "igual\n");
  const antes = statSync(spec).mtimeMs;
  limparPlano(pasta);
  assert.deepEqual([readFileSync(decisoes, "utf8"), statSync(spec).mtimeMs], ["azul ❤️\n", antes]);
});

test("comentariosDoHtml: every comment, including what browser only treats as one and what does not close", () => {
  assert.deepEqual(comentariosDoHtml("<!DOCTYPE html><p>oi</p>"), []);
  assert.deepEqual(comentariosDoHtml("<!-- a --><p>x</p><!--b--!><!c><?d?><!-- não fecha <p>"), ["a", "b", "c", "d?", "não fecha <p>"]);
  assert.deepEqual(comentariosDoHtml(null), []);
});

test("versaoDoPlano: changes with any plan part and is equal for same plan", () => {
  const plano = (extra = {}) => ({ arquivos: { decisoes: "a", spec: "b", design: null, ...extra }, anexos: [] });
  assert.equal(versaoDoPlano(plano()), versaoDoPlano(plano()));
  assert.equal(new Set([plano(), plano({ spec: "c" }), plano({ design: "<p>" }), { ...plano(), anexos: [{ nome: "x", tamanho: 1, hash: "h" }] }].map(versaoDoPlano)).size, 4);
});
