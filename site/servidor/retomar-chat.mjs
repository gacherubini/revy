// Resume after restarting, in the common chat ("equal agents" spec, item 9). Applies to every agent and both engines.
//
// The dashboard (brain-painel) restarts on a deploy, on a crash or when the desktop app closes. The turn in progress died:
// the page saw the reply cut or an error. Now each running turn has a file in estado/turnos-do-chat/<id>.json,
// from the start of the route until the exchange goes to the database: who, conversation, agent, engine, the request and what else the send needs to
// run again, the dashboard pid and the time. The dying dashboard leaves the file; on start, one with a dead pid is an orphan. For each one:
//
//   OpenClaw: the turn runs on the gateway. The dashboard sends the turn by WebSocket (agente.mjs): the dying dashboard only drops the
//     socket, and the gateway does not abort the turn of whoever dropped. With BRAIN_CHAT_PELO_CLI=1, the CLI stays in its own scope and also
//     does not die with the dashboard. In both, the gateway goes on: the resume waits for it to end and copies the reply from the session
//     (ops/agente/turno-no-gateway.mjs). A gateway that cut the turn (restarted along, or the CLI died and aborted) or never
//     received it: runs again on the same session, with the restart note.
//   Claude Code: the process dies (the start stops the orphan scopes, pararEscoposOrfaos). On desktop, without systemd, it may
//     stay alive: the resume kills it by the stored pid (only if it is still that claude) before running again on the same session
//     (--resume) with the note. The midway messages go to the conversation; those it did not get to read go into the note.
//     On the interrupted notice, they stay stored for Continue (notaDoContinuar), outside the owner's bubble.
//   Did not work (agent deleted, no login, dashboard down too long, restarted again mid-resume, error): the
//     conversation gets the question and a notice with the Continue button.
//
// While it resumes, the turn appears in progress like any other (the returned page keeps following) and the
// busy marker holds the deploy (`durante`). The stop button also counts here.
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { gravarAtomico, lerJson } from "../../ops/comum/util.mjs";
import { TEMPO_MAX_DO_TURNO_MS } from "../../ops/claude-code/tempo-do-turno.mjs";

export const PASTA_DOS_TURNOS = (raiz) => join(raiz, "estado", "turnos-do-chat");
export const NOTA_REINICIO = "[Painel: o painel reiniciou no meio do seu turno anterior e a resposta não chegou ao dono. Continue de onde parou, sem refazer o que já está feito; se já tinha terminado, dê de novo só a resposta final. A mensagem do dono é a de baixo.]";
export const AVISO_INTERROMPIDO = "O painel reiniciou no meio desta resposta e não consegui continuar sozinho.";
export const PEDIDO_CONTINUAR = "Continue de onde parou.";
export const PARADO = "_Parado a pedido._";
export const MOTIVO_DE_NOVO = "O painel reiniciou de novo enquanto eu retomava.";
export const MOTIVO_VELHO = "O painel ficou fora do ar por muito tempo.";
const ARQUIVO = /^[0-9a-f-]{36}\.json$/;
const CONVERSA = /^[0-9a-f-]{36}$/i;

const processoVivo = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
};

// The midway ones the old process did not read: the note carries their text, so nothing the owner wrote is lost.
export function notaDoReinicio(meio = []) {
  const naoLidas = meio.filter((m) => !m.lida && typeof m.texto === "string" && m.texto.trim());
  if (!naoLidas.length) return NOTA_REINICIO;
  return `${NOTA_REINICIO}\n[Painel: enquanto você trabalhava, o dono mandou também isto, que você ainda não tinha lido:]\n${naoLidas.map((m) => m.texto.trim()).join("\n\n")}`;
}
const naoLidasDe = (meio = []) => meio.filter((m) => !m.lida && typeof m.texto === "string" && m.texto.trim());
// The notice's Continue: the owner's bubble says only PEDIDO_CONTINUAR; the midway ones the agent did not read go in this note, which the route
// puts before the request (like the restart one) and does not appear in the conversation.
export function notaDoContinuar(meio = []) {
  const naoLidas = naoLidasDe(meio);
  if (!naoLidas.length) return null;
  return `[Painel: o dono pediu para continuar a resposta que o reinício do painel cortou. Antes do reinício ele mandou também isto, que você não chegou a ler:]\n${naoLidas.map((m) => m.texto.trim()).join("\n\n")}`;
}

// One file per turn. A disk failure never brings down the turn: without the file, there is just nothing to resume.
export function criarTurnosEmCurso({ pasta, pid = process.pid, vivo = processoVivo } = {}) {
  const caminho = (id) => join(pasta, `${id}.json`);
  const doContinuar = (conversa) => join(pasta, "continuar", `${String(conversa).toLowerCase()}.json`);
  return {
    // `id`: that of an orphan this dashboard adopts (the pid becomes its own: if it drops again, it is an orphan again).
    abrir(dados, id = randomUUID()) {
      let atual = { ...dados, v: 1, id, pid };
      const gravar = () => { try { mkdirSync(pasta, { recursive: true }); gravarAtomico(caminho(id), JSON.stringify(atual)); } catch { /* idem */ } };
      gravar();
      return {
        id,
        dados: () => atual,
        atualizar(parcial) { atual = { ...atual, ...parcial }; gravar(); },
        fechar() { try { rmSync(caminho(id), { force: true }); } catch { /* the next dashboard adopts it and writes the exchange already gone */ } },
      };
    },
    remover(id) { try { rmSync(caminho(id), { force: true }); } catch { /* stays */ } },
    // The unread midway ones of a turn that became a notice, until the owner taps Continue (the route reads with `continuar: true`).
    guardarContinuar(dono, conversa, meio) {
      if (!CONVERSA.test(String(conversa))) return;
      try { mkdirSync(join(pasta, "continuar"), { recursive: true }); gravarAtomico(doContinuar(conversa), JSON.stringify({ dono, meio })); } catch { /* without them, Continue goes on with only the request */ }
    },
    lerContinuar(dono, conversa) {
      if (!CONVERSA.test(String(conversa))) return [];
      const g = lerJson(doContinuar(conversa));
      return g?.dono === dono && Array.isArray(g.meio) ? g.meio : [];
    },
    apagarContinuar(conversa) { if (CONVERSA.test(String(conversa))) { try { rmSync(doContinuar(conversa), { force: true }); } catch { /* stays */ } } },
    // Those of a dead dashboard. An unreadable file leaves: there is nothing to do with it.
    orfaos() {
      let nomes;
      try { nomes = readdirSync(pasta).filter((n) => ARQUIVO.test(n)); } catch { return []; }
      const lista = [];
      for (const nome of nomes) {
        const t = lerJson(join(pasta, nome));
        if (!t || typeof t !== "object" || typeof t.conversa !== "string" || typeof t.dono !== "string" || !["openclaw", "claude-code"].includes(t.motor)) {
          try { rmSync(join(pasta, nome), { force: true }); } catch { /* stays */ }
          continue;
        }
        const dono = Number(t.pid);
        if (Number.isInteger(dono) && dono > 0 && (dono === pid || vivo(dono))) continue;
        lista.push(t);
      }
      return lista.sort((a, b) => (a.desde ?? 0) - (b.desde ?? 0));
    },
  };
}

// `rodar(turno, { nota, meioAntes, unidade, aoMeio })`: the send again, by the same path as the route (agente.enviar or
// claudeCode.enviar). `gravar(turno, r)`: the exchange in the database, the push and the routine proposal, as the route does. `lerGateway(turno)`:
// turnoNoGateway. `marcar(turno, modo, lidas)`: the "the dashboard restarted" line in the live steps. `pararUnidade`: cuts the gateway
// CLI that stayed running (a stopped CLI aborts the turn on the gateway). `abortarNoGateway(turno)`: the session chat.abort, for the
// turn that came by WebSocket and has no process to stop.
export function criarRetomada({
  turnos, agora = Date.now, lerGateway, rodar, gravar, marcar = () => {}, pararUnidade = async () => {}, abortarNoGateway = async () => {}, matarOrfao = async () => {}, durante = (fn) => fn(),
  esperar = (ms) => new Promise((ok) => setTimeout(ok, ms)), log = (m) => console.error(m),
  // The chat turn cap is 2 hours on both engines (TEMPO_MAX_DO_TURNO_MS): a turn older than that already ended or was
  // cut, and what still runs on the gateway is awaited until it (plus the agent.wait slack) before being aborted.
  tetoMs = TEMPO_MAX_DO_TURNO_MS, esperaGatewayMs = TEMPO_MAX_DO_TURNO_MS + 2 * 60_000, intervaloMs = 3000, tentativas = 12, esperaTentativaMs = 15_000, maxRetomadas = 2,
}) {
  const pendentes = new Map();
  const chave = (dono, conversa) => `${dono}:${String(conversa).toLowerCase()}`;
  for (const turno of turnos.orfaos()) {
    const k = chave(turno.dono, turno.conversa);
    // Two files of the same conversation (should not happen: the lock is per conversation): the newest counts.
    if (pendentes.has(k)) turnos.remover(pendentes.get(k).turno.id);
    pendentes.set(k, { turno, cancelado: false, fase: "esperando" });
  }

  const comMeio = (t, r) => ({ ...r, noMeio: r.noMeio ?? (t.meio ?? []) });
  // The Continue store is always that of this interruption: without unread ones, that of an old interruption leaves (otherwise the next
  // Continue would carry old messages).
  const interrompido = async (t, motivo) => {
    const naoLidas = naoLidasDe(t.meio);
    if (naoLidas.length) turnos.guardarContinuar(t.dono, t.conversa, naoLidas);
    else turnos.apagarContinuar?.(t.conversa);
    return gravar(t, comMeio(t, { mensagem: motivo ? `${AVISO_INTERROMPIDO}\n\n${motivo}` : AVISO_INTERROMPIDO, interrompido: true, continuar: PEDIDO_CONTINUAR }));
  };
  // A finished turn (answered or stopped) leaves no Continue store: its notice is no longer the last speech.
  const parado = (t) => { turnos.apagarContinuar?.(t.conversa); return gravar(t, comMeio(t, { mensagem: PARADO, parado: true })); };
  const marcarSeguro = async (t, modo, lidas = []) => { try { await marcar(t, modo, lidas); } catch { /* without the line, the screen just does not say */ } };

  async function retomarUm(k, p) {
    const t = p.turno;
    const h = turnos.abrir({ ...t, retomadas: (t.retomadas ?? 0) + 1 }, t.id);
    // The turn with the current midway ones: those that arrived during the resume (aoMeio) go in, with the lida the resend gave.
    // Those from before the restart stay as they were: the note took them to a send that failed, and whoever had not read them still has not.
    const atual = () => {
      const antes = new Set((t.meio ?? []).map((m) => m.id));
      const novas = (h.dados().meio ?? []).filter((m) => m && !antes.has(m.id));
      return novas.length ? { ...t, meio: [...(t.meio ?? []), ...novas] } : t;
    };
    try {
      await durante(async () => {
        try {
          if ((t.retomadas ?? 0) >= maxRetomadas) return await interrompido(t, MOTIVO_DE_NOVO);
          if (!(agora() - (t.comecou ?? t.desde) <= tetoMs)) return await interrompido(t, MOTIVO_VELHO);
          if (t.motor === "openclaw") {
            let g = await lerGateway(t);
            if (g.estado === "rodando") {
              await marcarSeguro(t, "seguiu");
              while (g.estado === "rodando" && !p.cancelado && agora() - t.desde < esperaGatewayMs) { await esperar(intervaloMs); g = await lerGateway(t); }
            }
            // Still running (passed the cap, or Stop): the turn is aborted on the gateway before anything new. The CLI one, by stopping
            // the scope; the WebSocket one (and the CLI's that did not stop), by the session chat.abort.
            if (g.estado === "rodando") {
              if (t.unidade) await pararUnidade(t.unidade);
              try { await abortarNoGateway(t); } catch { /* best effort */ }
            }
            if (p.cancelado) return await parado(t);
            if (g.estado === "pronto") { turnos.apagarContinuar?.(t.conversa); return await gravar(t, comMeio(t, { mensagem: g.texto, modelo: g.modelo ?? t.escolha?.modelo ?? null, recuperada: true })); }
          }
          if (p.cancelado) return await parado(t);
          // Never two running on the same session: what was left of the dead dashboard leaves first. OpenClaw: the CLI scope (a stopped CLI
          // aborts the turn the gateway still had). Claude Code on desktop, without scope: the process by the stored pid.
          if (t.motor === "openclaw" && t.unidade) await pararUnidade(t.unidade);
          if (t.motor === "claude-code" && t.processo?.pid) await matarOrfao(t);
          const meioAntes = (t.meio ?? []).map((m) => ({ ...m, lida: true }));
          await marcarSeguro(t, "retomou", (t.meio ?? []).filter((m) => !m.lida).map((m) => m.id));
          p.fase = "rodando";
          const nota = [notaDoReinicio(t.meio ?? []), typeof t.nota === "string" && t.nota ? t.nota : null].filter(Boolean).join("\n");
          let r;
          for (let i = 0; ; i++) {
            const unidade = t.motor === "openclaw" ? `brain-chat-${randomUUID()}` : null;
            h.atualizar({ desde: agora(), ...(unidade && { unidade }) });
            try {
              r = await rodar({ ...t, ...(unidade && { unidade }) }, { nota, meioAntes, unidade, aoMeio: (meio) => h.atualizar({ meio }), aoProcesso: (processo) => h.atualizar({ processo }) });
              break;
            } catch (e) {
              // Passing 503: the gateway still starting, the conversation busy or no slot for claude. Waits and tries again; a Stop
              // pressed during the wait counts. The `fixo` 503 (no key, no login, expired login, refused key) does not pass by itself.
              if (e?.status === 503 && e.fixo !== true && i < tentativas && !p.cancelado) {
                await esperar(esperaTentativaMs);
                if (p.cancelado) return await parado(atual());
                continue;
              }
              throw e;
            }
          }
          turnos.apagarContinuar?.(t.conversa);
          return await gravar(t, comMeio(t, r));
        } catch (e) {
          if (p.cancelado || e?.status === 499 || e?.cancelado) return await parado(atual());
          log(`Painel: não retomei o turno da conversa ${t.conversa}: ${e?.message ?? e}`);
          // The reason goes to the notice when it is a sentence for the owner: every 4xx, and a 5xx with a product sentence (`paraODono`).
          return await interrompido(atual(), e?.status && (e.status < 500 || e.paraODono === true) ? e.message : null);
        }
      });
    } catch (e) {
      log(`Painel: o turno da conversa ${t.conversa} não foi gravado depois de retomar: ${e?.message ?? e}`);
    } finally {
      h.fechar();
      pendentes.delete(k);
    }
  }

  return {
    // The turns this start found; the screen shows them as in progress until the resume ends.
    andamento(dono) {
      return [...pendentes.values()].filter(({ turno: t }) => t.dono === dono).map(({ turno: t }) => ({
        conversa: t.conversa.toLowerCase(), texto: t.texto ?? "", desde: t.comecou ?? t.desde, retomando: true,
        ...(t.agente && { agente: t.agente }), ...(typeof t.skill === "string" && { skill: t.skill }), ...(t.anexos?.length && { anexos: t.anexos }),
        ...(t.motor === "claude-code" && { claudeCode: true }), ...(t.modelo && { modelo: t.modelo }), ...(t.escolha?.modelo && { modelo: t.escolha.modelo }),
        ...(t.esforco && { esforco: t.esforco }), ...(t.escolha?.esforco && { esforco: t.escolha.esforco }), ...(t.projeto && { projeto: t.projeto }), ...(t.conta && { conta: t.conta }),
      }));
    },
    // The stop button before the resend starts (after that the engine stops). Returns whether there was something to stop.
    cancelar(dono, conversa) {
      const p = pendentes.get(chave(dono, conversa));
      if (!p || p.cancelado) return false;
      p.cancelado = true;
      return true;
    },
    // A conversation this start is still resuming: the route does not open another turn in it (two would run on the same session).
    ocupada: (dono, conversa) => pendentes.has(chave(dono, conversa)),
    quantos: () => pendentes.size,
    // On start, after stopping the orphan scopes. Each conversation goes on its own.
    retomar: () => Promise.all([...pendentes].map(([k, p]) => retomarUm(k, p))),
  };
}

// The `claude` the dead dashboard left running, on desktop (without systemd the child does not die with the dashboard). Before killing,
// checks the pid is still that claude: the command line has "claude" and the session id (the conversation, in --resume or
// --session-id). A pid reused by another process does not pass. Waits for it to vanish, so two never run on the same session.
// Returns "sem-pid", "acabou", "outro", "matou" or "nao-morreu". `nome`: what to look for instead of "claude" (the card check).
export async function matarClaudeOrfao({ pid, marca, nome = 'claude', plataforma = process.platform, linhaDe = linhaDoProcesso, matar = matarPorPid, esperar = (ms) => new Promise((ok) => setTimeout(ok, ms)), tentativas = 25 }) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || typeof marca !== "string" || !marca) return "sem-pid";
  const linha = await linhaDe(pid, plataforma);
  if (!linha) return "acabou";
  const l = linha.toLowerCase();
  if (!l.includes(nome) || !l.includes(marca.toLowerCase())) return "outro";
  matar(pid, plataforma);
  for (let i = 0; i < tentativas; i++) {
    const ainda = await linhaDe(pid, plataforma);
    if (!ainda || !ainda.toLowerCase().includes(marca.toLowerCase())) return "matou";
    await esperar(200);
  }
  return "nao-morreu";
}

// The pid's command line, or null if there is no process. Linux: /proc; macOS: ps; Windows: CIM through PowerShell.
export function linhaDoProcesso(pid, plataforma = process.platform) {
  if (plataforma === "linux") {
    try { return readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim() || null; } catch { return null; }
  }
  const [cmd, args] = plataforma === "win32"
    ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`]]
    : ["ps", ["-p", String(Number(pid)), "-o", "command="]];
  return new Promise((ok) => execFile(cmd, args, { timeout: 15_000, windowsHide: true }, (erro, saida) => ok(erro ? null : String(saida).trim() || null)));
}

// The claude without scope was born leader of its own group on POSIX (execucao.mjs): the signal goes to the group. Windows: the tree by pid.
function matarPorPid(pid, plataforma = process.platform) {
  try {
    if (plataforma === "win32") execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => {});
    else { try { process.kill(-pid, "SIGKILL"); } catch { process.kill(pid, "SIGKILL"); } }
  } catch { /* had already ended */ }
}
