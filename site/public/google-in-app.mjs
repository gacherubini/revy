// Inside the desktop app Google opens in the computer's browser: it refuses login in an application window (desktop/google.mjs).
// `pedir({ app_porta, app_prova })` returns the { ir } the dashboard gave. The return is a ticket that only opens with the secret the app
// kept. false: the person gave up, or started again.
export async function googleNoApp(pedir) {
  const { preparar, abrir } = window.revyApp.google, espera = await preparar();
  if (!espera) return false;
  const { ir } = await pedir({ app_porta: espera.porta, app_prova: espera.prova });
  const bilhete = await abrir(ir);
  if (!bilhete) return false;
  const form = document.createElement('form'), campo = document.createElement('input');
  Object.assign(form, { method: 'post', action: '/entrar/bilhete', hidden: true }); Object.assign(campo, { type: 'hidden', name: 'bilhete', value: bilhete });
  form.append(campo); document.body.append(form); form.submit();
  return true;
}
