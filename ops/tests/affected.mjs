// Which tests a change may break. Used by ops/tests/run.mjs. In doubt, include: what cannot be followed runs all.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, posix, relative } from "node:path";
import { fecho } from "../operations/deploy.mjs";
import { arquivosDeTeste } from "../operations/nightly-suite.mjs";

const PUBLICO = "site/public", SERVIDOR = "site/server";
// Changing one of these changes floor of all tests.
const DE_TODOS = /^(package(-lock)?\.json|\.npmrc|ops\/tests\/|ops\/common\/database\/|\.github\/)/;
// Folder-sweeping test reads files it does not cite.
const VARRE = /readdirSync\(|ls-files|arquivosDe\w*\(|globSync\(/;
const SO_TEXTO = /\.(md|txt|png|jpg|gif|svg|webp|ico|wav|mp3)$/;

const ler = (raiz, rel) => { try { return readFileSync(join(raiz, rel), "utf8"); } catch { return ""; } };

// Same deploy `fecho`, one file at a time and cached: hundreds of tests on same modules.
function criarFecho(raiz) {
  const textos = new Map(), diretos = new Map();
  const texto = (rel) => { if (!textos.has(rel)) textos.set(rel, existsSync(join(raiz, rel)) ? ler(raiz, rel) : null); return textos.get(rel); };
  const diretosDe = (rel) => {
    if (!diretos.has(rel)) diretos.set(rel, [...fecho(raiz, [rel], { ler: (abs) => {
      const r = relative(raiz, abs).replaceAll("\\", "/"), t = texto(r);
      if (t === null) throw new Error("não existe");
      return r === rel ? t : "";
    } })]);
    return diretos.get(rel);
  };
  return { texto: (rel) => texto(rel) ?? "", de(entradas) {
    const vistos = new Set(), fila = [...entradas];
    while (fila.length) { const rel = fila.pop(); if (vistos.has(rel)) continue; vistos.add(rel); for (const d of diretosDe(rel)) if (!vistos.has(d)) fila.push(d); }
    return vistos;
  } };
}

// Engine programs by file name, for test that starts one in another process. Repeated name does not say which.
function programas(raiz) {
  const porNome = new Map();
  const andar = (pasta) => { for (const e of readdirSync(join(raiz, pasta), { withFileTypes: true })) {
    if (e.name === "node_modules") continue;
    const rel = `${pasta}/${e.name}`;
    if (e.isDirectory()) andar(rel); else if (/\.m?js$/.test(e.name) && !/\.test\./.test(e.name)) porNome.set(e.name, porNome.has(e.name) ? null : rel);
  } };
  for (const p of ["ops", "site/server"]) if (existsSync(join(raiz, p))) andar(p);
  return porNome;
}

// What a page loads: scripts, sheets and, through them, modules imported with ./ or /.
function daPagina(raiz, html) {
  const vistos = new Set(), fila = [html];
  while (fila.length) {
    const rel = fila.pop();
    if (vistos.has(rel) || !existsSync(join(raiz, rel))) continue;
    vistos.add(rel);
    if (!/\.(html|m?js|css)$/.test(rel)) continue;
    for (const [, x] of ler(raiz, rel).matchAll(/["'(]((?:\.{0,2}\/)?[\w./-]+\.(?:m?js|css))(?:\?[^"')]*)?["')]/g)) {
      fila.push(x.startsWith("/") ? posix.join(PUBLICO, x) : posix.join(posix.dirname(rel), x));
      if (x.startsWith("/")) fila.push(posix.join("ops/common", basename(x)));
    }
  }
  return vistos;
}

export function mapaDosTestes(raiz) {
  // The page addresses, as the server lists them ('/mapa': 'index.html'); sign-in ones all live under /entrar.
  const rotas = [...ler(raiz, `${SERVIDOR}/server.mjs`).matchAll(/'(\/[\w/]*)': '([\w-]+\.html)'/g)].map(([, rota, nome]) => [nome, rota.slice(1)]);
  const rotasDe = (nome) => (nome.startsWith("signin") ? ["entrar"] : nome === "agents-board.html" ? ["quadro"] : rotas.filter(([n, r]) => n === nome && r).map(([, r]) => r));
  const paginas = existsSync(join(raiz, PUBLICO)) ? readdirSync(join(raiz, PUBLICO)).filter((f) => f.endsWith(".html")).map((f) => [f, daPagina(raiz, `${PUBLICO}/${f}`)]) : [];
  const grafo = criarFecho(raiz), nomes = programas(raiz);
  return arquivosDeTeste(raiz).map((f) => f.replaceAll("\\", "/")).map((teste) => {
    const usa = grafo.de([teste]);
    // Test helpers count as the test itself: many pages are opened in them.
    const texto = [...usa].filter((x) => /\.test\.mjs$|ops\/tests\/|-fixture\.mjs$|ajuda/.test(x)).map(grafo.texto).join("\n");
    for (const [, n] of texto.matchAll(/["'`/]([\w-]+\.m?js)["'`]/g)) if (nomes.get(n)) for (const x of grafo.de([nomes.get(n)])) usa.add(x);
    for (const [nome, arquivos] of paginas) {
      if (texto.includes(nome) || rotasDe(nome).some((rota) => new RegExp(`/${rota}(?=[?#"'\`$])`).test(texto)) || (nome === "index.html" && /playwright|encontrarChrome/.test(texto) && /goto\(/.test(texto))) for (const a of arquivos) usa.add(a);
    }
    return { teste, usa, texto, varre: VARRE.test(texto) };
  });
}

// { tudo, testes, porque }
export function afetados(raiz, mudados, mapa = mapaDosTestes(raiz)) {
  const chao = mudados.find((m) => DE_TODOS.test(m) && !m.endsWith(".test.mjs"));
  if (chao) return { tudo: true, testes: mapa.map((m) => m.teste), porque: `${chao} affects every test` };
  const testes = new Set();
  for (const m of mudados) {
    const nome = basename(m);
    for (const x of mapa) if (x.teste === m || x.usa.has(m) || x.texto.includes(nome) || (x.varre && !SO_TEXTO.test(m)) || (x.varre && m.endsWith(".md"))) testes.add(x.teste);
  }
  return { tudo: false, testes: mapa.map((x) => x.teste).filter((t) => testes.has(t)), porque: "" };
}
