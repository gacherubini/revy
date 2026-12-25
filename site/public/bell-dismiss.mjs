// Dismiss in the bell: each item's mark. The server keeps { chave, versao } of what the owner removed (× or "Clear"); the item
// stays hidden while the version is the same. When the item changes in a way asking the owner again (new review, swapped proposal,
// new message in send queue, lead notice with new activity), the version changes and it returns.
// Dismissing only hides: decides nothing. Pure, for the test to run on node.

// 32-bit FNV-1a: short version for what is list or text (sends, harvest).
export function resumoCurto(texto) {
  let h = 0x811c9dc5;
  for (const c of String(texto)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/** The bell item version (the bell-items.mjs model). Always a non-empty, single-line text. */
export function versaoDe(m) {
  const v = m.config ? m.config.sessao
    : m.pedido ? m.pedido.criado
    : m.aviso ? (m.aviso.atualizado ?? m.aviso.criado)
    : m.mensagens ? `m${m.mensagens.length}-${resumoCurto(m.mensagens.map((x) => x.id).sort().join(','))}`
    : m.pendencia ? m.pendencia.criada
    : m.card ? `${m.card.numero}-${m.card.atualizado ?? ''}` // card waiting for owner: returns when the card changes
    : m.tipo === 'fila' ? m.criado
    : m.tipo === 'aviso' ? '1'
    : resumoCurto(JSON.stringify([m.titulo, m.fazer]));
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 200);
  return t || '0';
}

/** Is the item dismissed in this version? `dispensados`: Map key -> version. */
export const dispensado = (m, dispensados) => dispensados.get(m.chave) === versaoDe(m);
