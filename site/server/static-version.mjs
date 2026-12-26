// Dashboard files with the version in the address. Without this, all JS, CSS and fonts went out with `no-store`: on each page the
// browser asked for everything again, and chained `import`s became several serial round trips to the VPS (~280 ms each,
// from Brazil to Germany, on 14 Dec 2026). The served HTML, JS and CSS carry `?v=<version>` on each local address, and whatever
// arrives with the current version stays kept in the browser until the version changes.
// The version is PER FILE: the hash of its content plus the versions of the local files it cites (import, src, href,
// url()). Since the parent is served with the child's `?v=` inside, changing a module changes its version and that of its importers
// (direct or not), and only theirs: a deploy touching one file does not make the browser download the rest again. Files that
// import each other in a cycle share a single version (of the set).
// The count redoes at most once per `validadeMs` and only rereads the content of what changed size or date.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

const EXTENSOES = 'm?js|css|svg|png|ttf|ico|webp|jpe?g';
// Local address in quotes or in CSS url(...): "/x.js", './x.mjs', url(/fonts/x.ttf). Left out: whatever already has a
// query, another site's address (//) and the service worker, which needs the same address always so it is not swapped.
const ENDERECO = new RegExp(`(["'(])((?:\\./|/)(?!/)(?!sw\\.js)[A-Za-z0-9_\\-./]+\\.(?:${EXTENSOES}))(?=["')])`, 'g');
// Only these leave the server with the addresses marked; the others (image, font) cite nobody.
const MARCADOS = /\.(m?js|css)$/;
export const GUARDAR = 'private, max-age=31536000, immutable';
// What the browser fetches by itself on reading the file: the module's `import`/`export ... from` and the CSS `@import`. The
// `import()` stays out (only runs if the code reaches it); between the name and `from` only a name list fits. Only `./` and `/`,
// as in ENDERECO: `../x.mjs` goes without `?v=`, and asking it earlier with the version would be another module.
const IMPORT = /^[ \t]*(?:import|export)\b\s*(?:[\w$*\s{},]*?\bfrom\s*)?(['"])((?:\.\/|\/)[^'"\n]+)\1/gm;
const IMPORT_CSS = /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1/g;
const IMPORT_TARDIO = /\bimport\(\s*(['"])([^'"\n]+)\1\s*\)/g;

function arquivosDe(pasta) {
  const saida = [];
  for (const item of readdirSync(pasta, { withFileTypes: true })) {
    const caminho = join(pasta, item.name);
    if (item.isDirectory()) saida.push(...arquivosDe(caminho));
    else if (item.isFile() && !item.name.includes('.test.')) saida.push(caminho);
  }
  return saida;
}

const hash = (texto) => createHash('sha256').update(texto).digest('hex');
// The address as the browser asks it, from the citer's folder (`pasta`, an address starting and ending with /).
function resolver(endereco, pasta) {
  try { return new URL(endereco, `http://x${pasta}`).pathname; } catch { return null; }
}
const semCodigo = (caminho) => { try { return decodeURIComponent(caminho); } catch { return caminho; } };

// Strongly connected components (Tarjan), already in dependency order: each comes out after all it cites.
function componentes(nos, vizinhos) {
  let indice = 0;
  const idx = new Map(), baixo = new Map(), naPilha = new Set(), pilha = [], saida = [];
  const visitar = (v) => {
    idx.set(v, indice); baixo.set(v, indice); indice++; pilha.push(v); naPilha.add(v);
    for (const w of vizinhos(v)) {
      if (!idx.has(w)) { visitar(w); baixo.set(v, Math.min(baixo.get(v), baixo.get(w))); }
      else if (naPilha.has(w)) baixo.set(v, Math.min(baixo.get(v), idx.get(w)));
    }
    if (baixo.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = pilha.pop(); naPilha.delete(w); comp.push(w); } while (w !== v);
      saida.push(comp);
    }
  };
  for (const v of nos) if (!idx.has(v)) visitar(v);
  return saida;
}

// `pastas`: whole folders, served at the root (/); `arquivos`: { '/address': path } of loose files (the ops/common
// modules the browser also uses) or a list of paths, served at /<name>.
export function criarVersaoEstatica({ pastas = [], arquivos = {}, agora = () => Date.now(), validadeMs = 1000 } = {}) {
  const soltos = Array.isArray(arquivos) ? Object.fromEntries(arquivos.map((a) => [`/${basename(a)}`, a])) : arquivos;
  const lidos = new Map(); // address -> { arquivo, tamanho, data, conteudo, refs, estaticos, tardios }
  let versoes = new Map(), ate = 0;
  let fechos = new Map(); // entries + language -> the ready list; valid while no file changes

  const listar = () => {
    const todos = new Map();
    for (const p of pastas) for (const a of arquivosDe(p)) todos.set(`/${relative(p, a).split(sep).join('/')}`, a);
    for (const [e, a] of Object.entries(soltos)) todos.set(e, a);
    return todos;
  };
  const calcular = () => {
    let mudou = false;
    const todos = listar();
    for (const e of lidos.keys()) if (!todos.has(e)) { lidos.delete(e); mudou = true; }
    for (const [e, arquivo] of todos) {
      let s;
      try { s = statSync(arquivo); } catch { if (lidos.delete(e)) mudou = true; continue; }
      const velho = lidos.get(e);
      if (velho && velho.arquivo === arquivo && velho.tamanho === s.size && velho.data === s.mtimeMs) continue;
      let bruto;
      try { bruto = readFileSync(arquivo); } catch { if (lidos.delete(e)) mudou = true; continue; }
      const pasta = e.slice(0, e.lastIndexOf('/') + 1);
      const texto = MARCADOS.test(e) ? bruto.toString('utf8') : '';
      const achar = (re) => [...new Set([...texto.matchAll(re)].map((m) => resolver(m[2], pasta)).filter(Boolean))];
      const css = e.endsWith('.css');
      lidos.set(e, { arquivo, tamanho: s.size, data: s.mtimeMs, conteudo: hash(bruto), refs: achar(ENDERECO).sort(), estaticos: achar(css ? IMPORT_CSS : IMPORT), tardios: css ? [] : achar(IMPORT_TARDIO) });
      mudou = true;
    }
    if (!mudou) return;
    const novas = new Map();
    for (const comp of componentes([...lidos.keys()].sort(), (e) => lidos.get(e).refs.filter((r) => lidos.has(r)))) {
      const dentro = new Set(comp), h = createHash('sha256');
      for (const e of comp.sort()) {
        h.update(`${e}\0${lidos.get(e).conteudo}\n`);
        // What is cited and does not exist goes in as `-`: if it appears later, its citer starts going out with another `?v=`.
        for (const r of lidos.get(e).refs) if (!dentro.has(r)) h.update(`>${r}\0${novas.get(r) ?? '-'}\n`);
      }
      const v = h.digest('hex').slice(0, 12);
      for (const e of comp) novas.set(e, v);
    }
    versoes = novas; fechos = new Map();
  };
  const atualizar = () => { if (agora() >= ate) { calcular(); ate = agora() + validadeMs; } return versoes; };

  return {
    // The version of an address (/x.mjs), or null if it is not a file served from here.
    versao: (caminho) => atualizar().get(semCodigo(caminho)) ?? null,
    // Puts on each local address of the text (HTML, JS or CSS) the `?v=` of THAT file. `base`: the address of whose
    // text it is, to resolve `./x.mjs`. A nonexistent address stays as is (and goes out `no-store`).
    marcar: (texto, base = '/') => {
      const v = atualizar(), pasta = base.slice(0, base.lastIndexOf('/') + 1) || '/';
      return String(texto).replace(ENDERECO, (tudo, aspa, endereco) => {
        const n = v.get(resolver(endereco, pasta));
        return n ? `${aspa}${endereco}?v=${n}` : tudo;
      });
    },
    // Everything the browser would fetch in cascade from these files (the `import`s of `import`s, the CSS `@import`), without
    // themselves: the page asks for it at once (page-preload.mjs). The language texts are import() in language.mjs:
    // only the person's language ones go in, in front, because every module with text waits for them.
    fecho: (entradas, idioma = null) => {
      atualizar();
      const chave = `${idioma}|${entradas.join('|')}`;
      if (fechos.has(chave)) return fechos.get(chave);
      const vistos = new Set(entradas), saida = [], doIdioma = [];
      const visitar = (lista, onde) => {
        const novos = lista.filter((e) => !vistos.has(e) && lidos.has(e));
        for (const e of novos) { vistos.add(e); onde.push(e); }
        for (const e of novos) seguir(e, onde);
      };
      const seguir = (e, onde) => {
        const a = lidos.get(e); if (!a) return;
        visitar(a.estaticos, onde);
        if (idioma) visitar(a.tardios.filter((t) => t.startsWith(`/languages/${idioma}.`) || t.startsWith(`/languages/${idioma}-`)), doIdioma);
      };
      for (const e of entradas) seguir(e, saida);
      const lista = [...doIdioma, ...saida];
      fechos.set(chave, lista);
      return lista;
    },
    // One version for the whole dashboard: changes when any served file changes. The open page keeps it (rail.html)
    // and asks the current one at /api/versao-painel: different, the server started another version and the page got old.
    geral: () => {
      const h = createHash('sha256');
      for (const [e, n] of [...atualizar()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) h.update(`${e}\0${n}\n`);
      return h.digest('hex').slice(0, 12);
    },
    // Did this file's request come with the current version? Only then may it stay kept.
    daVersaoAtual: (caminho, query) => {
      const n = atualizar().get(semCodigo(caminho));
      return Boolean(n) && new URLSearchParams(query ?? '').get('v') === n;
    },
  };
}
