// Frame recorder for the conversation layout tests: notes, on each painted frame, what is visible in #conversa and the
// distance from the end. `analisarQuadros` finds what vanished and returned (blink), what appeared twice, the conversation that left the end
// by itself and raw text (JSON, markdown, id). Goes into the page by `page.addInitScript(GRAVADOR)`.
export const GRAVADOR = () => {
  window.__quadros = [];
  let ultimo = '';
  const marca = () => {
    const c = document.getElementById('conversa');
    if (c) {
      const vis = [...c.querySelectorAll(':scope > *, .cv-cartao.bt, .bt-servidor li, #esteira-ponta > * > *')].filter((e) => e.getClientRects().length && !e.closest('[hidden]'));
      // The live block changes sentence and time on each read: goes in only by presence (vanishing and returning still counts).
      const chaves = vis.map((e) => `${e.className.split(' ')[0]}:${e.closest('.digitando') ? 'vivo' : (e.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 40)}`).filter((k) => k !== 'cv-msg:');
      const fim = Math.round(c.scrollHeight - c.scrollTop - c.clientHeight);
      const q = JSON.stringify([chaves, fim > 4]);
      if (q !== ultimo) { ultimo = q; window.__quadros.push({ t: Math.round(performance.now()), n: 0, chaves, fim, cru: /\{"|\*\*|\b[0-9a-f]{8}-[0-9a-f]{4}-/.test(c.innerText) }); }
      window.__quadros.at(-1).n++; // how many frames in a row stayed like this
    }
  };
  // Measures what will be painted: a new ResizeObserver each frame is notified after layout and the page's ResizeObservers (the
  // one that pins the conversation at the end is one), right before painting. A timer fell between the new content and the painting and, with a
  // slow machine, said the conversation left the end without anyone having seen it (22 Dec 2026).
  const quadro = () => {
    requestAnimationFrame(quadro);
    const o = new ResizeObserver(() => { o.disconnect(); marca(); });
    o.observe(document.documentElement);
  };
  requestAnimationFrame(quadro);
};
// What vanished and returned (blink), what appeared twice at the same time and the frames off the end.
export function analisarQuadros(quadros) {
  const piscas = [], duplas = new Set(), foraDoFim = [];
  const visto = new Map(); // key -> [last time visible, vanished at]
  for (const [i, q] of quadros.entries()) {
    const agora = new Set(q.chaves);
    for (const k of q.chaves.filter((k, j) => q.chaves.indexOf(k) !== j)) if (!/^cv-passo|^li:|^bt-/.test(k)) duplas.add(k);
    for (const [k, v] of visto) if (!agora.has(k) && v.sumiu == null) v.sumiu = q.t;
    for (const k of agora) { const v = visto.get(k); if (v?.sumiu != null && q.t - v.sumiu < 4000) piscas.push(`${k} (sumiu ${q.t - v.sumiu} ms)`); visto.set(k, { sumiu: null }); }
    // Off the end for more than one frame (ResizeObserver pins the end before painting; the recorder sometimes measures before it).
    // Counts frames, not milliseconds: with the machine busy, the next frame takes more than 300 ms and nothing off the end was painted.
    const seguinte = quadros[i + 1];
    if (q.fim > 40 && i > 0 && quadros[i - 1].fim <= 4 && (q.n > 1 || seguinte?.fim > 40)) foraDoFim.push(`${q.t}: ${q.fim}px`);
  }
  return { piscas: [...new Set(piscas)], duplas: [...duplas], foraDoFim, cru: quadros.filter((q) => q.cru).length };
}
