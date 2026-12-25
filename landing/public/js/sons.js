// Revy's sounds, made live with Web Audio: no file to download. Four moments, always short and low.
let ctx = null;
export const som = { ligado: true };
const NOTAS = { // [frequency, start in s, duration in s, volume]
  enviar: [[523, 0, .07, .11], [784, .045, .1, .1]],
  resposta: [[659, 0, .2, .12], [988, .085, .34, .1]],
  aviso: [[784, 0, .16, .13], [1047, .12, .16, .13], [1319, .24, .46, .12]],
  feito: [[523, 0, .12, .1], [659, .07, .12, .1], [784, .14, .12, .1], [1047, .21, .4, .11]],
};
// Only sounds after a click or key: before that the browser does not allow it, and nobody wants a page beeping by itself.
export function acordar() { try { ctx ??= new AudioContext(); if (ctx.state === "suspended") ctx.resume(); } catch { /* without audio */ } }
export function tocar(nome) {
  if (!som.ligado || !ctx || ctx.state !== "running") return;
  const t0 = ctx.currentTime + .01;
  for (const [f, comeco, dura, volume] of NOTAS[nome]) for (const [vezes, parte] of [[1, 1], [3, .16]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + comeco;
    o.type = "sine"; o.frequency.value = f * vezes;
    g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(volume * parte, t + .012); g.gain.exponentialRampToValueAtTime(.0001, t + dura);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dura + .02);
  }
}
