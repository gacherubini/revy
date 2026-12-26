// The door pages: browser cleanup, the eye showing the password, the wait on buttons, Google, and what arrives after # (the
// ticket, the code and the Google return).
// The stored data of who left (conversation titles, the bar, the VPS screen image) leaves like the sw-cache.js pages. The queue of
// messages to send stays: it is the person's work, and they may only have lost the session.
try {
  for (const k of Object.keys(localStorage)) if (/^revy:(conversa|trilho):/.test(k)) localStorage.removeItem(k);
  sessionStorage.removeItem('vps-ultimo-quadro');
} catch { /* without storage */ }
const id = (nome) => document.getElementById(nome);
const ver = document.querySelector('.ver'), senha = id('senha');
if (ver) {
  ver.hidden = false;
  ver.addEventListener('click', () => {
    const mostrar = senha.type === 'password';
    senha.type = mostrar ? 'text' : 'password';
    ver.setAttribute('aria-pressed', String(mostrar));
  });
  // The browser must not keep the password as plain text.
  senha.form.addEventListener('submit', () => { senha.type = 'password'; });
}

// While the server does not answer, the button locks and says what is happening.
const esperar = (botao, espera) => { botao.disabled = espera; [...botao.children].forEach((s, i) => { s.hidden = espera === (i === 0); }); };
const acao = document.querySelector('.acao'), google = document.querySelector('.google'), ida = id('ida');
acao?.form?.addEventListener('submit', () => esperar(acao, true));
// Returned by the browser button: the page comes as it was, still waiting.
addEventListener('pageshow', (e) => { if (e.persisted) { if (acao) esperar(acao, false); if (google) google.disabled = false; } });

// What comes after # goes to no server or log. It leaves the address before being used.
const chegou = location.hash.slice(1), limpar = () => history.replaceState(null, '', location.pathname + location.search);
const bilhete = id('bilhete');
if (bilhete) {
  if (chegou) { limpar(); bilhete.elements.bilhete.value = chegou; bilhete.submit(); }
  else location.replace('/entrar');
}
// The Google return, and the trip the app opened in this browser: becomes a POST to this same address.
const trazido = id('trazido');
if (trazido) {
  if (chegou) {
    limpar();
    for (const [name, value] of new URLSearchParams(chegou)) trazido.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
    trazido.submit();
  } else location.replace('/entrar');
}
const codigo = id('codigo');
if (codigo) {
  // Who goes to Google and returns without account (gave up, wrong code) finds the code as they left it.
  const guardado = (v) => { try { return v === undefined ? sessionStorage.getItem('codigo') : sessionStorage.setItem('codigo', v); } catch { return null; } };
  if (chegou) { limpar(); codigo.value = chegou; id('usuario').focus(); } else if (!codigo.value) codigo.value = guardado() ?? '';
  addEventListener('pagehide', () => guardado(codigo.value));
  // Changing language does not lose the code.
  for (const a of document.querySelectorAll('.idiomas a')) a.addEventListener('click', () => { a.hash = codigo.value; });
}

// Inside the desktop app, it is what proves it is the person: one button is enough.
const peloApp = id('pelo-app');
if (peloApp && window.revyApp?.entrar) {
  document.querySelector('.pelo-app').remove();
  peloApp.hidden = false;
  peloApp.addEventListener('click', async () => {
    esperar(peloApp, true);
    if (await window.revyApp.entrar().catch(() => false)) location.replace('/');
    else esperar(peloApp, false);
  });
}

// ---- Google ----
// Creating the account with a code, it goes along; the password does not. An empty code is solved here.
ida?.addEventListener('submit', (e) => {
  if (codigo && !codigo.reportValidity()) return e.preventDefault();
  if (codigo) ida.elements.codigo.value = codigo.value;
  google.disabled = true;
});
const dizer = (texto) => {
  const aviso = document.querySelector('.erro') ?? Object.assign(document.createElement('p'), { className: 'erro', role: 'alert' });
  aviso.textContent = texto; aviso.hidden = !texto; if (!aviso.isConnected) acao.before(aviso);
};
// The old app opens Google in its own window, and Google refuses: better not to offer.
if (google && window.revyApp && !window.revyApp.google) { google.remove(); document.querySelector('.ou')?.remove(); }
if (google && window.revyApp?.google) {
  const [dizia, noNavegador] = google.querySelectorAll('span'), esperando = (sim) => { dizia.hidden = sim; noNavegador.hidden = !sim; };
  const pedir = async (doApp) => {
    const r = await fetch('/entrar/google', { method: 'POST', body: new URLSearchParams({ ...doApp, ...(codigo && { codigo: codigo.value }) }) }), d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.erro ?? ''), { codigo: d.codigo });
    return d;
  };
  // Too late to prove it is the person: the app signs in again and the request goes on.
  const pedirDeNovo = async (doApp) => { try { return await pedir(doApp); } catch (e) { if (e.codigo !== 'entre-de-novo' || !(await window.revyApp.entrar().catch(() => false))) throw e; return pedir(doApp); } };
  let vez = 0; // the button keeps working while waiting: clicking opens the browser again
  google.addEventListener('click', async (e) => {
    e.preventDefault();
    if (codigo && !codigo.reportValidity()) return;
    const esta = ++vez; dizer(''); esperando(true);
    try { if (await (await import('/google-in-app.mjs')).googleNoApp(pedirDeNovo)) return; } catch (falha) { if (esta === vez) dizer(falha.message); }
    if (esta === vez) esperando(false);
  });
}
// On first opening the password also asks that one has just signed in. Inside the app it solves this by itself.
if (location.pathname === '/entrar/comecar' && window.revyApp?.entrar) id('conta').addEventListener('submit', async (e) => {
  e.preventDefault();
  await window.revyApp.entrar().catch(() => false);
  e.target.submit();
});
