// Agent WhatsApp connection through the dashboard: reads the state, generates the QR, waits for the scan and disconnects.
// Each agent has its own account on the gateway (`conta`): Revy, the default ("default"); the others, agente-<id>.
//
// The QR gives ownership of the agent's WhatsApp account. So it and the flow key stay only in this process's
// memory, tied to the dashboard session that asked: none of it goes to log, error record,
// disk or cache. The browser receives the state name, a fixed text and the QR image. Nothing the
// agent writes in free text is passed on.
//
// One number, one agent: after connecting, the dashboard reads the chip number and checks it against those of the other accounts. Repeated,
// the new account is disconnected at once. Each chip's number stays in estado/numeros-dos-chips.json (outside git).
import { execFile, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registrarErro } from '../../ops/comum/erros.mjs';
import { ambienteComRaizes, scriptDoMotor } from '../../ops/comum/raizes.mjs';
import { erro } from './skills.mjs';
import { ehObjeto as objeto, gravarAtomico } from '../../ops/comum/util.mjs';
import { CONTA_PADRAO, contasDeAgente, formasDoNumero, whatsappAtivo } from '../../ops/canal/whatsapp.mjs';
import { REVY, lerAgentes } from '../../ops/agente/agentes.mjs';
import { lerPessoas } from '../../ops/pessoas/pessoa.mjs';

// The reader is the office owner: no technical term. The request for help is always "Tell whoever installed Revy Agents."
export const TEXTOS = {
  conectado: { titulo: 'WhatsApp conectado', texto: 'O agente está recebendo e enviando mensagens.' },
  desconectado: { titulo: 'WhatsApp desconectado', texto: 'O agente não recebe nem envia mensagens até você conectar.' },
  reconectando: { titulo: 'WhatsApp sem conexão agora', texto: 'O agente já foi conectado, mas está sem conexão neste momento. Espere um minuto e verifique de novo. Se continuar, avise quem instalou o Revy Agents.' },
  qr: { titulo: 'Leia o código com o celular do agente', texto: 'O código muda sozinho de tempos em tempos. Esta página acompanha.' },
  expirou: { titulo: 'O código expirou', texto: 'Ninguém leu o código a tempo. Gere outro e leia em seguida.' },
  conectou: { titulo: 'Conectou', texto: 'O WhatsApp do agente está ligado. Pode fechar esta página.' },
  'fora-do-ar': { titulo: 'Agente fora do ar', texto: 'Enquanto ele não voltar, as mensagens ficam sem resposta. Avise quem instalou o Revy Agents.' },
  indisponivel: { titulo: 'WhatsApp ainda não instalado', texto: 'O WhatsApp ainda não foi instalado no agente. Avise quem instalou o Revy Agents.' },
  desligado: { titulo: 'WhatsApp desligado', texto: 'O agente não usa o WhatsApp. Informe o número de quem vai conversar com ele para ligar.' },
  erro: { titulo: 'Não deu certo', texto: 'Não foi possível concluir. Tente de novo em um minuto. Se continuar, avise quem instalou o Revy Agents.' },
  repetido: { titulo: 'Esse chip já atende outro agente', texto: 'O chip que você leu já atende outro agente, e um chip só atende um agente. Desconectei daqui. Leia o código com outro chip.' },
};
const tela = (estado, extra) => ({ estado, ...TEXTOS[estado], ...extra });

const PREFIXO = 'data:image/png;base64,';
const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const LIMITE_QR = 400_000;
// The QR goes back to the agent as a command line argument on waiting; above this the line does not fit on Windows.
const LIMITE_ARGUMENTO = 24_000;
const INICIOS = 5, JANELA_MS = 10 * 60000;
// The agent discards the login flow after 3 minutes; the dashboard stops a bit before.
const VALIDADE_MS = 175_000;
const ESPERA_MS = 25_000;
const malformado = () => Object.assign(new Error('resposta inesperada'), { tipo: 'malformado' });

// The agent delivers the QR as a PNG data URL. Anything else (another type, URL, base64 that is not PNG) becomes null.
export function pngDoQr(valor) {
  if (typeof valor !== 'string' || valor.length > LIMITE_QR || !valor.startsWith(PREFIXO)) return null;
  const base = valor.slice(PREFIXO.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base)) return null;
  const bytes = Buffer.from(base, 'base64');
  return bytes.subarray(0, 8).equals(ASSINATURA_PNG) ? bytes : null;
}

// Output of `openclaw gateway call <method> --json`: on success, the raw result; on failure,
// { ok: false, error: { type } } with gateway_transport_error (did not reach) or gateway_request_error (refused).
export function lerSaida(codigo, saida) {
  let valor;
  try { valor = JSON.parse(saida.slice(saida.indexOf('{'))); } catch { valor = undefined; }
  if (objeto(valor) && valor.ok === false && objeto(valor.error)) {
    if (valor.error.type === 'gateway_request_error') throw Object.assign(new Error(String(valor.error.message ?? '')), { tipo: 'pedido' });
    throw Object.assign(new Error('agente fora do ar'), { tipo: 'fora' });
  }
  if (codigo !== 0) throw Object.assign(new Error('agente fora do ar'), { tipo: 'fora' });
  if (!objeto(valor)) throw malformado();
  return valor;
}

// Same path as site/servidor/retomar.mjs: asynchronous child process through ops/agente/gateway.sh, which loads .env and profile.
// The gateway token stays in .env and in the child process; the error output is discarded, not read.
export function chamarGateway(raiz) {
  return (metodo, params, { sinal, timeoutMs = 15_000 } = {}) => new Promise((ok, falha) => {
    const args = [scriptDoMotor('ops/agente/gateway.sh', { barra: true }), 'gateway', 'call', metodo, '--params', JSON.stringify(params), '--timeout', String(timeoutMs), '--json'];
    const filho = spawn('bash', args, { cwd: raiz, env: ambienteComRaizes(raiz), timeout: timeoutMs + 30_000, signal: sinal, stdio: ['ignore', 'pipe', 'ignore'] });
    const partes = []; let tamanho = 0;
    filho.stdout.on('data', (parte) => {
      tamanho += parte.length;
      if (tamanho > 4 * 1024 * 1024) { filho.kill(); return falha(malformado()); }
      partes.push(parte);
    });
    filho.on('error', (e) => falha(Object.assign(e, { tipo: 'fora' })));
    filho.on('close', (codigo) => { try { ok(lerSaida(codigo, Buffer.concat(partes).toString('utf8'))); } catch (e) { falha(e); } });
  });
}

const E164 = /^\+?\d{8,15}$/;
const comMais = (n) => (n.startsWith('+') ? n : '+' + n);
const comFinal = (numero) => (numero ? tela('conectado', { texto: `O agente está usando o número com final ${numero.slice(-4)}.` }) : tela('conectado'));

// The channel summary (with the chip number) is that of the gateway default account: it applies to Revy when it is the default.
function lerStatus(r) {
  if (!objeto(r) || !objeto(r.channels)) throw malformado();
  const resumo = r.channels.whatsapp;
  const contas = objeto(r.channelAccounts) && Array.isArray(r.channelAccounts.whatsapp) ? r.channelAccounts.whatsapp.filter(objeto) : [];
  const padrao = objeto(r.channelDefaultAccountId) ? r.channelDefaultAccountId.whatsapp : undefined;
  return { resumo, contas, padrao, doResumo: padrao === undefined || padrao === CONTA_PADRAO };
}
export function numeroDoResumo(r) {
  const { resumo, doResumo } = lerStatus(r);
  return doResumo && objeto(resumo) && objeto(resumo.self) && typeof resumo.self.e164 === 'string' && E164.test(resumo.self.e164) ? comMais(resumo.self.e164) : null;
}

// `guardado`: the number the dashboard read when the account connected (an agent account does not bring the number in the state).
function projetar(r, conta = CONTA_PADRAO, guardado = null) {
  const { resumo, contas, padrao, doResumo } = lerStatus(r);
  // Without the WhatsApp plugin the gateway answers normally, it just does not list the channel.
  if (resumo === undefined && !contas.length) return tela('indisponivel');
  if (!objeto(resumo)) throw malformado();
  if (conta === CONTA_PADRAO && doResumo) {
    const daConta = contas.find(c => c.accountId === padrao) ?? contas[0] ?? {};
    const campo = nome => typeof resumo[nome] === 'boolean' ? resumo[nome] : daConta[nome] === true;
    if (campo('connected')) return comFinal(numeroDoResumo(r));
    return tela(campo('linked') ? 'reconectando' : 'desconectado');
  }
  // Agent account: its row. Off the list (config still without it) it is not ready.
  const daConta = contas.find(c => c.accountId === conta);
  if (!daConta) return tela('indisponivel');
  if (daConta.connected === true) return comFinal(guardado);
  if (daConta.linked === false || daConta.healthState === 'logged-out') return tela('desconectado');
  return tela(guardado ? 'reconectando' : 'desconectado');
}

// ---- Number of each chip ----
const arquivoDosChips = (raiz) => join(raiz, 'estado', 'numeros-dos-chips.json');
function lerChips(raiz) {
  try { const d = JSON.parse(readFileSync(arquivoDosChips(raiz), 'utf8')); return objeto(d) ? Object.fromEntries(Object.entries(d).filter(([, n]) => typeof n === 'string' && E164.test(n))) : {}; } catch { return {}; }
}
function anotarChip(raiz, conta, numero) {
  const atual = lerChips(raiz);
  if ((atual[conta] ?? null) === numero) return;
  const { [conta]: _antigo, ...resto } = atual;
  try { gravarAtomico(arquivoDosChips(raiz), JSON.stringify(numero ? { ...resto, [conta]: numero } : resto, null, 2) + '\n'); } catch { /* without note: the state just does not show the ending */ }
}
const mesmoNumero = (a, b) => formasDoNumero(a).some((f) => formasDoNumero(b).includes(f));

// The accounts on the gateway now, with each one's agent name (the same rule as the gateway config).
function contasNoGateway(raiz) {
  let registro = {}, pessoas = {};
  try { registro = lerAgentes(raiz); pessoas = lerPessoas(raiz); } catch { return []; }
  const nome = (id) => (typeof registro[id]?.nome === 'string' && registro[id].nome) || id;
  return [...(whatsappAtivo(raiz) ? [{ conta: CONTA_PADRAO, nome: nome(REVY) }] : []), ...contasDeAgente(pessoas, registro).map((c) => ({ conta: c.conta, nome: nome(c.agente) }))];
}

// `openclaw directory self` of the account: the number of the linked chip, read by OpenClaw itself. BRAIN_CONFIG_GERAR=0: does not regenerate the config.
function comandoDoGateway(raiz) {
  return (args, { timeoutMs }) => new Promise((ok) => {
    const gateway = scriptDoMotor('ops/agente/gateway.sh', { barra: true });
    execFile('bash', [gateway, ...args], { cwd: raiz, env: { ...ambienteComRaizes(raiz), BRAIN_CONFIG_GERAR: '0' }, timeout: timeoutMs, maxBuffer: 1024 * 1024, windowsHide: true }, (e, stdout) => {
      ok({ codigo: e ? 1 : 0, stdout: String(stdout ?? '') });
    });
  });
}
export function numeroDoDiretorio(codigo, saida) {
  if (codigo !== 0) return null;
  let v; try { v = JSON.parse(saida.slice(saida.indexOf('{'))); } catch { return null; }
  const n = objeto(v) ? (objeto(v.raw) && typeof v.raw.e164 === 'string' ? v.raw.e164 : v.id) : null;
  return typeof n === 'string' && E164.test(n) ? comMais(n) : null;
}

export function criarCanalWhatsapp({ raiz, chamar = chamarGateway(raiz), agora = () => Date.now(), comando = comandoDoGateway(raiz) }) {
  let fluxo = null;
  const inicios = new Map();
  // Revy calls as usual, without account (the default). An agent account goes explicitly in every gateway request.
  const daConta = (conta) => (conta === CONTA_PADRAO ? {} : { accountId: conta });

  const encerrar = (meu = fluxo) => { if (meu && fluxo === meu) { fluxo = null; meu.cancelar.abort(); } };
  function falha(e, pessoa) {
    const estado = e?.tipo === 'fora' ? 'fora-do-ar' : e?.tipo === 'pedido' && /provider is not available/.test(e.message) ? 'indisponivel' : 'erro';
    // Only category and fixed sentence: the agent message may carry a number, path or the QR itself.
    if (pessoa !== undefined) {
      const frase = estado === 'fora-do-ar' ? 'agente fora do ar no painel do WhatsApp' : estado === 'indisponivel' ? 'WhatsApp não instalado no agente' : 'resposta inesperada no painel do WhatsApp';
      registrarErro(raiz, { pessoa, origem: 'agente', tipo: 'canal-whatsapp', frase, agora: agora() });
    }
    return tela(estado);
  }

  // Read: does not record an error (the page queries on opening, and the agent offline already has its own notice).
  async function estado({ sinal, conta = CONTA_PADRAO } = {}) {
    try { return projetar(await chamar('channels.status', {}, { sinal, timeoutMs: 15_000 }), conta, lerChips(raiz)[conta] ?? null); } catch (e) { return falha(e); }
  }

  // An account's chip number: Revy's comes in the state summary; an agent's, from `directory self`. null if it did not work.
  async function numeroDaConta(conta) {
    if (conta === CONTA_PADRAO) { try { const n = numeroDoResumo(await chamar('channels.status', {}, { timeoutMs: 15_000 })); if (n) return n; } catch { /* try the directory */ } }
    try { const r = await comando(['directory', 'self', '--channel', 'whatsapp', '--account', conta, '--json'], { timeoutMs: 90_000 }); return numeroDoDiretorio(r.codigo, r.stdout); } catch { return null; }
  }

  // Connected: the number cannot be on another account. Repeated, this one leaves (logout) and the screen says with whom it is.
  // Without being able to read this account's number, it stays linked (the error record keeps the fixed sentence).
  async function depoisDeConectar(conta, pessoa) {
    const outras = contasNoGateway(raiz).filter((c) => c.conta !== conta);
    // Only Revy on the gateway: nothing to check, as always.
    if (!outras.length && conta === CONTA_PADRAO) return tela('conectou');
    const meu = await numeroDaConta(conta);
    if (!meu) { if (pessoa !== undefined) registrarErro(raiz, { pessoa, origem: 'agente', tipo: 'canal-whatsapp', frase: 'não consegui ler o número do chip conectado', agora: agora() }); return tela('conectou'); }
    const guardados = lerChips(raiz);
    for (const outra of outras) {
      const numero = guardados[outra.conta] ?? await numeroDaConta(outra.conta);
      if (numero && !guardados[outra.conta]) anotarChip(raiz, outra.conta, numero);
      if (!numero || !mesmoNumero(numero, meu)) continue;
      try { await chamar('channels.logout', { channel: 'whatsapp', ...daConta(conta) }, { timeoutMs: 30_000 }); } catch { /* the state shows what stayed */ }
      anotarChip(raiz, conta, null);
      return tela('repetido', { texto: `O chip que você leu já atende ${outra.nome}, e um chip só atende um agente. Desconectei daqui. Leia o código com outro chip, ou desconecte ${outra.nome} antes.` });
    }
    anotarChip(raiz, conta, meu);
    return tela('conectou');
  }

  async function iniciar({ sessao, pessoa = null, conta = CONTA_PADRAO } = {}) {
    const recentes = (inicios.get(conta) ?? []).filter(quando => quando > agora() - JANELA_MS);
    // WhatsApp punishes excessive reconnection: the dashboard cannot become a hammer.
    if (recentes.length >= INICIOS) throw erro(429, 'Muitas tentativas seguidas. Espere dez minutos antes de gerar outro código.');
    inicios.set(conta, [...recentes, agora()]);
    encerrar();
    const meu = fluxo = { sessao, conta, cancelar: new AbortController(), inicio: agora(), versao: 0, qr: null, png: null, chave: undefined, esperando: false };
    let r;
    try { r = await chamar('web.login.start', { channel: 'whatsapp', ...daConta(conta), timeoutMs: 30_000 }, { sinal: meu.cancelar.signal, timeoutMs: 45_000 }); }
    catch (e) { if (fluxo !== meu) return tela('expirou'); encerrar(meu); return falha(e, pessoa); }
    if (fluxo !== meu) return tela('expirou');
    if (!objeto(r)) { encerrar(meu); return falha(malformado(), pessoa); }
    if (r.connected === true) { encerrar(meu); return depoisDeConectar(conta, pessoa); }
    if (r.qrDataUrl === undefined) {
      // Without QR and without a new connection: the agent was already linked, or refused. The state says which.
      encerrar(meu);
      const atual = await estado({ conta });
      return ['conectado', 'reconectando', 'fora-do-ar', 'indisponivel'].includes(atual.estado) ? atual : falha(malformado(), pessoa);
    }
    const png = pngDoQr(r.qrDataUrl);
    if (!png) { encerrar(meu); return falha(malformado(), pessoa); }
    Object.assign(meu, { qr: r.qrDataUrl, png, versao: 1, chave: typeof r.sessionKey === 'string' ? r.sessionKey : undefined });
    return tela('qr', { versao: meu.versao });
  }

  // Long wait: the browser calls again while the answer is 'qr'. `sinal` aborts when it gives up.
  async function esperar({ sessao, pessoa = null, sinal, conta = CONTA_PADRAO } = {}) {
    const meu = fluxo;
    if (!meu || meu.sessao !== sessao || meu.conta !== conta || !meu.png) return tela('expirou');
    if (agora() - meu.inicio >= VALIDADE_MS) { encerrar(meu); return tela('expirou'); }
    if (meu.esperando) return tela('qr', { versao: meu.versao });
    meu.esperando = true;
    const comecou = agora();
    let r;
    try {
      r = await chamar('web.login.wait', {
        channel: 'whatsapp', ...daConta(conta), timeoutMs: ESPERA_MS,
        ...(meu.qr.length <= LIMITE_ARGUMENTO ? { currentQrDataUrl: meu.qr } : {}),
        ...(meu.chave ? { sessionKey: meu.chave } : {}),
      }, { sinal: sinal ? AbortSignal.any([sinal, meu.cancelar.signal]) : meu.cancelar.signal, timeoutMs: ESPERA_MS + 15_000 });
    } catch (e) {
      meu.esperando = false;
      if (fluxo !== meu) return tela('expirou');
      // The browser gave up: the flow keeps counting for the next call of the same session.
      if (sinal?.aborted) throw erro(499, 'Pedido cancelado.');
      encerrar(meu); return falha(e, pessoa);
    }
    meu.esperando = false;
    if (fluxo !== meu) return tela('expirou');
    if (!objeto(r) || typeof r.connected !== 'boolean') { encerrar(meu); return falha(malformado(), pessoa); }
    if (r.connected) { encerrar(meu); return depoisDeConectar(conta, pessoa); }
    if (r.qrDataUrl !== undefined) {
      const png = pngDoQr(r.qrDataUrl);
      if (!png) { encerrar(meu); return falha(malformado(), pessoa); }
      Object.assign(meu, { qr: r.qrDataUrl, png, versao: meu.versao + 1 });
      return tela('qr', { versao: meu.versao });
    }
    // Without connection and without new QR: either this wait's time ran out (keeps waiting), or the flow ended on the agent.
    const aindaEsperando = (typeof r.message === 'string' && r.message.startsWith('Still waiting')) || agora() - comecou >= ESPERA_MS * 0.8;
    if (aindaEsperando) return tela('qr', { versao: meu.versao });
    encerrar(meu); return tela('expirou');
  }

  async function desconectar({ pessoa = null, conta = CONTA_PADRAO } = {}) {
    encerrar();
    let r;
    try { r = await chamar('channels.logout', { channel: 'whatsapp', ...daConta(conta) }, { timeoutMs: 30_000 }); } catch (e) { return falha(e, pessoa); }
    if (!objeto(r)) return falha(malformado(), pessoa);
    if (r.cleared !== true) return estado({ conta });
    anotarChip(raiz, conta, null);
    return tela('desconectado');
  }

  return {
    estado, iniciar, esperar, desconectar,
    // The QR image only for the dashboard session that asked, and of the account it asked for.
    qr: (sessao, conta = CONTA_PADRAO) => fluxo && fluxo.sessao === sessao && fluxo.conta === conta && fluxo.png && agora() - fluxo.inicio < VALIDADE_MS ? fluxo.png : null,
    encerrarSessao: (sessao) => { if (fluxo?.sessao === sessao) encerrar(); },
  };
}
