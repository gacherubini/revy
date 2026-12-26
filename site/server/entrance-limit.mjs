// How many times one may get the password wrong. With the dashboard open to the internet, two concerns pull opposite ways: whoever tries to guess
// must not have many chances, and whoever errs on purpose must not be able to lock the owner out.
// - From the same place: 5 errors per user and 20 total, per minute. On IPv6, also 60 per minute for the whole /48.
// - From all places summed: 30 errors per user every 10 minutes (a network of computers trying together).
// - The browser where the person already signed in once has its own count: others' errors do not block it.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isIPv6 } from 'node:net';
import { gravarAtomico } from '../../ops/common/util.mjs';

const MINUTO = 60_000, MAIOR_JANELA = 10 * MINUTO, MUITAS_CHAVES = 5000;

// On IPv6 each home gets a whole /64 block: counting per address would give endless attempts to a single computer.
// `bits`: 48 joins the 65 thousand /64 a provider hands a single customer; IPv4 has no such block (null).
export function lugarDe(ip, bits = 64) {
  const s = String(ip ?? '');
  if (!isIPv6(s) || /^::ffff:\d+\./i.test(s)) return bits === 64 ? s : null;
  const [antes, depois] = s.toLowerCase().split('::'), a = antes ? antes.split(':') : [], b = depois ? depois.split(':') : [];
  const grupos = s.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return `${grupos.slice(0, bits / 16).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/${bits}`;
}

export function criarLimites({ agora = () => Date.now() } = {}) {
  const erros = new Map(); // key -> error times
  const recentes = (chave, janela) => (erros.get(chave) ?? []).filter((q) => q > agora() - janela);
  const regras = {
    entrar: (usuario, ip, conhecido) => (conhecido
      ? [[`a:${usuario}|${lugarDe(ip)}`, 5, MINUTO], [`a:${usuario}`, 30, MAIOR_JANELA]]
      : [[`u:${usuario}|${lugarDe(ip)}`, 5, MINUTO], [`ip:${lugarDe(ip)}`, 20, MINUTO], [`u:${usuario}`, 30, MAIOR_JANELA], ...(lugarDe(ip, 48) ? [[`ip:${lugarDe(ip, 48)}`, 60, MINUTO]] : [])]),
    // The installation code has 60 bits: nobody guesses it. A single cap per place, so no stranger stops the owner from creating the account.
    codigo: (ip) => [[`c:${lugarDe(ip)}`, 5, MINUTO]],
    // The Google return that did not pass the check: each costs a signature computation.
    google: (ip) => [[`g:${lugarDe(ip)}`, 10, MINUTO]],
    // The password asked again of whoever is already inside: the count is the person's, and whoever is outside does not touch it.
    dentro: (pessoa) => [[`s:${pessoa}`, 5, MINUTO]],
  };
  return {
    ...regras,
    cheio: (r) => r.some(([chave, teto, janela]) => recentes(chave, janela).length >= teto),
    errou(r) {
      if (erros.size > MUITAS_CHAVES) for (const chave of erros.keys()) if (!recentes(chave, MAIOR_JANELA).length) erros.delete(chave);
      for (const [chave] of r) erros.set(chave, [...recentes(chave, MAIOR_JANELA), agora()]);
    },
    // Only resets the count of whoever got it right: that of the whole place and of the sum go on.
    acertou: (r) => { erros.delete(r[0][0]); },
  };
}

// The known browser: a signed cookie with the person and the mark of their password (changing the password erases it). It opens nothing.
export function criarAparelhos({ arquivo, marcaDe }) {
  let chave = null;
  const lerChave = () => {
    if (chave) return chave;
    try { const k = Buffer.from(JSON.parse(readFileSync(arquivo, 'utf8')).chave, 'base64url'); if (k.length === 32) return (chave = k); } catch { /* does not exist yet */ }
    chave = randomBytes(32);
    try { mkdirSync(dirname(arquivo), { recursive: true }); gravarAtomico(arquivo, JSON.stringify({ chave: chave.toString('base64url') }), 0o600); chmodSync(arquivo, 0o600); } catch { /* without disk it counts until restart */ }
    return chave;
  };
  const valorDe = (pessoa) => createHmac('sha256', lerChave()).update(`aparelho\0${pessoa}\0${marcaDe(pessoa)}`).digest('base64url');
  return {
    valorDe,
    conhecido(pessoa, valor) {
      if (!valor) return false;
      const a = Buffer.from(String(valor)), b = Buffer.from(valorDe(pessoa));
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}
