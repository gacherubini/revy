// The shell of a channel panel ("Where to talk to <agent>"): header (mark, name, state badge) and a body the channel
// redraws whole on each state; plus the pieces channels repeat (badge, wait, copy, outside link and the disconnect
// dialog). Used by: telegram-connection.mjs (every agent) and channels.mjs (the section and Revy's other channel panel).
// The server decides what is true; here only draws. Secrets (token, QR, code) never go in a route URL or log.
import { tx, txHtml } from './language.mjs';
import { escapar } from '/characters.mjs';
import { anelHtml } from '/waiting.mjs';

export const link = (href, texto, classe = '') => `<a${classe ? ` class="${classe}"` : ''} href="${escapar(href)}" target="_blank" rel="noopener noreferrer">${texto}</a>`;
export const nota = (t) => `<p class="canal-nota">${t}</p>`;
const SELO = { ok: 'ok', ruim: 'ruim', aviso: 'aviso', neutro: 'neutro' };
export const seloHtml = (tom, texto) => `<span class="canal-selo ${SELO[tom] ?? 'neutro'}"><i aria-hidden="true"></i>${escapar(texto)}</span>`;
export const copiar = (rotulo, valor, nome) => txHtml`<div class="cn-copia"><span>${rotulo}</span><code>${escapar(valor)}</code><button type="button" class="acao" data-copiar="${escapar(valor)}" aria-label="Copiar ${nome}">Copiar</button></div>`;
export const aguarde = (texto, apoio = '') => `<div class="aguarde" role="status" aria-live="polite">${anelHtml()}<span class="aguarde-txt"><span class="aguarde-etapa">${escapar(texto)}</span>${apoio ? `<span class="aguarde-apoio">${escapar(apoio)}</span>` : ''}</span></div>`;

// The page's single confirmation dialog (the Delete drawing). `fazer` throws with the server sentence: the error stays in the dialog.
let dialogo;
export function confirmar({ titulo, texto, sim, fazer }) {
  if (!dialogo) {
    dialogo = document.createElement('dialog');
    dialogo.className = 'apagar vidro'; dialogo.setAttribute('aria-labelledby', 'cn-dlg-t'); dialogo.setAttribute('aria-describedby', 'cn-dlg-x');
    dialogo.innerHTML = txHtml('<span class="apagar-icone" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 15l6-6M10.5 6.5l1.8-1.8a4 4 0 0 1 5.7 5.7l-1.8 1.8M13.5 17.5l-1.8 1.8a4 4 0 0 1-5.7-5.7l1.8-1.8"/></svg></span><h2 id="cn-dlg-t"></h2><p id="cn-dlg-x"></p><p class="apagar-erro" role="alert" data-erro></p><div class="apagar-bts"><button type="button" class="acao fantasma" data-nao>Cancelar</button><button type="button" class="acao perigo cheio" data-sim></button></div>');
    document.body.append(dialogo);
    dialogo.querySelector('[data-nao]').addEventListener('click', () => dialogo.close());
    dialogo.addEventListener('cancel', (ev) => { if (dialogo.querySelector('[data-sim]').disabled) ev.preventDefault(); });
  }
  const botao = dialogo.querySelector('[data-sim]'), erro = dialogo.querySelector('[data-erro]'), nao = dialogo.querySelector('[data-nao]');
  dialogo.querySelector('#cn-dlg-t').textContent = titulo; dialogo.querySelector('#cn-dlg-x').textContent = texto;
  erro.textContent = ''; botao.textContent = sim; botao.disabled = nao.disabled = false;
  botao.onclick = async () => {
    botao.disabled = nao.disabled = true; botao.textContent = tx('Desconectando…'); erro.textContent = '';
    try { await fazer(); dialogo.close(); }
    catch (e) { erro.textContent = e.message || tx('Não foi possível desconectar. Tente de novo.'); botao.disabled = nao.disabled = false; botao.textContent = sim; }
  };
  dialogo.showModal(); nao.focus();
}
// A panel: `marca` is the SVG core ({ vb, miolo }). `foco` takes focus to the new step's title.
export function painel({ id, nome, marca }) {
  const el = document.createElement('section');
  el.className = 'canal vidro'; el.id = id; el.tabIndex = -1; el.setAttribute('aria-labelledby', `${id}-t`);
  const svg = marca ? `<svg viewBox="${marca.vb}" aria-hidden="true">${marca.miolo}</svg>` : '';
  el.innerHTML = `<header class="canal-cab"><span class="canal-marca ${id}">${svg}</span><h3 id="${id}-t">${nome}</h3><span class="canal-selo-lugar"></span></header><div class="canal-corpo"></div><p class="erro canal-erro" role="alert" hidden></p>`;
  const corpo = el.querySelector('.canal-corpo'), lugar = el.querySelector('.canal-selo-lugar'), alerta = el.querySelector('.canal-erro');
  // Copy: the value goes to the clipboard; without it, it is in view to copy by hand.
  el.addEventListener('click', async (ev) => {
    const b = ev.target.closest('button[data-copiar]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copiar); b.textContent = tx('Copiado'); setTimeout(() => { b.textContent = tx('Copiar'); }, 1600); }
    catch { /* no clipboard */ }
  });
  return {
    el, corpo, alerta,
    desenhar({ selo, html }, foco = false) {
      lugar.innerHTML = seloHtml(...selo); corpo.innerHTML = html; alerta.hidden = true;
      if (foco) (corpo.querySelector('[data-foco]') ?? corpo.querySelector('h4'))?.focus({ preventScroll: false });
    },
    erro(texto) { alerta.textContent = texto; alerta.hidden = !texto; },
  };
}
