// Live chat, screen: with real server and Chrome, turn writes events to steps file as engine writes (gateway
// by plugin, Claude Code by stream) and page shows steps one by one and text growing, with discreet cursor.
// Final answer replaces live text without flicker or duplicate, card clock does not go back to zero when engine
// starts, and Trace opens with wait before engine and same card duration. Both paths (DeepSeek by gateway,
// Claude by Claude Code), on invented-id agent. 1440 and 390. Photos: CHAT_AO_VIVO_FOTOS=<folder>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { GRAVADOR, analisarQuadros } from './gravador-de-quadros.mjs';
import { encontrarChrome } from '../../ops/arquivos/arquivos.mjs';
import { criarServidor } from './server.mjs';
import { arquivoAgentes, arquivoPessoas } from '../../ops/comum/caminhos.mjs';
import { definirSenha } from '../../ops/pessoas/senha.mjs';
import { registrarPasso } from '../../ops/agente/passos.mjs';

const CHROME = encontrarChrome();
const FOTOS = process.env.CHAT_AO_VIVO_FOTOS;
const sem = { skip: !CHROME, timeout: 120_000 };
const AGENTE = 'zq-relator-6';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const RESPOSTA = 'Li os três arquivos. O README explica a instalação e o deploy, e o CHANGELOG está em dia.\n\nFalta o comando de teste: sugiro `npm test` na seção de desenvolvimento.';
const SUBIDA_MS = 1800;
let navegador;
test.after(async () => { await navegador?.close(); });
const foto = async (p, nome) => { if (!FOTOS) return; mkdirSync(FOTOS, { recursive: true }); await p.screenshot({ path: join(FOTOS, nome) }); };

// Turn as engine writes, real time: startup (CLI or Claude opening), three steps and answer in pieces.
async function turnoVivo(estado, conversa) {
  const ev = (e) => registrarPasso(estado, conversa, e);
  await esperar(SUBIDA_MS);
  ev({ tipo: 'inicio' });
  ev({ tipo: 'modelo', fase: 'inicio', id: 'modelo-1', desde: Date.now() });
  for (const [i, nome] of ['README.md', 'CHANGELOG.md', 'package.json'].entries()) {
    const desde = Date.now();
    ev({ tipo: 'passo', fase: 'inicio', id: `p${i}`, tool: 'read', rotulo: 'Lendo arquivos', detalhe: nome });
    await esperar(700);
    ev({ tipo: 'passo', fase: 'fim', id: `p${i}`, tool: 'read', rotulo: 'Lendo arquivos', ms: Date.now() - desde, desde, ok: true });
    await esperar(300);
  }
  for (let n = 14; n < RESPOSTA.length; n += 14) { ev({ tipo: 'parcial', texto: RESPOSTA.slice(0, n) }); await esperar(150); }
  ev({ tipo: 'parcial', texto: RESPOSTA });
  ev({ tipo: 'modelo', fase: 'fim', id: 'modelo-1', ms: 4000, entrada: 900, saida: 80 });
  ev({ tipo: 'resumo', ms: 5200, chamadas: 1, ferramentas: 3, erros: 0, entrada: 900, saida: 80 });
  await esperar(400); // dashboard still closes turn (commit, CLI exit)
  ev({ tipo: 'fim', ok: true });
  return { mensagem: RESPOSTA, custo: null, modelo: null, uso: null };
}

async function subir(t, { largura = 1440, altura = 900, modelo }) {
  const raiz = await mkdtemp(join(tmpdir(), 'chat-ao-vivo-')); t.after(() => rm(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  for (const d of ['config', 'estado/openclaw', `privado/ana/agentes/${AGENTE}`]) await mkdir(join(raiz, d), { recursive: true });
  await writeFile(join(raiz, '.env'), '');
  await writeFile(join(raiz, 'config', 'cliente.json'), JSON.stringify({ nome: 'Casa Teste', modulos: {} }));
  await writeFile(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  await writeFile(arquivoAgentes(raiz), JSON.stringify({ agentes: { [AGENTE]: { nome: 'Relator', personagem: 'trabalho', faz: 'Lê e resume.', instrucoes: '', contas: [], criadoEm: '2026-12-20T00:00:00Z' } } }));
  definirSenha(raiz, 'ana', 'senha-da-ana-123');
  const estado = join(raiz, 'estado', 'openclaw'), envios = [];
  const agente = { estado: () => ({ dono: 'ana', disponivel: true }), andamento: () => [], falhas: () => [], cancelar: () => true,
    enviar: async (a) => { envios.push('gateway'); return { ...(await turnoVivo(estado, a.conversa)), modelo: a.escolha?.modelo }; } };
  const claudeCode = { estado: async () => ({ estado: 'logado', dica: '' }), contas: async () => [], escrita: () => false, navegador: () => 'nenhum', listarNavegadores: async () => [], andamento: () => [], cancelar: () => true, falhas: () => [],
    mensagemNoMeio: () => ({ entregue: false }), naFrente: () => ({ entregue: false }),
    enviar: async (a) => { envios.push('claude-code'); return { ...(await turnoVivo(estado, a.conversa)), modelo: 'claude-code' }; } };
  const conversas = { ocultar: async () => ({ ocultas: 0 }), donaDe: async () => 'ana', daPessoa: async (id) => ({ id, agente: AGENTE }), registrar: async () => ({}),
    salvar: async (q, c) => ({ id: c.id, quando: new Date().toISOString() }), listar: async () => [] };
  const s = criarServidor({ raiz, senha: 'x', env: { OPENCODE_API_KEY: 'k' }, agente, claudeCode, conversas, estadoOpenClaw: estado, regenerarConfig: async () => {}, sincronizar: () => ({ status: 'ok' }), pausaSync: 0 });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise((ok) => { s.closeAllConnections?.(); s.close(ok); }));
  const url = `http://127.0.0.1:${s.address().port}`;
  const e = await fetch(url + '/entrar', { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ usuario: 'ana', senha: 'senha-da-ana-123' }) });
  const [nome, valor] = e.headers.get('set-cookie').split(';')[0].split('=');
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const ctx = await navegador.newContext({ viewport: { width: largura, height: altura }, locale: 'pt-BR', reducedMotion: 'reduce', timezoneId: 'America/Sao_Paulo', colorScheme: 'light' });
  t.after(() => ctx.close());
  await ctx.addCookies([{ name: nome, value: valor, url }]);
  await ctx.addInitScript(GRAVADOR);
  // Each painted frame: how many bubbles hold answer (live or final) and where bubble is.
  await ctx.addInitScript(() => {
    window.__resposta = [];
    const marca = () => {
      const c = document.getElementById('conversa');
      if (c) {
        const baloes = [...c.querySelectorAll('.cv-msg.digitando .cv-parcial, .cv-msg.assistant:not(.digitando) > .cv-corpo')].filter((b) => b.getClientRects().length && /Li os tr/.test(b.textContent));
        const r = baloes[0]?.getBoundingClientRect();
        window.__resposta.push({ n: baloes.length, vivo: !!baloes[0]?.closest('.digitando'), x: r && Math.round(r.left), w: r && Math.round(r.width), alt: r && Math.round(r.height) });
      }
      requestAnimationFrame(() => setTimeout(marca, 0));
    };
    requestAnimationFrame(() => setTimeout(marca, 0));
  });
  const p = await ctx.newPage();
  const erros = [], posts = [];
  p.on('pageerror', (x) => erros.push(x.message));
  p.on('request', (r) => { if (r.method() === 'POST') posts.push(new URL(r.url()).pathname); });
  await p.goto(`${url}/conversa?agente=${AGENTE}`);
  await p.locator('#workspace:not(.carregando)').waitFor();
  if (modelo) await p.evaluate((m) => { const s = document.getElementById('escolher-modelo'); s.value = m; s.dispatchEvent(new Event('change', { bubbles: true })); }, modelo);
  return { p, erros, posts, envios };
}

// Reads screen each 100 ms from send until answer enters: card steps, live text, cursor and clock.
async function acompanharTurno(r, nome) {
  await r.p.locator('#pedido').fill('lê o README, o CHANGELOG e o package.json');
  await r.p.locator('#enviar').click();
  const amostras = [];
  let fotoDoMeio = false;
  for (let i = 0; i < 200; i++) {
    const a = await r.p.evaluate(() => {
      const vivo = document.querySelector('.cv-msg.digitando');
      return { pronto: !vivo && !!document.querySelector('.cv-msg.assistant:not(.digitando) .cv-cartao'), passos: vivo ? vivo.querySelectorAll('li.cv-passo').length : -1,
        parcial: vivo?.querySelector('.cv-parcial')?.textContent ?? '', cursor: !!vivo?.querySelector('.cv-parcial .cv-cursor'),
        tempo: vivo?.querySelector('.cv-cartao-tempo')?.textContent ?? '' };
    });
    amostras.push(a);
    if (!fotoDoMeio && a.parcial.length > 60) { fotoDoMeio = true; await foto(r.p, `${nome}-escrevendo.png`); }
    if (a.pronto) break;
    await esperar(100);
  }
  return amostras;
}
const segundos = (t) => { const m = /^(?:(\d+) min )?(\d+)(?:,(\d))? ?s$/.exec(t.trim()); return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) + Number(m[3] ?? 0) / 10 : null; };

for (const [motor, modelo, largura, altura] of [['gateway', undefined, 1440, 900], ['claude-code', 'claude-code', 1440, 900], ['gateway', undefined, 390, 844]]) {
  test(`ao vivo (${motor}, ${largura}): passos um a um, texto crescendo com cursor, resposta no lugar sem piscar nem duplicar, relógio e Trace iguais`, sem, async (t) => {
    const r = await subir(t, { largura, altura, modelo });
    const nome = `ao-vivo-${motor}-${largura}`;
    const amostras = await acompanharTurno(r, nome);
    assert.deepEqual(r.envios, [motor], `foi pelo ${motor}`);
    assert.ok(amostras.at(-1).pronto, 'a resposta entrou');
    // Steps one by one: count goes 1, 2 and 3 before answer.
    const contagens = [...new Set(amostras.map((a) => a.passos).filter((n) => n > 0))];
    for (const n of [1, 2, 3]) assert.ok(contagens.includes(n), `o cartão mostrou ${n} passo(s) em algum momento (viu ${contagens})`);
    // Text growing: several reads, each bigger, with cursor.
    const textos = [...new Set(amostras.map((a) => a.parcial).filter(Boolean))];
    assert.ok(textos.length >= 4, `o texto apareceu aos poucos (${textos.length} tamanhos)`);
    for (let i = 1; i < textos.length; i++) assert.ok(textos[i].length >= textos[i - 1].length, 'o texto ao vivo só cresce');
    assert.ok(amostras.filter((a) => a.parcial).every((a) => a.cursor), 'o cursor acompanha o texto ao vivo');
    assert.ok(!textos.some((x) => x.includes('**')), 'a manchete sai em negrito, nunca com os asteriscos');
    // Card clock does not go back: `inicio` arrives SUBIDA_MS after send and time follows from send.
    const tempos = amostras.map((a) => segundos(a.tempo)).filter((s) => s !== null);
    for (let i = 1; i < tempos.length; i++) assert.ok(tempos[i] >= tempos[i - 1], `o relógio não voltou (${tempos[i - 1]} -> ${tempos[i]})`);
    // Answer enters in place: every frame since text appeared has one bubble with it, never two, same place.
    // `pronto` may be read before first frame of final answer is painted.
    await r.p.waitForFunction(() => window.__resposta.some((q) => q.n > 0 && !q.vivo), null, { timeout: 3000 }).catch(() => {});
    const quadros = await r.p.evaluate(() => window.__resposta);
    const desde = quadros.findIndex((q) => q.n > 0);
    assert.ok(desde >= 0);
    const depois = quadros.slice(desde);
    assert.ok(depois.every((q) => q.n === 1), `um balão só com a resposta em todo quadro (${depois.map((q) => q.n).join('')})`);
    const ultimoVivo = depois.findLast((q) => q.vivo), primeiroFinal = depois.find((q) => !q.vivo);
    assert.ok(ultimoVivo && primeiroFinal, 'o ao vivo virou a resposta');
    assert.equal(primeiroFinal.x, ultimoVivo.x, 'o balão final começa onde o ao vivo estava');
    assert.ok(Math.abs(primeiroFinal.alt - ultimoVivo.alt) <= 2, `a altura do balão não pula (${ultimoVivo.alt} -> ${primeiroFinal.alt})`);
    assert.ok(Math.abs(primeiroFinal.w - ultimoVivo.w) <= 2, `a largura do balão não pula (${ultimoVivo.w} -> ${primeiroFinal.w})`);
    const a = analisarQuadros(await r.p.evaluate(() => window.__quadros));
    assert.deepEqual(a.piscas, []); assert.deepEqual(a.duplas, []); assert.equal(a.cru, 0);
    assert.equal(await r.p.locator('.cv-msg.assistant:not(.digitando) > .cv-corpo').filter({ hasText: 'Falta o comando de teste' }).count(), 1);
    assert.equal(await r.p.locator('.cv-cursor').count(), 0, 'o cursor sai com a resposta');
    await foto(r.p, `${nome}-resposta.png`);
    // Trace: wait until engine starts opens timeline, and duration is card's.
    const tempoDoCartao = await r.p.locator('.cv-msg.assistant:not(.digitando) .cv-cartao-tempo').first().textContent();
    await r.p.locator('.cv-msg.assistant:not(.digitando) .cv-cartao-trace').first().click();
    const janela = r.p.locator('dialog[open]');
    await janela.waitFor();
    assert.match(await janela.innerText(), /Preparando o agente/);
    const duracao = await janela.locator('[data-chave=duracao], .tr-num').filter({ hasText: 'Duração' }).first().innerText();
    const s = segundos(duracao.replace(/Duração/i, '').trim().replace(/(\d)s$/, '$1 s'));
    assert.ok(s !== null && Math.abs(s - segundos(tempoDoCartao)) <= 1, `a duração do Trace (${duracao}) bate com o cartão (${tempoDoCartao})`);
    await foto(r.p, `${nome}-trace.png`);
    assert.ok(await r.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sem rolagem de lado');
    assert.deepEqual(r.erros, []);
  });
}
