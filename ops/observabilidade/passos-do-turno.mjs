// The step by step of a reply for the Monitor screen, taken from the conversation step file (ops/agente/passos.mjs). Only the closed-list
// name, when it started, how long it took and whether it worked leave: request, output, text and thinking stay on the server.
import { lerTurnos } from "../agente/passos.mjs";
import { mascarar } from "../comum/mascara.mjs";
import { fraseDoPasso } from "../../site/publico/cartao.mjs";
import { fimDaSaida, juntar, novoPassos } from "../../site/publico/passos.mjs";

// The reply record and the file's `inicio` are written at slightly different times.
const FOLGA_MS = 5000;
const BYTES_DO_ERRO = 290; // with the cut's "…", up to 300 characters

function doArquivo(estado, { sessao, quando, duracao }) {
  const de = Date.parse(quando), ate = de + (duracao ?? 0);
  const perto = lerTurnos(estado, sessao, { limite: Infinity, abertos: true })
    .filter((t) => t.desde <= ate + FOLGA_MS && (t.fim ?? t.eventos.at(-1).t) >= de - FOLGA_MS);
  return perto.sort((a, b) => Math.abs(a.desde - de) - Math.abs(b.desde - de))[0] ?? null;
}

// The label may carry an agent or skill name: here the generic list name counts.
const nomeDo = (rotulo) => (/^(Perguntei|Não consegui perguntar) ao /.test(rotulo) ? "Perguntando a um agente" : rotulo.startsWith("Usando a skill ") ? "Seguindo um procedimento" : fraseDoPasso(rotulo));

/** `turno`: { sessao, quando, duracao, resultado } (umTurno, in leitura.mjs). `comErro`: the conversation belongs to the asker, and the step that
 * failed carries the end of the output, masked. null: the file no longer has this reply. */
export function passosDoTurno(estado, turno, { comErro = false } = {}) {
  const t = doArquivo(estado, turno);
  if (!t) return null;
  const { passos, modelos } = juntar(novoPassos(), t.eventos);
  const fim = t.fim ?? Math.max(t.desde + (turno.duracao ?? 0), t.eventos.at(-1).t), fechou = new Map(t.eventos.filter((e) => e.tipo === "passo" && e.fase === "fim").map((e) => [e.id, e.t]));
  // What stayed open lasted until the end of the reply, and is only an error if it failed.
  const item = (nome, tipo, { desde = t.desde, ms }, aberto, ok) => ({ nome, tipo, desde: Math.max(0, desde - t.desde), ms: Math.max(0, aberto ? fim - desde : ms ?? 0), ok: aberto ? turno.resultado !== "falhou" : ok });
  return [
    ...(modelos ?? []).map((m) => item("Pensando", "modelo", m, m.ms === undefined, true)),
    ...passos.filter((p) => typeof p.rotulo === "string" && !p.divisor).map((p) => {
      const ok = p.ok !== false || Boolean(p.sim); // barred waiting for the yes is not a failure
      const passo = item(nomeDo(p.rotulo), "ferramenta", { desde: p.desde, ms: p.ms ?? (fechou.get(p.id) ?? 0) - (p.desde ?? 0) }, p.ok === undefined, ok);
      const erro = comErro && !ok && p.saida ? fimDaSaida(mascarar(p.saida), { bytes: BYTES_DO_ERRO }) : "";
      return erro ? { ...passo, erro } : passo;
    }),
  ].sort((a, b) => a.desde - b.desde);
}
