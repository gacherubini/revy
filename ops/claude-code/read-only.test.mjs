import test from 'node:test';
import assert from 'node:assert/strict';
import { listaSoLeitura, slugValido, pastaSoLeitura, remotoSoLeitura, urlEhDe } from './read-only.mjs';

test('listaSoLeitura deduplicates case-insensitively and drops invalid entries', () => {
  assert.deepEqual(
    listaSoLeitura(['Acme/Tools', 'acme/tools', 'acme/widgets', 'bad', '../x', '', null]),
    ['Acme/Tools', 'acme/widgets'],
  );
  assert.deepEqual(listaSoLeitura(undefined), []);
  assert.deepEqual(listaSoLeitura('acme/tools'), []);
});

test('slugValido accepts owner/repo and rejects malformed slugs', () => {
  assert.equal(slugValido('acme/tools'), true);
  assert.equal(slugValido('acme-inc/tools_2.0'), true);
  assert.equal(slugValido('..'), false);
  assert.equal(slugValido('../tools'), false);
  assert.equal(slugValido('-acme/tools'), false);
  assert.equal(slugValido('acme/tools/extra'), false);
  assert.equal(slugValido('acme'), false);
  assert.equal(slugValido('acme/a..b'), false);
  assert.equal(slugValido('acme/-tools'), false);
});

test('pastaSoLeitura matches POSIX and Windows paths for listed repos only', () => {
  const lista = ['acme/tools'];
  assert.equal(pastaSoLeitura('/home/person/acme/tools', lista), 'acme/tools');
  assert.equal(pastaSoLeitura('/home/person/acme/tools/sub/dir', lista), 'acme/tools');
  assert.equal(pastaSoLeitura('C:\\work\\acme\\tools', lista), 'acme/tools');
  assert.equal(pastaSoLeitura('/home/person/other/widgets', lista), null);
  assert.equal(pastaSoLeitura('', lista), null);
});

test('remotoSoLeitura recognises https and ssh GitHub remotes', () => {
  const lista = ['acme/tools'];
  assert.equal(remotoSoLeitura('https://github.com/acme/tools.git', lista), 'acme/tools');
  assert.equal(remotoSoLeitura('git@github.com:acme/tools.git', lista), 'acme/tools');
  assert.equal(remotoSoLeitura('ssh://git@github.com/acme/tools.git', lista), 'acme/tools');
  assert.equal(remotoSoLeitura('https://example.com/acme/tools.git', lista), 'acme/tools');
  assert.equal(remotoSoLeitura('https://github.com/other/tools.git', lista), null);
});

test('urlEhDe only matches the real github.com host', () => {
  assert.equal(urlEhDe('https://github.com/acme/tools', 'acme/tools'), true);
  assert.equal(urlEhDe('https://github.com/acme/tools.git', 'acme/tools'), true);  assert.equal(urlEhDe('https://github.com/acme/tools/pull/1', 'acme/tools'), false);
  assert.equal(urlEhDe('https://github.com.evil.example/acme/tools', 'acme/tools'), false);
  assert.equal(urlEhDe('https://evilgithub.com/acme/tools', 'acme/tools'), false);
  assert.equal(urlEhDe('https://github.com/other/tools', 'acme/tools'), false);
});
