// A notice vanishing by itself (toast): the dashboard's one way to say something worked. A field error stays by the field.
// The `.toast` style lives in casca.css; the container is a `role="status"` for screen readers to announce text and action.
// `acao` ({ texto, fazer }) puts a button on the notice (Undo); with the mouse over or focus on it, the deadline stops and,
// when both leave, restarts.
// `aoSumir(motivo)` runs when the notice goes away without the action: 'prazo', or 'saida' when the page leaves or tab hides
// (encerrarPendentes: who writes then uses fetch with keepalive, since the page may not return).
// `focar`: if focus got lost (the delete button left the screen), goes to the action button; this focus does not stop the deadline.
// `voltarFoco()`: returns the element getting focus when the notice leaves with focus inside.
// A notice with `aoSumir` keeps something pending (delete Undo): it is not replaced. What arrives while on screen
// waits in queue and appears after, in order; without pending, the new replaces the previous at once, unless focus
// is inside (the bell "See"): then the new also waits, so focus does not fall on body.
let atual = null;
let pendente = false;
const fila = [];

export function mostrarAviso(texto, opcoes = {}) {
  if (pendente || fila.length || document.getElementById('avisos')?.contains(document.activeElement)) { fila.push([texto, opcoes]); return; }
  mostrar(texto, opcoes);
}

// Leaving the page or hiding the tab closes the Undo window: what was pending (on screen and queue) writes now.
export function encerrarPendentes() {
  const naFila = fila.filter(([, o]) => o.aoSumir);
  fila.splice(0, fila.length, ...fila.filter(([, o]) => !o.aoSumir));
  if (pendente) atual?.('saida');
  for (const [, o] of naFila) o.aoSumir('saida');
}
if (typeof document !== 'undefined') {
  addEventListener('pagehide', encerrarPendentes);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') encerrarPendentes(); });
}

function andar() {
  const proximo = fila.shift();
  if (proximo) mostrar(...proximo);
}

// The container is born with the module, before the first notice: screen readers often mute the first change of a
// live region created with it.
function caixaDeAvisos() {
  let caixa = document.getElementById('avisos');
  if (!caixa) {
    caixa = document.createElement('div'); caixa.id = 'avisos';
    caixa.setAttribute('role', 'status'); caixa.setAttribute('aria-live', 'polite');
    document.body.append(caixa);
  }
  return caixa;
}
if (typeof document !== 'undefined' && document.body) caixaDeAvisos();

function mostrar(texto, { ms = 2600, acao, aoSumir, focar, voltarFoco } = {}) {
  const caixa = caixaDeAvisos();
  // With a modal dialog open (routine sheet), only the top layer shows: the container becomes popover and rises above it.
  if ('popover' in caixa) {
    caixa.popover ||= 'manual';
    if (caixa.matches(':popover-open') && document.querySelector('dialog:modal')) caixa.hidePopover();
    if (!caixa.matches(':popover-open')) caixa.showPopover();
  }
  atual?.('trocado');
  caixa.querySelector('.toast')?.remove();
  const t = document.createElement('div'); t.className = 'toast';
  const frase = document.createElement('span'); frase.className = 'toast-texto'; frase.textContent = texto;
  t.append(frase);
  let prazo, b, nosso = false;
  const sumir = (motivo) => {
    if (!t.isConnected) return;
    const tinhaFoco = t.contains(document.activeElement);
    clearTimeout(prazo); t.remove();
    if (atual === sumir) { atual = null; pendente = false; }
    if (motivo !== 'acao') aoSumir?.(motivo);
    if (tinhaFoco && motivo !== 'acao') voltarFoco?.()?.focus();
    if (motivo !== 'trocado') andar();
  };
  const esperar = () => { clearTimeout(prazo); prazo = setTimeout(() => sumir('prazo'), ms); };
  if (acao) {
    b = document.createElement('button'); b.type = 'button'; b.className = 'toast-acao'; b.textContent = acao.texto;
    b.addEventListener('click', () => { sumir('acao'); acao.fazer(); });
    t.append(b);
  }
  // The deadline stops while the mouse is over or the person's focus is inside, and restarts when both end.
  // Focus set by code (`focar`) does not count: otherwise, after deleting with mouse, the notice never left.
  // Only mouse over holds: on touch, the emulated mouseenter would only leave on the next outside tap.
  let mouse = false, foco = false;
  const marcar = (m, f) => {
    const antes = mouse || foco; mouse = m; foco = f;
    if (antes && !(mouse || foco)) esperar(); else if (!antes && (mouse || foco)) clearTimeout(prazo);
  };
  t.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') marcar(true, foco); });
  t.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') marcar(false, foco); });
  t.addEventListener('focusin', () => { if (!nosso) marcar(mouse, true); });
  t.addEventListener('focusout', (e) => { if (!t.contains(e.relatedTarget)) marcar(mouse, false); });
  caixa.append(t); atual = sumir; pendente = !!aoSumir; esperar();
  if (b && focar && (!document.activeElement || document.activeElement === document.body)) { nosso = true; b.focus(); nosso = false; }
}
