// The round trip of "Continue with Google". Nobody creates anything on Google Cloud: there is a single client, ours, and its return goes through an
// address of ours (the Worker of the signin/ folder), which delivers it to the right dashboard without keeping anything. What checks that it is true is this dashboard,
// by Google's signature (id-token.mjs). The Worker signs nothing, but it is in the middle: whoever takes it can swap one sign-in for another.
// What is expected on the return travels in a signed cookie, only of the browser that started: nothing stays in server memory, so a stranger's
// request does not fill it. The signing key is born with the process; if the dashboard restarts midway, just click again.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { erro } from '../../ops/common/util.mjs';
import { criarConferente, igual } from './id-token.mjs';

// Whoever runs their own Worker (signin/README.md) swaps the two through the environment: REVY_GOOGLE_ENTRADA and REVY_GOOGLE_CLIENTE. With
// REVY_GOOGLE_CLIENTE=desligado, or anything that is not a Google client, the button does not appear.
export const ENTRADA_PADRAO = 'https://entrar.revyapp.com.br';
// The number of the "Revy Agents" client on Google (not a secret; it goes in the address of whoever signs in). The same as signin/wrangler.jsonc.
export const CLIENTE_PADRAO = '273522784057-133qt3js6oj4q0pa0sopn75m4i47mb78.apps.googleusercontent.com';

export const COOKIE_GOOGLE = 'painel_google', CAMINHO_GOOGLE = '/entrar/google', RETORNO_GOOGLE = `${CAMINHO_GOOGLE}/retorno`, PELO_APP = `${CAMINHO_GOOGLE}/app`;
export const VALIDADE_MS = 10 * 60_000, PASSE_MS = 2 * 60_000;
const CLIENTE = /^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/;
const novo = () => randomBytes(32).toString('base64url');

// { cliente, entrada } or null, when there is no Google on this installation.
export function configDoGoogle(env = process.env) {
  const cliente = env.REVY_GOOGLE_CLIENTE?.trim() || CLIENTE_PADRAO;
  let entrada;
  try { entrada = new URL(env.REVY_GOOGLE_ENTRADA?.trim() || ENTRADA_PADRAO); } catch { return null; }
  const daqui = entrada.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(entrada.hostname);
  return CLIENTE.test(cliente) && (entrada.protocol === 'https:' || daqui) ? { cliente, entrada: entrada.origin } : null;
}

// Ties the token to this dashboard and this sign-in. The Worker does the same math (signin/signin.mjs) to ask and deliver.
export const nonceDe = (volta, desafio) => createHash('sha256').update(`${volta}\n${desafio}`).digest('base64url');

export function criarGoogleLogin({ config = () => configDoGoogle(), agora = () => Date.now(), buscar = fetch, chave = randomBytes(32) } = {}) {
  const conferir = criarConferente({ agora, buscar });
  const usados = new Map(); // what was already used once -> until when to remember. Only what passed the check goes in.
  const assinar = (tipo, corpo) => createHmac('sha256', chave).update(`${tipo}\0${corpo}`).digest('base64url');
  const selar = (tipo, dados) => { const corpo = Buffer.from(JSON.stringify(dados)).toString('base64url'); return `${corpo}.${assinar(tipo, corpo)}`; };
  function abrir(tipo, selado) {
    const [corpo, assinatura, sobra] = String(selado ?? '').split('.');
    if (!corpo || sobra !== undefined || !igual(assinatura, assinar(tipo, corpo))) return null;
    const dados = JSON.parse(Buffer.from(corpo, 'base64url').toString('utf8'));
    return dados.validade > agora() ? dados : null;
  }
  function usar(id, validade) {
    for (const [k, v] of usados) if (v <= agora()) usados.delete(k);
    if (usados.has(id)) return false;
    usados.set(id, validade);
    return true;
  }

  // `ida`: { intencao, pessoa, marca, para, app }. intencao: 'entrar', 'ligar' (My profile, with the session person), 'comecar' (the first account,
  // on the person's computer, also with session) or 'criar' (the first account on a server, with the code already checked).
  // Returns the address the browser goes to and the cookie value.
  function comecar({ volta, idioma = 'pt', intencao, pessoa = null, marca = null, para = null, app = null }) {
    const estado = novo(), desafio = novo(), url = new URL('/google', config().entrada);
    for (const [k, v] of Object.entries({ volta, estado, desafio, idioma })) url.searchParams.set(k, v);
    return { url: url.href, cookie: selar('ida', { estado, desafio, volta, intencao, pessoa, marca, para, app, validade: agora() + VALIDADE_MS }) };
  }

  // The return. `conta` is null when the person gave up on the Google screen. The error carries the trip along, for the screen to know where it came from.
  async function terminar({ volta, cookie, estado, idToken, falha }) {
    const ida = abrir('ida', cookie);
    if (!ida || !igual(estado, ida.estado) || ida.volta !== volta) throw erro(400, 'Essa entrada venceu. Clique no botão do Google de novo.');
    const de = { intencao: ida.intencao, pessoa: ida.pessoa, marca: ida.marca, para: ida.para, app: ida.app };
    if (falha === 'cancelou') return { ...de, conta: null };
    const falhou = (texto, motivo, relogio = false) => Object.assign(erro(502, texto), { ...de, motivo, relogio });
    if (falha) throw falhou('O Google não confirmou a sua conta. Tente de novo.', 'o Google recusou o pedido');
    let conta;
    try { conta = await conferir(idToken, { cliente: config().cliente, nonce: nonceDe(volta, ida.desafio) }); } catch (e) {
      if (!e.motivo) throw e;
      throw falhou(e.semGoogle ? 'O Google não respondeu. Tente de novo.' : e.relogio ? 'O relógio do computador do Revy Agents está errado. Acerte a hora e tente de novo.' : 'O Google não confirmou a sua conta. Tente de novo.', e.motivo, e.relogio);
    }
    if (!usar(ida.estado, ida.validade)) throw erro(400, 'Essa entrada venceu. Clique no botão do Google de novo.');
    return { ...de, conta };
  }

  // Through the desktop app the trip is in the computer's browser, which has neither the cookie nor the session of the app window: the pass takes the trip to
  // it. What carries the word of whoever is already inside counts once.
  const passe = (ida) => selar('passe', { ...ida, id: novo(), validade: agora() + PASSE_MS });
  function abrirPasse(texto) {
    const { id, validade, ...ida } = abrir('passe', texto) ?? {};
    return id && (ida.intencao === 'entrar' || usar(id, validade)) ? ida : null;
  }

  return { config, comecar, terminar, passe, abrirPasse };
}
