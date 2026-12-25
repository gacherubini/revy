// Google on My profile: the window linking the account and the one unlinking. The trip leaves here with password checked (who has none only needs
// to have just signed in); return falls on /perfil?google=..., which becomes a notice.
import { tx } from './language.mjs';
import { campoDeSenha, comEntradaNova } from './create-password.mjs';
import { googleNoApp } from './google-in-app.mjs';

const $ = (id) => document.getElementById(id);
const AVISOS = {
  ligado: tx('Google ligado. Agora dá para entrar com ele.'),
  falhou: tx('O Google não confirmou a sua conta. Tente de novo.'),
  relogio: tx('O relógio do computador do Revy Agents está errado. Acerte a hora e tente de novo.'),
  ocupada: tx('Essa conta do Google já abre o perfil de outra pessoa.'),
};

// `desligou(google, criouSenha)`: the page keeps what changed. Who had no password just created one.
export function montarGoogle({ pedir: pedirUma, avisar, semSenha, desligou }) {
  const pedir = (rota, corpo) => comEntradaNova(() => pedirUma(rota, corpo)), campo = campoDeSenha($('g-senha'));
  const janela = $('google-janela'), form = $('google-form'), raiz = document.documentElement;
  let estado = null, ocupado = false, desceuFora = false, vez = 0;
  const dizer = (texto) => { $('google-msg').textContent = texto; $('google-msg').classList.toggle('erro', Boolean(texto)); };
  const pedeSenha = () => Boolean(estado.email) || !semSenha();

  function desenhar() {
    const ligado = Boolean(estado.email);
    $('google-titulo').textContent = !ligado ? tx('Ligar o Google') : semSenha() ? tx('Crie uma senha para desligar o Google') : tx('Desligar o Google');
    $('google-conta').hidden = !ligado; $('google-conta').textContent = estado.email ?? '';
    $('google-senha').hidden = !pedeSenha();
    campo.pintar(ligado && semSenha());
    $('google-ir').firstElementChild.toggleAttribute('hidden', ligado);
    $('google-ir-texto').textContent = ligado ? tx('Desligar') : tx('Continuar com Google');
  }
  function fechar() { if (!ocupado) janela.close(); }

  $('google-abrir').addEventListener('click', () => {
    desenhar();
    raiz.classList.toggle('com-barra', innerWidth > raiz.clientWidth); raiz.classList.add('janela-aberta');
    janela.showModal(); $(pedeSenha() ? 'g-senha' : 'google-ir').focus();
  });
  $('google-cancelar').addEventListener('click', fechar);
  janela.addEventListener('cancel', (e) => { if (ocupado) e.preventDefault(); });
  janela.addEventListener('pointerdown', (e) => { desceuFora = e.target === janela; });
  janela.addEventListener('click', (e) => { if (e.target === janela && desceuFora) fechar(); });
  janela.addEventListener('close', () => { vez++; raiz.classList.remove('janela-aberta', 'com-barra'); form.reset(); dizer(''); $('google-abrir').focus({ preventScroll: true }); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (ocupado) return;
    if (pedeSenha() && !$('g-senha').value) { dizer(tx('Preencha a sua senha.')); return $('g-senha').focus(); }
    if (campo.falta()) return dizer(campo.falta());
    ocupado = $('google-ir').disabled = true; dizer('');
    const corpo = pedeSenha() ? { senha: $('g-senha').value } : {}, livre = () => { ocupado = $('google-ir').disabled = false; };
    try {
      if (estado.email) {
        const criou = semSenha(), r = await pedir('/api/perfil/google-desligar', corpo);
        livre(); janela.close(); desligou(r.google, criou);
        avisar(criou ? tx`Google desligado. Agora entre com ${r.usuario} e a sua senha.` : tx('Google desligado. Os outros aparelhos saíram da conta.'), criou ? { ms: 8000 } : undefined);
      } else if (window.revyApp?.google) await peloApp(corpo, livre);
      else location.assign((await pedir('/api/perfil/google', corpo)).url);
    } catch (err) { dizer(err.message); } finally { livre(); }
  });
  // Inside the app Google opens in the computer's browser. Meanwhile the window stays free: clicking again opens again.
  async function peloApp(corpo, livre) {
    const esta = ++vez;
    try { if (await googleNoApp(async (doApp) => { const r = await pedir('/api/perfil/google', { ...corpo, ...doApp }); livre(); $('google-ir-texto').textContent = tx('Continue no navegador'); return r; })) return; }
    finally { if (esta === vez) $('google-ir-texto').textContent = tx('Continuar com Google'); }
  }

  function pintar(novo) {
    estado = novo ?? null;
    $('google-abrir').hidden = !estado;
    if (!estado) return;
    $('google-estado').textContent = estado.email ? tx('Ligado') : tx('Ligar');
    $('google-estado').classList.toggle('ok', Boolean(estado.email));
  }
  const volta = new URLSearchParams(location.search).get('google');
  if (volta) {
    history.replaceState(null, '', location.pathname);
    if (Object.hasOwn(AVISOS, volta)) avisar(AVISOS[volta], { ms: 6000 });
  }
  return { pintar };
}
