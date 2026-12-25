import test from 'node:test';
import assert from 'node:assert/strict';
import { LINKS, placar, pronto, estadoTxt, livreDe, botSugerido, contaNoPlacar, partesDoGithub, estadoDoGithub } from './configuracoes-modelo.mjs';

const base = () => ({ claude: { disponivel: true, logado: true, contas: [{ nome: 'pessoal', estado: 'logado', uso: 0.37 }] }, deepseek: { via: null }, composio: { ligada: false }, github: { gh: true, logado: false, conta: null } });

test('scoreboard: counts four and points first missing', () => {
  assert.deepEqual(placar(base()), { prontos: 1, total: 4, falta: 'deepseek' });
  const tudo = { ...base(), deepseek: { via: 'opencode-go' }, composio: { ligada: true }, github: { gh: true, logado: true, conta: 'x', agentes: { ligado: true, conta: '@x' } } };
  assert.deepEqual(placar(tudo), { prontos: 4, total: 4, falta: null });
  assert.deepEqual(placar({}), { prontos: 0, total: 4, falta: 'claude' });
});

test('scoreboard: Claude off dashboard not counted; GitHub without gh counts by agents access', () => {
  const c = { ...base(), claude: { disponivel: false, logado: false }, github: { gh: false, logado: false } };
  assert.equal(contaNoPlacar('claude', c), false); assert.equal(contaNoPlacar('github', c), true);
  assert.deepEqual(placar(c), { prontos: 0, total: 3, falta: 'deepseek' });
  const comAgentes = { ...c, composio: { ligada: true }, github: { gh: false, logado: false, agentes: { ligado: true, conta: '@dev' } } };
  assert.equal(pronto('github', comAgentes), true, 'sem o gh aqui, o acesso do Desenvolvedor não segura o passo');
});

test('GitHub: ready only with both accesses, line says which missing', () => {
  const cfg = (dev, ag, ligada = true) => ({ composio: { ligada }, github: { gh: true, logado: dev, conta: dev ? 'bruno-dev' : null, agentes: { ligado: ag, conta: ag ? '@bruno-dev' : null } } });
  assert.deepEqual(partesDoGithub(cfg(false, false)), { dev: 'falta', agentes: 'falta' });
  assert.equal(pronto('github', cfg(true, false)), false);
  assert.equal(pronto('github', cfg(false, true)), false);
  assert.equal(pronto('github', cfg(true, true)), true);
  assert.equal(estadoTxt('github', cfg(false, false)), 'Não conectado');
  assert.equal(estadoTxt('github', cfg(true, false)), 'Falta o acesso dos agentes');
  assert.equal(estadoTxt('github', cfg(false, true)), 'Falta o acesso do Desenvolvedor');
  assert.equal(estadoTxt('github', cfg(true, true)), 'Conectado · bruno-dev');
  // Without Composio connected, leftover GitHub account in list does not count: agents do not reach it.
  assert.deepEqual(partesDoGithub(cfg(true, true, false)), { dev: 'pronto', agentes: 'sem-composio' });
  assert.equal(pronto('github', cfg(true, true, false)), false);
  // Agents only, without gh here: name comes from Composio account, without @.
  assert.equal(estadoDoGithub({ composio: { ligada: true }, github: { gh: false, agentes: { ligado: true, conta: '@bruno-dev' } } }), 'Conectado · bruno-dev');
  // Old server, without `agentes`: GitHub does not show ready by half.
  assert.equal(pronto('github', { composio: { ligada: true }, github: { gh: true, logado: true, conta: 'x' } }), false);
});

test('optional: paired Telegram and connected WhatsApp', () => {
  assert.equal(pronto('telegram', {}, { telegram: 'pareado' }), true);
  assert.equal(pronto('telegram', {}, {}), false);
  assert.equal(pronto('whatsapp', {}, { whatsapp: 'ligada' }), true);
  assert.equal(pronto('whatsapp', {}, { whatsapp: 'desconectada' }), false);
});

test('state of each Summary line', () => {
  const c = base();
  assert.equal(estadoTxt('claude', c), '1 conta');
  assert.equal(estadoTxt('deepseek', c), 'Falta a chave');
  assert.equal(estadoTxt('deepseek', { deepseek: { via: 'opencode-go' } }), 'Ligado');
  assert.equal(estadoTxt('composio', { composio: { ligada: true } }, { apps: 2 }), 'Ligada · 2 apps');
  assert.equal(estadoTxt('github', { composio: { ligada: true }, github: { gh: true, logado: true, conta: 'dev', agentes: { ligado: true, conta: '@dev' } } }), 'Conectado · dev');
  assert.equal(estadoTxt('github', { github: { gh: false } }), 'Não conectado');
  assert.equal(estadoTxt('telegram', {}, { telegram: 'pareado' }), 'Pareado');
});

test('free in 5 hours', () => {
  assert.equal(livreDe(0.37), 63); assert.equal(livreDe(0), 100); assert.equal(livreDe(1.2), 0); assert.equal(livreDe(null), null);
});

test('suggested bot: name with owner first name, @ with server suffix, up to 32 letters', () => {
  assert.deepEqual(botSugerido({ agente: 'Revy', dono: 'Bruno Lima', usuario: 'revy_ab12_bot' }), { nome: 'Revy do Bruno', usuario: 'revy_bruno_ab12_bot' });
  assert.deepEqual(botSugerido({ agente: 'Revy', dono: 'João', usuario: 'revy_ab12_bot' }).usuario, 'revy_joao_ab12_bot');
  const longo = botSugerido({ agente: 'Revy', dono: 'Maximilianoalexandresantos', usuario: 'revy_ab12_bot' }).usuario;
  assert.ok(longo.length <= 32 && longo.endsWith('_ab12_bot') && longo.startsWith('revy_maxim'), longo);
  assert.deepEqual(botSugerido({ agente: 'Revy', dono: '', usuario: 'revy_ab12_bot' }), { nome: 'Revy', usuario: 'revy_ab12_bot' });
});

test('"Abrir…" button links in one object', () => {
  assert.equal(LINKS.github, 'https://github.com/login/device');
  assert.equal(LINKS.botfather, 'https://t.me/BotFather');
  assert.ok(Object.isFrozen(LINKS));
});
