// Developer GitHub through the dashboard (Settings step): this machine's `gh` signs into the owner account by the device
// code. The dashboard shows the code, the owner pastes it at github.com/login/device and authorizes; no token passes through the screen.
// The same login as the desktop app (desktop/local/desenvolvedor.mjs), here with the PATH `gh` and the GH_CONFIG_DIR of the
// environment (ambienteGit): on the VPS it is the service's ~/.config/gh, in the app it is its data folder.
// Only goes in when there is no login yet: switching the account the Developer already uses remains a terminal matter.
import { spawn } from 'node:child_process';
import { executar } from '../../ops/claude-code/proc.mjs';
import { ambienteGit } from '../../ops/claude-code/git-seguro.mjs';
import { erro } from '../../ops/comum/util.mjs';

export const PAGINA_DO_CODIGO = 'https://github.com/login/device';
const ESTADO_MS = 60_000, CODIGO_MS = 20_000, VALIDADE_MS = 15 * 60_000, ESPERA_MS = 25_000;
const FALHOU = 'O login do GitHub não terminou. Tente de novo.';

// "! One-time code (5BC6-5C40) copied to clipboard" (2.108) or "First copy your one-time code: 5BC6-5C40".
export const codigoDoGh = (texto) => /one-time code\W*([A-Z0-9]{4}-[A-Z0-9]{4})/i.exec(String(texto))?.[1] ?? null;
// gh never opens a browser here (the server has no screen): the dashboard shows the code and opens GitHub in a button.
export const ambienteDoGh = (env, plataforma = process.platform) => ambienteGit({ GH_BROWSER: plataforma === 'win32' ? 'cmd /c rem' : 'true', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' }, env);

export function criarLoginGithub({ env = process.env, gerar = spawn, rodar = executar, agora = Date.now, validadeMs = VALIDADE_MS, codigoMs = CODIGO_MS } = {}) {
  let guardado = null; // { quando, valor }
  let atual = null; // { codigo, estado: 'esperando' | 'pronto' | 'falhou' | 'expirou', ouvintes, parar }

  async function estado({ forcar = false } = {}) {
    if (!forcar && guardado && agora() - guardado.quando < ESTADO_MS) return guardado.valor;
    let valor;
    try {
      const r = await rodar('gh', ['auth', 'status', '--hostname', 'github.com'], { ambiente: ambienteDoGh(env), tempo: 20_000 });
      const texto = `${r.stdout ?? ''}${r.stderr ?? ''}`;
      const conta = r.status === 0 ? (/account\s+([A-Za-z0-9-]{1,39})/.exec(texto)?.[1] ?? /as\s+([A-Za-z0-9-]{1,39})/.exec(texto)?.[1] ?? null) : null;
      valor = { gh: true, logado: r.status === 0, conta };
    } catch { valor = { gh: false, logado: false, conta: null }; } // without gh on the PATH
    guardado = { quando: agora(), valor };
    return valor;
  }

  function mudar(novo) {
    if (!atual || atual.estado !== 'esperando') return;
    atual.estado = novo; clearTimeout(atual.relogio);
    for (const f of atual.ouvintes.splice(0)) f();
  }

  async function entrar() {
    if (atual?.estado === 'esperando' && atual.codigo) return { codigo: atual.codigo, url: PAGINA_DO_CODIGO };
    const e = await estado({ forcar: true });
    if (!e.gh) throw erro(409, 'O GitHub CLI (gh) não está instalado aqui.');
    if (e.logado) throw erro(409, 'O GitHub já está conectado.');
    const ambiente = ambienteDoGh(env);
    let p;
    try { p = gerar('gh', ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--skip-ssh-key', '--scopes', 'workflow'], { env: ambiente, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch { throw erro(502, FALHOU); }
    const este = { codigo: null, estado: 'esperando', ouvintes: [], relogio: null };
    atual = este;
    // Without authorizing within 15 minutes the GitHub code expires: the process exits and the step goes back to the start.
    este.relogio = setTimeout(() => { if (atual === este) { mudar('expirou'); try { p.kill(); } catch { /* already exited */ } } }, validadeMs);
    return new Promise((ok, falha) => {
      let saida = '';
      const desistir = setTimeout(() => { if (!este.codigo) { mudar('falhou'); try { p.kill(); } catch { /* already exited */ } falha(erro(502, FALHOU)); } }, codigoMs);
      const ler = (d) => {
        saida = (saida + d).slice(-4000);
        const c = este.codigo ? null : codigoDoGh(saida);
        if (!c) return;
        este.codigo = c; clearTimeout(desistir);
        // gh may ask for Enter to "open the browser": GH_BROWSER does nothing, and the wait goes on.
        try { p.stdin.end('\n'); } catch { /* stdin closed */ }
        ok({ codigo: c, url: PAGINA_DO_CODIGO });
      };
      p.stdout.on('data', ler); p.stderr.on('data', ler);
      p.on('error', () => { clearTimeout(desistir); mudar('falhou'); falha(erro(502, FALHOU)); });
      p.on('exit', async (codigo) => {
        clearTimeout(desistir);
        if (!este.codigo) { mudar('falhou'); return falha(erro(502, FALHOU)); }
        if (atual !== este || este.estado !== 'esperando') return;
        if (codigo !== 0) return mudar('falhou');
        // Signed in: git starts using gh for push over https, as in the desktop app.
        try { await rodar('gh', ['auth', 'setup-git', '--hostname', 'github.com'], { ambiente, tempo: 20_000 }); } catch { /* the login counts; push warns if missing */ }
        guardado = null;
        mudar('pronto');
      });
    });
  }

  // Long wait: returns when the state changes, when `esperaMs` passes or when the screen closes (`sinal`).
  async function esperar({ sinal, esperaMs = ESPERA_MS } = {}) {
    const este = atual;
    if (!este) return { estado: 'nada' };
    if (este.estado === 'esperando') {
      await new Promise((ok) => {
        const fim = () => { clearTimeout(t); sinal?.removeEventListener?.('abort', fim); ok(); };
        const t = setTimeout(fim, esperaMs);
        este.ouvintes.push(fim);
        sinal?.addEventListener?.('abort', fim, { once: true });
      });
    }
    if (este.estado === 'pronto') { const e = await estado({ forcar: true }); return { estado: 'pronto', conta: e.conta }; }
    if (este.estado === 'esperando') return { estado: 'esperando' };
    return { estado: este.estado, erro: este.estado === 'expirou' ? 'O código venceu. Peça outro.' : FALHOU };
  }

  return { estado, entrar, esperar };
}
