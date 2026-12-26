// Last failure of each conversation, for 10 min. The page that lost the request (tunnel cut, phone screen off) only
// sees the turn vanish from progress; with this it shows the real reason instead of "could not answer".
const VALIDADE_MS = 10 * 60_000;

export function criarFalhas({ agora = () => Date.now(), validade = VALIDADE_MS } = {}) {
  const mapa = new Map();
  const chave = (dono, conversa) => `${dono}:${String(conversa).toLowerCase()}`;
  return {
    anotar(dono, conversa, motivo) {
      mapa.set(chave(dono, conversa), { dono, conversa: String(conversa).toLowerCase(), motivo: String(motivo ?? ''), quando: agora() });
    },
    limpar(dono, conversa) { mapa.delete(chave(dono, conversa)); },
    de(dono) {
      const t = agora();
      for (const [k, v] of mapa) if (t - v.quando > validade) mapa.delete(k);
      return [...mapa.values()].filter((v) => v.dono === dono).map(({ conversa, motivo }) => ({ conversa, motivo }));
    },
  };
}
