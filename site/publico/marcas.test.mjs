import test from 'node:test';
import assert from 'node:assert/strict';
import { logoDe } from './marcas.mjs';

for (const id of ['github', 'whatsapp']) {
  test(`logoDe: the logo of ${id} is decorative and contains an SVG`, () => {
    const html = logoDe(id);
    assert.match(html, /^<span\b[^>]*>\s*<svg\b[^>]*>[\s\S]+<\/svg>\s*<\/span>$/);
    assert.match(html, new RegExp(`^<span\\b[^>]* data-marca="${id}"`));
    assert.match(html, /^<span\b[^>]* aria-hidden="true"/);
  });
}

test('logoDe: an unknown connection renders no markup', () => {
  assert.equal(logoDe('desconhecida'), '');
});
