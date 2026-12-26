// Test dashboard dying mid turn (resume-chat.test.mjs): both engines fake and never answer, like a
// long turn. Test sends message, kills this process with SIGKILL (deploy, crash) and starts another dashboard on same root.
// Usage: node crashing-dashboard.mjs <root> <openclaw state>. Writes {"porta":N} when listening.
import { criarServidor } from '../server.mjs';
import { criarAgente } from '../agent.mjs';
import { criarClaudeCode } from '../claude-code.mjs';

const [raiz, estado] = process.argv.slice(2);
const nunca = () => new Promise(() => {});
const ciclo = () => {
  const estados = new Map();
  return {
    estadoDe: (c) => estados.get(c) ?? null,
    preparar: async ({ conversa }) => { estados.set(conversa, { nome: null, repoTravado: false, iniciada: true }); return { cwd: raiz, branch: 'claude/teste', ub: false, primeira: false }; },
    iniciou: () => {}, parou: () => {}, consumirParado: () => false, guardar: async () => ({ guardou: false }), fechar: async () => ({ mudou: false }), limparParadas: async () => [], navegador: () => 'nenhum',
  };
};
// Fake Claude Code opens turn, gives process control (so mid message enters) and keeps working forever.
const rodar = (o) => { o.aoSessao?.('sess'); o.aoEvento({ tipo: 'passo', fase: 'inicio', id: 'p1', tool: 'Read', rotulo: 'Lendo arquivos' }); o.aoControle?.({ enviar: () => true, interromper: () => {} }); return nunca(); };
const conversas = new Proxy({ donaDe: async () => null, registrar: async () => ({}) }, { get: (o, k) => o[k] ?? (async () => null) });
const s = criarServidor({
  raiz, senha: 'x', env: { OPENCODE_API_KEY: 'chave-de-teste' }, estadoOpenClaw: estado, conversas, push: { avisar: async () => ({}), chavePublica: () => 'k' },
  agente: criarAgente({ raiz, perguntar: nunca, env: {} }),
  claudeCode: criarClaudeCode({ raiz, estadoPassos: () => estado, login: async () => ({ estado: 'logado', dica: '' }), rodar, ciclo: ciclo(), segredos: () => [] }),
  sincronizar: () => ({ status: 'ok' }), pausaSync: 0,
});
s.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ porta: s.address().port })));
