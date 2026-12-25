// An agent's Telegram bot through the dashboard (Settings screen): connect, disconnect and the state. Only the owner gets here.
// The token goes only to the workspace .env (TELEGRAM_BOT_TOKEN_<ID>); the registry keeps the bot's @ and id. No
// response, error or log carries the token. Connect and disconnect run in the agent screens' queue; if the gateway refuses the
// new config, .env and registry go back to what they were.
import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REVY, botDoAgente, definirBot, idValido, lerAgentes, variavelDoBot } from '../../ops/agente/agentes.mjs';
import { lerBot, sugestaoDeBot } from '../../ops/canal/telegram.mjs';
import { definirVariavel, lerVariaveis } from '../../ops/comum/env-arquivo.mjs';
import { arquivoAgentes, relativo } from '../../ops/comum/caminhos.mjs';
import { erro } from '../../ops/comum/util.mjs';
import { lerCliente, moduloLigado } from '../../ops/comum/cliente.mjs';
import { donoDoTelegram } from '../../ops/canal/telegram.mjs';
import { lerPessoas } from '../../ops/pessoas/pessoa.mjs';
import { devolver, lerTexto, naFila } from './agentes.mjs';
import { cancelarPareamento } from './pareamento-telegram.mjs';

const CACHE_MS = 5 * 60_000;
const TOKEN_RUIM = 'Esse token não funcionou. Copie de novo a mensagem do BotFather.';
const SEM_TELEGRAM = 'Não consegui falar com o Telegram agora. Tente de novo em instantes.';
const OCULTO = 'O Telegram está desligado neste servidor.';
const VARIAVEL_REVY = 'TELEGRAM_BOT_TOKEN';
const MODULO_DESLIGADO = 'Os bots de agente no Telegram não estão ligados neste servidor.';
const NAO_SUBIU = (feito) => `${feito}, mas o gateway não subiu de novo. Confira o painel de serviços.`;

// The previous .env, byte by byte, when nobody touched it after this screen; otherwise only the variable's line comes back.
function devolverEnv(raiz, variavel, { antes, depois, antigo }) {
  const arquivo = join(raiz, '.env');
  try {
    if (lerTexto(arquivo) === depois) {
      if (antes === null) return rmSync(arquivo, { force: true });
      const temporario = arquivo + '.tmp';
      writeFileSync(temporario, antes, { mode: 0o600 });
      if (process.platform !== 'win32') chmodSync(temporario, 0o600);
      return renameSync(temporario, arquivo);
    }
  } catch { /* falls to swapping the line */ }
  definirVariavel(raiz, variavel, antigo ?? null);
}

// The dashboard keeps the start environment and the children inherit it: after touching .env, this process's environment now
// holds what the file says (the variable vanishes when the line vanishes). Whoever reads from the environment (Health, getMe, notices) sees the new one.
function sincronizarAmbiente(raiz, ambiente, nomes) {
  if (!ambiente || typeof ambiente !== 'object') return;
  let variaveis = {};
  try { variaveis = lerVariaveis(raiz); } catch { return; }
  for (const nome of nomes) { if (Object.hasOwn(variaveis, nome)) ambiente[nome] = variaveis[nome]; else delete ambiente[nome]; }
}

const semOcultar = (raiz) => { if (lerCliente(raiz).ocultar.includes('telegram')) throw erro(409, OCULTO); };
const tokenDaRevy = (raiz) => lerVariaveis(raiz)[VARIAVEL_REVY]?.trim() || '';

// The agent the dashboard may link to a bot: valid id, not Revy, existing.
function agenteDoBot(raiz, id) {
  if (!idValido(id)) throw erro(400, 'Agente inválido.');
  if (id === REVY) throw erro(400, 'A Revy usa o bot principal; não tem bot de agente.');
  const registro = lerAgentes(raiz);
  if (!Object.hasOwn(registro, id)) throw erro(404, 'Esse agente não existe mais.');
  return { registro, agente: registro[id] };
}

// getMe kept for 5 min per agent (like site/servidor/telegram.mjs). The key carries the bot id: another bot does not inherit.
const guardados = new Map();
const chave = (raiz, id) => `${raiz}\u0000${id}`;

async function reiniciarComAviso(reiniciar, feito) {
  try {
    const r = await reiniciar();
    if (Array.isArray(r) && r.some((x) => x?.subiu === false)) return NAO_SUBIU(feito);
  } catch { return NAO_SUBIU(feito); }
  return undefined;
}

// Revy's bot: only one per installation, in .env as TELEGRAM_BOT_TOKEN. Does not need the agent bots module.
// `aoMudar` runs when .env changes (and when it reverts): the server clears the getMe cache and cancels the pairing in progress.
async function conectarRevy({ raiz, token, regenerar, reiniciar, buscar, env, aoMudar = () => {} }) {
  semOcultar(raiz);
  const registro = lerAgentes(raiz);
  const limpo = typeof token === 'string' ? token.trim() : token;
  const lido = await lerBot(limpo, { buscar });
  if (!lido.ok) throw lido.motivo === 'rede' ? erro(502, SEM_TELEGRAM) : erro(400, TOKEN_RUIM);
  if (!lido.usuario) throw erro(400, TOKEN_RUIM);
  const outro = Object.entries(registro).find(([outroId, a]) => outroId !== REVY && botDoAgente(a)?.id === lido.id);
  if (outro) throw erro(409, `Esse bot já está ligado a ${outro[1].nome}.`);
  const arquivoEnv = join(raiz, '.env'), envAntes = lerTexto(arquivoEnv), antigo = lerVariaveis(raiz)[VARIAVEL_REVY];
  let envDepois = null;
  const desfazer = () => {
    if (envDepois !== null) { try { devolverEnv(raiz, VARIAVEL_REVY, { antes: envAntes, depois: envDepois, antigo }); } catch { /* the environment below follows the file */ } }
    sincronizarAmbiente(raiz, env, [VARIAVEL_REVY]);
  };
  try { definirVariavel(raiz, VARIAVEL_REVY, limpo); envDepois = lerTexto(arquivoEnv); }
  catch (e) { desfazer(); throw e.status ? e : erro(500, 'Não foi possível gravar o bot; nada foi salvo.'); }
  sincronizarAmbiente(raiz, env, [VARIAVEL_REVY]);
  guardados.delete(chave(raiz, REVY)); aoMudar();
  try { await regenerar(); }
  catch {
    desfazer(); guardados.delete(chave(raiz, REVY)); aoMudar();
    await regenerar().catch(() => {});
    throw erro(500, 'O gateway recusou; nada foi salvo.');
  }
  const aviso = await reiniciarComAviso(reiniciar, 'Conectado');
  return { telegram: { usuario: lido.usuario }, falta: faltaDaConta(raiz), mexidos: [], ...(aviso && { aviso }) };
}

// "pessoa": there is a bot, but the owner has not yet linked their account (without telegram.id, Revy answers nobody).
function contaDoDono(raiz) {
  let perfil;
  try { perfil = donoDoTelegram(lerPessoas(raiz))?.[1]; } catch { perfil = undefined; }
  return { tem: Number.isSafeInteger(perfil?.telegram?.id) && perfil.telegram.id > 0, grupo: perfil?.telegram?.grupo != null };
}
const faltaDaConta = (raiz) => contaDoDono(raiz).tem ? null : 'pessoa';

// Removes the variable, regenerates (the new config no longer cites the token; the line comes back if the gateway refuses) and restarts.
// The owner's account, group and topics stay in config/pessoas.json.
async function desconectarRevy({ raiz, regenerar, reiniciar, env, aoMudar = () => {} }) {
  if (!Object.hasOwn(lerVariaveis(raiz), VARIAVEL_REVY)) return { telegram: null, mexidos: [] };
  const arquivoEnv = join(raiz, '.env'), envAntes = lerTexto(arquivoEnv), antigo = lerVariaveis(raiz)[VARIAVEL_REVY];
  definirVariavel(raiz, VARIAVEL_REVY, null);
  const envDepois = lerTexto(arquivoEnv);
  sincronizarAmbiente(raiz, env, [VARIAVEL_REVY]);
  guardados.delete(chave(raiz, REVY)); aoMudar();
  try { await regenerar(); }
  catch {
    try { devolverEnv(raiz, VARIAVEL_REVY, { antes: envAntes, depois: envDepois, antigo }); } catch { /* the environment below follows the file */ }
    sincronizarAmbiente(raiz, env, [VARIAVEL_REVY]); aoMudar();
    await regenerar().catch(() => {});
    throw erro(500, 'O gateway recusou; o bot continua conectado.');
  }
  const aviso = await reiniciarComAviso(reiniciar, 'Desconectado');
  return { telegram: null, mexidos: [], ...(aviso && { aviso }) };
}

export function conectarTelegram({ raiz, id, token, regenerar, reiniciar, buscar, env = process.env, aoMudar }) {
  if (id === REVY) return naFila(raiz, () => conectarRevy({ raiz, token, regenerar, reiniciar, buscar, env, aoMudar }));
  return naFila(raiz, async () => {
    semOcultar(raiz);
    if (!moduloLigado('telegramAgentes', raiz)) throw erro(409, MODULO_DESLIGADO);
    const { registro } = agenteDoBot(raiz, id);
    const limpo = typeof token === 'string' ? token.trim() : token;
    const lido = await lerBot(limpo, { buscar });
    if (!lido.ok) throw lido.motivo === 'rede' ? erro(502, SEM_TELEGRAM) : erro(400, TOKEN_RUIM);
    if (!lido.usuario) throw erro(400, TOKEN_RUIM);
    // The same bot on two agents (or on Revy's) would make two gateway accounts read the same messages.
    const outro = Object.entries(registro).find(([outroId, a]) => outroId !== id && botDoAgente(a)?.id === lido.id);
    if (outro) throw erro(409, `Esse bot já está ligado a ${outro[1].nome}.`);
    // getMe already checked that the bot id is the number before ":" in the token; Revy's comes from its token the same way.
    const tokenRevy = lerVariaveis(raiz).TELEGRAM_BOT_TOKEN?.trim() || env?.TELEGRAM_BOT_TOKEN?.trim() || '';
    if (tokenRevy && tokenRevy.split(':')[0] === String(lido.id)) throw erro(409, `Esse bot já está ligado a ${registro[REVY].nome}.`);

    const variavel = variavelDoBot(id), arquivoEnv = join(raiz, '.env'), arquivoReg = arquivoAgentes(raiz);
    const envAntes = lerTexto(arquivoEnv), regAntes = lerTexto(arquivoReg), antigo = lerVariaveis(raiz)[variavel];
    let envDepois = null;
    const desfazer = () => {
      if (envDepois !== null) { try { devolverEnv(raiz, variavel, { antes: envAntes, depois: envDepois, antigo }); } catch { /* the registry below also reverts */ } }
      devolver(arquivoReg, regAntes);
    };
    try {
      definirVariavel(raiz, variavel, limpo);
      envDepois = lerTexto(arquivoEnv);
      sincronizarAmbiente(raiz, env, [variavel]);
      definirBot(raiz, id, { usuario: lido.usuario, id: lido.id });
    } catch (e) { desfazer(); throw e.status ? e : erro(500, 'Não foi possível gravar o bot; nada foi salvo.'); }
    guardados.delete(chave(raiz, id));
    try { await regenerar(); }
    catch {
      desfazer(); sincronizarAmbiente(raiz, env, [variavel]);
      // gateway.sh already swapped the config for the refused one before validating: generates again, now with the previous .env and registry.
      await regenerar().catch(() => {});
      throw erro(500, 'O gateway recusou; nada foi salvo.');
    }
    // The pairing that was running through the previous bot was for it: the code dies with the swap.
    cancelarPareamento(raiz, id);
    // A new account or new token only counts with the gateway restarted (hot reload only picks up bindings).
    const aviso = await reiniciarComAviso(reiniciar, 'Conectado');
    const falta = faltaDaConta(raiz);
    return { telegram: { usuario: lido.usuario }, ...(falta && { falta }), mexidos: [relativo.agentes], ...(aviso && { aviso }) };
  });
}

// Removes the block, regenerates (the block comes back if the gateway refuses), removes the variable from .env and restarts the gateway.
// Works with the module off: it is the way to clean a leftover bot.
export function desconectarTelegram({ raiz, id, regenerar, reiniciar, env = process.env, aoMudar }) {
  if (id === REVY) return naFila(raiz, () => desconectarRevy({ raiz, regenerar, reiniciar, env, aoMudar }));
  return naFila(raiz, async () => {
    const { agente } = agenteDoBot(raiz, id), variavel = variavelDoBot(id);
    // Nothing linked (repeated click): no new config or gateway restart.
    if (!botDoAgente(agente) && !Object.hasOwn(lerVariaveis(raiz), variavel)) return { telegram: null, mexidos: [relativo.agentes] };
    const arquivoReg = arquivoAgentes(raiz), regAntes = lerTexto(arquivoReg);
    try { definirBot(raiz, id, null); }
    catch (e) { devolver(arquivoReg, regAntes); throw e; }
    guardados.delete(chave(raiz, id)); cancelarPareamento(raiz, id);
    try { await regenerar(); }
    catch {
      devolver(arquivoReg, regAntes);
      await regenerar().catch(() => {});
      throw erro(500, 'O gateway recusou; o bot continua conectado.');
    }
    if (Object.hasOwn(lerVariaveis(raiz), variavel)) { definirVariavel(raiz, variavel, null); sincronizarAmbiente(raiz, env, [variavel]); }
    const aviso = await reiniciarComAviso(reiniciar, 'Desconectado');
    return { telegram: null, mexidos: [relativo.agentes], ...(aviso && { aviso }) };
  });
}

// The agent bot's @ and link from the registry, without network; null without bot. Validates the agent like the other routes.
export function botDaTela(raiz, id) {
  if (id === REVY) throw erro(400, 'Use botDaRevy para a Revy.');
  const bot = botDoAgente(agenteDoBot(raiz, id).agente);
  return bot ? { usuario: bot.usuario, link: `https://t.me/${bot.usuario}` } : null;
}

// What the Telegram block of Settings shows: the bot, whether it answers getMe with the .env token and, without a bot, the
// name and @ suggestion for BotFather. `conectado` is null when it could not be checked (network, 429, 5xx): does not become
// "refused" and is not kept, so the next request asks again. With the module off, or Telegram in `ocultar`, gives 409 and the screen vanishes,
// unless a bot was left: then the state comes back, for the owner to disconnect.
export async function estadoTelegram({ raiz, id, buscar, agora = Date.now() }) {
  if (id === REVY) return estadoDaRevy({ raiz, buscar, agora });
  const { agente } = agenteDoBot(raiz, id);
  const salvo = botDoAgente(agente);
  if (!salvo) semOcultar(raiz);
  if (!salvo && !moduloLigado('telegramAgentes', raiz)) throw erro(409, MODULO_DESLIGADO);
  const bot = salvo ? { usuario: salvo.usuario, link: `https://t.me/${salvo.usuario}` } : null;
  let conectado = false;
  if (salvo) {
    const k = chave(raiz, id), guardado = guardados.get(k);
    if (guardado && guardado.bot === salvo.id && agora < guardado.ate) conectado = guardado.conectado;
    else {
      const token = lerVariaveis(raiz)[variavelDoBot(id)]?.trim();
      const lido = token ? await lerBot(token, { buscar }) : { ok: false };
      if (lido.motivo === 'rede') conectado = null;
      else {
        conectado = lido.ok === true && lido.id === salvo.id;
        guardados.set(k, { ate: agora + CACHE_MS, bot: salvo.id, conectado });
      }
    }
  }
  // The same format as Revy's: without the owner's account linked, the gateway does not start the agent bot's account (ops/agente/config.mjs),
  // so the bot exists but does not answer; the screen asks for pairing, which can be done through the agent's own bot.
  const conta = contaDoDono(raiz);
  return { configurado: Boolean(salvo), bot, conectado, falta: salvo && !conta.tem ? 'pessoa' : null, grupo: conta.grupo, sugestao: bot ? null : sugestaoDeBot({ id, nome: agente.nome }) };
}

// Revy's bot from the .env token: the @ and link come from getMe (Revy has no bot in the registry). Without checking (network), bot null.
async function lerBotDaRevy({ raiz, buscar, agora }) {
  const token = tokenDaRevy(raiz);
  if (!token) return { configurado: false, bot: null, conectado: false };
  const k = chave(raiz, REVY), guardado = guardados.get(k), dono = token.split(':')[0];
  if (guardado && guardado.bot === dono && agora < guardado.ate) return { configurado: true, bot: guardado.usuario ? { usuario: guardado.usuario, link: `https://t.me/${guardado.usuario}` } : null, conectado: guardado.conectado };
  const lido = await lerBot(token, { buscar });
  if (lido.motivo === 'rede') return { configurado: true, bot: null, conectado: null };
  const conectado = lido.ok === true, usuario = conectado ? lido.usuario : null;
  guardados.set(k, { ate: agora + CACHE_MS, bot: dono, conectado, usuario });
  return { configurado: true, bot: usuario ? { usuario, link: `https://t.me/${usuario}` } : null, conectado };
}

async function estadoDaRevy({ raiz, buscar, agora }) {
  semOcultar(raiz);
  const { configurado, bot, conectado } = await lerBotDaRevy({ raiz, buscar, agora });
  const conta = contaDoDono(raiz);
  const nome = lerAgentes(raiz)[REVY]?.nome ?? 'Revy';
  return { revy: true, configurado, bot, conectado, falta: configurado && !conta.tem ? 'pessoa' : null, grupo: conta.grupo, sugestao: configurado ? null : sugestaoDeBot({ id: REVY, nome }) };
}

// The Revy bot link for the screen's QR. null without token or without a way to check.
export async function botDaRevy({ raiz, buscar, agora = Date.now() }) {
  semOcultar(raiz);
  return (await lerBotDaRevy({ raiz, buscar, agora })).bot;
}
