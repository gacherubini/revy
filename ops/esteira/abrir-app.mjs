// The "Open the app" of a card that entered main: brings main's code, prepares it, starts the app and says when it answers. One app at a time in the
// installation. Who shows the app to the browser is site/servidor/porta-dos-apps.mjs; here it only listens on loopback, on a port the dashboard picks.
//
// What runs is code the model wrote, as in the card tests (checagem.mjs), and with the same fences: allowlisted environment, without
// key or database address; on Linux with systemd, its own scope with a memory cap; outside it, a process group. The checkout belongs
// only to this app (estado/apps/<repo>/codigo): the data it writes stays between one opening and the next, and nothing goes back to the repo.
//
// An open app does not count as work in progress (`ocupacao`): the deploy does not wait for it, and it closes with the dashboard.
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ambienteDoFilho } from "../claude-code/ambiente.mjs";
import { comandoNoEscopo } from "../claude-code/escopos.mjs";
import { TRAVAS_GIT, ambienteGit } from "../claude-code/git-seguro.mjs";
import { executar } from "../claude-code/proc.mjs";
import { acharPadrao, trazerOQueFalta } from "../claude-code/repo-qualquer.mjs";
import { garantirClone } from "../claude-code/repos.mjs";
import { lideraGrupo, matarArvore } from "../comum/arvore.mjs";
import { pastaApps } from "../comum/caminhos.mjs";
import { mascarar, segredosPadrao } from "../comum/mascara.mjs";
import { ehObjeto, erro, gravarAtomico, lerJson } from "../comum/util.mjs";
import { acharBash } from "../operacao/servico.mjs";
import { chaveDoRepo, detectarReceita, pastaDoApp, receitaDoRepo } from "./app-receita.mjs";
import { preparoSemEnsurepip } from "./checagem.mjs";
import { repoValido } from "./config.mjs";
import { ambienteDasFerramentas, naoServeAqui, tirarAtalhosDeInstalacao } from "./ferramentas.mjs";
import { cabeMais, medirRecursos } from "./recursos.mjs";

export const FASES = Object.freeze(["baixando", "preparando", "ligando", "conferindo"]);
export const LIMITES = Object.freeze({ buscar: 2 * 60_000, preparar: 10 * 60_000, ligar: 2 * 60_000, erroSeguido: 15_000, parado: 30 * 60_000, sair: 3000 });
// What belongs to the computer, not the app: asking the Developer would not solve it.
const SEM_CONSERTO = new Set(["memoria", "internet", "disco", "baixar", "ferramenta"]);
const MAX_SAIDA = 8000, LER_POR_VEZ = 512 * 1024, FOLGA_MS = 100;
const SERVIR_PASTA = fileURLToPath(new URL("./servir-pasta.mjs", import.meta.url));
const SEM_REDE = /\b(?:ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)\b|Temporary failure in name resolution|Could not resolve host/;
const SEM_DISCO = /\bENOSPC\b|no space left on device/i;
const NAO_ACHOU = /(?:^|[\s:])([\w.+-]{1,40}): (?:command )?not found\b/m;

class Falha extends Error { constructor(motivo, x = {}) { super(motivo); Object.assign(this, { motivo, ...x }); } }

// The free port the system gives, outside those that already have an owner.
export function portaLivre(fora = []) {
  return new Promise((ok, falha) => {
    const s = createServer();
    s.once("error", falha);
    s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => (fora.includes(port) ? portaLivre(fora).then(ok, falha) : ok(port))); });
  });
}

// Does the app answer? First on 127.0.0.1; ::1 is for the server that listens on "localhost" and the system gave IPv6 (Vite, on Windows).
// { host, status } on a reply, { host } if it only accepted the connection, null if there is nobody. `nome`: the Host the browser will use later.
function sondarEm(host, porta, caminho, tempo, nome) {
  return new Promise((ok) => {
    let ligou = false, acabou = false;
    const fim = (r) => { if (acabou) return; acabou = true; p.destroy(); ok(r); };
    const p = request({ host, port: porta, path: caminho, agent: false, headers: { host: nome ?? `localhost:${porta}`, accept: "text/html,*/*" } }, (r) => { r.resume(); fim({ host, status: r.statusCode }); });
    p.setTimeout(tempo, () => fim(ligou ? { host } : null));
    p.on("socket", (s) => s.once("connect", () => { ligou = true; }));
    p.on("error", () => fim(ligou ? { host } : null));
    p.end();
  });
}
async function sondar(porta, caminho, tempo, nome) {
  const r = await sondarEm("127.0.0.1", porta, caminho, tempo, nome);
  return r ?? sondarEm("::1", porta, caminho, tempo, nome);
}
// Does the app listen on an address another computer reaches? There is no apps-port ticket there: the whole network would use it without signing in.
// Whoever is listening on this computer accepts right away; the deadline is for Windows, which insists a little before saying nobody is there.
export async function atendeNaRede(porta, interfaces = networkInterfaces, prazo = 1000) {
  const enderecos = Object.entries(interfaces()).flatMap(([nome, l]) => l.filter((e) => !e.internal).map((e) => (e.scopeid ? `${e.address}%${process.platform === "win32" ? e.scopeid : nome}` : e.address)));
  const aceita = (host) => new Promise((ok) => {
    const s = connect({ host, port: porta }), fim = (r) => { s.destroy(); ok(r); };
    s.setTimeout(prazo, () => fim(false)); s.on("connect", () => fim(true)); s.on("error", () => fim(false));
  });
  return (await Promise.all(enderecos.map(aceita))).includes(true);
}

const taskkill = (pids) => new Promise((ok) => (pids.length ? execFile("taskkill", [...pids.flatMap((p) => ["/PID", String(p)]), "/T", "/F"], { windowsHide: true }, () => ok()) : ok()));
// Windows: Git's bash detaches from the tree what a script starts with `exec` or `&`, and taskkill /T does not reach it. But it keeps the group of
// each process and the environment it was born with in /proc: whoever has the mark says the group, and the group says the Windows pids. `$1`: the mark.
const DO_GRUPO = `g=" "
for p in /proc/[0-9]*; do
  e=(); mapfile -d '' -t e < "$p/environ"
  for x in "\${e[@]}"; do if [ "$x" = "REVY_APP=$1" ] && read -r n < "$p/pgid"; then g="$g$n "; break; fi; done
done 2>/dev/null
for p in /proc/[0-9]*; do
  if read -r n < "$p/pgid" && [[ "$g" == *" $n "* ]] && read -r w < "$p/winpid"; then echo "$w"; fi
done 2>/dev/null
exit 0`;
const doGrupo = (bash, marca) => new Promise((ok) => execFile(bash, ["-c", DO_GRUPO, "revy", marca], { timeout: 10_000, windowsHide: true }, (e, saida) => ok(String(saida ?? "").split(/\s+/).map(Number).filter((n) => n > 0 && n !== process.pid))));

/**
 * What stayed alive from an opening, found by the mark in the environment it was born with: on Linux, any process, even outside the group; on
 * Windows, the bash group. The mark is drawn on each opening, so another's process never passes.
 */
export async function matarSobras(marca, plataforma = process.platform) {
  if (plataforma === "linux") {
    let pids = [];
    try { pids = readdirSync("/proc").filter((p) => /^\d+$/.test(p)); } catch { return; }
    for (const p of pids) {
      try { if (Number(p) !== process.pid && readFileSync(`/proc/${p}/environ`, "latin1").split("\0").includes(`REVY_APP=${marca}`)) process.kill(Number(p), "SIGKILL"); } catch { /* of another user, or already gone */ }
    }
  } else if (plataforma === "win32") {
    const bash = acharBash();
    if (bash) await taskkill(await doGrupo(bash, marca));
  }
}

// The app open now: { pid, marca }. It is how what a crashed dashboard left alive is found.
const arquivoDoAberto = (raiz) => join(pastaApps(raiz), "aberto.json");
/** Closes the app a dashboard that no longer exists left open. `seguir()`: false when there is already another in the registry. */
export async function fecharOQueFicou(raiz, { matarOrfao = null, seguir = () => true } = {}) {
  const r = lerJson(arquivoDoAberto(raiz));
  if (!ehObjeto(r) || typeof r.marca !== "string") return;
  try { await matarSobras(r.marca); await matarOrfao?.({ pid: r.pid, marca: r.marca, nome: "revy-app" }); }
  catch (e) { console.error(`Abrir o app: não fechei o que ficou aberto: ${e?.message ?? e}`); }
  if (seguir()) rmSync(arquivoDoAberto(raiz), { force: true });
}

// Starts a command and returns { acabou, saida(), matar() }. `acabou` resolves with { codigo, semMemoria } and never rejects.
function ligarComando({ comando, direto = null, cwd, env, marca, aoProcesso, escopo = {}, tempoDeSair = LIMITES.sair, matarPids = taskkill }) {
  const win = process.platform === "win32", bash = win ? acharBash() : null;
  // The mark on the command line proves, on the dashboard's next start, that the pid is still this app's. The braces keep the shell alive with it.
  const texto = `: revy-app ${marca}\n{ ${comando}\n}\nexit $?`;
  const c = comandoNoEscopo({ bin: direto?.bin ?? (win ? bash ?? "cmd.exe" : "/bin/sh"), args: direto?.args ?? (win && !bash ? ["/d", "/s", "/c", comando] : ["-c", texto]), ambiente: env, ...escopo });
  let saida = "", fim = null, filho = null, matando = null;
  // Only the end of the output matters. The app that writes without stopping fills the pipe and waits for room: read at its pace, it would take over the dashboard.
  let lido = 0;
  const guardar = (d) => { saida = (saida + d.slice(-MAX_SAIDA)).slice(-MAX_SAIDA); };
  const ler = (d) => {
    guardar(d); lido += d.length;
    if (lido < LER_POR_VEZ) return;
    lido = 0;
    for (const s of [filho.stdout, filho.stderr]) s.pause();
    setTimeout(() => { for (const s of [filho.stdout, filho.stderr]) s.resume(); }, FOLGA_MS).unref();
  };
  // While Node has not seen the process exit, Windows does not give its pid to another.
  const vivo = () => filho?.pid && filho.exitCode === null && filho.signalCode === null;
  const acabou = new Promise((ok) => {
    let sobra = null;
    const concluir = (codigo) => { if (fim) return; clearTimeout(sobra); fim = { codigo, ...c.lerFim({ codigo, saida }) }; saida = fim.saida; ok(fim); };
    try { filho = spawn(c.comando, c.args, { cwd, env: c.env, windowsHide: true, detached: lideraGrupo(), stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { guardar(e.message); return concluir(1); }
    if (filho.pid) aoProcesso?.({ pid: filho.pid });
    for (const s of [filho.stdout, filho.stderr]) { s.setEncoding("utf8"); s.on("data", ler); }
    filho.on("error", (e) => { guardar(e.message); concluir(1); });
    // The command exited and something it opened holds the output: do not wait for it.
    filho.on("exit", (codigo) => { sobra = setTimeout(() => concluir(codigo), 1500); });
    filho.on("close", (codigo) => concluir(codigo));
  });
  return {
    acabou, saida: () => saida,
    matar: () => (matando ??= (async () => {
      if (filho?.pid) {
        // The group before the root: it, while alive, is what says the group.
        if (win) { await matarSobras(marca); if (vivo()) await matarPids([filho.pid]); } else {
          // First the polite request: the app closes its database before exiting.
          try { process.kill(-filho.pid, "SIGTERM"); } catch { /* already exited */ }
          if (!fim) await Promise.race([acabou, new Promise((ok) => { setTimeout(ok, tempoDeSair); })]);
          try { process.kill(-filho.pid, "SIGKILL"); } catch { /* the group is already over */ }
        }
      }
      try { filho?.stdout?.destroy(); filho?.stderr?.destroy(); } catch { /* already closed */ }
      await c.parar();
    })()),
    /** Without waiting for anything: the dashboard is shutting down. */
    matarJa() { if (win ? vivo() : filho?.pid) matarArvore(filho); c.parar(); },
  };
}

const semCores = (t) => String(t ?? "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r(?!\n)/g, "\n");

/**
 * `clonar({ repo, base, sinal })`: the `codigo` folder with the repo clone inside `base`. `portasFora()`: the ports the dashboard uses.
 * `matarOrfao({ pid, marca, nome })`: that of site/servidor/retomar-chat.mjs. `aoFechar(id)`: the opening is over (the proxy cuts the connections).
 * `interfaces()`: this computer's networks (atendeNaRede). `matarPids(pids)`: Windows taskkill.
 */
export function criarAbridor({
  raiz, env = process.env, agora = Date.now, recursos = medirRecursos, limites: outros = {}, escopo = {}, portasFora = () => [], matarOrfao = null, aoFechar = () => {}, segredos = segredosPadrao, interfaces = networkInterfaces, matarPids = taskkill,
  clonar = ({ repo, base, sinal }) => garantirClone({ nome: "codigo", repo, reposDir: base, card: true, executar: (c, a, o) => executar(c, a, { ...o, sinal }) }),
}) {
  const limites = { ...LIMITES, ...outros };
  const registro = arquivoDoAberto(raiz);
  const erros = new Map(); // repo key -> { numero, motivo, detalhe, saida, em }
  let atual = null, trava = Promise.resolve(), encerrado = false;
  const emOrdem = (fazer) => { const r = trava.then(fazer); trava = r.catch(() => {}); return r; };

  const arquivoDeEstado = (repo) => join(pastaDoApp(raiz, repo), "estado.json");
  const lerEstado = (repo) => { const e = lerJson(arquivoDeEstado(repo)); return ehObjeto(e) ? e : {}; };
  const mudarEstado = (repo, campos) => gravarAtomico(arquivoDeEstado(repo), `${JSON.stringify({ ...lerEstado(repo), ...campos })}\n`, 0o600);

  const gitEm = (sinal) => (cwd, args, extra = {}, { rede = false } = {}) => executar("git", [...TRAVAS_GIT, ...(rede ? [] : ["-c", "credential.helper="]), ...args], {
    cwd, ambiente: ambienteGit({ GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1", ...extra }), tempo: rede ? limites.buscar : 60_000, sinal,
  }).catch((e) => ({ status: 1, stdout: "", stderr: String(e?.message ?? e) }));

  function mudarFase(v, fase) {
    const ms = agora();
    if (v.fase) v.gastos[v.fase] = ms - v.faseDesde;
    v.fase = fase; v.faseDesde = ms;
  }
  const conferir = (v) => { if (v.controle.signal.aborted) throw new Falha("cancelado"); };

  // The code at the tip of main. Without internet, what is already in the folder counts.
  async function trazerCodigo(v) {
    const base = pastaDoApp(raiz, v.repo), codigo = join(base, "codigo"), tinha = existsSync(join(codigo, ".git")), git = gitEm(v.controle.signal);
    mkdirSync(base, { recursive: true });
    try { await clonar({ repo: v.repo, base, sinal: v.controle.signal }); }
    catch (e) { conferir(v); throw new Falha(SEM_DISCO.test(e.message) ? "disco" : "baixar", { saida: e.message }); }
    conferir(v);
    const buscou = tinha && (await git(codigo, ["fetch", "--prune", "origin"], {}, { rede: true })).status === 0;
    conferir(v);
    const padrao = await acharPadrao(git, codigo, { rede: buscou });
    const commitDe = async (ref) => { const r = await git(codigo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]); return r.status === 0 ? r.stdout.trim() : null; };
    const alvo = await commitDe(`refs/remotes/origin/${padrao}`), antes = await commitDe("HEAD");
    if (!alvo && !antes) throw new Falha("baixar", { saida: "O repo não tem nenhum commit." });
    if (alvo && alvo !== antes) {
      const trocar = () => git(codigo, ["checkout", "--quiet", "--detach", "--force", alvo]);
      let r = await trocar();
      // The dashboard crashed in the middle of a swap: the leftover lock is ours, because only from here does git run in this folder.
      if (r.status !== 0 && /index\.lock/.test(r.stderr)) { rmSync(join(codigo, ".git", "index.lock"), { force: true }); r = await trocar(); }
      conferir(v);
      if (r.status !== 0) throw new Falha(SEM_DISCO.test(r.stderr) ? "disco" : "baixar", { saida: r.stderr });
    }
    if (!tinha || (alvo && alvo !== antes)) await trazerOQueFalta(git, (e, ...a) => git(e.worktree, ...a), { principal: codigo, worktree: codigo });
    conferir(v);
    return { codigo, commit: (await commitDe("HEAD")) ?? alvo };
  }

  // The app environment: that of the card tests, without what is only Claude Code's, with the port and address it must use.
  // BROWSER=true: some apps open their own address by themselves, and on localhost:<port> their server would receive the dashboard cookie. The system
  // `true` is a browser that does nothing; with `none`, which the JavaScript ones know, Python tries the next one and opens.
  function ambienteDoApp(v) {
    const fechado = Object.fromEntries(Object.entries(ambienteDoFilho(env)).filter(([k]) => !k.startsWith("CLAUDE_")));
    return { ...fechado, ...ambienteDasFerramentas(env), PORT: String(v.porta), HOST: "127.0.0.1", BROWSER: "true", PYTHONUNBUFFERED: "1", REVY_APP: v.marca };
  }
  const comPorta = (texto, v) => texto.replaceAll("{porta}", String(v.porta));
  function subir(v, o) {
    v.proc = ligarComando({ ...o, env: ambienteDoApp(v), marca: v.marca, escopo, tempoDeSair: limites.sair, matarPids, aoProcesso: ({ pid }) => { try { gravarAtomico(registro, JSON.stringify({ pid, marca: v.marca }), 0o600); } catch { /* it just is not recorded */ } } });
    return v.proc;
  }

  // Why a command that ended did not work.
  function falhaDoComando(v, r, comando, motivo) {
    const saida = v.proc.saida();
    if (r.semMemoria) return new Falha("semMemoria", { saida });
    if (SEM_DISCO.test(saida)) return new Falha("disco", { saida });
    const falta = naoServeAqui({ ok: false, saida, comando })?.ferramenta ?? (r.codigo === 127 ? NAO_ACHOU.exec(saida)?.[1] : null);
    if (falta) return new Falha("ferramenta", { saida, detalhe: falta });
    return new Falha(motivo === "preparo" && SEM_REDE.test(saida) ? "internet" : motivo, { saida });
  }

  async function preparar(v, codigo) {
    const rodarUm = async (comando) => {
      const p = subir(v, { comando: comPorta(comando, v), cwd: codigo });
      let relogio;
      const r = await Promise.race([p.acabou, v.cancelou, new Promise((ok) => { relogio = setTimeout(() => ok({ passou: true }), limites.preparar); })]);
      clearTimeout(relogio);
      if (r?.passou || v.controle.signal.aborted) { const saida = p.saida(); await p.matar(); conferir(v); throw new Falha("preparoTempo", { saida }); }
      return r;
    };
    tirarAtalhosDeInstalacao(codigo);
    let r = await rodarUm(v.receita.preparo);
    const semPip = r.codigo !== 0 && preparoSemEnsurepip(v.receita.preparo, v.proc.saida());
    if (semPip) r = await rodarUm(semPip);
    if (r.codigo !== 0) throw falhaDoComando(v, r, v.receita.preparo, "preparo");
    await v.proc.matar(); // what the preparation left in the background
  }

  // Waits for the app to answer below 500 on its page, and only on this computer.
  async function esperarResponder(v) {
    const ate = agora() + limites.ligar;
    let saiu = null, com500 = 0;
    v.proc.acabou.then((r) => { saiu = r; });
    for (;;) {
      conferir(v);
      if (saiu) throw falhaDoComando(v, saiu, v.receita.comando, "parou");
      const falta = ate - agora();
      if (falta <= 0) throw new Falha(com500 ? "erro500" : "naoRespondeu", { saida: v.proc.saida() });
      const r = await Promise.race([sondar(v.porta, v.receita.caminho, Math.min(falta, 60_000), v.nome), v.proc.acabou.then(() => null), v.cancelou.then(() => null)]);
      if (r && v.fase === "ligando") mudarFase(v, "conferindo");
      if (r?.status && r.status < 500) {
        if (await atendeNaRede(v.porta, interfaces)) throw new Falha("naRede", { saida: `${v.proc.saida()}\nAbrir o app: ele atendeu também fora do 127.0.0.1, e a rede inteira o usaria sem entrar. O comando tem de escutar só em 127.0.0.1.` });
        v.host = r.host; return;
      }
      if (r?.status) { com500 ||= agora(); if (agora() - com500 >= limites.erroSeguido) throw new Falha("erro500", { saida: v.proc.saida() }); }
      await new Promise((ok) => { setTimeout(ok, 250); });
    }
  }

  async function abrirUm(v) {
    if (!cabeMais(await Promise.resolve(recursos()).catch(() => null), 1)) throw new Falha("memoria");
    conferir(v); mudarFase(v, "baixando");
    const { codigo, commit } = await trazerCodigo(v);
    if (v.receita.detectada) v.receita = detectarReceita(codigo) ?? v.receita; // what is in the code now, not on the card's day
    v.porta = await portaLivre([8787, 18789, 6080, ...portasFora()]);
    const antes = lerEstado(v.repo).preparado, precisa = Boolean(v.receita.preparo) && (antes?.commit !== commit || antes?.preparo !== v.receita.preparo);
    v.vaiPreparar = precisa;
    if (precisa) { mudarFase(v, "preparando"); await preparar(v, codigo); mudarEstado(v.repo, { preparado: { commit, preparo: v.receita.preparo } }); }
    conferir(v); mudarFase(v, "ligando");
    subir(v, v.receita.estatico ? { direto: { bin: process.execPath, args: [SERVIR_PASTA] }, cwd: codigo } : { comando: comPorta(v.receita.comando, v), cwd: codigo });
    await esperarResponder(v);
    mudarFase(v, "aberto");
    v.ultimo = agora();
    mudarEstado(v.repo, { tempos: { ...lerEstado(v.repo).tempos, ...v.gastos }, numero: v.numero });
  }

  async function rodarVez(v) {
    try {
      await abrirUm(v);
      const r = await Promise.race([v.proc.acabou, v.cancelou]);
      if (!v.controle.signal.aborted) throw falhaDoComando(v, r, v.receita.comando, "caiu");
    } catch (e) {
      if (!v.controle.signal.aborted) {
        if (!(e instanceof Falha)) console.error(`Abrir o app: ${v.repo}: ${e?.stack ?? e}`);
        let saida = "";
        try { saida = mascarar(semCores(e.saida), segredos()).trim(); } catch { /* without being able to mask, do not save */ }
        erros.set(v.chave, { numero: v.numero, motivo: e instanceof Falha ? e.motivo : "parou", detalhe: e.detalhe ?? null, saida, em: agora() });
      }
    } finally {
      // Down before killing: no new request reaches an app that is exiting.
      if (atual === v) atual = null;
      try { aoFechar(v.id); } catch { /* the proxy already closed */ }
      try { await v.proc?.matar(); await matarSobras(v.marca); rmSync(registro, { force: true }); }
      catch (e) { console.error(`Abrir o app: não terminei de fechar ${v.repo}: ${e?.message ?? e}`); }
    }
  }
  async function fecharAtual() { const v = atual; if (!v) return false; v.controle.abort(); await v.fim; return true; }

  const relogio = setInterval(() => { if (atual?.fase === "aberto" && agora() - atual.ultimo > limites.parado) fecharAtual(); }, Math.min(60_000, limites.parado));
  relogio.unref();

  // How much is left, from what each step took last time. Without a measure of a step still to come, there is no number to say.
  function andamento(v) {
    const tempos = lerEstado(v.repo).tempos ?? {}, i = FASES.indexOf(v.fase), corrido = agora() - v.faseDesde;
    const passos = FASES.filter((f) => f !== "preparando" || v.vaiPreparar || v.fase === f);
    let falta = 0, total = 0, sabe = true;
    for (const f of passos) {
      const k = FASES.indexOf(f), previsto = k < i ? v.gastos[f] ?? 0 : tempos[f];
      if (!Number.isFinite(previsto)) { sabe = false; continue; }
      total += previsto;
      if (k === i) falta += Math.max(0, previsto - corrido); else if (k > i) falta += previsto;
    }
    // Without a measure, each step is worth the same and moves ever more slowly inside it.
    const noPasso = Math.max(0, i) + (1 - Math.exp(-Math.max(0, corrido) / 20_000));
    return { passo: Math.max(0, i), progresso: Math.min(0.97, sabe && total > 0 ? 1 - falta / total : noPasso / FASES.length), faltaS: sabe && falta > 0 ? Math.ceil(falta / 1000) : null };
  }

  const erroDe = (repo, numero) => { const e = erros.get(chaveDoRepo(repo)); return e?.numero === numero ? e : null; };

  return {
    /**
     * Starts opening and returns right away; whoever wants to know how it goes asks `situacao`. The other open app closes first. `nome`: the Host the
     * app will be seen with (porta-dos-apps.mjs, `onde`); it is only open when it answers to that one.
     */
    abrir: ({ repo, numero, nome = null }) => emOrdem(async () => {
      const slug = repoValido(repo), chave = chaveDoRepo(slug);
      if (!slug || encerrado) throw erro(409, "Não consegui abrir o app agora.");
      // Another card entered main later: opening again brings its code.
      if (atual?.chave === chave && atual.numero === numero && !atual.controle.signal.aborted) return;
      const receita = receitaDoRepo(raiz, slug);
      if (!receita || receita.abre === false) throw erro(409, "Ainda não sei como abrir este app.");
      await fecharAtual();
      erros.delete(chave);
      const controle = new AbortController(), marca = randomUUID(), antes = lerEstado(slug);
      const v = { id: randomUUID(), marca, chave, repo: slug, numero, nome, receita, controle, desde: agora(), fase: null, faseDesde: agora(), gastos: {}, porta: null, host: "127.0.0.1", ultimo: agora(), proc: null,
        // Guess until the code arrives: a new card almost always brings a new commit.
        vaiPreparar: Boolean(receita.preparo) && antes.numero !== numero,
        cancelou: new Promise((ok) => controle.signal.addEventListener("abort", () => ok(null), { once: true })) };
      atual = v; mudarFase(v, "baixando");
      v.fim = rodarVez(v);
    }),
    /** Closes this repo's app (or whichever is open, without `repo`). */
    parar: ({ repo } = {}) => (repo && atual?.chave !== chaveDoRepo(repo) ? Promise.resolve(false) : fecharAtual()),
    /** How this repo's app, opened by this card, is doing: { estado: "abrindo" | "aberto" | "erro" | "pronto", ... }. Never carries the app's output. */
    situacao(repo, numero) {
      const chave = chaveDoRepo(repo), e = erroDe(repo, numero);
      if (atual && atual.chave === chave && atual.numero === numero && !atual.controle.signal.aborted) return atual.fase === "aberto" ? { estado: "aberto", acesso: atual.receita.acesso } : { estado: "abrindo", ...andamento(atual) };
      if (e) return { estado: "erro", motivo: e.motivo, ...(e.detalhe && { detalhe: e.detalhe }), arrumar: !SEM_CONSERTO.has(e.motivo) };
      return { estado: "pronto" };
    },
    /** The output of the app that did not open, already masked: goes to the Developer as data. */
    erroDe,
    /** For the proxy: { id, host, porta, caminho } of the open app, or null. */
    alvo: () => (atual?.fase === "aberto" && !atual.controle.signal.aborted ? { id: atual.id, chave: atual.chave, host: atual.host, porta: atual.porta, caminho: atual.receita.caminho } : null),
    /** A request arrived: the 30 idle minutes count again. */
    tocar(id) { if (atual?.id === id) atual.ultimo = agora(); },
    /** On startup: the app the previous dashboard left alive (without systemd; the scopes already fell in pararEscoposOrfaos). */
    recuperar: async () => (atual ? undefined : fecharOQueFicou(raiz, { matarOrfao, seguir: () => !atual })),
    /** The dashboard is shutting down: kill now, without waiting for the app to say goodbye. */
    encerrar() { encerrado = true; clearInterval(relogio); const v = atual; if (v) { v.controle.abort(); v.proc?.matarJa(); } return v?.fim ?? Promise.resolve(); },
  };
}
