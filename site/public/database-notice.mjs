// Database down: a fixed strip at the foot, on every page with the bar. Without it the dashboard opened empty ("nothing waiting for
// you") and a message sent then was lost with nobody knowing why. Vanishes alone when the database returns.
import { tx } from './language.mjs';

const NORMAL_MS = 45_000, FORA_MS = 8_000;

// What the strip says, without DOM. `comando` only comes to the owner, where there is a command that solves it (GET /api/banco).
export function textoDoBanco({ banco, comando } = {}) {
  if (banco !== 'fora') return null;
  return { titulo: tx('O banco de dados está fora do ar.'), texto: tx('O que você enviar agora pode não ficar guardado.'), ...(comando && { ajuda: tx('Para ligar, rode na pasta do motor:'), comando }) };
}

export function vigiarBanco({ buscar = (...a) => fetch(...a), documento = document, agendar = setTimeout, cancelar = clearTimeout } = {}) {
  let faixa = null, relogio, lendo = false;
  function pintar(t) {
    if (!t) { faixa?.remove(); faixa = null; return; }
    if (faixa) return;
    const el = (tag, texto) => { const n = documento.createElement(tag); if (texto) n.textContent = texto; return n; };
    faixa = el('div'); faixa.id = 'aviso-banco'; faixa.setAttribute('role', 'alert');
    const frase = el('p'); frase.append(el('b', t.titulo), ` ${t.texto}`);
    faixa.append(frase);
    if (t.comando) { const p = el('p'); p.append(`${t.ajuda} `, el('code', t.comando)); faixa.append(p); }
    documento.body.append(faixa);
  }
  async function conferir() {
    if (lendo) return;
    lendo = true; cancelar(relogio);
    let espera = NORMAL_MS;
    try {
      const r = await buscar('/api/banco', { cache: 'no-store' });
      // Dashboard restarting or expired session say nothing about the database: the strip stays as is.
      if (r.ok) { const t = textoDoBanco(await r.json()); pintar(t); if (t) espera = FORA_MS; }
    } catch { /* no network */ } finally { lendo = false; }
    if (faixa) espera = FORA_MS;
    if (!documento.hidden) relogio = agendar(conferir, espera);
  }
  documento.addEventListener('visibilitychange', () => { if (documento.hidden) cancelar(relogio); else conferir(); });
  // After opening, so as not to compete with the page reads.
  relogio = agendar(conferir, 1_200);
  return { conferir };
}
