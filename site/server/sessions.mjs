// Dashboard sessions on disk, so the login survives restart (before, a Map that died with the process).
// The file keeps only the token's sha256: reading the disk does not yield a valid cookie.
// A broken or missing file becomes an empty list: at worst everyone signs in again, as before.
// `marcaDe(pessoa)`: what identifies the current password. The session keeps the mark of when it signed in; with the password changed (on the dashboard or in
// the terminal), it no longer counts. `null` is "don't know" (unreadable file): the session goes on. `false` is "no longer enters". One stored before this gets the current one.
// Who signed in with a ticket (ticket.mjs) or Google carries the time in `bilhete`: for a few minutes it counts in place of the password.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gravarAtomico } from '../../ops/common/util.mjs';

const hash = (token) => createHash('sha256').update(String(token)).digest('hex');

export function criarSessoes(arquivo, agora = () => Date.now(), marcaDe = () => null) {
  const marca = (pessoa) => { try { return marcaDe(pessoa); } catch { return null; } };
  const vale = (s) => { const m = marca(s.pessoa); return m === null || (m !== false && ((s.marca ?? null) === null || s.marca === m)); };
  const sessoes = new Map();
  let semMarca = false;
  try {
    for (const [chave, s] of Object.entries(JSON.parse(readFileSync(arquivo, 'utf8')))) {
      if (/^[0-9a-f]{64}$/.test(chave) && Number.isFinite(s?.validade) && s.validade > agora() && (s.pessoa === null || typeof s.pessoa === 'string')) {
        semMarca ||= (s.marca ?? null) === null;
        sessoes.set(chave, { pessoa: s.pessoa, validade: s.validade, marca: s.marca ?? (marca(s.pessoa) || null), ...(Number.isFinite(s.bilhete) && { bilhete: s.bilhete }) });
      }
    }
  } catch { /* no file or unreadable */ }

  const gravar = () => {
    try {
      gravarAtomico(arquivo, JSON.stringify(Object.fromEntries(sessoes)), 0o600);
    } catch { /* without disk the session counts only in this process */ }
  };
  // Already on disk: otherwise a password change before the next write would give the old session the mark of the new password.
  if (semMarca) gravar();

  return {
    get(token) {
      const s = token ? sessoes.get(hash(token)) : undefined;
      if (!s || vale(s)) return s;
      sessoes.delete(hash(token)); gravar();
      return undefined;
    },
    // Whoever just changed the password continues: only the other sessions drop. The old login (without person) becomes theirs.
    renovar(token, pessoa) {
      const s = token ? sessoes.get(hash(token)) : undefined;
      if (s) { s.pessoa = pessoa; s.marca = marca(pessoa); gravar(); }
    },
    set(token, sessao) {
      for (const [chave, s] of sessoes) if (s.validade <= agora()) sessoes.delete(chave);
      sessoes.set(hash(token), { ...sessao, marca: marca(sessao.pessoa) });
      gravar();
    },
    delete(token) {
      if (token && sessoes.delete(hash(token))) gravar();
    },
    // Removes the person from all devices, except the current one (`menos` is its token).
    derrubar(pessoa, menos) {
      const fica = menos ? hash(menos) : null;
      let saiu = false;
      for (const [chave, s] of sessoes) if (s.pessoa === pessoa && chave !== fica) saiu = sessoes.delete(chave) || saiu;
      if (saiu) gravar();
    },
  };
}
