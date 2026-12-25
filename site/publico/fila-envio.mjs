// Chat message queue: kept in localStorage (survives reload) and with an owner per tab, so two tabs
// open on the same conversation do not send the same item. No `window`/`document` here: `guardar` and clock come from outside.
// A tab without beat longer than this no longer exists: whoever opens the conversation adopts the items. Deliberately wide: a
// hidden tab has a throttled timer (about 1 per minute) and a suspended tab on a phone stops altogether.
const VIVA_MS = 180_000;

const lerJson = (guardar, chave) => { try { const t = guardar.getItem(chave); return t ? JSON.parse(t) : null; } catch { return null; } };

// Attachment going with the item: only the reference of the file uploaded to the server (name saved there, format and size),
// never the content. localStorage keeps this and nothing more; what comes crooked (another version, or hand-edited) stays out.
const NOME_SALVO = /^[\w.-]{1,120}$/;
export function anexosDoItem(lista) {
  if (!Array.isArray(lista)) return [];
  return lista
    .filter(a => a && typeof a.salvo === 'string' && NOME_SALVO.test(a.salvo))
    .map(a => ({ salvo: a.salvo, formato: typeof a.formato === 'string' ? a.formato.slice(0, 5).toLowerCase() : '', bytes: Number.isFinite(a.bytes) && a.bytes > 0 ? a.bytes : 0 }));
}
// The item as stored: id, text, skill, attachments (only the reference) and the owner tab.
// `id`: stable while the item exists (remove, edit and run now find it by it, not position, which another tab may
// change). An item returning to the queue (return, advance) keeps the id it had.
// `tarefa`: the task number the owner tied the message to (chat-tarefas.mjs).
// `continuar`: the interrupted notice's Continue (the server joins the midway ones the agent did not read).
const ID_DO_ITEM = /^[\w-]{1,64}$/;
const novoId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const itemGuardado = ({ id, texto = '', skill = null, anexos, continuar, tarefa } = {}, aba) => ({ id: typeof id === 'string' && ID_DO_ITEM.test(id) ? id : novoId(), texto: String(texto ?? ''), skill: skill ?? null, anexos: anexosDoItem(anexos), aba, ...(continuar === true && { continuar: true }), ...(Number.isSafeInteger(tarefa) && tarefa > 0 && { tarefa }) });

export function criarFilas({
  guardar = globalThis.localStorage,
  chave = id => `vb:fila:${id}`,
  chaveAba = a => `vb:fila-aba:${a}`,
  sessao = globalThis.sessionStorage,
  aba: abaFixa,
  agora = () => Date.now(),
} = {}) {
  const gravar = (k, v) => { try { guardar.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch { /* no space or blocked: the queue stays only in memory */ } };
  // Without usable localStorage the queue lives in memory, so the chat does not break.
  const memoria = new Map();
  const abrir = id => {
    const guardado = lerJson(guardar, chave(id)) ?? memoria.get(id);
    const itens = Array.isArray(guardado?.itens) ? guardado.itens.filter(i => i && typeof i === 'object').map(i => ({ ...i, anexos: anexosDoItem(i.anexos) })) : [];
    // `parada`: false, true (a send failed) or 'parar' (the owner pressed Stop: the queue waits for them to tap Run now or send another).
    return { itens, parada: guardado?.parada === 'parar' ? 'parar' : Boolean(guardado?.parada) };
  };
  const salvar = (id, fila) => {
    memoria.set(id, fila);
    if (!fila.itens.length) { memoria.delete(id); try { guardar.removeItem(chave(id)); } catch { /* ok */ } return; }
    gravar(chave(id), fila);
  };
  // Beat: {t, nonce, saiu}. Plain text (only the number) also counts.
  const batidaDe = outra => {
    const b = lerJson(guardar, chaveAba(outra));
    return typeof b === 'number' ? { t: b } : (b ?? {});
  };
  const viva = outra => { const { t } = batidaDe(outra); return Number.isFinite(t) && t > 0 && agora() - t <= VIVA_MS; };
  // The tab id stays in sessionStorage: reload keeps the id (the queue is its again at once), another tab does not
  // share it. "Duplicate tab" copies sessionStorage: if the id's beat is recent, from another load and the tab did not say
  // it left (pagehide), there are two live tabs with the same id, and this one gets a new id.
  const nonce = globalThis.crypto?.randomUUID?.() ?? String(Math.random());
  const aba = abaFixa ?? (() => {
    let id = null;
    try { id = sessao.getItem('vb:fila-aba-id'); } catch { /* without sessionStorage */ }
    if (id) { const b = batidaDe(id); if (viva(id) && b.nonce && b.nonce !== nonce && !b.saiu) id = null; }
    id ??= novoId();
    try { sessao.setItem('vb:fila-aba-id', id); } catch { /* ok */ }
    return id;
  })();
  // Reads the queue already with dead tabs' items adopted by this one. An item without id (from before ids) gets one and the queue is rewritten,
  // so the id is the same on the next read and in other tabs.
  const ler = id => {
    const fila = abrir(id);
    let mudou = false;
    const vivas = new Map();
    for (const item of fila.itens) {
      if (typeof item.id !== 'string' || !ID_DO_ITEM.test(item.id)) { item.id = novoId(); mudou = true; }
      if (item.aba === aba) continue;
      if (!vivas.has(item.aba)) vivas.set(item.aba, item.aba ? viva(item.aba) : false);
      if (!vivas.get(item.aba)) { item.aba = aba; mudou = true; }
    }
    if (mudou) salvar(id, fila);
    return fila;
  };
  const bater = (saiu = false) => gravar(chaveAba(aba), { t: agora(), nonce, saiu });
  bater();

  return {
    aba,
    bater: () => bater(),
    // Page leaving (reload or close): the next load with this id can reassume the queue without waiting.
    sair: () => bater(true),
    // `antesDe`: ids of items that came after this one (Edit returns the item to its place). Enters before the first still
    // in the queue; none left (already ran or left), goes to the end, which is its place among what remained.
    por(id, item, { antesDe = [] } = {}) {
      const fila = ler(id);
      const ids = new Set(antesDe);
      const i = ids.size ? fila.itens.findIndex(x => ids.has(x.id)) : -1;
      if (i < 0) fila.itens.push(itemGuardado(item, aba)); else fila.itens.splice(i, 0, itemGuardado(item, aba));
      salvar(id, fila);
    },
    // Back to the front and queue stops: the send failed and the person decides whether to go on.
    devolver(id, item) {
      const fila = ler(id);
      fila.itens.unshift(itemGuardado(item, aba));
      fila.parada = true;
      salvar(id, fila);
    },
    // Enters the front without stopping the queue: it is "Now", which leaves as soon as the stopped reply arrives.
    adiantar(id, item) {
      const fila = ler(id);
      fila.itens.unshift(itemGuardado(item, aba));
      salvar(id, fila);
    },
    // Removes the first item, if it is this tab's and the queue is not stopped.
    proxima(id) {
      const fila = ler(id);
      if (fila.parada || !fila.itens.length || fila.itens[0].aba !== aba) return null;
      const [item] = fila.itens.splice(0, 1);
      salvar(id, fila);
      return item;
    },
    itens: id => ler(id).itens.map(i => ({ ...i, anexos: i.anexos.map(a => ({ ...a })) })),
    // Removes the item by its id. No longer exists (another tab sent, removed or edited it): does nothing and returns null.
    tirar(id, idDoItem) {
      const fila = ler(id);
      const i = fila.itens.findIndex(x => x.id === idDoItem);
      if (i < 0) return null;
      const [item] = fila.itens.splice(i, 1);
      if (!fila.itens.length) fila.parada = false;
      salvar(id, fila);
      return item;
    },
    // The localStorage key of a conversation's queue: the page listens to its `storage` to redraw when another tab changes.
    chaveDe: id => chave(id),
    retomar(id) { const fila = ler(id); fila.parada = false; salvar(id, fila); },
    // Holds the queue without touching items. `motivo` 'parar': the owner's Stop; another value: a send failed. An empty queue keeps
    // nothing (nothing to hold).
    parar(id, motivo = true) { const fila = ler(id); fila.parada = motivo === 'parar' ? 'parar' : true; salvar(id, fila); },
    parada: id => { const fila = ler(id); return fila.itens.length > 0 && Boolean(fila.parada); },
    // Why the queue stopped: 'parar', 'erro' or null (moving, or empty).
    motivoDaParada: id => { const fila = ler(id); return fila.itens.length && fila.parada ? (fila.parada === 'parar' ? 'parar' : 'erro') : null; },
  };
}

// What a key means in the field: 'fila' (Enter with conversation busy), 'agora' (Esc without queue, or Ctrl/Cmd+C
// without selected text with conversation busy: stop and send now), 'mostrar'/'esconder' (Esc with queue: the "Run now"
// button on the first item, as in Claude), or null.
export function atalhoDeEnvio(e, { selecionado = false, ocupada = false, temFila = false, mostrando = false } = {}) {
  if (e.isComposing) return null;
  if (e.key === 'Escape') return temFila ? (mostrando ? 'esconder' : 'mostrar') : 'agora';
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'c' || e.key === 'C')) return ocupada && !selecionado ? 'agora' : null;
  if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) return ocupada ? 'fila' : null;
  return null;
}

// Queue item that hit the conversation still answering (503 "still answering": the previous turn closes lint, test
// and merge after Claude finishes). Not the item's failure: returns to the front and tries again, without stopping the queue.
export const MAX_TENTATIVAS_OCUPADA = 12;
export const ESPERA_OCUPADA_MS = 5000;
// By the server's code, never by the sentence: it comes in the person's language.
export const ehConversaOcupada = e => e?.codigo === 'chat-busy';
// A message or card answer sent while the previous reply was still being saved: tries again on its own for a few seconds.
export const CLOSING_TRIES = 4;
export const CLOSING_WAIT_MS = 1500;
// `tentativas`: how many times this item already returned for this. Past the maximum, falls to the previous behavior (stop the queue).
export const tentarDeNovo = (e, tentativas) => ehConversaOcupada(e) && tentativas < MAX_TENTATIVAS_OCUPADA;

// Card conversation: the message already entered the stage and the agent reads it between steps. `espera` is { fim }; returns true when
// events show it read: a step ended after the send and the agent then did something else.
// `espera.parou` (Esc): it already stopped; the wait is for the answer, its first speech.
export function jaLeu(espera, eventos) {
  if (espera.parou) return (eventos ?? []).some((e) => e.tipo === 'texto' || e.tipo === 'pergunta' || e.tipo === 'etapa');
  return ondeLeu(espera, eventos) >= 0;
}
// Where it read: the index of the event showing the read (what it did after reading), or -1. The read goes right before it: what
// came before stays in the block above the message, the rest below (card 21: the right order from the first frame).
export function ondeLeu(espera, eventos) {
  for (const [i, e] of (eventos ?? []).entries()) {
    if (e.tipo === 'passo' && e.fase === 'fim') espera.fim = true;
    else if (e.tipo === 'inicio' || e.tipo === 'etapa' || e.tipo === 'pergunta') return i;
    else if (espera.fim && ['passo', 'texto', 'pensamento'].includes(e.tipo)) return i;
  }
  return -1;
}
