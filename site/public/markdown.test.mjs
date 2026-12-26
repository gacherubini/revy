import test from 'node:test';
import assert from 'node:assert/strict';
import { celulas, codeLanguage, ehNumero, lerTabela, extrairMedia, nomeNoPainel, partesDaFonte, pedacosInline, readList, separarFontes } from './markdown.mjs';

test('partesDaFonte: .md path becomes link, tool stays text', () => {
  assert.deepEqual(partesDaFonte('Fonte: Spaces/acme/MEMORY.md · github (repos.lista)'), [
    { texto: 'Fonte: ' }, { texto: 'Spaces/acme/MEMORY.md', caminho: 'Spaces/acme/MEMORY.md' },
    { texto: ' · ' }, { texto: 'github (repos.lista)' },
  ]);
  assert.deepEqual(partesDaFonte('  Fonte: MEMORY.md'), [{ texto: 'Fonte: ' }, { texto: 'MEMORY.md', caminho: 'MEMORY.md' }]);
});

test('partesDaFonte: only line starting with Fonte:', () => {
  assert.equal(partesDaFonte('A fonte é MEMORY.md'), null);
  assert.equal(partesDaFonte('Veja a Fonte: MEMORY.md'), null);
  assert.equal(partesDaFonte('Fonte:'), null);
});

test('partesDaFonte: invalid path does not become link', () => {
  for (const ruim of ['../config/pessoas.json', '../MEMORY.md', '/etc/passwd.md', 'C:/x/MEMORY.md', 'Spaces\\acme\\MEMORY.md',
    'Spaces/../MEMORY.md', '.env.md', 'Spaces/.git/x.md', 'privado/ana/MEMORY.md ou outro', 'http://x.md', 'Spaces//acme.md', 'arquivo.pdf', 'Spaces/acme/']) {
    const partes = partesDaFonte(`Fonte: ${ruim}`);
    assert.ok(partes.every(p => !p.caminho), ruim);
  }
});

test('celulas ignores edge pipes and respects \\|', () => {
  assert.deepEqual(celulas('| a | b \\| c |'), ['a', 'b | c']);
  assert.deepEqual(celulas('a|b'), ['a', 'b']);
});
test('ehNumero accepts hours, currency and percent, not text', () => {
  for (const n of ['12', '1.234,56', 'R$ 1.200', '8h', '45%', '-3']) assert.ok(ehNumero(n), n);
  for (const n of ['Ana', '2026-10-01 a', '']) assert.ok(!ehNumero(n), n);
});
test('lerTabela: header, body, end and alignment by numeric column', () => {
  const l = ['| Pessoa | Horas | Custo |', '|---|---|---|', '| Ana | 12 | R$ 1.200 |', '| Bia | 8,5 | R$ 800 |', '', 'depois'];
  const t = lerTabela(l, 0);
  assert.deepEqual(t.cab, ['Pessoa', 'Horas', 'Custo']);
  assert.deepEqual(t.alinhos, ['left', 'right', 'right']);
  assert.equal(t.corpo.length, 2); assert.equal(t.proximo, 4);
});
test('lerTabela: separator colons rule; short row padded', () => {
  const t = lerTabela(['a|b|c', ':--|:-:|--:', 'x|y'], 0);
  assert.deepEqual(t.alinhos, ['left', 'center', 'right']);
  assert.deepEqual(t.corpo, [['x', 'y', '']]);
});
test('lerTabela returns null without separator or with different columns', () => {
  assert.equal(lerTabela(['a | b', 'c | d'], 0), null);
  assert.equal(lerTabela(['a | b', '---|---|---'], 0), null);
  assert.equal(lerTabela(['só texto', '---'], 0), null);
});
test('extrairMedia removes MEDIA line and returns path, with or without quotes', () => {
  const r = extrairMedia('Pronto.\n\nMEDIA:/r/privado/ana/arquivos/a.pdf\n  MEDIA: "/r/privado/ana/arquivos/b c.xlsx"');
  assert.equal(r.texto, 'Pronto.');
  assert.deepEqual(r.midias, ['/r/privado/ana/arquivos/a.pdf', '/r/privado/ana/arquivos/b c.xlsx']);
});
test('extrairMedia ignores code fence, 4-space indent and mid line', () => {
  const t = '```\nMEDIA:/x/a.pdf\n```\n    MEDIA:/x/b.pdf\nveja MEDIA:/x/c.pdf';
  const r = extrairMedia(t);
  assert.deepEqual(r.midias, []); assert.equal(r.texto, t);
});
test('nomeNoPainel accepts only privado/<pessoa>/arquivos/<nome>', () => {
  assert.equal(nomeNoPainel('/Users/x/privado/ana/arquivos/rel.pdf'), 'rel.pdf');
  for (const c of ['/tmp/rel.pdf', '/x/privado/ana/arquivos/sub/rel.pdf', '/x/privado/ana/outro/rel.pdf']) assert.equal(nomeNoPainel(c), null, c);
  // Windows: agent writes path with backslash.
  assert.equal(nomeNoPainel('C:\\Users\\x\\privado\\gustavo\\arquivos\\print.png'), 'print.png');
  assert.equal(nomeNoPainel('C:\\x\\privado\\gustavo\\arquivos\\sub\\print.png'), null);
});

test('nomeNoPainel accepts prints/ subfolder and nothing else', async () => {
 assert.equal(nomeNoPainel(String.raw`C:\x\privado\gustavo\arquivos\prints\print-1.png`), 'prints/print-1.png');
 assert.equal(nomeNoPainel('/x/privado/gustavo/arquivos/outra/print-1.png'), null);
 assert.equal(nomeNoPainel('/x/privado/gustavo/arquivos/prints/../a.png'), null);
});

test('pedacosInline: bold, italic, code and text, with nesting', () => {
  assert.deepEqual(pedacosInline('a **forte *e leve*** e *só leve* com `x*y*`'), [
    { tipo: 'texto', texto: 'a ' },
    { tipo: 'negrito', filhos: [{ tipo: 'texto', texto: 'forte ' }, { tipo: 'italico', filhos: [{ tipo: 'texto', texto: 'e leve' }] }] },
    { tipo: 'texto', texto: ' e ' },
    { tipo: 'italico', filhos: [{ tipo: 'texto', texto: 'só leve' }] },
    { tipo: 'texto', texto: ' com ' },
    { tipo: 'codigo', texto: 'x*y*' },
  ]);
});

test('pedacosInline: loose asterisk and snake_case stay text', () => {
  assert.deepEqual(pedacosInline('2 * 3 = 6 e repos_lista_x'), [{ tipo: 'texto', texto: '2 * 3 = 6 e repos_lista_x' }]);
  assert.deepEqual(pedacosInline(''), []);
});

test('pedacosInline: link only for http and https', () => {
  assert.deepEqual(pedacosInline('veja [o site](https://example.com/a?b=1).'), [
    { tipo: 'texto', texto: 'veja ' }, { tipo: 'link', texto: 'o site', endereco: 'https://example.com/a?b=1' }, { tipo: 'texto', texto: '.' },
  ]);
  assert.deepEqual(pedacosInline('[x](HTTP://a.b)'), [{ tipo: 'link', texto: 'x', endereco: 'HTTP://a.b' }]);
  for (const ruim of ['[x](javascript:alert(1))', '[x](data:text/html,oi)', '[x](docs/a.md)', '[x](//a.b)', '[x](vbscript:y)']) {
    const p = pedacosInline(ruim);
    assert.ok(p.every(q => q.tipo === 'texto'), ruim);
    assert.equal(p.map(q => q.texto).join(''), ruim);
  }
});

const linked = (address, name = address) => ({ tipo: 'link', texto: name, endereco: address });
const plainText = texto => ({ tipo: 'texto', texto });
test('pedacosInline: a plain http or https address becomes a link', () => {
  assert.deepEqual(pedacosInline('https://example.com/report'), [linked('https://example.com/report')]);
  assert.deepEqual(pedacosInline('veja http://localhost:3000/a?b=1&c=d_e_f#g e https://example.com hoje'), [
    plainText('veja '), linked('http://localhost:3000/a?b=1&c=d_e_f#g'), plainText(' e '), linked('https://example.com'), plainText(' hoje'),
  ]);
  assert.deepEqual(pedacosInline('**Site: https://example.com**'), [{ tipo: 'negrito', filhos: [plainText('Site: '), linked('https://example.com')] }]);
  assert.deepEqual(pedacosInline('_https://example.com_'), [{ tipo: 'italico', filhos: [linked('https://example.com')] }]);
});

test('pedacosInline: what comes right after a plain address is not part of it', () => {
  for (const end of ['.', ',', ')', ').', ']', '...', '!', '?', ':', ';', '"', '>', '**']) {
    assert.deepEqual(pedacosInline(`https://example.com/a.b${end}`), [linked('https://example.com/a.b'), plainText(end)], end);
  }
  assert.deepEqual(pedacosInline('(veja https://example.com/a, por favor)'), [plainText('(veja '), linked('https://example.com/a'), plainText(', por favor)')]);
  // An underscore can be the address's last character.
  assert.deepEqual(pedacosInline('veja https://youtu.be/dQw4w9WgXc_.'), [plainText('veja '), linked('https://youtu.be/dQw4w9WgXc_'), plainText('.')]);
  // A bracket opened inside the address is part of it.
  for (const address of ['https://example.com/wiki/Revy_(app)', 'https://example.com/?ids[]=1', 'http://[::1]:3000/']) {
    assert.deepEqual(pedacosInline(`(${address}).`), [plainText('('), linked(address), plainText(').')], address);
  }
});

test('pedacosInline: a plain address stays as it is in code, in a name and in another protocol', () => {
  assert.deepEqual(pedacosInline('`https://example.com`'), [{ tipo: 'codigo', texto: 'https://example.com' }]);
  assert.deepEqual(pedacosInline('[https://example.com/a](https://example.com/b)'), [linked('https://example.com/b', 'https://example.com/a')]);
  for (const raw of ['javascript:alert(1)', 'ftp://example.com', 'file:///etc/passwd', 'example.com', 'https://', 'xhttps://example.com', '[x](https://example.com/a b)']) {
    assert.deepEqual(pedacosInline(raw), [plainText(raw)], raw);
  }
});

test('open pedacosInline: unclosed mark does not show loose', () => {
  assert.deepEqual(pedacosInline('isto é **impor', { aberto: true }), [
    { tipo: 'texto', texto: 'isto é ' }, { tipo: 'negrito', filhos: [{ tipo: 'texto', texto: 'impor' }] },
  ]);
  assert.deepEqual(pedacosInline('rode `npm', { aberto: true }), [{ tipo: 'texto', texto: 'rode ' }, { tipo: 'codigo', texto: 'npm' }]);
  assert.deepEqual(pedacosInline('a *b', { aberto: true }), [{ tipo: 'texto', texto: 'a ' }, { tipo: 'italico', filhos: [{ tipo: 'texto', texto: 'b' }] }]);
  assert.deepEqual(pedacosInline('fim **', { aberto: true }), [{ tipo: 'texto', texto: 'fim ' }]);
  assert.deepEqual(pedacosInline('veja [o site](https://exa', { aberto: true }), [{ tipo: 'texto', texto: 'veja [o site](https://exa' }]);
  // without opening, nothing changes
  assert.deepEqual(pedacosInline('isto é **impor'), [{ tipo: 'texto', texto: 'isto é **impor' }]);
});

test('separarFontes: removes Fonte: lines from body and returns each in parts', () => {
  const { corpo, fontes } = separarFontes('O repo tem 3 PRs.\nFonte: Spaces/acme/MEMORY.md\n\nE 2 issues.\nFonte: github (issues.lista)');
  assert.equal(corpo, 'O repo tem 3 PRs.\n\nE 2 issues.');
  assert.deepEqual(fontes, [
    [{ texto: 'Fonte: ' }, { texto: 'Spaces/acme/MEMORY.md', caminho: 'Spaces/acme/MEMORY.md' }],
    [{ texto: 'Fonte: ' }, { texto: 'github (issues.lista)' }],
  ]);
});

test('separarFontes: Fonte: after sentence, same line, also leaves body', () => {
  const { corpo, fontes } = separarFontes('**Mandei "oi" pro Zé.** Fonte: zap_x, aberta pelo `listar`.\n\nQuer que eu guarde?');
  assert.equal(corpo, '**Mandei "oi" pro Zé.**\n\nQuer que eu guarde?');
  assert.deepEqual(fontes, [[{ texto: 'Fonte: ' }, { texto: 'zap_x, aberta pelo `listar`.' }]]);
  // Inside inline code, or without sentence end before, stays in text.
  assert.equal(separarFontes('Rode `echo ok. Fonte: x` agora.').fontes.length, 0);
});

test('separarFontes: no source, same body and empty list', () => {
  assert.deepEqual(separarFontes('Só texto.\n\nVeja a Fonte: MEMORY.md'), { corpo: 'Só texto.\n\nVeja a Fonte: MEMORY.md', fontes: [] });
});

test('separarFontes: Fonte: line inside code fence stays in body', () => {
  const texto = '```\nFonte: MEMORY.md\n```\nFonte: RULES.md';
  const { corpo, fontes } = separarFontes(texto);
  assert.equal(corpo, '```\nFonte: MEMORY.md\n```');
  assert.equal(fontes.length, 1);
});

// Real 20 Dec test: "_Parado a pedido._" showed with underscores.
test('pedacosInline: underscore _italic_ becomes italic; inside word (snake_case, nome_de_arquivo) stays', () => {
  assert.deepEqual(pedacosInline('_Parado a pedido._'), [{ tipo: 'italico', filhos: [{ tipo: 'texto', texto: 'Parado a pedido.' }] }]);
  assert.deepEqual(pedacosInline('veja arquivo_de_teste.md e snake_case'), [{ tipo: 'texto', texto: 'veja arquivo_de_teste.md e snake_case' }]);
  assert.deepEqual(pedacosInline('um _dois_ três'), [{ tipo: 'texto', texto: 'um ' }, { tipo: 'italico', filhos: [{ tipo: 'texto', texto: 'dois' }] }, { tipo: 'texto', texto: ' três' }]);
  assert.deepEqual(pedacosInline('ação_ruim_ e __init__'), [{ tipo: 'texto', texto: 'ação_ruim_ e __init__' }]);
});

// A list in short: "text" for a plain item, [text, ...lists] for one with lists inside.
const short = (list) => list.items.map((i) => (i.lists.length ? [i.text, ...i.lists.map(short)] : i.text));
const list = (...lines) => readList(lines, 0);

test('readList: an indented item goes inside the item above it', () => {
  const read = list('- Groceries', '  - Milk', '    - Whole', '  - Bread', '- Pay rent', 'Bye');
  assert.deepEqual(short(read), [['Groceries', [['Milk', ['Whole']], 'Bread']], 'Pay rent']);
  assert.equal(read.next, 5);
  assert.deepEqual(short(list('* a', '\t* b', '\t\t* c', '* d')), [['a', [['b', ['c']]]], 'd'], 'tabs');
  assert.deepEqual(short(list('- a', '    - b', '  - c', '- d')), [['a', ['b', 'c']], 'd'], 'a smaller step back stays inside');
  assert.deepEqual(short(list('  - a', '- b', ' - c')), ['a', 'b', 'c'], 'one space is not a level');
});

test('readList: a numbered list with details stays one list, with the numbers as written', () => {
  const read = list('3. Open', '   - the door', '   - the window', '5) Close', '   1. first', '   - then');
  assert.equal(read.ordered, true);
  assert.deepEqual(read.items.map((i) => i.number), [3, 5]);
  assert.deepEqual(read.items[0].lists.map((l) => l.ordered), [false]);
  assert.deepEqual(read.items[1].lists.map((l) => [l.ordered, l.items[0].text]), [[true, 'first'], [false, 'then']]);
});

test('readList: boxes', () => {
  const read = list('- [x] Pay rent', '- [ ] Call the bank', '- [X] Rest', '- [x]', '- [x](https://a.example)', '- [y] no');
  assert.deepEqual(read.items.map((i) => [i.checked, i.text]), [[true, 'Pay rent'], [false, 'Call the bank'], [true, 'Rest'], [null, '[x]'], [null, '[x](https://a.example)'], [null, '[y] no']]);
});

test('readList: where a list starts and ends', () => {
  assert.equal(readList(['text', '- a'], 0), null);
  assert.equal(readList([], 0), null);
  assert.equal(list('- a', '1. b').next, 1, 'bullets to numbers');
  assert.equal(list('- a', '', '- b').next, 1, 'blank line');
  assert.equal(list('- a', '- - -').next, 1, 'rule');
  assert.equal(list('- a', '- b | c', '--- | ---').next, 1, 'table');
  assert.equal(readList(['x', '- a', '- b'], 1).next, 3);
});

test('codeLanguage: the word after the opening fence, and nothing else', () => {
  for (const [info, language] of [['js', 'js'], [' c++ ', 'c++'], ['objective-c\r', 'objective-c'], ['', ''], [undefined, ''], ['js title="a.js"', ''], ['code```', ''], ['x'.repeat(21), '']])
    assert.equal(codeLanguage(info), language, String(info));
});
