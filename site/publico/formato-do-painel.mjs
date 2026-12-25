// The request marks the dashboard sends the agent in place of the owner's message (comFormatoDoPainel, in
// site/servidor/apresentacao.mjs). They are here because the browser needs them too: what appears as owner speech
// never shows the dashboard instruction.
export const MARCA_DO_PAINEL = '[Instrução do painel, não é do dono]';
export const MARCA_DO_DONO = '[Mensagem do dono]';

// The owner text inside the request built by comFormatoDoPainel; any other text returns as it came.
// The first owner mark counts: the dashboard instruction does not contain it, and the owner's text may.
export function semFormatoDoPainel(texto) {
  if (typeof texto !== 'string' || !texto.startsWith(`${MARCA_DO_PAINEL}\n`)) return texto;
  const separador = `\n\n${MARCA_DO_DONO}\n`;
  const i = texto.indexOf(separador);
  return i < 0 ? texto : texto.slice(i + separador.length);
}
