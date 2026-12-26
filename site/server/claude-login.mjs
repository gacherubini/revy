// Login of a Claude account through the dashboard, without terminal: `claude auth login --claudeai` with the account folder and
// stdin on a pipe. The CLI prints the link and "Paste code here if prompted >"; the code the owner pastes on the dashboard goes
// to stdin (seen in 2.1.332 on 7 Dec 2026). One process per account, 10 min at most. The code does not go to the log.
// On the person's PC (desktop app, local install) the browser reaches the CLI's localhost callback: the login finishes
// by itself, without code, and the CLI exits with 0. `esperarFim` is for that case. The result stays stored for a while for whoever
// arrives late: a `codigo` pasted later returns the same success.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { ambienteDoFilho } from '../../ops/claude-code/environment.mjs';
import { SEM_CHAVE } from '../../ops/claude-code/execution.mjs';
import { BINARIO } from '../../ops/claude-code/login.mjs';
import { pastaDaConta } from '../../ops/claude-code/accounts.mjs';

const VIDA = 10 * 60_000;
// After the CLI exits, the result stays stored for this time.
const GRACA = 2 * 60_000;
const LINK = /https:\/\/\S+(?=\s)/;
// The claude.ai code is short text without space (letters, numbers, #, -, _).
const CODIGO = /^[\x21-\x7e]{8,512}$/;
const erro = (status, mensagem) => Object.assign(new Error(mensagem), { status });
// The account is already registered, only the link is missing: the screen shows it by this code, whatever the language.
const noLink = (status, message) => Object.assign(erro(status, message), { codigo: 'no-login-link' });

// `iniciar` is the spawn (the test passes a fake process). `espera`: how long to wait for the link and the answer to the code.
export function criarLoginClaude({ bin = BINARIO(), home = homedir(), env = process.env, iniciar = spawn, espera = { link: 30_000, codigo: 60_000, fim: 50_000 } } = {}) {
  const abertos = new Map(); // name -> { filho, saida, fim, fechado, avisar:Set, relogio }
  const fechado = () => erro(409, 'O login dessa conta não está aberto. Clique em Entrar de novo.');

  // With `so`, closes only if the account's open login is still that one: an old login ending does not drop the new one.
  function encerrar(nome, so) {
    const a = abertos.get(nome);
    if (!a || (so && a !== so)) return;
    abertos.delete(nome);
    clearTimeout(a.relogio);
    a.fechado = true;
    if (!a.fim) try { a.filho.kill(); } catch { /* already exited */ }
    for (const f of [...a.avisar]) f();
  }

  // Resolves when `pronto()` returns something; `pronto` may throw to refuse. Expires at `tempo` with the `falha`.
  function esperar(a, pronto, tempo, falha) {
    return new Promise((ok, nao) => {
      const conferir = () => {
        let v;
        try { v = pronto(); } catch (e) { sair(); return nao(e); }
        if (v) { sair(); ok(v); }
      };
      const relogio = setTimeout(() => { sair(); nao(falha); }, tempo);
      const sair = () => { clearTimeout(relogio); a.avisar.delete(conferir); };
      a.avisar.add(conferir);
      conferir();
    });
  }

  // Opens the account login and returns { url }. A previously open login for the same account is ended.
  async function comecar(nome) {
    encerrar(nome);
    const ambiente = ambienteDoFilho(env);
    for (const k of SEM_CHAVE) delete ambiente[k];
    // The personal one is the usual ~/.claude: with CLAUDE_CONFIG_DIR the CLI would start keeping .claude.json elsewhere.
    if (nome !== 'pessoal') ambiente.CLAUDE_CONFIG_DIR = pastaDaConta(nome, home);
    let filho;
    try { filho = iniciar(bin, ['auth', 'login', '--claudeai'], { env: ambiente, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false }); }
    catch { return Promise.reject(erro(502, 'Não consegui abrir o login do Claude na VPS.')); }
    const a = { filho, saida: '', fim: null, avisar: new Set() };
    a.relogio = setTimeout(() => encerrar(nome, a), VIDA);
    a.relogio.unref?.();
    const mudou = () => { for (const f of [...a.avisar]) f(); };
    const juntar = (p) => { if (a.saida.length < 65536) a.saida += p; mudou(); };
    filho.stdout?.on('data', juntar);
    filho.stderr?.on('data', juntar);
    filho.stdin?.on('error', () => {});
    // Exited (by itself or after the code): the result stays for GRACA for whoever asks later, and then the login closes.
    const terminou = (status) => {
      if (a.fim) return;
      a.fim = { status };
      clearTimeout(a.relogio);
      a.relogio = setTimeout(() => encerrar(nome, a), GRACA);
      a.relogio.unref?.();
      mudou();
    };
    filho.on('error', () => terminou(null));
    filho.on('close', (status) => terminou(status));
    abertos.set(nome, a);
    return esperar(a, () => {
      const m = a.saida.match(LINK);
      if (m) return { url: m[0] };
      if (a.fim) { encerrar(nome, a); throw noLink(502, 'O Claude não mostrou o link de login.'); }
      return null;
    }, espera.link, noLink(504, 'O Claude demorou para mostrar o link de login.')).catch((e) => { encerrar(nome, a); throw e; });
  }

  // Sends the code to the open login and waits for the CLI to end. Returns { ok } (exited with 0). If the CLI already exited by itself
  // with 0, the login is done and the code does not even go: returns the same success.
  async function codigo(nome, texto) {
    const a = abertos.get(nome);
    if (!a) throw fechado();
    if (a.fim) { if (a.fim.status === 0) return { ok: true }; throw fechado(); }
    const limpo = typeof texto === 'string' ? texto.trim() : '';
    if (!CODIGO.test(limpo)) throw erro(400, 'Código inválido: cole o código inteiro que o Claude mostrou.');
    a.filho.stdin.write(limpo + '\n');
    try {
      const fim = await esperar(a, () => a.fim, espera.codigo, erro(504, 'O Claude não respondeu ao código. Clique em Entrar de novo.'));
      return { ok: fim.status === 0 };
    } catch (e) { encerrar(nome, a); throw e; }
  }

  // Waits for the CLI to exit without code, up to `tempo` ms. Returns { ok } (exited with 0) or null if the time expired with the login
  // still open (the caller asks again). A closed login, or one swapped by another midway, is 409.
  async function esperarFim(nome, tempo = espera.fim) {
    const a = abertos.get(nome);
    if (!a) throw fechado();
    const venceu = new Error('venceu');
    try {
      const fim = await esperar(a, () => { if (a.fim) return a.fim; if (a.fechado) throw fechado(); return null; }, tempo, venceu);
      return { ok: fim.status === 0 };
    } catch (e) { if (e === venceu) return null; throw e; }
  }

  // Open: the CLI still waits (link up or code on the way). The exited one only keeps the result.
  return { comecar, codigo, esperarFim, encerrar, aberto: (nome) => abertos.has(nome) && !abertos.get(nome).fim };
}
