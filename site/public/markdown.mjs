// GFM pipe table, without DOM: the dashboard builds nodes, tests only look at data.
const SEPARADOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const NUMERO = /^[-+(]?\s*(R\$|US\$|\$|€)?\s*[-+]?\d[\d.,\s]*\s*(%|h|min|k|mi|M)?\)?$/i;

export function celulas(linha) {
  let t = linha.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  return t.split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());
}
export const ehNumero = c => NUMERO.test(c.trim());

// Reads a table starting at linhas[i]: header, separator and lines up to the first without pipe.
// Returns { cab, alinhos, corpo, proximo } or null. Right aligns if the separator asks (---:) or the column is only numbers.
export function lerTabela(linhas, i) {
  const cabecalho = linhas[i], sep = linhas[i + 1];
  if (cabecalho === undefined || sep === undefined || !cabecalho.includes('|') || !sep.includes('-') || !SEPARADOR.test(sep)) return null;
  const cab = celulas(cabecalho), marcas = celulas(sep);
  if (cab.length !== marcas.length) return null;
  const corpo = []; let k = i + 2;
  for (; k < linhas.length && linhas[k].includes('|') && linhas[k].trim(); k++) {
    const linha = celulas(linhas[k]);
    while (linha.length < cab.length) linha.push('');
    corpo.push(linha.slice(0, cab.length));
  }
  const alinhos = marcas.map((m, c) => {
    const esq = m.startsWith(':'), dir = m.endsWith(':');
    if (dir && !esq) return 'right';
    if (dir && esq) return 'center';
    if (esq) return 'left';
    const col = corpo.map(l => l[c]).filter(Boolean);
    return col.length && col.every(ehNumero) ? 'right' : 'left';
  });
  return { cab, alinhos, corpo, proximo: k };
}

const ITEM = /^(\s*)(?:[-*]|(\d+)[.)])\s+(.*)/;
const TASK = /^\[([ xX])\]\s+(?=\S)/;
export const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;

// Reads the list starting at lines[i]: { ordered, items, next } or null. Each item is { number, checked, text, lists }: `number` as
// written (null with a bullet), `checked` true or false for "[x]" and "[ ]" (null without a box) and `lists` the ones inside it.
// Two spaces more than the item above go one level in. It ends at the first line that is not an item (or is a rule or a table) and
// where bullets change to numbers, or the other way round, at the outer level.
export function readList(lines, i) {
  const levels = []; let first = null, k = i;
  for (; k < lines.length; k++) {
    const m = RULE.test(lines[k]) || lerTabela(lines, k) ? null : ITEM.exec(lines[k]);
    if (!m) break;
    const indent = m[1].replaceAll('\t', '    ').length, ordered = m[2] !== undefined, task = TASK.exec(m[3]);
    while (levels.length > 1 && indent < levels.at(-2).indent + 2) levels.pop();
    let level = levels.at(-1);
    if (!level || indent >= level.indent + 2) {
      // Inside the last item of the level above; without one, it is the outer list.
      const lists = level?.list.items.at(-1).lists ?? [];
      level = { indent, lists, list: null }; levels.push(level);
    } else level.indent = Math.min(level.indent, indent);
    if (level.list?.ordered !== ordered) {
      if (level.list && levels.length === 1) break;
      level.list = { ordered, items: [] }; level.lists.push(level.list);
      first ??= level.list;
    }
    level.list.items.push({ number: ordered ? Number(m[2]) : null, checked: task ? task[1] !== ' ' : null, text: task ? m[3].slice(task[0].length) : m[3], lists: [] });
  }
  return first && { ...first, next: k };
}

// The language written after the opening ``` ("js", "c++"), or '' when there is none or the line says something else.
export const codeLanguage = info => /^\s*([\w+#.-]{1,20})\s*$/.exec(info ?? '')?.[1] ?? '';

// A `MEDIA:<path>` line alone (up to 3 spaces before, path quoted or not), outside code fence.
// Returns the text without those lines and the paths found.
export function extrairMedia(texto) {
  const saida = [], midias = []; let cerca = null;
  for (const linha of String(texto).split('\n')) {
    const c = linha.match(/^ {0,3}(`{3,}|~{3,})/);
    if (cerca) { if (c && c[1][0] === cerca[0] && c[1].length >= cerca.length) cerca = null; saida.push(linha); continue; }
    if (c) { cerca = c[1]; saida.push(linha); continue; }
    const m = linha.match(/^ {0,3}MEDIA:\s*(?:"([^"]+)"|(\S.*?))\s*$/);
    if (m) midias.push((m[1] ?? m[2]).trim()); else saida.push(linha);
  }
  return { texto: saida.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd(), midias };
}
// Line "Fonte: Spaces/revy/MEMORY.md · github (repos.lista)" (rule 8 of RULES.md); "Source:" on the English installation.
// Returns pieces, with `caminho` on those that are Revy folder .md files, or null if not a source line.
// The path is only relative and without a leading dot on any segment; whether the person may see is the server's decision.
const CAMINHO_FONTE = /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*(\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)*\.md$/u;
export function partesDaFonte(linha) {
  const m = String(linha).match(/^\s*((?:Fonte|Source):\s*)(\S.*)$/);
  if (!m) return null;
  const partes = [{ texto: m[1] }];
  m[2].split(' · ').forEach((p, i) => {
    if (i) partes.push({ texto: ' · ' });
    const t = p.trim();
    const arquivo = CAMINHO_FONTE.test(t) && !t.split('/').some(s => s.startsWith('.') || s.includes('..'));
    partes.push(arquivo ? { texto: t, caminho: t } : { texto: p });
  });
  return partes;
}
// "Fonte: ..." lines (and the "Fonte:" after a sentence, at line end) leave the body (outside code fence) and come in parts: the chat shows them as "N sources", collapsed.
export function separarFontes(texto) {
  const corpo = [], fontes = []; let cerca = null;
  for (const linha of String(texto).split('\n')) {
    const c = linha.match(/^ {0,3}(`{3,}|~{3,})/);
    if (cerca) { if (c && c[1][0] === cerca[0] && c[1].length >= cerca.length) cerca = null; corpo.push(linha); continue; }
    if (c) { cerca = c[1]; corpo.push(linha); continue; }
    const f = partesDaFonte(linha);
    if (f) { fontes.push(f); continue; }
    // "Fonte:" mid-paragraph, after a sentence end (the model does not always break the line): leaves the same way.
    const m = linha.match(/^(.*?[.!?)][*_"”']*)\s+((?:Fonte|Source):\s*\S.*)$/);
    if (m && (m[1].match(/`/g) ?? []).length % 2 === 0) { corpo.push(m[1]); fontes.push(partesDaFonte(m[2])); } else corpo.push(linha);
  }
  return { corpo: fontes.length ? corpo.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() : String(texto), fontes };
}
// One line's text in pieces: text, bold/italic (with children), code and link, written as `[name](address)` or as a plain address (only http/https; the rest stays raw text).
// `aberto` (reply still arriving): an unpaired mark goes to the end and a loose mark at the end vanishes, so `**` does not flash on screen.
// `_italic_` only outside a word: file_name and snake_case stay as is.
// A plain address is a link too. Punctuation at its end and a bracket it did not open stay outside: "(see https://a.b/c)."
// The target of a `[name](address)` that is broken or still arriving is not a plain address.
const PLAIN_ADDRESS = /(?<!\]\(|[\p{L}\p{N}])(https?:\/\/(?:[^\s()[\]<>"`]|[([][^\s()[\]<>"`]*[)\]])*(?:[^\s()[\]<>"`.,;:!?'*~…”’»]|[([][^\s()[\]<>"`]*[)\]]))/.source;
const FECHADO = /`([^`]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*(\S(?:[\s\S]*?\S)?)\*\*(?!\*)|\*([^\s*](?:[^*]*[^\s*])?)\*|(?<![\p{L}\p{N}_])_([^\s_](?:[^_\n]*[^\s_])?)_(?![\p{L}\p{N}_])/.source + `|${PLAIN_ADDRESS}`;
const ABERTO = /`([^`]+)$|\*\*(\S[\s\S]*)$|\*([^\s*][^*]*)$/.source;
export function pedacosInline(texto, { aberto = false } = {}) {
  const t = aberto ? String(texto).replace(/[*`]+$/, '') : String(texto), saida = [];
  const solto = s => { if (!s) return; const u = saida.at(-1); if (u?.tipo === 'texto') u.texto += s; else saida.push({ tipo: 'texto', texto: s }); };
  let pos = 0;
  for (const m of t.matchAll(new RegExp(aberto ? `${FECHADO}|${ABERTO}` : FECHADO, 'gu'))) {
    solto(t.slice(pos, m.index)); pos = m.index + m[0].length;
    const [, cod, rotulo, endereco, neg, itaAst, itaSub, plain, codA, negA, itaA] = m;
    const ita = itaAst ?? itaSub;
    if (cod ?? codA) saida.push({ tipo: 'codigo', texto: cod ?? codA });
    else if (rotulo) { if (/^https?:\/\//i.test(endereco)) saida.push({ tipo: 'link', texto: rotulo, endereco }); else solto(m[0]); }
    else if (plain) saida.push({ tipo: 'link', texto: plain, endereco: plain });
    else saida.push({ tipo: (neg ?? negA) ? 'negrito' : 'italico', filhos: pedacosInline(neg ?? negA ?? ita ?? itaA, { aberto: Boolean(negA ?? itaA) }) });
  }
  solto(t.slice(pos));
  return saida;
}
// Only what is in /privado/<person>/arquivos/<name> becomes a dashboard route (the name is the last segment).
// On Windows the path comes with backslash.
export function nomeNoPainel(caminho) {
  const m = String(caminho).replaceAll('\\', '/').match(/\/privado\/[^/]+\/arquivos\/((?:prints\/)?[^/]+)$/);
  return m && !m[1].split('/').includes('..') ? m[1] : null;
}
