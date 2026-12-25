// Live chat, server: Claude Code chat turn (any agent, here invented id) writes text still
// being written as `parcial` in steps, piece by piece, before `fim`; final answer is whole text and no partial remains.
// Gateway one (DeepSeek, Ember) in ops/agente/plugin/ao-vivo.test.mjs. Uses claude-falso, never real Claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { criarClaudeCode } from './claude-code.mjs';
import { rodar as rodarReal } from '../../ops/claude-code/execucao.mjs';
import { lerPassos } from '../../ops/agente/passos.mjs';
import { arquivoPessoas } from '../../ops/comum/caminhos.mjs';

const CONVERSA = '3e1d9c55-7a2b-4c8d-9e0f-1a2b3c4d5e6f';
const AGENTE = 'zq-escritor-8';
const FALSO = fileURLToPath(new URL('../../ops/claude-code/teste/claude-falso.mjs', import.meta.url));
const S = 'sess-falsa';
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

function raizComAgente(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'chat-ao-vivo-'));
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  mkdirSync(join(raiz, 'config'), { recursive: true });
  writeFileSync(arquivoPessoas(raiz), JSON.stringify({ ana: { dono: true } }));
  writeFileSync(join(raiz, 'config', 'agentes.json'), JSON.stringify({ agentes: { [AGENTE]: { nome: 'Escritor', personagem: 'ideias', faz: 'Escreve.', instrucoes: '', modelo: 'claude-code', contas: [] } } }));
  mkdirSync(join(raiz, 'privado', 'ana', 'agentes', AGENTE), { recursive: true });
  writeFileSync(join(raiz, 'privado', 'ana', 'agentes', AGENTE, 'AGENTE.md'), '# Escritor\n');
  return raiz;
}
function cicloFalso(cwd) {
  const estados = new Map();
  return {
    estadoDe: (c) => estados.get(c) ?? null,
    preparar: async ({ conversa }) => { estados.set(conversa, { nome: null, repoTravado: false, iniciada: false }); return { cwd, branch: 'claude/3e1d9c55', ub: false, primeira: true }; },
    iniciou: (c) => { estados.get(c).iniciada = true; }, parou: () => {}, consumirParado: () => false,
    guardar: async () => ({ guardou: false }), fechar: async () => ({ mudou: false }), limparParadas: async () => [], navegador: () => 'nenhum',
  };
}
const delta = (texto) => ({ escrever: JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: texto } }, session_id: S }) });

test('chat no Claude Code: o texto entra nos passos em pedaços que crescem antes do fim, e a resposta é o texto inteiro', async (t) => {
  const raiz = raizComAgente(t);
  const pedacos = ['Li o README. ', 'Ele explica a instalação ', 'e o deploy, ', 'mas falta o comando de teste.'];
  const inteiro = pedacos.join('');
  const roteiro = [{ esperarStdin: 'user' }, ...pedacos.flatMap((p) => [delta(p), { dormir: 250 }]),
    { escrever: JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: inteiro }] }, session_id: S }) },
    { escrever: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: inteiro, session_id: S, num_turns: 1, usage: { input_tokens: 1, output_tokens: 1 } }) }];
  const cc = criarClaudeCode({ raiz, estadoPassos: () => raiz, login: async () => ({ estado: 'logado', dica: '' }), ciclo: cicloFalso(raiz), segredos: () => [], binario: process.execPath, binArgs: [FALSO], env: {},
    rodar: (o) => rodarReal({ ...o, temSystemdRun: false, env: { ...o.env, FALSO_CLAUDE: JSON.stringify({ roteiro }) } }) });
  t.after(() => cc.cancelar({ conversa: CONVERSA, pessoa: 'ana' }));
  // What screen would read on each read, until turn end.
  const vistos = [];
  let acabou = false;
  const turno = cc.enviar({ texto: 'lê o README', conversa: CONVERSA, pessoa: 'ana', agente: AGENTE, ouvirNoMeio: true }).finally(() => { acabou = true; });
  while (!acabou) {
    const ev = lerPassos(raiz, CONVERSA, 0).eventos;
    if (!ev.some((e) => e.tipo === 'fim')) { const p = ev.findLast((e) => e.tipo === 'parcial'); if (p && p.texto !== vistos.at(-1)) vistos.push(p.texto); }
    await esperar(40);
  }
  const r = await turno;
  assert.equal(r.mensagem, inteiro);
  assert.ok(vistos.length >= 3, `o texto apareceu aos poucos antes do fim (${vistos.length} leituras diferentes)`);
  for (let i = 1; i < vistos.length; i++) assert.ok(vistos[i].startsWith(vistos[i - 1]) && vistos[i].length > vistos[i - 1].length, 'cada leitura traz o acumulado, maior que a anterior');
  assert.ok(vistos[0].length < inteiro.length, 'a primeira leitura é só o começo');
  const fim = lerPassos(raiz, CONVERSA, 0).eventos;
  assert.equal(fim.at(-1).tipo, 'fim');
  assert.equal(fim.filter((e) => e.tipo === 'parcial').length, 0, 'depois do fim não sobra parcial');
  assert.equal(fim.filter((e) => e.tipo === 'texto').length, 0, 'a resposta não vira texto entre passos');
});
