// Connects and disconnects an agent's WhatsApp from the screen (Settings), without touching a file by hand.
//
// Connecting, in order, with undo on each failure: valid number without a repeated owner -> official plugin at the exact version of the installed
// OpenClaw (never "latest") -> owner number in config/pessoas.json and the agent key (Revy: modulos.whatsapp in
// config/cliente.json; another agent: `whatsapp: true` on the sheet, in config/agentes.json) -> config regenerated and validated ->
// gateway restarted -> waits for the gateway to answer with the agent account (channels.status) -> ready.
// A pipeline or prospecting agent has no WhatsApp (404): it does not work through WhatsApp.
// Runs in the background and survives the browser closing; one at a time (a second "connect" returns the progress of the running one).
// The error sentences are fixed: npm and gateway output never reaches the browser, the log or the error record.
import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import { donoDoTelegram } from '../../ops/channel/telegram.mjs';
import { formasDoNumero } from '../../ops/channel/whatsapp.mjs';
import { arquivoAgentes, arquivoPessoas, relativo } from '../../ops/common/paths.mjs';
import { CONTA_PADRAO, contaDoZap, zapNaFicha } from '../../ops/channel/whatsapp.mjs';
import { REVY, definirNumeroDoAgente, idValido, lerAgentes, tipoDoAgente } from '../../ops/agent/agents.mjs';
import { moduloLigado } from '../../ops/common/client.mjs';
import { ambienteComRaizes, scriptDoMotor } from '../../ops/common/roots.mjs';
import { erro, gravarAtomico } from '../../ops/common/util.mjs';
import { gravarPessoas, lerPessoas } from '../../ops/people/person.mjs';
import { lerTexto, naFila } from './agents.mjs';
import { TEXTOS } from './whatsapp-channel.mjs';

const NUMERO_RUIM = 'Número inválido. Digite com DDD, por exemplo (51) 99999-0000.';
export const ARQUIVO_CLIENTE = 'config/cliente.json';
const VERSAO = /^\d{4}\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const NAO_ACHOU_NO_NPM = /E404|404 Not Found|No matching version|ETARGET|notarget|not found in (?:the )?registry/i;

export const TEXTOS_ETAPA = {
  instalando: 'Instalando o WhatsApp no agente…',
  gravando: 'Guardando o número e conferindo com o agente…',
  reiniciando: 'Reiniciando o agente para ligar o WhatsApp…',
};
export const ERROS = {
  versao: 'Não achei o WhatsApp para a versão do agente instalada. Avise quem instalou o Revy Agents.',
  desconhecida: 'Não consegui descobrir a versão do agente. Avise quem instalou o Revy Agents.',
  instalar: 'Não consegui instalar o WhatsApp agora. Tente de novo em alguns minutos.',
  gravar: 'Não consegui guardar o número. Nada foi alterado.',
  gateway: 'O agente não aceitou a configuração do WhatsApp. Nada foi alterado.',
  reiniciar: 'O agente não reiniciou. Nada foi alterado.',
  prazo: 'O agente demorou demais para voltar. Nada foi alterado.',
};

// What the person types becomes E.164. Without country code +55 applies. Refuses with the fixed sentence (400).
export function normalizarNumero(entrada) {
  if (typeof entrada !== 'string' || entrada.length > 40 || !/^[\d\s().+-]+$/.test(entrada.trim()) || !entrada.trim()) throw erro(400, NUMERO_RUIM);
  const texto = entrada.trim();
  let digitos = texto.replace(/\D/g, '');
  const comMais = texto.startsWith('+');
  if (!comMais) {
    if (digitos.startsWith('00')) digitos = digitos.slice(2);
    else if (digitos.length === 10 || digitos.length === 11) digitos = '55' + digitos;
    else if (!(digitos.startsWith('55') && (digitos.length === 12 || digitos.length === 13))) throw erro(400, NUMERO_RUIM);
  }
  if (!/^[1-9]\d{7,14}$/.test(digitos)) throw erro(400, NUMERO_RUIM);
  if (digitos.startsWith('55')) {
    const resto = digitos.slice(2);
    if (!/^[1-9]\d/.test(resto) || ![10, 11].includes(resto.length) || (resto.length === 11 && resto[2] !== '9')) throw erro(400, NUMERO_RUIM);
  }
  return '+' + digitos;
}

// The owner (who has dono: true) and their number today; undefined without number.
function donoENumero(raiz) {
  const pessoas = lerPessoas(raiz), dono = donoDoTelegram(pessoas);
  return { pessoas, slug: dono?.[0], numero: typeof dono?.[1]?.numero === 'string' ? dono[1].numero : undefined };
}
export const numeroDoDono = (raiz) => { try { return donoENumero(raiz).numero ?? null; } catch { return null; } };

// ---- Files: writes and undoes ----

const caminhoCliente = (raiz) => `${raiz}/${ARQUIVO_CLIENTE}`;

// modulos.<name> = value in config/cliente.json, without touching the rest. Returns the previous value (undefined if there was none).
function definirModulo(raiz, nome, valor) {
  const texto = lerTexto(caminhoCliente(raiz));
  let atual = {};
  if (texto !== null) { try { atual = JSON.parse(texto); } catch { atual = null; } }
  if (!atual || typeof atual !== 'object' || Array.isArray(atual) || (atual.modulos !== undefined && (!atual.modulos || typeof atual.modulos !== 'object' || Array.isArray(atual.modulos)))) throw erro(500, 'O config/cliente.json não está legível. Corrija o arquivo antes de continuar.');
  const antes = atual.modulos?.[nome];
  gravarAtomico(caminhoCliente(raiz), JSON.stringify({ ...atual, modulos: { ...(atual.modulos ?? {}), [nome]: valor } }, null, 2) + '\n');
  return antes;
}

// Puts the file back as it was: the exact text when nobody touched it after, otherwise only our field.
function devolver(arquivo, antes, depois, campo) {
  try { if (lerTexto(arquivo) === depois) return antes === null ? rmSync(arquivo, { force: true }) : gravarAtomico(arquivo, antes); } catch { /* cai no campo */ }
  campo();
}

// ---- Gateway ----

const GATEWAY = () => scriptDoMotor('ops/agent/gateway.sh', { barra: true });

function comandoDoGateway(raiz) {
  return (args, { timeoutMs }) => new Promise((ok) => {
    execFile('bash', [GATEWAY(), ...args], { cwd: raiz, env: ambienteComRaizes(raiz), timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (e, stdout, stderr) => {
      ok({ codigo: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') });
    });
  });
}

const pronto = (estado) => !['fora-do-ar', 'erro', 'indisponivel'].includes(estado);

// The agent that may have WhatsApp: valid id, existing and common (Revy is common). The others give 404, and the screen hides the panel.
export function agenteDoZap(raiz, id) {
  const agente = id ?? REVY;
  // Revy does not depend on the agent registry: with config/agentes.json broken its channel goes on as always.
  if (agente === REVY) return { agente, conta: CONTA_PADRAO };
  if (!idValido(agente)) throw erro(404, 'Esse agente não existe mais.');
  let ficha;
  try { ficha = lerAgentes(raiz)[agente]; } catch { throw erro(500, 'Não consegui ler os agentes.'); }
  if (!ficha) throw erro(404, 'Esse agente não existe mais.');
  if (tipoDoAgente(ficha) !== 'comum') throw erro(404, 'Esse agente não conversa pelo WhatsApp.');
  return { agente, conta: contaDoZap(agente) };
}
// Is the agent's WhatsApp key on? Revy: the module; another: the sheet.
const chaveLigada = (raiz, agente) => (agente === REVY ? moduloLigado('whatsapp', raiz) : zapNaFicha(lerAgentes(raiz)[agente]));

export function criarLigacaoWhatsapp({ raiz, canal, regenerar, reiniciar, comando = comandoDoGateway(raiz), agora = () => Date.now(), prazos = {}, pausa = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const { instalar: prazoInstalar = 300_000, gateway: prazoGateway = 180_000, consulta = 2_000, guardar = 5 * 60_000 } = prazos;
  // One at a time in the whole server (each connection restarts the gateway); the progress is of one agent.
  let tarefa = null;   // { etapa, agente } while running
  let ultimo = null;   // { estado: 'pronto'|'falhou', erro?, quando, agente }

  const andamento = (agente = REVY) => {
    if (tarefa?.agente === agente) return { estado: 'ligando', etapa: tarefa.etapa, texto: TEXTOS_ETAPA[tarefa.etapa] };
    if (ultimo?.agente === agente && agora() - ultimo.quando < guardar) return ultimo.estado === 'pronto' ? { estado: 'pronto' } : { estado: 'falhou', erro: ultimo.erro };
    return { estado: 'nada' };
  };
  const falhar = (chave) => Object.assign(new Error(ERROS[chave]), { fixo: ERROS[chave] });

  async function versaoDoGateway() {
    const r = await comando(['--version'], { timeoutMs: 60_000 });
    const v = /(\d{4}\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(r.stdout)?.[1];
    if (r.codigo !== 0 || !v || !VERSAO.test(v)) throw falhar('desconhecida');
    return v;
  }
  async function pluginPronto(versao) {
    const r = await comando(['plugins', 'list', '--json'], { timeoutMs: 120_000 });
    try {
      const lista = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))).plugins;
      return Array.isArray(lista) && lista.some((p) => p?.id === 'whatsapp' && p.version === versao && p.status !== 'error');
    } catch { return false; }
  }
  async function garantirPlugin() {
    const versao = await versaoDoGateway();
    if (await pluginPronto(versao)) return;
    const r = await comando(['plugins', 'install', `@openclaw/whatsapp@${versao}`], { timeoutMs: prazoInstalar });
    if (r.codigo === 0) return;
    // It may have worked by another path (already installed): check before failing.
    if (await pluginPronto(versao)) return;
    throw falhar(NAO_ACHOU_NO_NPM.test(`${r.stdout}\n${r.stderr}`) ? 'versao' : 'instalar');
  }

  // Restarts and checks the result; subiu:false is failure. An exception from restart too.
  async function reiniciarOuFalhar() {
    let r;
    try { r = await reiniciar(); } catch { throw falhar('reiniciar'); }
    if (Array.isArray(r) && r.some((x) => x?.subiu === false)) throw falhar('reiniciar');
  }
  async function esperarGateway(conta) {
    const limite = agora() + prazoGateway;
    for (;;) {
      let e; try { e = (await canal.estado(conta === CONTA_PADRAO ? undefined : { conta })).estado; } catch { e = 'fora-do-ar'; }
      if (pronto(e)) return;
      if (agora() >= limite) throw falhar('prazo');
      await pausa(consulta);
    }
  }

  // Writes the owner number and turns on the agent key (Revy: the module; another: the sheet). Returns how to undo: the exact previous
  // text when nobody touched the files after, otherwise only our two fields. A failure mid-write undoes by itself.
  function gravarEstado(numero, slug, agente) {
    const daRevy = agente === REVY;
    const arqP = arquivoPessoas(raiz), arqC = daRevy ? caminhoCliente(raiz) : arquivoAgentes(raiz);
    const antes = { p: lerTexto(arqP), c: lerTexto(arqC) };
    let depois = null, numeroAntes, moduloAntes, fichaAntes;
    const volta = () => {
      const agoraTexto = depois ?? { p: lerTexto(arqP), c: lerTexto(arqC) };
      devolver(arqP, antes.p, agoraTexto.p, () => {
        const p = lerPessoas(raiz);
        if (p[slug]) { const { numero: _n, ...resto } = p[slug]; p[slug] = numeroAntes === undefined ? resto : { ...resto, numero: numeroAntes }; gravarPessoas(raiz, p); }
      });
      devolver(arqC, antes.c, agoraTexto.c, () => {
        if (!daRevy) { if (lerAgentes(raiz)[agente]) definirNumeroDoAgente(raiz, agente, fichaAntes === true); return; }
        const c = JSON.parse(lerTexto(arqC) ?? '{}'), { whatsapp: _w, ...modulos } = c.modulos ?? {};
        gravarAtomico(arqC, JSON.stringify({ ...c, modulos: moduloAntes === undefined ? modulos : { ...modulos, whatsapp: moduloAntes } }, null, 2) + '\n');
      });
    };
    try {
      const pessoas = lerPessoas(raiz); numeroAntes = pessoas[slug].numero;
      pessoas[slug] = { ...pessoas[slug], numero };
      gravarPessoas(raiz, pessoas);
      if (daRevy) moduloAntes = definirModulo(raiz, 'whatsapp', true);
      else { fichaAntes = lerAgentes(raiz)[agente]?.whatsapp; definirNumeroDoAgente(raiz, agente, true); }
    } catch (e) { try { volta(); } catch { /* what did not come back stays for the owner to see in git */ } throw e?.status && e.status !== 404 ? e : falhar('gravar'); }
    depois = { p: lerTexto(arqP), c: lerTexto(arqC) };
    return volta;
  }
  const refazerGateway = async () => { await regenerar().catch(() => {}); await Promise.resolve().then(reiniciar).catch(() => {}); };

  async function rodar({ numero, slug, gravar, agente, conta }) {
    tarefa.etapa = 'instalando';
    await garantirPlugin();
    tarefa.etapa = 'gravando';
    const volta = await naFila(raiz, async () => {
      const volta = gravarEstado(numero, slug, agente);
      try { await regenerar(); } catch { volta(); await regenerar().catch(() => {}); throw falhar('gateway'); }
      tarefa.etapa = 'reiniciando';
      try { await reiniciarOuFalhar(); } catch (e) { volta(); await refazerGateway(); throw e; }
      return volta;
    });
    try { await esperarGateway(conta); }
    catch (e) { await naFila(raiz, async () => { volta(); await refazerGateway(); }); throw e; }
    try { await gravar?.([relativo.pessoas, agente === REVY ? ARQUIVO_CLIENTE : relativo.agentes]); } catch { /* the commit belongs to git-sync: the channel is already connected */ }
  }

  return {
    andamento,
    // Validates at once (400/409) and starts in the background. With a connection in progress returns its progress, without reading the number.
    ligar({ numero, gravar, agente: pedido } = {}) {
      const { agente, conta } = agenteDoZap(raiz, pedido);
      if (tarefa) {
        if (tarefa.agente === agente) return andamento(agente);
        throw erro(409, 'Outro WhatsApp está sendo ligado agora. Espere uns minutos e tente de novo.');
      }
      const novo = normalizarNumero(numero);
      let slug, pessoas;
      try { ({ slug, pessoas } = donoENumero(raiz)); } catch { throw erro(500, ERROS.gravar); }
      if (!slug) throw erro(409, 'Não há dono cadastrado neste servidor.');
      const formas = formasDoNumero(novo);
      const outra = Object.keys(pessoas).find((p) => p !== slug && formasDoNumero(String(pessoas[p]?.numero ?? '')).some((f) => formas.includes(f)));
      if (outra) throw erro(409, 'Esse número já é de outra pessoa do cadastro.');
      tarefa = { etapa: 'instalando', agente };
      ultimo = null;
      rodar({ numero: novo, slug, gravar, agente, conta })
        .then(() => { ultimo = { estado: 'pronto', quando: agora(), agente }; })
        .catch((e) => { ultimo = { estado: 'falhou', erro: e?.fixo ?? e?.message ?? ERROS.gravar, quando: agora(), agente }; if (!e?.fixo && !e?.status) ultimo.erro = ERROS.gravar; })
        .finally(() => { tarefa = null; });
      return andamento(agente);
    },

    // Chip logout and channel off. A logout that did not happen (agent offline, error, still connected): returns the state and does not turn off.
    async desligar({ pessoa, gravar, agente: pedido } = {}) {
      const { agente, conta } = agenteDoZap(raiz, pedido);
      const daRevy = agente === REVY;
      if (!chaveLigada(raiz, agente)) return { ...TEXTOS_DESLIGADO() };
      const saiu = await canal.desconectar(daRevy ? { pessoa } : { pessoa, conta });
      if (!['desconectado', 'indisponivel'].includes(saiu.estado)) return saiu;
      return naFila(raiz, async () => {
        const arq = daRevy ? caminhoCliente(raiz) : arquivoAgentes(raiz), antes = lerTexto(arq);
        const moduloAntes = daRevy ? definirModulo(raiz, 'whatsapp', false) : (definirNumeroDoAgente(raiz, agente, false), true), depois = lerTexto(arq);
        const volta = () => devolver(arq, antes, depois, () => { if (daRevy) definirModulo(raiz, 'whatsapp', moduloAntes ?? false); else if (lerAgentes(raiz)[agente]) definirNumeroDoAgente(raiz, agente, true); });
        try { await regenerar(); } catch { volta(); await regenerar().catch(() => {}); throw erro(500, 'O agente não aceitou desligar o WhatsApp. Nada foi alterado.'); }
        let aviso;
        try { const r = await reiniciar(); if (Array.isArray(r) && r.some((x) => x?.subiu === false)) aviso = 'Desligado, mas o agente não reiniciou. Confira o painel de serviços.'; } catch { aviso = 'Desligado, mas o agente não reiniciou. Confira o painel de serviços.'; }
        let commit; try { commit = await gravar?.([daRevy ? ARQUIVO_CLIENTE : relativo.agentes]); } catch { commit = 'falhou'; }
        return { ...TEXTOS_DESLIGADO(), ...(aviso && { aviso }), ...(commit !== undefined && { commit }) };
      });
    },
  };
}

const TEXTOS_DESLIGADO = () => ({ estado: 'desligado', ...TEXTOS.desligado });
