// Runs the repo's check command after each Dev loop. Time cap: past it, kills the tree and counts as a failure.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ambienteDoFilho } from "../claude-code/environment.mjs";
import { portaoPadrao } from "../claude-code/cycle.mjs";
import { FALTOU_MEMORIA, comandoNoEscopo } from "../claude-code/scopes.mjs";
import { lideraGrupo, matarArvore } from "../common/tree.mjs";
import { MASCARA } from "../common/mask.mjs";
import { CAMINHO_TEMPORARIO, criarTemporaria } from "../common/temporary.mjs";
import { ambienteDasFerramentas, falhaDaLinha, tirarAtalhosDeInstalacao } from "./toolchains.mjs";

const MAX_SAIDA = 8000;
// The lines that say which test failed, from the whole output: `saida` keeps only the end, and with many files the start of the
// failure list (and each one's file) is lost. It is with them that the failure is compared with main's (base.mjs).
const LINHA_DE_FALHA = /^(?:# Subtest: |test at |not ok \d+ - |✖ |ℹ fail |# fail )/;
const MAX_LINHAS_DE_FALHA = 2000;
export function coletorDeFalhas() {
  let resto = "";
  const linhas = [];
  const guardar = (l) => { if (linhas.length < MAX_LINHAS_DE_FALHA && (LINHA_DE_FALHA.test(l.trim()) || falhaDaLinha(l))) linhas.push(l.replace(/\r$/, "")); };
  return {
    escrever(pedaco) {
      const partes = (resto + pedaco).split("\n");
      resto = partes.pop();
      for (const l of partes) guardar(l);
    },
    texto() { if (resto) { guardar(resto); resto = ""; } return linhas.join("\n"); },
  };
}
const TEMPO_ESGOTADO = "tempo esgotado";
// The command exited, but something it opened (a server) still holds the output: wait this long for the rest of it, kill what is left and finish.
const PRAZO_DA_SAIDA_MS = 2000;
const SEM_MEMORIA = "sem memória";
const INTERROMPIDA = "checagem interrompida";

// The server's TEST database, the only .env variable the check receives, and only if the card's code mentions it: without it the database
// tests skip and it goes green without having run them (23 Dec 2026: 362 of 578). Pointing at the real database, or with no way to compare the
// two, it does not go: these tests create and delete schema.
const VARIAVEL = "BRAIN_DB_URL_TESTE";
const endereco = (url) => { const u = new URL(url); return `${u.hostname.replace(/^(?:localhost|\[::1\])$/i, "127.0.0.1").toLowerCase()}:${u.port || 5432}${u.pathname}`; };
// On the same server, the real database user (or the administrator) opens both: the test, written by the model, would only need to change the name.
const alcancaOReal = (teste, real) => {
  const [t, r] = [new URL(teste), new URL(real)], servidor = (u) => endereco(u.href).split("/")[0];
  return servidor(t) === servidor(r) && (!t.username || t.username === r.username || t.username === "postgres");
};
const usaOBanco = (cwd) => spawnSync("git", ["grep", "-qF", VARIAVEL], { cwd, stdio: "ignore", timeout: 20_000, windowsHide: true }).status === 0;
export function bancoDaChecagem(cwd, { env = process.env, usa = usaOBanco } = {}) {
  const teste = String(env[VARIAVEL] ?? "").trim(), real = String(env.BRAIN_DB_URL ?? "").trim();
  if (!teste || !usa(cwd)) return null;
  if (real) try { if (endereco(teste) === endereco(real) || alcancaOReal(teste, real)) return null; } catch { return null; }
  return teste;
}

// How many tests the output says were skipped: they prove nothing, even with the check green. Each `node --test` gives a summary (sum);
// for the others the largest count of one line applies, because some repeat the total.
export function testesPulados(saida) {
  const texto = String(saida ?? ""), contas = (re) => [...texto.matchAll(re)].map((m) => Number(m[1] ?? m[2]));
  const doNode = contas(/^(?:#|ℹ) skipped (\d+)\s*$/gm);
  if (doNode.length) return doNode.reduce((a, b) => a + b, 0);
  return Math.max(0, ...contas(/^(?!\s*Test (?:Files|Suites)\b).*?(?:\b(\d+) (?:skipped|ignored)\b|\bskipped: *(\d+)\b)/gim));
}

export function assinaturaDaFalha(saida) {
  const linhas = String(saida ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-20)
    .map((l) => l.replace(CAMINHO_TEMPORARIO, "").replace(/\/tmp\/[^\s'"]*/g, "").replace(/\d/g, "#"));
  return createHash("sha1").update(linhas.join("\n")).digest("hex").slice(0, 12);
}

// Without systemd (Mac, Docker), the check survives a dashboard that crashes. The `marca` (the card's dispatch) is on the shell command line, which
// leads the group, so the next start can prove the pid is still its own before killing. On Windows cmd.exe dies with the dashboard.
export function comandoComMarca(comando, marca, plataforma = process.platform) {
  if (plataforma === "win32" || typeof marca !== "string" || !/^[\w-]+$/.test(marca)) return comando;
  return `: revy-checagem ${marca}\n{ ${comando}\n}\nexit $?`;
}

// On Linux with systemd the command runs in its own scope (comandoNoEscopo), which is stopped at every end; the dashboard start stops what is left.
// `sinal` (card cancelled or stopped): kills the tree and returns as interrupted. `coletor`: receives the whole output (coletorDeFalhas).
function rodarComando(comando, { cwd, env, limiteMs, sinal, coletor = null, marca = null, aoProcesso = null, escopo = {} }) {
  return new Promise((fim) => {
    if (sinal?.aborted) return fim({ codigo: null, saida: "", passou: false, abortado: true });
    const c = comandoNoEscopo({ bin: "/bin/sh", args: ["-c", comando], ambiente: env, ...escopo });
    let saida = "", passou = false, acabou = false, filho, sobra;
    const cortar = (s) => (s.length > MAX_SAIDA ? s.slice(-MAX_SAIDA) : s);
    const aoAbortar = () => { matarArvore(filho); concluir({ codigo: null, saida, passou: false, abortado: true }); };
    const concluir = (r) => {
      if (acabou) return;
      acabou = true;
      clearTimeout(relogio); clearTimeout(sobra);
      sinal?.removeEventListener("abort", aoAbortar);
      try { filho?.stdout?.destroy(); filho?.stderr?.destroy(); } catch { /* already closed */ }
      // What the command left running dies here too, as in the scope: its temporary folder is about to go.
      if (!c.escopo) { if (filho && lideraGrupo()) matarArvore(filho); return fim(r); }
      c.parar().then(() => fim({ ...r, ...(r.passou || r.abortado ? {} : c.lerFim({ codigo: r.codigo, saida: r.saida })) }));
    };
    const opcoes = { cwd, env: c.env, windowsHide: true, detached: lideraGrupo(), stdio: ["ignore", "pipe", "pipe"] };
    try { filho = c.escopo ? (escopo.spawn ?? spawn)(c.comando, c.args, opcoes) : spawn(comandoComMarca(comando, marca), { ...opcoes, shell: true }); }
    catch (e) { return fim({ codigo: 1, saida: String(e.message), passou: false }); }
    if (filho.pid && !c.escopo) aoProcesso?.({ pid: filho.pid });
    const relogio = setTimeout(() => { passou = true; matarArvore(filho); concluir({ codigo: null, saida, passou: true }); }, Math.max(1, limiteMs));
    sinal?.addEventListener("abort", aoAbortar, { once: true });
    filho.stdout.setEncoding("utf8"); // the ✖ does not split between two chunks
    filho.stdout.on("data", (d) => { coletor?.escrever(d); saida = cortar(saida + d); });
    filho.stderr.on("data", (d) => { saida = cortar(saida + d); });
    filho.on("error", (e) => concluir({ codigo: 1, saida: cortar(saida + e.message), passou }));
    filho.on("exit", (codigo) => { if (!acabou) sobra = setTimeout(() => { if (lideraGrupo()) matarArvore(filho); concluir({ codigo, saida, passou }); }, PRAZO_DA_SAIDA_MS); });
    filho.on("close", (codigo) => concluir({ codigo, saida, passou }));
  });
}

// The `python3 -m venv .venv` that failed for lack of ensurepip: the same preparation, with the environment made by venv-without-pip.py. Otherwise, null.
const VENV_SEM_PIP = fileURLToPath(new URL("./venv-without-pip.py", import.meta.url));
export function preparoSemEnsurepip(preparo, saida) {
  if (!/ensurepip is not\s+available/i.test(saida ?? "")) return null;
  const outro = String(preparo).replace(/^(python3?) -m venv (?=(?:--system-site-packages )?\.venv && )/, (_, py) => `${py} '${VENV_SEM_PIP.replaceAll("'", "'\\''")}' `);
  return outro === preparo ? null : outro;
}

// `banco` (bancoDaChecagem): goes only to the test command, never to the preparation, which runs outside package scripts.
// The preparation and the tests share one temporary folder, which goes at every end (ops/common/temporary.mjs).
export async function rodarChecagem(pedido) {
  const temporaria = criarTemporaria();
  try { return await rodarNaTemporaria({ ...pedido, ambiente: { ...temporaria.env, ...pedido.ambiente } }); } finally { await temporaria.apagar(); }
}
async function rodarNaTemporaria({ cwd, preparo, checagem, tempoMs = 20 * 60_000, ambiente, banco = null, sinal, marca = null, aoProcesso = null, escopo = {} }) {
  const env = { ...ambienteDoFilho(process.env), ...ambienteDasFerramentas(), ...ambiente };
  // The output goes to the card log and to Dev: without the database address, which carries the password.
  const semSenha = (s) => (banco ? s.replaceAll(banco, MASCARA) : s);
  const fimEm = Date.now() + tempoMs;
  if (preparo && String(preparo).trim()) tirarAtalhosDeInstalacao(cwd);
  let acumulado = "";
  for (const comando of [preparo, checagem]) {
    if (!comando || !String(comando).trim()) continue;
    // `fase` says where it broke: a preparation failure (npm ci) is never compared with the base.
    const fase = comando === preparo && comando !== checagem ? "preparo" : "checagem";
    const coletor = fase === "checagem" ? coletorDeFalhas() : null;
    const rodar = (c) => rodarComando(c, { cwd, env: fase === "checagem" && banco ? { ...env, [VARIAVEL]: banco } : env, limiteMs: fimEm - Date.now(), sinal, coletor, marca, aoProcesso, escopo });
    let r = await rodar(comando);
    const semPip = fase === "preparo" && r.codigo !== 0 && !r.abortado && !r.passou && preparoSemEnsurepip(comando, r.saida);
    if (semPip) {
      // Did not work either (no internet, old Python): the first failure counts, which tells the owner what to install.
      const outra = await rodar(semPip);
      if (outra.codigo === 0 || outra.abortado || outra.passou || outra.semMemoria) r = outra;
    }
    r.saida = semSenha(r.saida);
    if (r.abortado) return { ok: false, saida: INTERROMPIDA, assinatura: INTERROMPIDA, interrompida: true };
    if (r.passou) return { ok: false, saida: `${acumulado}${r.saida}\n${TEMPO_ESGOTADO}`.trim().slice(-MAX_SAIDA), assinatura: TEMPO_ESGOTADO, fase };
    acumulado = (acumulado + r.saida).slice(-MAX_SAIDA);
    if (r.semMemoria) return { ok: false, semMemoria: true, saida: `${acumulado}\n${FALTOU_MEMORIA}`.trim().slice(-MAX_SAIDA), assinatura: SEM_MEMORIA, fase };
    const linhasDeFalha = coletor && semSenha(coletor.texto());
    if (r.codigo !== 0) return { ok: false, saida: acumulado, assinatura: assinaturaDaFalha(acumulado), fase, codigo: r.codigo, ...(linhasDeFalha && { linhasDeFalha }) };
  }
  const pulados = testesPulados(acumulado);
  return { ok: true, saida: acumulado, assinatura: "", ...(pulados && { pulados }) };
}

// Card of the workspace itself: the check is the brain's own gate, in the same format.
// `sinal` (the owner's Stop): the gate kills the lint or tests in progress; returns as an interrupted check.
export async function checagemDoBrain({ cwd, raiz, portao = portaoPadrao, sinal }) {
  const r = await portao({ cwd, raiz, ...(sinal && { sinal }) });
  if (r.ok) return { ok: true, saida: "", assinatura: "" };
  if (r.parado) return { ok: false, saida: INTERROMPIDA, assinatura: INTERROMPIDA, interrompida: true };
  const saida = String(r.erro ?? "").slice(-MAX_SAIDA);
  return { ok: false, saida, assinatura: assinaturaDaFalha(saida), ...(r.semMemoria && { semMemoria: true }) };
}

