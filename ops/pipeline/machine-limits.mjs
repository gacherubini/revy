// How much this computer takes at once: tasks writing code (light), heavy turns (tests and browser) and `claude` processes.
// The single calculation: the card queue, the heavy turn (heavy-turn.mjs) and the `claude` slots read it, and none redoes it. Pure.
import { GB, RESERVA, cabeMais } from "./resources.mjs";

// PRELIMINARY: estimates, not the measurement the plan asks for. One sample so far, with no tests or browser in it, read on
// 26 Dec 2026 on a Linux server with 7.6 GiB and 4 cores, `claude` running: one working `claude` scope at 167 MB, peak 273 MB. Services at
// rest: gateway 1.8 GB (peak 3.0), dashboard 0.6 GB (peak 0.75), browser 0.36 GB. On a Windows PC, 23 Dec: 0.3 to 0.7 GB per claude.
// ops/operations/measure-memory.mjs reads the real peaks; the measurement may lower the results below, never raise them past the targets
// (16 GB: 4 to 5 tasks and 1 or 2 heavy; 32 GB: 8 or more and 3 or 4 heavy).
const PARA_O_SISTEMA = 4; // GB: system, gateway, dashboard, database and shared browser
export const POR_TAREFA = 1.5 * GB; // the light-task cost: two `claude` at the largest peak seen (0.7), because the review runs both sides together
const POR_PESADA_GB = 2.5; // GB: the memory cap each check has on Linux with systemd (CLAUDE_MEMORIA_MAX)
const POR_GRUPO = 6; // GB beyond the system's for each heavy turn: its own 2.5, and the rest for light tasks
const NUCLEOS_POR_PESADA = 2; // each check already runs 2 test files together
const MAX_TAREFAS = 10;
// Besides the tasks: one slot for the chat and one for the stage with the owner.
const VAGAS_A_MAIS = 2;
// The most `claude` processes the calculation can ask for: what CLAUDE_PROCESSOS_MAX accepts by hand (slots.mjs).
export const MAX_PROCESSOS = MAX_TAREFAS + VAGAS_A_MAIS;

// The switch for 2 tasks with 1 heavy turn on an 8 GB computer. OFF until the real measurement leaves 1.5 GB free with 2 tasks and 1
// testing, without swap growing or a process killed. Turning it on changes only computers the calculation gives 1 task and that have 8 GB.
export const DUAS_TAREFAS_COM_8_GB = false;

// limitesDaMaquina({ total, nucleos }, { teto }) -> { tarefas, pesadas, processos }
// `teto` is the task cap written by hand (freios.processos); without a valid one, the computer decides. Without a reading, 1 and 1.
export function limitesDaMaquina(medida, { teto, duasCom8 = DUAS_TAREFAS_COM_8_GB } = {}) {
  const lido = medida?.total > 0 && Number.isFinite(medida.total) && medida.nucleos > 0 && Number.isFinite(medida.nucleos);
  let tarefas = 1, pesadas = 1;
  if (lido) {
    // The system keeps a piece for itself: a server sold as 8 GB reports about 7.6, and a 16 GB one about 15.x. Rounding up gives the size sold.
    const gb = Math.ceil(medida.total / GB), sobra = gb - PARA_O_SISTEMA, grupos = Math.max(1, sobra / POR_GRUPO);
    // `grupos` keeps its fraction here: rounded, a 16 GB computer would get fewer tasks than a 15 GB one. Cores stay out of the tasks.
    tarefas = Math.min(MAX_TAREFAS, Math.max(duasCom8 && gb >= 8 ? 2 : 1, Math.floor((sobra - grupos * POR_PESADA_GB) / (POR_TAREFA / GB))));
    pesadas = Math.max(1, Math.min(Math.floor(grupos), Math.floor(medida.nucleos / NUCLEOS_POR_PESADA)));
  }
  if (Number.isInteger(teto) && teto >= 1) tarefas = Math.min(tarefas, teto);
  return { tarefas, pesadas, processos: tarefas + VAGAS_A_MAIS };
}

const POR_PESADA = POR_PESADA_GB * GB;
// Above this the computer is already busy with something else (0 to 1).
const CPU_OCUPADA = 0.7;
// Is there room now for one more heavy turn, besides those already out? `recentes`: turns that left so little ago that the measure does not show
// their memory yet. Without a measure, no. On Linux with systemd each process has a memory cap, so an overflow dies alone; Windows and Mac have no
// such cap, and this check at the moment is what protects the computer.
export const cabeOutraPesada = (medida, { recentes = 0 } = {}) =>
  cabeMais(medida, 1 + recentes, { cada: POR_PESADA, reserva: RESERVA }) && Number.isFinite(medida.cpu) && medida.cpu <= CPU_OCUPADA;
