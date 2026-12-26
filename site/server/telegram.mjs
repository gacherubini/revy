// Telegram state for the dashboard: the bot answers (getMe, kept for 5 min) and when the last notice went out.
// The token stays only in the server environment; nothing of it leaves here. No own network in tests: `buscar` comes by injection.
import { existsSync, readFileSync } from 'node:fs';
import { consultarBot } from '../../ops/channel/telegram.mjs';
import { arquivoCronsLog } from '../../ops/common/paths.mjs';

const CACHE_MS = 5 * 60_000;

// The time (ISO) of the last delivered routine, from crons.log; null if there is no log or nothing was delivered.
export function ultimoEnvio(raiz) {
  const arquivo = arquivoCronsLog(raiz);
  if (!existsSync(arquivo)) return null;
  let ultimo = null;
  for (const linha of readFileSync(arquivo, 'utf8').split('\n').slice(-500)) {
    try { const x = JSON.parse(linha); if (x?.entregue === true && typeof x.quando === 'string') ultimo = x.quando; } catch { /* crooked line */ }
  }
  return ultimo;
}

export function criarTelegram({ raiz, ambiente = process.env, buscar, agora = () => Date.now() }) {
  let guardado = null; // { ate, conectado, bot }
  return {
    // The bot changed (connected, swapped or removed): the kept getMe was for the previous one.
    esquecer() { guardado = null; },
    async estado() {
      if (!guardado || agora() >= guardado.ate) {
        const { conectado, bot } = await consultarBot(ambiente.TELEGRAM_BOT_TOKEN?.trim(), { buscar });
        guardado = { ate: agora() + CACHE_MS, conectado, bot };
      }
      let envio = null;
      try { envio = ultimoEnvio(raiz); } catch { /* no read: no known send */ }
      return { conectado: guardado.conectado, bot: guardado.bot, ultimoEnvio: envio };
    },
  };
}
