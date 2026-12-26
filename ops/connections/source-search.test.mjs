import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filtrarRegistro, buscarNoRegistro, dominioDoNome, buscarNaComposio, conectarNaComposio, baixarMarcaFonte, marcaDaFonte } from './source-search.mjs';

const srv = (name, remotes, extra = {}) => ({ server: { name, description: 'x', remotes, ...extra } });
const REGISTRO = [
  srv('io.github.alguem/linear-mcp', [{ type: 'streamable-http', url: 'https://linear.app/mcp' }]),
  srv('ai.smithery/linear', [{ type: 'streamable-http', url: 'https://server.smithery.ai/linear/mcp' }]),
  srv('io.pipeworx/linear', [{ type: 'streamable-http', url: 'https://gateway.pipeworx.io/linear/mcp' }]),
  srv('com.usefulapi/linear', [{ type: 'streamable-http', url: 'https://usefulapi.com/linear' }]),
  srv('app.linear/outro', [{ type: 'streamable-http', url: 'https://evil.example/mcp' }]),
  srv('app.linear/linear', [{ type: 'sse', url: 'https://mcp.linear.app/sse' }, { type: 'streamable-http', url: 'https://mcp.linear.app/mcp' }], { icons: [{ src: 'https://linear.app/icon.svg', mimeType: 'image/svg+xml' }] }),
  srv('app.linear/linear', [{ type: 'sse', url: 'https://mcp.linear.app/old' }]),
];

test('registry: only domain owner server, preferring streamable-http and without duplicating versions', () => {
  const r = filtrarRegistro(REGISTRO, 'Linear');
  assert.deepEqual(r, { id: 'linear', nome: 'Linear', url: 'https://mcp.linear.app/mcp', dominio: 'linear.app', icone: 'https://linear.app/icon.svg' });
  assert.equal(filtrarRegistro(REGISTRO.slice(0, 5), 'linear'), null);
  assert.equal(filtrarRegistro(REGISTRO, 'notion'), null);
  assert.equal(dominioDoNome('io.github.x/y'), null);
  assert.equal(dominioDoNome('app.linear/linear'), 'linear.app');
});

test('registry: app named like dashboard file gets prefix', () => {
  for (const nome of ['senhas', 'conta', 'vapid', 'aparelhos', 'navegador']) {
    const r = filtrarRegistro([srv(`com.${nome}/mcp`, [{ type: 'streamable-http', url: `https://${nome}.com/mcp` }])], nome);
    assert.equal(r.id, `app_${nome}`);
  }
  assert.equal(filtrarRegistro([srv('com.senhasegura/mcp', [{ type: 'streamable-http', url: 'https://senhasegura.com/mcp' }])], 'senhasegura').id, 'senhasegura');
});

test('registry: empty body retries once; timeout does not', async () => {
  let n = 0;
  const vazio = async () => { n++; return { text: async () => '' }; };
  await assert.rejects(buscarNoRegistro({ nome: 'linear', buscar: vazio, pausa: async () => {} }), e => e.status === 502 && /catálogo/.test(e.message));
  assert.equal(n, 2);
  n = 0;
  const volta = async () => ({ text: async () => ++n < 2 ? '' : JSON.stringify({ servers: REGISTRO }) });
  assert.equal((await buscarNoRegistro({ nome: 'linear', buscar: volta, pausa: async () => {} })).url, 'https://mcp.linear.app/mcp');
  n = 0;
  const estoura = async () => { n++; throw Object.assign(new Error('t'), { name: 'TimeoutError' }); };
  await assert.rejects(buscarNoRegistro({ nome: 'linear', buscar: estoura, pausa: async () => {} }), /catálogo/);
  assert.equal(n, 1);
});

test('registry: version=latest, disk cache 7 days (null answer included)', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'reg-')), urls = [];
  let t = 1000;
  const ok = async url => { urls.push(url); return { text: async () => JSON.stringify({ servers: REGISTRO }) }; };
  const args = { raiz, agora: () => t, buscar: ok, pausa: async () => {} };
  assert.equal((await buscarNoRegistro({ nome: 'Linear', ...args })).id, 'linear');
  assert.match(urls[0], /version=latest/);
  assert.equal((await buscarNoRegistro({ nome: ' linear ', ...args })).id, 'linear');
  assert.equal(urls.length, 1);
  t += 7 * 86_400_000 + 1;
  await buscarNoRegistro({ nome: 'linear', ...args });
  assert.equal(urls.length, 2);
  assert.equal(await buscarNoRegistro({ nome: 'notion', ...args }), null);
  assert.equal(await buscarNoRegistro({ nome: 'notion', ...args }), null);
  assert.equal(urls.length, 3);
});

test('Composio: finds by nickname and extracts login address of any format', async () => {
  const chamar = async (nome, a) => ({ content: [{ type: 'text', text: JSON.stringify({ data: { results: a.toolkits[0].name === 'trello' ? { trello: { status: 'not_connected' } } : { [a.toolkits[0].name]: { status: 'unknown toolkit' } } } }) }] });
  assert.equal((await buscarNaComposio({ nome: 'Trello', chamar })).id, 'trello');
  assert.equal(await buscarNaComposio({ nome: 'Xpto Inexistente', chamar }), null);
  const add = async (nome, a) => (assert.equal(a.toolkits[0].action, 'add'), { structuredContent: { data: { results: { trello: { redirectUrl: 'https://connect.composio.dev/x' } } } } });
  assert.equal(await conectarNaComposio({ toolkit: 'trello', chamar: add }), 'https://connect.composio.dev/x');
  await assert.rejects(conectarNaComposio({ toolkit: 'trello', chamar: async () => ({ isError: true }) }), /endereço de login/);
  // Without ready login on Composio, retrying does not solve: the sentence says what is missing. With person's app already registered there, enters.
  await assert.rejects(conectarNaComposio({ toolkit: 'shopify', semLogin: true, chamar: async () => ({ isError: true }) }), e => e.status === 409 && e.message === 'A Composio não tem o seu app de desenvolvedor do Shopify. Cadastre no painel dela e tente de novo.');
  assert.equal(await conectarNaComposio({ toolkit: 'trello', semLogin: true, chamar: add }), 'https://connect.composio.dev/x');
});

test('logo: uses registry icon, falls to own domain favicon and respects limit', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'marca-')), vistos = [];
  const buscar = async url => {
    vistos.push(url);
    const ok = url === 'https://linear.app/favicon.ico';
    return { ok, headers: new Headers({ 'content-type': ok ? 'image/x-icon' : 'text/html' }), text: async () => '', arrayBuffer: async () => Buffer.from('ico') };
  };
  assert.equal(await baixarMarcaFonte({ raiz, id: 'linear', icone: 'https://linear.app/icon.svg', dominio: 'linear.app', buscar }), '/marcas/fontes/linear.ico');
  assert.ok(vistos.every(u => !u.includes('google.com')));
  assert.equal(marcaDaFonte(raiz, 'linear'), '/marcas/fontes/linear.ico');
  assert.equal(readFileSync(join(raiz, 'estado/marcas/fontes/linear.ico'), 'utf8'), 'ico');
  const grande = async () => ({ ok: true, headers: new Headers({ 'content-type': 'image/png' }), text: async () => '', arrayBuffer: async () => Buffer.alloc(300_000) });
  assert.equal(await baixarMarcaFonte({ raiz, id: 'outro', dominio: 'outro.com', buscar: grande }), undefined);
});

test('conectarNaComposio sends alias only with nickname', async () => {
  const vistos = [];
  const chamar = async (nome, a) => (vistos.push(a.toolkits[0]), { structuredContent: { data: { results: { gmail: { redirectUrl: 'https://connect.composio.dev/x' } } } } });
  await conectarNaComposio({ toolkit: 'gmail', chamar });
  await conectarNaComposio({ toolkit: 'gmail', chamar, apelido: 'Gmail 2' });
  assert.equal('alias' in vistos[0], false);
  assert.equal(vistos[1].alias, 'Gmail 2');
});

test('logo: icon pointing or redirecting into network not fetched', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'marca-')), vistos = [];
  const buscar = async (url, { redirect } = {}) => {
    vistos.push(url);
    if (url === 'https://app.com/') return { ok: true, status: 200, headers: new Headers(), text: async () => '<link rel="icon" href="https://192.168.0.1/admin.png">' };
    if (url === 'https://app.com/favicon.ico' && redirect === 'manual') return { ok: false, status: 302, headers: new Headers({ location: 'http://127.0.0.1:8787/x.png' }) };
    return { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/png' }), arrayBuffer: async () => Buffer.from('segredo') };
  };
  assert.equal(await baixarMarcaFonte({ raiz, id: 'app', icone: 'https://10.0.0.1/i.png', dominio: 'app.com', buscar }), undefined);
  assert.deepEqual(vistos, ['https://app.com/', 'https://app.com/favicon.ico']);
});
