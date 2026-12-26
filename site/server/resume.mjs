// Resumes the agent on Telegram or WhatsApp after the owner decides a request through the dashboard bell.
import { spawn } from 'node:child_process';
import { caminhoDaDecisao, textoDaRetomada } from '../../ops/approval/approval.mjs';
import { entradaDoBotDaChave } from '../../ops/approval/outside-conversation.mjs';
import { contaDaEntrada } from '../../ops/channel/telegram-people.mjs';
import { contaDoZapDaEntrada, numeroParaEnvio } from '../../ops/channel/whatsapp.mjs';
import { estadoDoOpenClaw } from '../../ops/operations/spending.mjs';
import { ambienteComRaizes, scriptDoMotor } from "../../ops/common/roots.mjs";

const DEZ_MIN = 600_000;

// Same path as the dashboard agent: ops/agent/gateway.sh through Git's bash (the PATH one, on Windows, is usually WSL).
// The text starts with "Approved"/"Refused", never with "/", so bash does not convert it into a path.
// A conversation with an agent's bot: --reply-account takes its account along with the channel and chat. Without it, OpenClaw 2026.9.6
// delivers by the default account (Revy's bot) even in the agent bot session. If the account left the gateway (bot disconnected,
// module off), the resume does not go out: never by Revy's bot. Revy goes on without account, as always.
// `iniciar` exists for the test to point to a fake process.
export function retomarNoTelegram(raiz, r, decisao, { iniciar = spawn } = {}) {
  const chat = /:telegram:direct:(\d+)$/.exec(r.chave)?.[1];
  if (!chat) return Promise.reject(new Error('chave sem chat do Telegram'));
  const doBot = entradaDoBotDaChave(r.chave);
  const conta = doBot ? contaDaEntrada(raiz, doBot) : null;
  if (doBot && (doBot !== r.agente || !conta)) return Promise.reject(new Error('conversa com o bot de um agente que não está no gateway: a retomada não sai pelo bot da Revy'));
  const args = [scriptDoMotor('ops/agent/gateway.sh', { barra: true }), 'agent', '--agent', r.agente, '--session-key', r.chave, '--message', textoDaRetomada(r, decisao), '--deliver', '--reply-channel', 'telegram', ...(conta ? ['--reply-account', conta] : []), '--reply-to', chat];
  return new Promise((resolve, reject) => {
    const filho = iniciar('bash', args, { cwd: raiz, env: ambienteComRaizes(raiz), timeout: DEZ_MIN, killSignal: 'SIGKILL', stdio: 'ignore' });
    filho.on('error', reject);
    filho.on('close', (codigo) => (codigo === 0 ? resolve() : reject(new Error(`saiu com ${codigo}`))));
  });
}

// The same as Telegram's, with the key's number (and the form of it WhatsApp accepts) as destination.
// A conversation with an agent's number (agent:<person>--<agent>:whatsapp:direct:<n>): goes out by its account (--reply-account);
// without the account on the gateway, it does not go out, and never by Revy's number.
// `estado` and `iniciar` exist for the test to point to a fake state and process.
export function retomarNoWhatsapp(raiz, r, decisao, { estado = estadoDoOpenClaw(), iniciar = spawn } = {}) {
  const numero = /(\+\d+)$/.exec(r.chave)?.[1];
  if (!numero) return Promise.reject(new Error('chave sem número'));
  const doAgente = /^agent:([^:]+--[^:]+):whatsapp:direct:\+\d+$/.exec(r.chave)?.[1];
  const conta = doAgente ? contaDoZapDaEntrada(raiz, doAgente) : null;
  if (doAgente && (doAgente !== r.agente || !conta)) return Promise.reject(new Error('conversa com o número de um agente que não está no gateway: a retomada não sai pelo número da Revy'));
  const args = [scriptDoMotor('ops/agent/gateway.sh', { barra: true }), 'agent', '--agent', r.agente, '--session-key', r.chave, '--message', textoDaRetomada(r, decisao), '--deliver', '--reply-channel', 'whatsapp', ...(conta ? ['--reply-account', conta] : []), '--reply-to', numeroParaEnvio(estado, numero)];
  return new Promise((resolve, reject) => {
    const filho = iniciar('bash', args, { cwd: raiz, env: ambienteComRaizes(raiz), timeout: DEZ_MIN, killSignal: 'SIGKILL', stdio: 'ignore' });
    filho.on('error', reject);
    filho.on('close', (codigo) => (codigo === 0 ? resolve() : reject(new Error(`saiu com ${codigo}`))));
  });
}

// The channel comes from the request key: the same the dashboard uses to decide whether the server resumes.
export function retomarNoCanal(raiz, r, decisao, opcoes) {
  return caminhoDaDecisao(r) === 'whatsapp' ? retomarNoWhatsapp(raiz, r, decisao, opcoes) : retomarNoTelegram(raiz, r, decisao, opcoes);
}
