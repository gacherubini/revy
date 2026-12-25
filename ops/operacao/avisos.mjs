// What the dashboard bell shows besides approval requests: routine result, reminder, alert and agent notice
// (ops/operacao/aviso-de-agente.mjs: ready PR, stuck, card question, lead waiting…, with the agent face).
// Kept in estado/avisos.json (outside git): the 50 most recent and the instant of the last reading.
// Recording never takes down the caller: the bell notice is a courtesy, the real channel (Telegram) already went out.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gravarAtomico } from "../comum/util.mjs";

const MAX_AVISOS = 50;
const MAX_TEXTO = 600;
export const TIPOS = ["rotina", "lembrete", "alerta", "agente"];
const ID_AGENTE = /^[a-z][a-z0-9-]{0,40}$/;
const MAX_ANTES = 4;

const arquivo = (raiz) => join(raiz, "estado", "avisos.json");

function ler(raiz) {
  try {
    const d = JSON.parse(readFileSync(arquivo(raiz), "utf8"));
    return { avisos: Array.isArray(d.avisos) ? d.avisos : [], lidoEm: Number(d.lidoEm) || 0 };
  } catch {
    return { avisos: [], lidoEm: 0 };
  }
}

// `link` (optional): path of this dashboard the bell opens ("/conversa?abrir=…"); another site or odd path is left out.
// `agente` (optional): whose notice; the bell shows its face. `chave` (optional): unread notices with the same key become
// one, the newest, with what came before in `antes` (several steps of one card do not fill the bell). `rotulo`
// (optional): the short event name ("Travou"); it is what goes into the next one's `antes`, without repeating the card title.
const LINK_DO_PAINEL = /^\/(?!\/)[^\s\\]{0,300}$/;
export function registrarAviso(raiz, { tipo, titulo, texto = "", agora = Date.now(), link = null, agente = null, chave = null, rotulo = null }) {
  try {
    if (!TIPOS.includes(tipo)) return null;
    const d = ler(raiz);
    const junta = typeof chave === "string" && chave ? chave.slice(0, 120) : null;
    const velho = junta ? d.avisos.find((a) => a.chave === junta && a.quando > d.lidoEm) : null;
    const antes = velho ? [velho.rotulo ?? velho.titulo, ...(Array.isArray(velho.antes) ? velho.antes : [])].slice(0, MAX_ANTES) : [];
    const aviso = { id: `${agora.toString(36)}-${Math.random().toString(36).slice(2, 6)}`, tipo, titulo: String(titulo).slice(0, 120), texto: String(texto).slice(0, MAX_TEXTO), quando: agora,
      ...(typeof link === "string" && LINK_DO_PAINEL.test(link) && { link }), ...(typeof agente === "string" && ID_AGENTE.test(agente) && { agente }),
      ...(junta && { chave: junta }), ...(antes.length && { antes }), ...(typeof rotulo === "string" && rotulo.trim() && { rotulo: rotulo.trim().slice(0, 40) }) };
    gravarAtomico(arquivo(raiz), JSON.stringify({ ...d, avisos: [...d.avisos.filter((a) => a !== velho), aviso].slice(-MAX_AVISOS) }));
    return aviso;
  } catch {
    return null;
  }
}

// Most recent first; `novos` counts what arrived after the last reading.
export function lerAvisos(raiz) {
  const { avisos, lidoEm } = ler(raiz);
  return { avisos: [...avisos].reverse(), novos: avisos.filter((a) => a.quando > lidoEm).length };
}

export function marcarLidos(raiz, agora = Date.now()) {
  const d = ler(raiz);
  gravarAtomico(arquivo(raiz), JSON.stringify({ ...d, lidoEm: agora }));
}
