// Dashboard sounds, made live with Web Audio (the same as the site's): send, reply and notice. Conversation and bell use
// this module. `decidir` is pure (when to play); `tocar` handles the browser: preference, gesture, microphone and other tabs.
const CHAVE = 'revy-sons', MEMORIA = 'revy-sons-vistos';
const NOTAS = { // [frequency, start in s, duration in s, volume]
  enviar: [[523, 0, .07, .11], [784, .045, .1, .1]],
  resposta: [[659, 0, .2, .12], [988, .085, .34, .1]],
  aviso: [[784, 0, .16, .13], [1047, .12, .16, .13], [1319, .24, .46, .12]],
};
const VALE = { resposta: 30_000, aviso: 5 * 60_000 }, VALE_DO_PEDIDO = 24 * 3600_000; // the request id, and that of a task confirmation, is unique
const JUNTOS = 2000, MESMO_FATO = 60_000, MAX_CHAVES = 200;

/**
 * Does this event play? `memoria`: { chaves: { key: until }, conversas: { id: { tipo, quando } }, ultimo }.
 * Send always plays and frees the conversation. Reply and notice: never the same fact (key) again; one sound only when the same
 * conversation generates both; and what arrives together plays once.
 */
export function decidir(memoria, { tipo, chaves = [], conversa = null }, agora) {
  const vivas = Object.entries(memoria?.chaves ?? {}).filter(([, ate]) => ate > agora);
  const nova = { chaves: Object.fromEntries(vivas), conversas: { ...memoria?.conversas }, ultimo: memoria?.ultimo ?? 0 };
  if (tipo === 'enviar') { delete nova.conversas[conversa]; return { tocar: true, memoria: nova }; }
  const repetido = chaves.length > 0 && chaves.every((c) => c in nova.chaves);
  for (const c of chaves) nova.chaves[c] = agora + (/^(aprov|conf)-/.test(c) ? VALE_DO_PEDIDO : VALE[tipo]);
  nova.chaves = Object.fromEntries(Object.entries(nova.chaves).slice(-MAX_CHAVES));
  const antes = conversa ? nova.conversas[conversa] : null;
  const jaSoou = Boolean(antes && antes.tipo !== tipo && agora - antes.quando < MESMO_FATO);
  if (repetido || jaSoou || agora - nova.ultimo < JUNTOS) return { tocar: false, memoria: nova };
  nova.ultimo = agora;
  if (conversa) nova.conversas[conversa] = { tipo, quando: agora };
  return { tocar: true, memoria: nova };
}

/** Keys not in the previous read of the same source. Without a previous read (first of page), none. */
export const chegaram = (antes, agora) => (antes ? agora.filter((c) => !antes.has(c)) : []);

export const sonsLigados = () => { try { return localStorage.getItem(CHAVE) !== '0'; } catch { return true; } };
export function definirSons(ligado) { try { localStorage.setItem(CHAVE, ligado ? '1' : '0'); } catch { /* the default counts */ } }

// Dictation and voice conversation: who has the microphone says here when to be quiet.
const calados = [];
export function calarQuando(fn) { calados.push(fn); }

let ctx = null, naAba = {};
const ler = () => { try { return JSON.parse(localStorage.getItem(MEMORIA)) ?? {}; } catch { return naAba; } };
function guardar(m) { naAba = m; try { localStorage.setItem(MEMORIA, JSON.stringify(m)); } catch { /* holds only in this tab */ } }

// The browser only allows audio after a click or key; before that not even the context is created (it complains in console).
function acordar() {
  if (!sonsLigados() || (navigator.userActivation && !navigator.userActivation.hasBeenActive)) return;
  try { ctx ??= new AudioContext(); if (ctx.state === 'suspended') ctx.resume().catch(() => {}); } catch { /* without audio */ }
}
if (globalThis.document) for (const gesto of ['pointerdown', 'keydown']) document.addEventListener(gesto, acordar, { capture: true, passive: true });

async function podeSoar() {
  acordar();
  if (!ctx) return false;
  if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise((ok) => setTimeout(ok, 300))]);
  return ctx.state === 'running';
}
function soar(nome) {
  try {
    const t0 = ctx.currentTime + .01;
    for (const [f, comeco, dura, volume] of NOTAS[nome]) for (const [vezes, parte] of [[1, 1], [3, .16]]) {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + comeco;
      o.type = 'sine'; o.frequency.value = f * vezes;
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(volume * parte, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + dura);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dura + .02);
    }
  } catch { /* without audio */ }
}
// One tab at a time reads and writes memory, so two do not play the same fact.
const umaAba = (fn) => (navigator.locks ? navigator.locks.request(MEMORIA, fn) : fn());

/** `nome`: 'enviar' | 'resposta' | 'aviso'. A tab that cannot sound marks nothing: another, which can, plays. */
export async function tocar(nome, { chaves, conversa } = {}) {
  try {
    if (!sonsLigados() || !await podeSoar()) return;
    await umaAba(() => {
      const d = decidir(ler(), { tipo: nome, chaves, conversa }, Date.now());
      guardar(d.memoria);
      if (d.tocar && !calados.some((calar) => calar())) soar(nome);
      // Another tab only sees what this one wrote after an instant: the turn passes when it already sees.
      if (d.tocar && chaves?.length) return new Promise((ok) => setTimeout(ok, 250));
    });
  } catch { /* sound never breaks the screen */ }
}
/** A fact the person already sees on screen (resumed turn): noted so as not to sound later. */
export function jaVisto(chaves) {
  if (chaves.length) Promise.resolve(umaAba(() => guardar(decidir(ler(), { tipo: 'aviso', chaves }, Date.now()).memoria))).catch(() => {});
}
/** The example for when the person turns sounds on. */
export async function exemplo() { if (await podeSoar()) soar('resposta'); }
