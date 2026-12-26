// Drives noVNC directly (its vnc.html uses inline script, blocked by dashboard CSP).
// The page opens with loading shown; the canvas only appears on noVNC connect event.
// Switching page drops the WebSocket, so on leaving we keep the last frame: on return it appears at once
// (with "Reconnecting…") and the live one comes over when connected.
import { tx } from './language.mjs';
const caixa = document.querySelector('main.vps'), tela = document.getElementById('vps-tela');
const carregando = document.getElementById('vps-carregando'), aviso = document.getElementById('vps-aviso');
const quadro = document.getElementById('vps-quadro'), selo = document.getElementById('vps-reconectando');
const ESPERA_MS = 15000, CHAVE_QUADRO = 'vps-ultimo-quadro';
let pronta = false, encerrada = false;

// The noVNC module downloads with the screen check, not after it.
const rfbModulo = import('/tela/core/rfb.js');
rfbModulo.catch(() => {});

// The stored frame returns as blob: the dashboard default CSP does not accept data: in img (only /vps does, because of noVNC).
function mostrarQuadroGuardado() {
  let dados;
  try { dados = sessionStorage.getItem(CHAVE_QUADRO); } catch { return; }
  const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(dados ?? '');
  if (!m) return;
  try {
    const bin = atob(m[2]), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    quadro.src = URL.createObjectURL(new Blob([bytes], { type: m[1] }));
    quadro.hidden = false; selo.hidden = false; carregando.hidden = true;
  } catch { /* corrupted frame: the normal loading stays */ }
}
function guardarQuadro() {
  if (!pronta) return;
  const canvas = tela.querySelector('canvas');
  try { if (canvas?.width) sessionStorage.setItem(CHAVE_QUADRO, canvas.toDataURL('image/jpeg', 0.7)); } catch { /* no space: loading appears on return */ }
}
addEventListener('pagehide', guardarQuadro);

const avisar = (texto, recarregar) => {
  if (encerrada) return;
  encerrada = true;
  caixa.classList.remove('pronta'); caixa.classList.add('caiu'); caixa.removeAttribute('aria-busy');
  carregando.hidden = true; quadro.hidden = true; selo.hidden = true;
  aviso.replaceChildren(document.createTextNode(texto));
  if (recarregar) { const b = document.createElement('button'); b.type = 'button'; b.textContent = tx('Recarregar'); b.onclick = () => location.reload(); aviso.append(b); }
  aviso.hidden = false;
};

mostrarQuadroGuardado();
try {
  const r = await fetch('/api/tela/estado', { cache: 'no-store' });
  const estado = r.ok ? await r.json() : null;
  if (r.status === 403) avisar(tx('Só o dono vê esta tela.'));
  else if (estado?.disponivel !== true) avisar(tx('A tela não está respondendo.'), true);
  else {
    const { default: RFB } = await rfbModulo;
    const rfb = new RFB(tela, `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/tela/websockify`, estado.senha ? { credentials: { password: estado.senha } } : {});
    rfb.scaleViewport = true;
    rfb.resizeSession = false;
    const prazo = setTimeout(() => { if (!pronta) { avisar(tx('A tela demorou para responder.'), true); rfb.disconnect(); } }, ESPERA_MS);
    rfb.addEventListener('connect', () => {
      clearTimeout(prazo);
      if (encerrada) return;
      pronta = true;
      caixa.classList.add('pronta'); caixa.removeAttribute('aria-busy');
      carregando.hidden = true; selo.hidden = true;
      // The stored frame leaves after the live one painted over (canvas fade takes .35 s).
      setTimeout(() => { quadro.hidden = true; if (quadro.src) URL.revokeObjectURL(quadro.src); }, 400);
    });
    rfb.addEventListener('disconnect', () => {
      clearTimeout(prazo);
      avisar(pronta ? tx('A conexão com a tela caiu.') : tx('Não deu para conectar à tela.'), true);
    });
  }
} catch { avisar(tx('A tela não está respondendo.'), true); }
