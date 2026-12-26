import test from 'node:test';
import assert from 'node:assert/strict';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { comprimivel, criarCompressao, formaAceita } from './compression.mjs';

test('form comes from Accept-Encoding: brotli before gzip, q=0 is refusal', () => {
  assert.equal(formaAceita('gzip, deflate, br, zstd'), 'br');
  assert.equal(formaAceita('gzip;q=0.8'), 'gzip');
  assert.equal(formaAceita('br;q=0, gzip'), 'gzip');
  assert.equal(formaAceita('br;q=0.0, identity'), null);
  assert.equal(formaAceita(undefined), null);
});

test('text, SVG and font compress; ready image no', () => {
  for (const t of ['text/javascript; charset=utf-8', 'text/css', 'image/svg+xml', 'font/ttf']) assert.equal(comprimivel(t), true, t);
  for (const t of ['image/png', 'image/webp', undefined]) assert.equal(comprimivel(t), false, String(t));
});

test('compresses once per version; new version comes with new content; small or formless goes whole', async () => {
  const comprimir = criarCompressao(), velho = 'const a = 1;\n'.repeat(200), novo = 'const b = 2;\n'.repeat(200);
  const pedir = (versao, corpo, forma = 'br') => comprimir({ endereco: '/a.js', versao, forma, corpo });
  const um = await pedir('v1', velho);
  assert.equal(brotliDecompressSync(um).toString(), velho);
  assert.equal(await pedir('v1', velho), um, 'o mesmo guardado');
  assert.equal(gunzipSync(await pedir('v1', velho, 'gzip')).toString(), velho);
  assert.equal(brotliDecompressSync(await pedir('v2', novo)).toString(), novo);
  assert.equal(await pedir('v2', 'x'), null);
  assert.equal(await pedir('v2', novo, null), null);
});
