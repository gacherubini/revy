import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarVersaoEstatica } from './static-version.mjs';

// Builds dashboard folder with given files ({ 'a.js': 'content' }) and deletes at test end.
function pasta(t, arquivos) {
  const p = mkdtempSync(join(tmpdir(), 'versao-'));
  t.after(() => rmSync(p, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    mkdirSync(join(p, nome, '..'), { recursive: true });
    writeFileSync(join(p, nome), conteudo);
  }
  return p;
}
// Writes and pushes date forward: in same millisecond stat would not see change.
let passo = 0;
function mudar(p, nome, conteudo) {
  writeFileSync(join(p, nome), conteudo);
  const quando = new Date(Date.now() + 5000 + ++passo * 1000);
  utimesSync(join(p, nome), quando, quando);
}

test('marks local JS, CSS, image and font addresses with each version; leaves API, page, other site, query and service worker', (t) => {
  const p = pasta(t, { 'conversation.js': 'a', 'shell.css': 'b', 'brand.svg': 'c', 'markdown.mjs': 'd', 'voice-screen.js': 'e', 'fonts/manrope.ttf': 'f', 'a.js': 'g' });
  const v = criarVersaoEstatica({ pastas: [p] });
  const n = (e) => v.versao(e);
  for (const e of ['/conversation.js', '/shell.css', '/brand.svg', '/markdown.mjs', '/fonts/manrope.ttf']) assert.match(n(e), /^[0-9a-f]{12}$/, e);
  assert.notEqual(n('/conversation.js'), n('/shell.css'), 'cada arquivo tem a sua versão');
  const html = '<script type="module" src="/conversation.js"></script><link rel="stylesheet" href="/shell.css"><img src="/brand.svg">';
  assert.equal(v.marcar(html), `<script type="module" src="/conversation.js?v=${n('/conversation.js')}"></script><link rel="stylesheet" href="/shell.css?v=${n('/shell.css')}"><img src="/brand.svg?v=${n('/brand.svg')}">`);
  assert.equal(v.marcar("import { a } from './markdown.mjs';\nimport('./voice-screen.js')", '/conversation.js'), `import { a } from './markdown.mjs?v=${n('/markdown.mjs')}';\nimport('./voice-screen.js?v=${n('/voice-screen.js')}')`);
  assert.equal(v.marcar('@font-face{src:url(/fonts/manrope.ttf)}'), `@font-face{src:url(/fonts/manrope.ttf?v=${n('/fonts/manrope.ttf')})}`);
  const fica = `fetch('/api/estado'); location.href = '/conversa'; register('/sw.js'); '//cdn.x/y.js'; '/a.js?x=1'; 'https://x.com/a.js'; "/especulacao.json"`;
  assert.equal(v.marcar(fica), fica);
  assert.equal(v.marcar("'/nao-existe.js'"), "'/nao-existe.js'", 'endereço sem arquivo fica sem versão');
});

test('relative address resolves by citer folder, loose one of other folder served at given address', (t) => {
  const p = pasta(t, { 'sub/a.mjs': "import './b.mjs';", 'sub/b.mjs': 'b', 'b.mjs': 'outro b' });
  const fora = pasta(t, { 'diff.mjs': 'diff' });
  const v = criarVersaoEstatica({ pastas: [p], arquivos: { '/diff.mjs': join(fora, 'diff.mjs') } });
  assert.ok(v.versao('/diff.mjs'));
  assert.notEqual(v.versao('/sub/b.mjs'), v.versao('/b.mjs'));
  assert.equal(v.marcar("'./b.mjs'", '/sub/a.mjs'), `'./b.mjs?v=${v.versao('/sub/b.mjs')}'`);
  assert.equal(v.marcar("'./b.mjs'", '/x.js'), `'./b.mjs?v=${v.versao('/b.mjs')}'`);
  assert.equal(v.marcar("'/diff.mjs'"), `'/diff.mjs?v=${v.versao('/diff.mjs')}'`);
});

test('changing file changes only its version and importers\' (direct and indirect); sibling stays', (t) => {
  const p = pasta(t, {
    'pagina.js': "import '/meio.mjs'; import '/irmao.mjs';",
    'meio.mjs': "import './folha.mjs';",
    'folha.mjs': 'folha',
    'irmao.mjs': 'irmão',
    'estilo.css': '.x{background:url(/background.svg)}',
    'background.svg': '<svg/>',
  });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora, validadeMs: 1000 });
  const antes = Object.fromEntries(['/pagina.js', '/meio.mjs', '/folha.mjs', '/irmao.mjs', '/estilo.css', '/background.svg'].map((e) => [e, v.versao(e)]));
  mudar(p, 'folha.mjs', 'folha nova');
  assert.equal(v.versao('/folha.mjs'), antes['/folha.mjs'], 'dentro da validade, a conta não refaz');
  agora = 1000;
  assert.notEqual(v.versao('/folha.mjs'), antes['/folha.mjs']);
  assert.notEqual(v.versao('/meio.mjs'), antes['/meio.mjs'], 'quem importa direto');
  assert.notEqual(v.versao('/pagina.js'), antes['/pagina.js'], 'quem importa por outro');
  assert.equal(v.versao('/irmao.mjs'), antes['/irmao.mjs'], 'irmão');
  assert.equal(v.versao('/estilo.css'), antes['/estilo.css']);
  mudar(p, 'background.svg', '<svg viewBox="0 0 1 1"/>');
  agora = 2000;
  assert.notEqual(v.versao('/estilo.css'), antes['/estilo.css'], 'o CSS cita a imagem pelo url()');
  assert.equal(v.versao('/irmao.mjs'), antes['/irmao.mjs']);
});

test('same content, same version: touching date without change keeps address', (t) => {
  const p = pasta(t, { 'a.js': 'igual' });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora, validadeMs: 1 });
  const antes = v.versao('/a.js');
  mudar(p, 'a.js', 'igual');
  agora = 10;
  assert.equal(v.versao('/a.js'), antes);
});

test('cyclic import does not hang: cycle shares version, changing one changes cycle and importers', (t) => {
  const p = pasta(t, { 'a.mjs': "import './b.mjs';", 'b.mjs': "import './a.mjs'; import './c.mjs';", 'c.mjs': 'c', 'cima.js': "import '/a.mjs';", 'so.mjs': "import './so.mjs';" });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora, validadeMs: 1 });
  assert.equal(v.versao('/a.mjs'), v.versao('/b.mjs'));
  assert.ok(v.versao('/so.mjs'), 'quem cita a si mesmo também tem versão');
  const antes = { a: v.versao('/a.mjs'), c: v.versao('/c.mjs'), cima: v.versao('/cima.js') };
  mudar(p, 'c.mjs', 'c novo');
  agora = 10;
  assert.notEqual(v.versao('/a.mjs'), antes.a);
  assert.equal(v.versao('/a.mjs'), v.versao('/b.mjs'));
  assert.notEqual(v.versao('/cima.js'), antes.cima);
  const meio = { ciclo: v.versao('/a.mjs'), c: v.versao('/c.mjs'), cima: v.versao('/cima.js') };
  mudar(p, 'a.mjs', "import './b.mjs'; // mudou");
  agora = 20;
  assert.notEqual(v.versao('/b.mjs'), meio.ciclo, 'o outro do ciclo também muda');
  assert.notEqual(v.versao('/cima.js'), meio.cima);
  assert.equal(v.versao('/c.mjs'), meio.c, 'quem o ciclo importa fica');
});

test('cited file appearing later changes citer version', (t) => {
  const p = pasta(t, { 'a.js': "import '/b.mjs';" });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora, validadeMs: 1 });
  const antes = v.versao('/a.js');
  assert.equal(v.marcar("'/b.mjs'"), "'/b.mjs'");
  writeFileSync(join(p, 'b.mjs'), 'b');
  agora = 10;
  assert.notEqual(v.versao('/a.js'), antes);
  assert.equal(v.marcar("'/b.mjs'"), `'/b.mjs?v=${v.versao('/b.mjs')}'`);
});

test('only asked file current version may stay stored; old and other file no', (t) => {
  const p = pasta(t, { 'a.js': 'x', 'b.js': 'y' });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora, validadeMs: 1000 });
  const antes = v.versao('/a.js');
  assert.equal(v.daVersaoAtual('/a.js', `?v=${antes}`), true);
  assert.equal(v.daVersaoAtual('/a.js', ''), false);
  assert.equal(v.daVersaoAtual('/a.js', 'v=outra'), false);
  assert.equal(v.daVersaoAtual('/b.js', `v=${antes}`), false, 'a versão de outro arquivo não vale');
  assert.equal(v.daVersaoAtual('/nao-existe.js', `v=${antes}`), false);
  mudar(p, 'a.js', 'mudou de tamanho');
  agora = 1000;
  assert.equal(v.daVersaoAtual('/a.js', `v=${antes}`), false, 'versão velha não ganha GUARDAR');
  assert.equal(v.daVersaoAtual('/a.js', `v=${v.versao('/a.js')}`), true);
});

test('test file does not count or get version', (t) => {
  const p = pasta(t, { 'a.js': "import './a.test.mjs';" });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora, validadeMs: 1 });
  const antes = v.versao('/a.js');
  writeFileSync(join(p, 'a.test.mjs'), 'qualquer');
  agora = 10;
  assert.equal(v.versao('/a.js'), antes);
  assert.equal(v.versao('/a.test.mjs'), null);
});

test('general version changes with any served file, same without content change', (t) => {
  const p = pasta(t, { 'a.js': 'um', 'b.css': 'dois', 'c.test.mjs': 'teste' });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora, validadeMs: 1 });
  const antes = v.geral();
  assert.match(antes, /^[0-9a-f]{12}$/);
  mudar(p, 'a.js', 'um'); agora = 10;
  assert.equal(v.geral(), antes, 'só a data mudou');
  mudar(p, 'c.test.mjs', 'outro teste'); agora = 20;
  assert.equal(v.geral(), antes, 'arquivo de teste não conta');
  mudar(p, 'b.css', 'três'); agora = 30;
  assert.notEqual(v.geral(), antes);
});

test('closure: imports of imports, no repeat or loop; import() and loose text out; texts of asked language only, first', (t) => {
  const p = pasta(t, {
    'pagina.js': "import {\n  a,\n  b as c,\n} from './meio.mjs';\nexport { z } from '/folha.mjs';\nconst x = '/solto.mjs';\nif (x) import('/tarde.js');",
    'meio.mjs': "import './folha.mjs';\nimport { tx } from './language.mjs'; // volta\nexport const b = () => \"import '/solto.mjs'\";",
    'folha.mjs': "import '/meio.mjs';",
    'language.mjs': "const t = await Promise.all([import('/languages/en.mjs'), import('/languages/es.mjs')]);",
    'languages/en.mjs': "import x from './en-requests.mjs';", 'languages/en-requests.mjs': 'export default 1', 'languages/es.mjs': 'export default 1',
    'solto.mjs': '1', 'tarde.js': '1',
    'shell.css': '@import url(/tokens.css);\n.a{background:url(/f.svg)}', 'tokens.css': 'a{}', 'f.svg': '<svg/>',
  });
  let agora = 0;
  const v = criarVersaoEstatica({ pastas: [p], agora: () => agora });
  assert.deepEqual(v.fecho(['/pagina.js']), ['/meio.mjs', '/folha.mjs', '/language.mjs']);
  assert.deepEqual(v.fecho(['/pagina.js'], 'en'), ['/languages/en.mjs', '/languages/en-requests.mjs', '/meio.mjs', '/folha.mjs', '/language.mjs']);
  assert.deepEqual(v.fecho(['/shell.css']), ['/tokens.css'], 'do CSS, só o @import');
  assert.deepEqual(v.fecho(['/nao-existe.js']), []);
  assert.equal(v.fecho(['/pagina.js']), v.fecho(['/pagina.js']), 'uma conta por versão');
  mudar(p, 'folha.mjs', "import './solto.mjs';"); agora += 5000;
  assert.ok(v.fecho(['/pagina.js']).includes('/solto.mjs'), 'arquivo mudou: a lista muda junto');
});
