// Imported on demand: the absolute path only resolves in the browser, and node tests load this file through other modules.
import { tx } from './idioma.mjs';
import { lerJson } from './resposta.mjs';
const pegarRapido = (...a) => import('/pegar-rapido.mjs').then((m) => m.pegarRapido(...a));
// Calls of the New agent and Settings screens. `erro.status` carries the code; the message is the server's.
async function ler(r) {
  const d = await lerJson(r);
  if (!r.ok) throw Object.assign(new Error(d.erro || tx('Não foi possível concluir.')), { status: r.status, codigo: d.codigo });
  return d;
}
const semResposta = () => { throw Object.assign(new Error(tx('O painel não respondeu.')), { status: 0 }); };
export const pegar = (url) => fetch(url, { cache: 'no-store' }).then(ler, semResposta);
// Like `pegar`, but opens from the stored copy (pegar-rapido.mjs); `aoAtualizar(dados)` gets the new network data, if it changed and
// succeeded (an error after the stored one keeps the stored one on screen).
export const pegarGuardado = (url, aoAtualizar) => pegarRapido(url, (r) => ler(r).then(aoAtualizar, () => {})).then(ler, semResposta);
// `csrf`: the value or a function returning it (csrfDaRede).
export const enviar = async (url, csrf, corpo, sinal) => {
  const token = typeof csrf === 'function' ? await csrf() : csrf;
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Painel-CSRF': token }, body: JSON.stringify(corpo), signal: sinal }).then(ler, semResposta);
};
