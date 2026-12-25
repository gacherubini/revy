// Google id_token check: anything not from it, for this client, this entry and now is refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { CERTS, criarConferente } from './id-token.mjs';
import { CLIENTE, criarGoogle, novaChave } from './teste/google-de-mentira.mjs';

const NONCE = 'n'.repeat(43), para = { cliente: CLIENTE, nonce: NONCE };
function subir() {
  const relogio = { agora: Date.parse('2026-12-24T12:00:00Z') }, agora = () => relogio.agora, google = criarGoogle({ agora });
  return { relogio, google, conferir: criarConferente({ agora, buscar: google.buscar }) };
}
const recusa = (promessa, motivo) => assert.rejects(promessa, (e) => { assert.match(e.motivo ?? `sem motivo: ${e.stack}`, motivo); return true; });

test('right token says who, keys come from single address, without following redirect', async () => {
  const { google, conferir } = subir();
  assert.deepEqual(await conferir(google.token({ nonce: NONCE }), para), { sub: '1098765432101', email: 'Ana@gmail.com' });
  assert.deepEqual(await conferir(google.token({ nonce: NONCE, iss: 'accounts.google.com' }), para), { sub: '1098765432101', email: 'Ana@gmail.com' });
  assert.deepEqual(google.buscas, [{ url: CERTS, redirect: 'error' }], 'uma busca só: as chaves ficam guardadas');
});

test('signature: none, public key as password, other key or swapped body, invalid', async () => {
  const { google, conferir } = subir(), bom = google.token({ nonce: NONCE }), [c, d, a] = bom.split('.'), parte = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  for (const alg of ['none', 'None', 'HS256', 'RS512', 'ES256', undefined]) for (const fim of ['', a]) await recusa(conferir(`${parte({ alg, kid: 'chave-1' })}.${d}.${fim}`, para), /formato|outra assinatura/);
  const corpo = `${parte({ alg: 'HS256', kid: 'chave-1' })}.${d}`;
  await recusa(conferir(`${corpo}.${createHmac('sha256', JSON.stringify(google.chave.jwk)).update(corpo).digest('base64url')}`, para), /outra assinatura/);
  await recusa(conferir(google.token({ nonce: NONCE }, { com: novaChave('chave-1') }), para), /assinatura errada/);
  await recusa(conferir(`${c}.${parte({ ...JSON.parse(Buffer.from(d, 'base64url')), sub: '999' })}.${a}`, para), /assinatura errada/);
  await recusa(conferir(google.token({ nonce: NONCE }, { cabecalho: { crit: ['x'] } }), para), /outra assinatura/);
  for (const kid of [undefined, 1, 'k'.repeat(200)]) await recusa(conferir(google.token({ nonce: NONCE }, { cabecalho: { kid } }), para), /sem chave/);
  for (const torto of [undefined, null, '', 'a.b', `${bom}.x`, `${c}=.${d}.${a}`, `${c}.${d}.${a} `, 'x.y.z', `${c}.${d}.${'a'.repeat(9000)}`]) await recusa(conferir(torto, para), /formato|ilegível/);
});

test('for whom, by whom, from which sign-in and when', async () => {
  const { google, conferir, relogio } = subir(), s = relogio.agora / 1000;
  const casos = [
    [{ aud: 'outro.apps.googleusercontent.com' }, /outro cliente/], [{ aud: [CLIENTE] }, /outro cliente/], [{ aud: undefined }, /outro cliente/],
    [{ iss: 'https://exemplo.com' }, /outro emissor/], [{ iss: 'https://accounts.google.com/' }, /outro emissor/], [{ iss: ['accounts.google.com'] }, /outro emissor/],
    [{ nonce: 'm'.repeat(43) }, /outra entrada/], [{ nonce: undefined }, /outra entrada/], [{ nonce: [NONCE] }, /outra entrada/],
    [{ exp: s - 61 }, /fora da hora/], [{ exp: undefined }, /fora da hora/], [{ exp: String(s + 60) }, /fora da hora/], [{ iat: s - 601 }, /fora da hora/], [{ iat: s + 61 }, /fora da hora/], [{ iat: undefined }, /fora da hora/],
    [{ email_verified: false }, /não confirmado/], [{ email_verified: 'true' }, /não confirmado/], [{ email: undefined }, /não confirmado/], [{ sub: undefined }, /sem conta/], [{ sub: 123 }, /sem conta/],
  ];
  for (const [mudar, motivo] of casos) await recusa(conferir(google.token({ nonce: NONCE, ...mudar }), para), motivo);
  await conferir(google.token({ nonce: NONCE, iat: s + 59, exp: s - 59 }), para);
  await assert.rejects(conferir(google.token({ nonce: NONCE, iat: s - 3600 }), para), (e) => e.relogio === true);
});

test('unknown key: rereads once, invented token does not cause endless asking', async () => {
  const { google, conferir, relogio } = subir(), nova = novaChave('chave-2');
  await conferir(google.token({ nonce: NONCE }), para); assert.equal(google.buscas.length, 1);
  const comNova = () => google.token({ nonce: NONCE }, { cabecalho: { kid: 'chave-2' }, com: nova });
  relogio.agora += 61_000; await recusa(conferir(comNova(), para), /desconhecida/); assert.equal(google.buscas.length, 2);
  for (let i = 0; i < 20; i++) await recusa(conferir(comNova(), para), /desconhecida/); assert.equal(google.buscas.length, 2, 'dentro do minuto não pergunta de novo');
  google.chaves.push(nova.jwk); relogio.agora += 61_000; await conferir(comNova(), para); assert.equal(google.buscas.length, 3);
  // Many together, one fetch only.
  relogio.agora += 2 * 3600_000; await Promise.all([1, 2, 3].map(() => conferir(google.token({ nonce: NONCE }), para))); assert.equal(google.buscas.length, 4);
});

test('keys count for time Google says, never under 5 minutes or over a day', async () => {
  for (const [cache, vale] of [['public, max-age=3600', 3600], ['max-age=1', 300], ['', 300], ['s-maxage=9, max-age=999999999', 86_400]]) {
    const { google, conferir, relogio } = subir(); google.cache = cache; await conferir(google.token({ nonce: NONCE }), para);
    relogio.agora += (vale - 1) * 1000; await conferir(google.token({ nonce: NONCE }), para); assert.equal(google.buscas.length, 1, cache);
    relogio.agora += 1000; await conferir(google.token({ nonce: NONCE }), para); assert.equal(google.buscas.length, 2, cache);
  }
});

test('Google down or non-signing key: nobody enters', async () => {
  const { google, conferir, relogio } = subir(); google.falha = new TypeError('fetch failed');
  await assert.rejects(conferir(google.token({ nonce: NONCE }), para), (e) => e.semGoogle === true);
  google.falha = null;
  for (const mudar of [{ use: 'enc' }, { alg: 'RS512' }, { kty: 'EC' }, { n: 'AQAB' }]) { google.chaves = [{ ...google.chave.jwk, ...mudar }]; relogio.agora += 2 * 86_400_000; await recusa(conferir(google.token({ nonce: NONCE }), para), /desconhecida/); }
});
