// The "WhatsApp" connection of the Connections screen: the person's own WhatsApp, which the marked agents query as they query
// Gmail. Nothing here is from Revy's WhatsApp channel (whatsapp-channel.mjs). The caller (server.mjs) already checked it is the owner; the
// person comes from the session, never from the browser.
//
// The service (ops/connections/personal-whatsapp/service.mjs) only runs with someone connected: connecting turns the module on the first
// time (config/cliente.json) and starts the service; disconnecting removes the device on the phone, erases the session and unmarks the account from
// all agents. Stored messages only leave with the separate request.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lerAgentes, marcarConta, REVY } from '../../ops/agent/agents.mjs';
import { moduloLigado } from '../../ops/common/client.mjs';
import { erro, gravarAtomico } from '../../ops/common/util.mjs';
import { lerPessoas } from '../../ops/people/person.mjs';
import { apagarSessao, CONTA, donoDoWhatsapp, chamarServico, gravarSituacao, lerServico, lerSituacoes, MODULO, pastaDoServico, SERVICO, temSessao } from '../../ops/connections/personal-whatsapp/common.mjs';
import { guardaDe } from '../../ops/connections/personal-whatsapp/guard.mjs';
import { servicoVivo } from '../../ops/connections/personal-whatsapp/keep-alive.mjs';
import { subir as subirServico } from '../../ops/operations/service.mjs';

export const ROTAS_POST_WHATSAPP_PESSOAL = ['/api/whatsapp-pessoal/conectar', '/api/whatsapp-pessoal/agentes', '/api/whatsapp-pessoal/desconectar', '/api/whatsapp-pessoal/apagar-mensagens'];
const ARQUIVO_CLIENTE = join('config', 'cliente.json');
const CONECTAR_POR_MINUTO = 4;

function clienteCru(raiz) {
  try { return JSON.parse(readFileSync(join(raiz, ARQUIVO_CLIENTE), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw erro(409, 'O config/cliente.json está com erro. Corrija antes de conectar.'); }
}
// A hand-written `false` hides the connection; absent, it appears and turns on when connecting.
export const whatsappEscondido = (raiz) => { try { return clienteCru(raiz)?.modulos?.[MODULO] === false; } catch { return true; } };

function ligarModulo(raiz) {
  if (moduloLigado(MODULO, raiz)) return null;
  const c = clienteCru(raiz);
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw erro(409, 'O config/cliente.json está com erro. Corrija antes de conectar.');
  gravarAtomico(join(raiz, ARQUIVO_CLIENTE), JSON.stringify({ ...c, modulos: { ...(c.modulos ?? {}), [MODULO]: true } }, null, 2) + '\n');
  return ARQUIVO_CLIENTE.split('\\').join('/');
}

export function criarWhatsappPessoal({ raiz, pasta = pastaDoServico(raiz), abrirBanco, subir = () => subirServico(SERVICO, { raiz }), chamar = chamarServico, vivo = servicoVivo, paraSvg, agora = Date.now, dormir = (ms) => new Promise((ok) => setTimeout(ok, ms)), esperaMs = 20_000 }) {
  const tentativas = new Map();

  // Starts the service and waits for it to answer. Throws 503 with a fixed sentence if it does not start.
  async function servico() {
    if (vivo(pasta) && lerServico(pasta)) return;
    if (!subir()) throw erro(503, 'Não consegui ligar o serviço do WhatsApp. Confira os serviços do brain e tente de novo.');
    for (let t = 0; t < esperaMs; t += 500) {
      await dormir(500);
      if (lerServico(pasta)) { try { await chamar(pasta, '/estado', { pessoa: '' }, { prazoMs: 2000 }); return; } catch (e) { if (e.status === 403) return; } }
    }
    throw erro(503, 'O serviço do WhatsApp não respondeu. Tente de novo em um minuto.');
  }

  function agentesDe() {
    const registro = lerAgentes(raiz);
    return Object.entries(registro).map(([id, a]) => ({
      id, nome: a.nome, personagem: a.personagem,
      marcado: (id === REVY ? a.maisContas ?? [] : Array.isArray(a.contas) ? a.contas : []).includes(CONTA),
    })).sort((a, b) => (b.id === REVY) - (a.id === REVY));
  }

  async function estado(pessoa) {
    if (whatsappEscondido(raiz) || !donoDoWhatsapp(lerPessoas(raiz), pessoa)) return { disponivel: false };
    const s = lerSituacoes(raiz)[pessoa] ?? null;
    let vivoAgora = null;
    if (moduloLigado(MODULO, raiz) && vivo(pasta)) {
      try { vivoAgora = await chamar(pasta, '/estado', { pessoa }, { prazoMs: 3000 }); } catch { /* down: the stored situation counts */ }
    }
    const situacao = vivoAgora && vivoAgora.estado !== 'parada' ? vivoAgora.estado : s?.situacao ?? 'desconectada';
    const qr = vivoAgora?.qr && paraSvg ? await paraSvg(vivoAgora.qr) : null;
    let mensagens = null;
    try { mensagens = await guardaDe(await abrirBanco(), pessoa).quantas(); } catch { /* database down */ }
    return { disponivel: true, situacao, final: vivoAgora?.final ?? s?.final ?? null, qr, agentes: s ? agentesDe() : [], mensagens };
  }

  async function conectar(pessoa) {
    if (whatsappEscondido(raiz)) throw erro(404, 'Página não encontrada.');
    if (!donoDoWhatsapp(lerPessoas(raiz), pessoa)) throw erro(403, 'Por enquanto só o dono principal conecta o WhatsApp.');
    const recentes = (tentativas.get(pessoa) ?? []).filter((t) => agora() - t < 60_000);
    if (recentes.length >= CONECTAR_POR_MINUTO) throw erro(429, 'Muitas tentativas. Espere um minuto.');
    tentativas.set(pessoa, [...recentes, agora()]);
    const mexido = ligarModulo(raiz);
    await servico();
    const r = await chamar(pasta, '/conectar', { pessoa }, { prazoMs: 30_000 });
    return { situacao: r.estado, final: r.final, qr: r.qr && paraSvg ? await paraSvg(r.qr) : null, mexidos: mexido ? [mexido] : [] };
  }

  // Who can use: only agents that exist; none comes marked by itself.
  async function escolherAgentes(pessoa, ids, regenerar) {
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string') || ids.length > 100) throw erro(400, 'Lista de agentes inválida.');
    if (lerSituacoes(raiz)[pessoa]?.situacao !== 'ligada') throw erro(409, 'Conecte o WhatsApp antes de escolher os agentes.');
    const arquivo = marcarConta(raiz, CONTA, [...new Set(ids)]);
    if (arquivo) await regenerar();
    return { agentes: agentesDe(), mexidos: arquivo ? [arquivo] : [] };
  }

  async function desconectar(pessoa, regenerar) {
    let celular = true;
    if (temSessao(pasta, pessoa) || vivo(pasta)) {
      try { await servico(); await chamar(pasta, '/desconectar', { pessoa }, { prazoMs: 30_000 }); }
      catch { celular = false; }
    }
    // Without the service, the session leaves from here anyway; the device may stay on the phone list until the person removes it.
    apagarSessao(pasta, pessoa);
    gravarSituacao(raiz, pessoa, null);
    const arquivo = marcarConta(raiz, CONTA, []);
    if (arquivo) await regenerar();
    return { celular, mexidos: arquivo ? [arquivo] : [] };
  }

  async function apagarMensagens(pessoa) {
    await guardaDe(await abrirBanco(), pessoa).apagarTudo();
    return { apagadas: true };
  }

  return { estado, conectar, escolherAgentes, desconectar, apagarMensagens };
}
