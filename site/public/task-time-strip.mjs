// The time strip of the task popup: where the time of a task went, one block per piece, width = time. Choosing a block stands
// that role's character on it. The pieces come ready from the server (ops/pipeline/time-strip.mjs). One strip lives as long as
// the popup shows its task: every re-read updates it in place, so focus, the chosen block and the replay survive.
import { tx } from './language.mjs';
import { tempoEmPalavras } from './steps-rail.mjs';
import { el, icone, rosto } from './task-actions.mjs';
import { nomeDoPapel } from './task-shape.mjs';
import { TIME, classeDoPapel } from './dev-team.mjs';

const ROLES = ['pm', 'designer', 'you', 'dev', 'reviewer', 'qa'];
const STEP = 600; // ms on each piece while playing it again
const roleOf = (papel) => (papel === 'seguranca' ? 'reviewer' : papel);
const roleName = (role) => (role === 'you' ? tx('Você') : nomeDoPapel(role));
const colour = (role) => (role === 'you' || role === 'idle' ? `ts-${role}` : classeDoPapel(role));
const WHAT = {
  grill: tx('Entendeu o pedido'), plan: tx('Escreveu o plano'), design: tx('Desenhou a tela'), code: tx('Escreveu o código'),
  'fix-review': tx('Corrigiu o que a revisão achou'), 'fix-qa': tx('Corrigiu o que o teste achou'), 'fix-tests': tx('Corrigiu os testes'), fix: tx('Fez o que você pediu'),
  review: tx('Revisou o código'), 'review-ok': tx('Aprovou'), 'review-back': tx('Achou algo e devolveu'), qa: tx('Testou como um usuário'), 'qa-ok': tx('Aprovou'), 'qa-back': tx('Achou um problema e devolveu'),
  approval: tx('O plano esperou o seu sim'), answer: tx('Esperou a sua resposta'),
  queue: tx('Na fila'), paused: tx('Parado por você'), limit: tx('Esperando o limite de uso voltar'), stuck: tx('Parado, esperando você retomar'), crash: tx('Interrompido'), turn: tx('Esperou a vez de testar'),
};
const WAITING = { approval: tx('O plano espera o seu sim'), answer: tx('Esperando a sua resposta') };

function whatOf(p, c, open) {
  if (open) return p.role === 'you' ? WAITING[p.what] : c.progresso?.frase || WHAT[p.what] || '';
  if (p.what !== 'part') return WHAT[p.what] ?? '';
  const { from, to, total } = p.parts;
  return from === to ? tx`Parte ${from} de ${total}` : to === from + 1 ? tx`Partes ${from} e ${to} de ${total}` : tx`Partes ${from} a ${to} de ${total}`;
}
// The two numbers add up to the total shown above them.
function split(p) {
  const total = Math.round((p.to - p.from) / 60_000);
  if (p.writing == null || total < 1) return '';
  const writing = Math.min(total, Math.round(p.writing / 60_000));
  return tx`${writing} min escrevendo, ${total - writing} min testando`;
}

export function createTimeStrip() {
  const total = el('b', { class: 'ts-sum' }), replay = el('button', { class: 'ta-bt cheio ts-replay', on: { click: play } }, icone('passar'), tx('Passar de novo'));
  const who = el('div', { class: 'ts-who', 'aria-hidden': 'true' }), say = el('div', { class: 'ts-say' }), stage = el('div', { class: 'ts-stage' }, who, say);
  const track = el('div', { class: 'ts-track', role: 'slider', tabindex: '0', 'aria-label': tx('Para onde foi o tempo'), 'aria-valuemin': '1' });
  const roles = el('ul', { class: 'ts-roles' });
  const node = el('section', { class: 'ts', 'aria-label': tx('Etapas') }, el('div', { class: 'ts-total' }, total, replay), stage, track, roles);
  let c = null, data = null, chosen = null, timer = 0, shown = '', drawn = '';

  // The chosen piece is kept by when it began: it holds while the task runs and new pieces arrive.
  function index() {
    const list = data.pieces, i = chosen === null ? -1 : list.findIndex((p) => p.from === chosen);
    if (i >= 0) return i;
    if (data.running) return list.length - 1;
    // Nothing chosen yet: the longest wait for the owner, or else the longest piece.
    const waits = list.filter((p) => p.role === 'you'), pool = waits.length ? waits : list.filter((p) => p.role !== 'idle');
    return list.indexOf(pool.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a)));
  }
  function choose(i, hop) {
    const at = Math.max(0, Math.min(data.pieces.length - 1, i));
    chosen = data.pieces[at].from;
    paint(hop);
  }
  function paint(hop = false) {
    const i = index(), p = data.pieces[i], open = data.running && i === data.pieces.length - 1;
    const long = tempoEmPalavras(p.to - p.from), working = p.role !== 'you' && p.role !== 'idle';
    const head = working ? `${roleName(p.role)}, ${long}` : long, lines = [whatOf(p, c, open), split(p)].filter(Boolean);
    const text = [head, ...lines].join('\n');
    if (text !== shown) { shown = text; say.replaceChildren(el('b', {}, head), ...lines.map((l) => el('span', {}, l))); }
    track.setAttribute('aria-valuenow', String(i + 1));
    track.setAttribute('aria-valuetext', [p.role === 'you' ? roleName('you') : '', head, ...lines].filter(Boolean).join(', '));
    if (who.dataset.role !== p.role) {
      who.dataset.role = p.role;
      who.replaceChildren(...(working ? [el('img', { alt: '', src: `/characters/${TIME[p.role].personagem}.png` })] : p.role === 'you' ? [el('i', {}, roleName('you'))] : []));
    }
    if (hop && !matchMedia('(prefers-reduced-motion:reduce)').matches) { who.classList.remove('hop'); void who.offsetWidth; who.classList.add('hop'); }
    [...track.children].forEach((b, k) => { b.classList.toggle('chosen', k === i); b.classList.toggle('ahead', Boolean(timer) && k > i); });
    place();
  }
  // Puts the character on the chosen block and the text on the side with room. Without a character (`so`), the text starts at the block's edge.
  function place() {
    const b = track.querySelector('.chosen'), width = track.clientWidth;
    if (!b || !width) return;
    const x = b.offsetLeft - track.offsetLeft + b.offsetWidth / 2, half = who.offsetWidth / 2, alone = !who.firstChild;
    stage.style.setProperty('--x', `${Math.round(alone ? x : Math.max(half, Math.min(width - half, x)))}px`);
    stage.style.setProperty('--meia', `${b.offsetWidth / 2}px`); stage.classList.toggle('so', alone);
    stage.classList.toggle('left', x > width * 0.56);
  }
  new ResizeObserver(place).observe(track);

  function stop() {
    if (!timer) return;
    clearInterval(timer); timer = 0;
    paint();
  }
  function play() {
    stop();
    let i = 0;
    timer = setInterval(() => { if (!node.isConnected || ++i >= data.pieces.length) return stop(); choose(i, true); }, STEP);
    choose(0, true);
  }
  const nearest = (x) => {
    let best = 0, far = Infinity;
    [...track.children].forEach((b, i) => { const r = b.getBoundingClientRect(), d = Math.max(0, r.left - x, x - r.right); if (d < far) { far = d; best = i; } });
    return best;
  };
  track.addEventListener('pointerdown', (e) => { stop(); choose(nearest(e.clientX), true); });
  track.addEventListener('pointermove', (e) => {
    if (timer || (e.pointerType !== 'mouse' && !e.buttons)) return;
    const i = nearest(e.clientX);
    if (i !== index()) choose(i);
  });
  track.addEventListener('keydown', (e) => {
    const to = { ArrowRight: () => index() + 1, ArrowUp: () => index() + 1, ArrowLeft: () => index() - 1, ArrowDown: () => index() - 1, Home: () => 0, End: () => data.pieces.length - 1 }[e.key];
    if (!to) return;
    e.preventDefault(); stop(); choose(to(), true);
  });

  // One item per role of this task's path: it says what the old row of stages said.
  function paintRoles(path) {
    const last = data.pieces.at(-1);
    const items = ROLES.map((role) => {
      const time = data.pieces.filter((p) => p.role === role).reduce((s, p) => s + p.to - p.from, 0);
      const steps = path.filter((e) => e.id !== 'pr' && roleOf(e.papel) === role);
      const now = role === 'you' ? data.running && last.role === 'you'
        : path.some((e) => e.estado === 'agora' && roleOf(e.papel) === role && (e.id !== 'pr' || c.estado === 'fazendo'));
      if (!time && !steps.length && !now) return null;
      const started = time > 0 || now || steps.some((e) => e.estado !== 'falta');
      return { role, now, started, time: time ? tempoEmPalavras(time) : '' };
    }).filter(Boolean);
    const key = JSON.stringify(items);
    if (key === drawn) return;
    drawn = key;
    roles.replaceChildren(...items.map((x) => el('li', { class: [x.role === 'you' ? 'ts-you' : classeDoPapel(x.role), x.now && 'now', !x.started && 'todo'].filter(Boolean).join(' '), 'aria-current': x.now ? 'step' : null },
      el('span', { class: 'ts-face', 'aria-hidden': 'true' }, x.role === 'you' ? el('i') : rosto(x.role, 34)), el('span', {}, el('b', {}, roleName(x.role)), x.time && el('small', {}, x.time)))));
  }

  return {
    node,
    stop,
    /** `card`: the task as /api/esteira/card sends it, with `timeStrip`; `path`: its stages (trilhaDaTarefa). */
    update(card, path) {
      c = card; data = card.timeStrip;
      const sum = tempoEmPalavras(data.total);
      if (total.textContent !== sum) total.textContent = sum;
      replay.hidden = data.running || data.pieces.length < 3;
      if (replay.hidden) stop();
      // Blocks are reused: the last one only grows.
      while (track.children.length > data.pieces.length) track.lastChild.remove();
      while (track.children.length < data.pieces.length) track.append(el('span', { 'aria-hidden': 'true' }));
      data.pieces.forEach((p, i) => {
        const b = track.children[i], kept = ['chosen', 'ahead'].filter((k) => b.classList.contains(k));
        b.className = [colour(p.role), ...kept].join(' ');
        b.style.setProperty('--g', String(p.to - p.from));
      });
      track.classList.toggle('many', data.pieces.length > 40);
      track.setAttribute('aria-valuemax', String(data.pieces.length));
      paintRoles(path);
      paint();
    },
  };
}
