// "What I know about you": what the agent keeps about the owner, for them to read, correct and forget through the dashboard.
// Reads USER.md, MEMORY.md and the MEMORY.md of Spaces/ and Projects/. The client never sends a path: it sends the id of an item this
// list built ("u:3", "m:7", "s:folder:2", "p:folder:5": file + line number) and the text it showed;
// if today's line does not have that text, it is 409 and the screen reloads.
// Also shows what the agents noted by themselves ("Learns with you"): the session person's preferences ("g:3", privado/<person>/MEMORY.md)
// and those of each of their agents ("a:agent:2", privado/<person>/agentes/<agent>/MEMORY.md). Only their memory, never another person's.
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { erro, gravarAtomico, lerJson } from '../../ops/comum/util.mjs';
import { escreverFato, lerFato } from '../../ops/empresa/fatos.mjs';
import { gravarFato } from '../../ops/empresa/memoria.mjs';
import { acharSegredos } from '../../ops/empresa/git-sync.mjs';
import { REVY, idValido, lerAgentes } from '../../ops/agente/agentes.mjs';
import { aprendeLigado, arquivoDaMemoria } from '../../ops/empresa/preferencias.mjs';
import { FAZ_REVY } from '../publico/personagens.mjs';
import { agentesDaPessoa, lerPessoas } from '../../ops/pessoas/pessoa.mjs';

export const MAX_TEXTO = 300;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ID = /^(?:([umg]):(\d+)|([sp]):([A-Za-z0-9][A-Za-z0-9._-]*):(\d+)|a:([a-z][a-z0-9-]*):(\d+))$/;
const PASTAS = { s: 'Spaces', p: 'Projects' };

const bonito = (slug) => slug.replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
// A file or folder that is a shortcut (symlink) does not count: reading or writing through it would leave the brain folder.
const ehAtalho = (abs) => { try { return lstatSync(abs).isSymbolicLink(); } catch { return false; } };
const seguro = (raiz, rel) => rel.split('/').every((_, i, a) => !ehAtalho(join(raiz, ...a.slice(0, i + 1))));
const linhasDe = (raiz, rel) => (seguro(raiz, rel) && existsSync(join(raiz, rel)) ? readFileSync(join(raiz, rel), 'utf8').split('\n') : []);

function nomeDaPasta(raiz, tipo, slug) {
  if (tipo === 'p') { const n = lerJson(join(raiz, 'Projects', slug, 'projeto.json'), {})?.nome; if (typeof n === 'string' && n.trim()) return n.trim(); }
  return bonito(slug);
}

// A live fact of MEMORY.md: text + date. What was replaced or resolved is no longer "what I know".
function fatosVivos(raiz, rel, prefixo) {
  const itens = [];
  linhasDe(raiz, rel).forEach((cru, i) => {
    const f = lerFato(cru.replace(/\r$/, ''));
    if (f && f.texto && !f.substituido && !f.resolvido) itens.push({ id: `${prefixo}:${i + 1}`, texto: f.texto, data: f.data });
  });
  return itens;
}

// The notebooks: Revy first and then the person's agents, with the live notes (there may be none). Revy notes straight into the
// person's preferences, which apply to all: those are its notebook. Every agent type has a notebook (the Developer and
// Prospecting too, since 19 Dec 2026).
// Whoever has "Learns with you" off comes with `aprende: false`, and the screen leaves it off the shelf.
function cadernosDe(raiz, pessoa) {
  if (typeof pessoa !== 'string' || !/^[a-z][a-z0-9-]*$/.test(pessoa)) return [];
  let registro, ids;
  try { registro = lerAgentes(raiz); ids = agentesDaPessoa(lerPessoas(raiz)[pessoa], registro); } catch { return []; /* unreadable registry */ }
  return [REVY, ...ids].filter((id) => registro[id]).map((id) => {
    const a = registro[id], revy = id === REVY;
    const itens = fatosVivos(raiz, arquivoDaMemoria(pessoa, id, 'agente'), revy ? 'g' : `a:${id}`).reverse().sort((x, y) => y.data.localeCompare(x.data));
    return { id, nome: a.nome, personagem: a.personagem, faz: a.faz || (revy ? FAZ_REVY : ''), aprende: aprendeLigado(a), itens };
  });
}

export function listarMemoria(raiz, pessoa) {
  const quem = [];
  linhasDe(raiz, 'USER.md').forEach((cru, i) => {
    const m = /^- (.+?)\s*$/.exec(cru);
    if (m) quem.push({ id: `u:${i + 1}`, texto: m[1] });
  });
  const lembro = fatosVivos(raiz, 'MEMORY.md', 'm').reverse().sort((a, b) => b.data.localeCompare(a.data));
  const areas = [];
  for (const [tipo, pasta] of Object.entries(PASTAS)) {
    if (!existsSync(join(raiz, pasta))) continue;
    for (const e of readdirSync(join(raiz, pasta), { withFileTypes: true })) {
      if (!e.isDirectory() || !SLUG.test(e.name)) continue;
      const itens = fatosVivos(raiz, `${pasta}/${e.name}/MEMORY.md`, `${tipo}:${e.name}`).reverse().sort((a, b) => b.data.localeCompare(a.data));
      if (itens.length) areas.push({ nome: nomeDaPasta(raiz, tipo, e.name), tipo: tipo === 'p' ? 'projeto' : 'cliente', itens });
    }
  }
  areas.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  return { quem, lembro, areas, agentes: cadernosDe(raiz, pessoa) };
}

function texto1Linha(t) {
  if (typeof t !== 'string') throw erro(400, 'Escreva o que devo saber.');
  const v = t.trim();
  if (!v) throw erro(400, 'Escreva o que devo saber.');
  if (/[\r\n]/.test(v)) throw erro(400, 'Use uma linha só.');
  if (v.length > MAX_TEXTO) throw erro(400, `Passou de ${MAX_TEXTO} letras. Encurte.`);
  if (acharSegredos(v).length) throw erro(400, 'Isso parece uma senha ou chave. Não guardo esse tipo de coisa.');
  return v;
}

// Finds the item's line and checks the shown text is still its own.
function achar(raiz, id, antes, pessoa) {
  const m = ID.exec(typeof id === 'string' ? id : '');
  if (!m) throw erro(404, 'Não achei esse item.');
  let arquivo;
  if (m[6]) {
    // The agent must be the requester's; the folder is always the session person's.
    let meu = false;
    try { meu = idValido(m[6]) && m[6] !== REVY && agentesDaPessoa(lerPessoas(raiz)[pessoa], lerAgentes(raiz)).includes(m[6]); } catch { /* without registry */ }
    if (!meu) throw erro(404, 'Não achei esse item.');
    arquivo = `privado/${pessoa}/agentes/${m[6]}/MEMORY.md`;
  } else if (m[1] === 'g') {
    if (typeof pessoa !== 'string' || !/^[a-z][a-z0-9-]*$/.test(pessoa)) throw erro(404, 'Não achei esse item.');
    arquivo = `privado/${pessoa}/MEMORY.md`;
  } else arquivo = m[1] ? (m[1] === 'u' ? 'USER.md' : 'MEMORY.md') : `${PASTAS[m[3]]}/${m[4]}/MEMORY.md`;
  const n = Number(m[2] ?? m[5] ?? m[7]);
  const linhas = linhasDe(raiz, arquivo);
  const cru = linhas[n - 1]?.replace(/\r$/, '');
  const ehUser = m[1] === 'u';
  let atual = null;
  if (cru !== undefined) atual = ehUser ? /^- (.+?)\s*$/.exec(cru)?.[1] : lerFato(cru)?.texto;
  if (!atual || atual !== antes) throw erro(409, 'Isso mudou enquanto você olhava. Atualizei a lista.');
  return { arquivo, linhas, n, cru, ehUser };
}

export function editarMemoria(raiz, { id, antes, texto }, pessoa) {
  const novo = texto1Linha(texto);
  const { arquivo, linhas, n, cru, ehUser } = achar(raiz, id, antes, pessoa);
  linhas[n - 1] = ehUser ? `- ${novo}` : escreverFato({ ...lerFato(cru), texto: novo });
  gravarAtomico(join(raiz, arquivo), linhas.join('\n'));
  return { mexidos: [arquivo] };
}

export function esquecerMemoria(raiz, { id, antes }, pessoa) {
  const { arquivo, linhas, n } = achar(raiz, id, antes, pessoa);
  linhas.splice(n - 1, 1); // line n, even if there is an equal one before it
  gravarAtomico(join(raiz, arquivo), linhas.join('\n'));
  return { mexidos: [arquivo] };
}

export function ensinarMemoria(raiz, { texto }, hoje) {
  const limpo = texto1Linha(texto);
  if (!seguro(raiz, 'MEMORY.md')) throw erro(409, 'Não consigo gravar nesse arquivo.');
  const { mexidos } = gravarFato(raiz, 'MEMORY.md', { tipo: 'nota', texto: limpo, conferido: true, autor: null }, { hoje });
  // The new item (the screen puts it on the list without rereading): it is the last line of the file.
  const n = linhasDe(raiz, 'MEMORY.md').filter((l, i, a) => i < a.length - 1 || l !== '').length;
  return { mexidos, item: { id: `m:${n}`, texto: limpo, data: hoje } };
}
