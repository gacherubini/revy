// The messages the owner sends with Claude Code working, on the server side: the chat (claude-code.mjs, enviar) and the card
// stage (claude-code.mjs, rodarEtapa) use this same follow-up, so the reply arrives the same way in both.
//
// The turn becomes a line (partes-do-turno.mjs): the tools, the texts between them and where each message was read, with what it
// had just written (`parcial`). With it:
// - the short thought written after reading the message, followed by a tool without text, becomes the reply (`evento` returns the
//   `texto` that goes before the tool). On 21 Dec Opus answered only in the thinking block, which the owner does not see;
// - the message read and left unanswered (semRespostaNoMeio) gets, once, the CUTUCADA reminder through stdin;
// - `caladas()` says, at the end, which one is still unanswered (the caller runs the short turn RESPONDA_O_MEIO).
//
// `mensagens()`: the midway messages, { id, texto, lida } (`lida` is marked here). `controle()`: that of the live process, with
// `enviar(texto, id)`, or null. `pode()`: false when the reminder must not go out (stopping, closing).
import { randomUUID } from 'node:crypto';
import { respostasDoMeio, semRespostaNoMeio } from '../publico/partes-do-turno.mjs';

// Goes with every message the owner sends with the turn in progress (mensagemNoMeio, on Claude Code and on the gateway): the work
// does not stop, but they need an answer soon, in text, before the next step. Without this Claude read the message and stayed silent until the end of the turn.
export const OUVIU_NO_MEIO = '[Painel: o dono mandou a mensagem acima enquanto você trabalhava. A sua próxima saída é a resposta a ela, em texto, curta e direta, antes de qualquer ferramenta: se é uma pergunta, a resposta; se é um pedido, em uma ou duas frases o que entendeu e o que vai fazer. Só depois siga o trabalho, já ajustado ao que ele disse. Se ele pediu para parar, pare e espere.]';
// The output the gateway (OpenClaw 2026.9.6, agent-core STEERING_TOOL_SKIP_MESSAGE) gives the tool it does not run because a
// new message entered the turn: the model sees it and calls again after answering. It is not a step of the agent.
export { PULOU_PARA_O_MEIO } from '../publico/passos.mjs';
// The same note on the gateway (agente.mjs), stronger: DeepSeek answered only in text and a text-only output closes the OpenClaw
// turn (production, 21 Dec 2026: "Nothing yet: ... I will check the root and read one by one" and none of the 7 files read). The
// answer and the next tool go in the same output; the continuation (CONTINUE_O_TRABALHO) remains as the guarantee.
export const OUVIU_NO_MEIO_GATEWAY = '[Painel: o dono mandou a mensagem acima enquanto você trabalhava. Responda a ela agora, em texto, curto e direto: se é uma pergunta, a resposta; se é um pedido, em uma ou duas frases o que entendeu e o que vai fazer. Na mesma saída, logo depois desse texto, já chame a próxima ferramenta do trabalho, ajustado ao que ele disse: responder não encerra o trabalho. Só não chame ferramenta se ele pediu para parar ou se o trabalho já terminou.]';

// It answered the midway message and the turn ended there, without any tool after the reading: the answer was the last output
// and the work the owner had asked for stopped halfway. Whoever runs the turn (claude-code.mjs and agente.mjs) runs one more, on the same
// session and in the same screen block, with this request; once per read message (paraContinuar). A reply that is only NADA_A_FAZER
// does not appear: the reply to the message stays as the final.
export const NADA_A_FAZER = '(nada a fazer)';
export const CONTINUE_O_TRABALHO = `[Painel: você respondeu ao dono. Agora siga o trabalho que ele tinha pedido antes, do ponto em que parou, já ajustado ao que ele disse. Se esse trabalho já tinha terminado, ou se ele pediu para parar, responda só: ${NADA_A_FAZER}.]`;
export const MAX_CONTINUACOES = 3;
export const soNadaAFazer = (texto) => String(texto ?? '').trim().toLowerCase().replace(/[.!*_`\s]+$/u, '').replace(/^[*_`\s]+/u, '') === NADA_A_FAZER;
// The messages read after the turn's last tool (items of partes-do-turno.mjs), without those that already had their
// continuation: empty when it called a tool after reading (went on by itself) or when nothing was read.
export function paraContinuar(itens, feitas = new Set()) {
  const lista = Array.isArray(itens) ? itens : [];
  const ultimoPasso = lista.findLastIndex((i) => i?.tipo === 'passo');
  return lista.slice(ultimoPasso + 1).filter((i) => i?.tipo === 'lida' && typeof i.id === 'string' && !feitas.has(i.id)).map((i) => i.id);
}

export const MAX_PENSAMENTO_RESPOSTA = 700;
export const CUTUCADA = (textos) => `[Painel: você leu a mensagem do dono e não respondeu: ${textos.map((t) => `"${t}"`).join('; ')}. O que você pensa não aparece para ele. Responda a ele agora, em texto, antes da próxima ferramenta.]`;
export const RESPONDA_O_MEIO = (textos) => `[Painel: o dono te perguntou no meio do trabalho e você não respondeu: ${textos.map((t) => `"${t}"`).join('; ')}. Responda agora, curto e direto.]`;

export function criarMeioDoTurno({ mensagens, controle, pode = () => true, novoId = randomUUID }) {
  const linha = [];
  let escrito = '', pensou = '';
  // Reminders already sent: reminder id -> message ids; `cutucadas`, the messages that already had theirs.
  const lembretes = new Map(), cutucadas = new Set();
  const lidas = () => new Map(mensagens().filter((m) => m.lida).map((m) => [m.id, m]));
  // The read ones that count (the one that returned as unread, the chat's semResposta, cuts nothing).
  const cortesValidos = () => { const ids = lidas(); return linha.filter((i) => i.tipo !== 'lida' || ids.has(i.id)); };
  const cutucar = () => {
    const c = controle();
    if (!c || !pode()) return;
    const porId = lidas();
    const caladas = semRespostaNoMeio(cortesValidos()).filter((x) => !cutucadas.has(x) && porId.get(x)?.texto?.trim());
    if (!caladas.length) return;
    const idl = novoId();
    if (c.enviar(CUTUCADA(caladas.map((x) => porId.get(x).texto.trim())), idl) !== true) return;
    for (const x of caladas) cutucadas.add(x);
    lembretes.set(idl, caladas);
  };
  return {
    // Each process event (fluxo.mjs). Returns the `texto` that goes before this event (the thought that becomes a reply), or null.
    evento(e) {
      if (e?.tipo === 'parcial') { if (typeof e.texto === 'string') escrito = e.texto; return null; }
      if (e?.tipo === 'pensamento') { if (typeof e.texto === 'string') pensou = e.texto.trim(); return null; }
      let antes = null;
      if (e?.tipo === 'texto' && typeof e.texto === 'string' && e.texto.trim()) linha.push({ tipo: 'texto', texto: e.texto });
      else if (e?.tipo === 'passo' && e.fase === 'inicio') {
        if (pensou && pensou.length <= MAX_PENSAMENTO_RESPOSTA && respostasDoMeio(cortesValidos()).esperando.length) {
          antes = { tipo: 'texto', texto: pensou, doPensamento: true };
          linha.push({ tipo: 'texto', texto: pensou });
        }
        linha.push({ tipo: 'passo' }); cutucar();
      }
      if (e?.tipo === 'texto' || (e?.tipo === 'passo' && e.fase === 'inicio')) { escrito = ''; pensou = ''; }
      return antes;
    },
    // The echo of a read message. Returns the message it just read (the caller writes the `lida` step), or null: the reminder
    // echo (from there on the message waits for an answer again), an unknown one or an already read one.
    leu(id) {
      if (lembretes.has(id)) { linha.push({ tipo: 'cutucada', ids: lembretes.get(id) }); lembretes.delete(id); pensou = ''; return null; }
      const m = mensagens().find((x) => x.id === id);
      if (!m || m.lida) return null;
      m.lida = true;
      linha.push({ tipo: 'lida', id, parcial: escrito }); escrito = ''; pensou = '';
      return m;
    },
    cortesValidos,
    // The read ones left unanswered, in order (with text).
    caladas() { const porId = lidas(); return [...new Set(semRespostaNoMeio(cortesValidos()))].map((x) => porId.get(x)).filter((m) => m?.texto?.trim()); },
  };
}
