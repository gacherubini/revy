// Out-of-conversation sends for whoever runs outside the gateway (dashboard, timer and the delegation process). Kept apart so
// resume-request.mjs and ops/agent/delegation.mjs use the same ones without one importing the other.
import { configDoTelegram, enviarTelegram } from "../channel/telegram.mjs";
import { enviarAPessoaNoTelegram, enviarPeloBotDoAgente } from "../channel/telegram-people.mjs";
import { enviarWhatsapp } from "../channel/whatsapp.mjs";
import { lerVariaveis } from "../common/env-file.mjs";
import { lerPessoas } from "../people/person.mjs";

// The delegation process inherits the environment of the brain MCP, which OpenClaw does not fill with the gateway's: the bot token is only in the
// workspace .env (like the database, which also falls back to .env). From .env only the TELEGRAM_* variables go in (what configDoTelegram reads);
// the process environment wins.
function ambienteComEnv(raiz, ambiente) {
  let doArquivo = {};
  try { doArquivo = Object.fromEntries(Object.entries(lerVariaveis(raiz)).filter(([nome]) => /^TELEGRAM_/.test(nome))); } catch { /* no .env */ }
  return { ...doArquivo, ...ambiente };
}

// The same sends the plugin hook hands to enviarForaDaConversa.
export function enviosDoMotor(raiz, { ambiente = process.env } = {}) {
  const env = ambienteComEnv(raiz, ambiente);
  return {
    // `cru` (optional): without Markdown or link preview (third-party text; ops/channel/telegram.mjs).
    enviarAoDono: async (texto, { cru = false } = {}) => {
      const cfg = configDoTelegram(env, lerPessoas(raiz));
      if (!cfg) throw new Error("Telegram não configurado");
      await enviarTelegram(cfg, { para: "dono", texto, cru });
    },
    enviarAPessoa: (alvo, texto) => enviarAPessoaNoTelegram(raiz, alvo, texto, { ambiente: env }),
    enviarPeloBot: (alvo, texto, mais = {}) => enviarPeloBotDoAgente(raiz, alvo, texto, { ...mais, ambiente: env }),
    enviarPeloZap: (destino, texto) => enviarWhatsapp(destino, texto, { raiz, env: ambiente }),
  };
}
