// Dashboard sidebar (trilho.html fitted by pagina()): delivered HTML has today's sections, same
// who-sees-what rules, bottom with limits and person, today's person menu and bell outside bar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarServidor } from './server.mjs';
import { arquivoPessoas } from '../../ops/comum/caminhos.mjs';
import { definirSenha } from '../../ops/pessoas/senha.mjs';

const barra = (html) => html.match(/<aside class="sb"[\s\S]*?<\/aside>/)?.[0] ?? '';
const secoes = (html) => [...(barra(html).match(/<nav class="sb-secoes[\s\S]*?<\/nav>/)?.[0] ?? '').matchAll(/<a [^>]*data-s="([a-z]+)"/g)].map((m) => m[1]);
const menu = (html) => [...(html.match(/<div class="eu-menu[\s\S]*?<\/form>/)?.[0] ?? '').matchAll(/<a [^>]*data-s="([a-z]+)"/g)].map((m) => m[1]);

async function subir(t, { modulos = {}, ocultar } = {}) {
  const raiz = await mkdtemp(join(tmpdir(), 'barra-painel-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  await mkdir(join(raiz, 'config'), { recursive: true }); await mkdir(join(raiz, 'estado'), { recursive: true }); await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ modulos, ...(ocultar ? { ocultar } : {}) }));
  // Collaborator has no password: as in acesso-papel.test.mjs, Ana enters as owner and loses role with session open.
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true }, ana: { dono: true } }));
  definirSenha(raiz, 'gustavo', 'senha-do-dono-123'); definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const s = criarServidor({ raiz, senha: 'x', sincronizar: () => ({ status: 'ok' }), pausaSync: 0, env: {} });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => new Promise((r) => s.close(r)));
  const url = `http://127.0.0.1:${s.address().port}`;
  const entrar = async (usuario, senha) => {
    const r = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario, senha }) });
    const cookie = r.headers.get('set-cookie').split(';')[0];
    return (rota) => fetch(url + rota, { headers: { cookie } }).then((x) => x.text());
  };
  const dono = await entrar('gustavo', 'senha-do-dono-123'), ana = await entrar('ana', 'senha-da-ana-123');
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ gustavo: { dono: true }, ana: {} }));
  return { dono, ana };
}

test('owner: bar has Team, Connections and Map (Routines only with module), New conversation, Agents and foot; no search or Notices', async (t) => {
  const { dono } = await subir(t);
  const html = await dono('/');
  const b = barra(html);
  assert.ok(b, 'a barra veio no HTML');
  assert.ok(!html.includes('<!--trilho-->'));
  assert.ok(!html.includes('class="trilho'), 'o trilho flutuante saiu');
  assert.ok(!/class="eu"/.test(html), 'o botão de avatar solto saiu');
  assert.deepEqual(secoes(html), ['equipe', 'conexoes', 'mapa']);
  assert.match(b, /data-s="equipe" aria-current="page"/);
  assert.match(b, /id="sb-nova"[^>]*>[\s\S]*Nova conversa[\s\S]*Ctrl K/);
  assert.match(b, /id="sb-recolher"/);
  assert.match(b, /class="sb-agentes"/);
  // Bottom: limits and person, who opens today's menu.
  assert.match(b, /class="sb-pe"[\s\S]*id="limites"[\s\S]*id="eu-botao"[^>]*aria-controls="eu-menu"/);
  assert.doesNotMatch(b, /<input|type="search"|Buscar/);
  assert.doesNotMatch(b, /data-s="(conversa|avisos|skills|memoria)"|Avisos/);
  // Bell stays outside bar, with today's markup, and person menu too.
  assert.match(html, /<\/aside>[\s\S]*id="notif-botao"/);
  assert.doesNotMatch(b, /notif-botao|id="eu-menu"/);
  assert.deepEqual(menu(html), ['perfil', 'pessoas', 'projetos', 'memoria', 'ajustes', 'configuracoes', 'tela', 'monitor']);
});

test('owner with Routines on: Routines enters bar and lights on its page', async (t) => {
  const { dono } = await subir(t, { modulos: { rotinas: true } });
  assert.deepEqual(secoes(await dono('/')), ['equipe', 'conexoes', 'mapa', 'rotinas']);
  assert.match(barra(await dono('/rotinas')), /data-s="rotinas" aria-current="page"/);
});

test('who stopped being owner falls to entrance, without any bar', async (t) => {
  const { ana } = await subir(t, { modulos: { rotinas: true } });
  const html = await ana('/mapa');
  assert.ok(!html.includes('data-s="mapa"')); assert.match(html, /name="senha"/);
});

test('screen in ocultar leaves menu; in conversation no section lit', async (t) => {
  const { dono } = await subir(t, { ocultar: ['whatsapp', 'tela'] });
  assert.ok(!menu(await dono('/')).includes('whatsapp'));
  assert.ok(!menu(await dono('/')).includes('tela'));
  const conversa = await dono('/conversa');
  assert.ok(barra(conversa));
  assert.doesNotMatch(barra(conversa), /aria-current="page"/);
});

test('conversation: without history column; conversation list moves under open agent in bar', async (t) => {
  const { dono } = await subir(t);
  const html = await dono('/conversa');
  assert.match(barra(html), /class="sb-agentes"[\s\S]*id="sb-lista"/);
  assert.doesNotMatch(html, /class="cv-lado|id="alternar-hist"|id="fechar-hist"|id="cv-fundo"/);
  assert.match(html, /id="cv-hist" class="sb-convs-caixa" hidden>[\s\S]*id="historico"[\s\S]*id="hist-mais"/);
});
