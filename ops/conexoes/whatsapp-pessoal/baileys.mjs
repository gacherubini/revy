// The real socket. Only the service calls it, and only when someone connects: Baileys is loaded in here, at that moment.
import { criarPastaPrivada } from "./comum.mjs";

// The Baileys log may carry message content: it stays mute.
const nada = () => {};
const mudo = { level: "silent", trace: nada, debug: nada, info: nada, warn: nada, error: nada, fatal: nada, child: () => mudo };
const FORA = /@(broadcast|newsletter|bot)$/;

export const opcoesDoSocket = ({ auth }) => ({
  auth,
  logger: mudo,
  // Without this the phone stops notifying: to WhatsApp, the person would be reading here.
  markOnlineOnConnect: false,
  // Only the recent history the phone sends when pairing; not the full one.
  syncFullHistory: false,
  shouldIgnoreJid: (jid) => FORA.test(String(jid ?? "")),
});

export async function abrirSocketDeVerdade(pasta) {
  criarPastaPrivada(pasta);
  const { makeWASocket, useMultiFileAuthState } = await import("baileys");
  const { state, saveCreds } = await useMultiFileAuthState(pasta);
  const s = makeWASocket(opcoesDoSocket({ auth: state }));
  // On disconnect the folder vanishes; a late write fails here and does not take down the service.
  s.ev.on("creds.update", () => { saveCreds().catch(() => {}); });
  return s;
}

// The pieces of a stored audio (the key in `midia`, from mensagens.mjs), downloaded and decrypted as a stream. It does not go through the
// socket: nothing is marked as read. The `signal` cuts the download at the deadline.
export async function baixarAudioDeVerdade(midia, { signal }) {
  const { downloadContentFromMessage } = await import("baileys");
  return downloadContentFromMessage({ mediaKey: Buffer.from(midia.mediaKey, "base64"), directPath: midia.directPath, url: midia.url }, "audio", { options: { signal } });
}
