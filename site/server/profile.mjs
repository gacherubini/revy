// My profile: display name and photo of each person, in config/perfis/<person>.json and config/perfis/<person>.<ext>.
// Without it, the name typed at installation ("João da Silva": config/pessoas.json, or the commits one, which the app writes on the first
// opening), if it is that of the slug; otherwise it comes from the slug itself
// ("joao-pedro" -> "Joao Pedro"). Without photo, the avatar shows the initial.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAGIC } from '../../ops/company/projects.mjs';
import { erro } from './skills.mjs';
import { idiomaValido } from './language.mjs';
import { lerJson } from '../../ops/common/util.mjs';
import { arquivoPessoas, pastaPerfis } from "../../ops/common/paths.mjs";
import { slugDaPessoa } from "../../ops/people/person-base.mjs";
import { PERSONAGENS } from '../public/characters.mjs';

export const MAX_FOTO = 2 * 1024 * 1024;
export const LIMITE_FOTO = Math.ceil(MAX_FOTO * 4 / 3) + 1024;
const TIPOS = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };
const SLUG = /^[a-z][a-z0-9-]*$/;
const CONTROLE = /[\u0000-\u001f\u007f]/;

const pasta = raiz => pastaPerfis(raiz);
const conferir = id => { if (typeof id !== 'string' || !SLUG.test(id)) throw erro(404, 'Pessoa não encontrada.'); return id; };
export const nomePadrao = id => id.split('-').map(p => p[0].toUpperCase() + p.slice(1)).join(' ');

function lerPerfilJson(raiz, id) {
  const d = lerJson(join(pasta(raiz), id + '.json'), {});
  return d && typeof d === 'object' ? d : {};
}

export function fotoDe(raiz, id) {
  conferir(id);
  for (const ext of Object.keys(TIPOS)) {
    const caminho = join(pasta(raiz), `${id}.${ext}`);
    if (existsSync(caminho)) return { caminho, tipo: TIPOS[ext] };
  }
  return null;
}

export function nomeDe(raiz, id) {
  const nome = lerPerfilJson(raiz, conferir(id)).nome;
  if (typeof nome === 'string' && nome.trim()) return nome.trim();
  const digitados = [lerJson(arquivoPessoas(raiz), {})?.[id]?.nome, lerJson(join(raiz, 'config', 'identidade-git.json'), {})?.padrao?.nome];
  return digitados.find((n) => typeof n === 'string' && slugDaPessoa(n) === id)?.trim() ?? nomePadrao(id);
}

// Person preferences, in the same profile file: `tecnico` (show technical details; default off) and
// `escolhas` (the last model and effort used with each agent, apply on all their devices) and `companheiro` (the character
// that stays with them in My profile; its color is the person's color on the dashboard).
const ID_AGENTE = /^[a-z][a-z0-9-]{0,63}$/;
const REF = /^[\w./:@+-]{1,120}$/;
export function preferenciasDe(raiz, id) {
  const d = lerPerfilJson(raiz, conferir(id)), escolhas = {};
  if (d.escolhas && typeof d.escolhas === 'object' && !Array.isArray(d.escolhas)) {
    for (const [agente, e] of Object.entries(d.escolhas)) {
      if (ID_AGENTE.test(agente) && typeof e?.modelo === 'string' && REF.test(e.modelo)) escolhas[agente] = { modelo: e.modelo, ...(typeof e.esforco === 'string' && REF.test(e.esforco) && { esforco: e.esforco }) };
    }
  }
  return { tecnico: d.tecnico === true, escolhas, ...(PERSONAGENS.includes(d.companheiro) && { companheiro: d.companheiro }) };
}

// null: the person did not choose, and the cookie or installation language applies (language.mjs).
export const idiomaEscolhido = (raiz, id) => { const v = lerPerfilJson(raiz, conferir(id)).idioma; return idiomaValido(v) ? v : null; };

export function salvarPreferencias(raiz, id, dados) {
  conferir(id);
  const atual = lerPerfilJson(raiz, id), novo = { ...atual };
  if (dados?.tecnico !== undefined) {
    if (typeof dados.tecnico !== 'boolean') throw erro(400, 'Detalhes técnicos: ligado ou desligado.');
    novo.tecnico = dados.tecnico;
  }
  if (dados?.companheiro !== undefined) {
    if (!PERSONAGENS.includes(dados.companheiro)) throw erro(400, 'Escolha um personagem da lista.');
    novo.companheiro = dados.companheiro;
  }
  if (dados?.idioma !== undefined) {
    if (!idiomaValido(dados.idioma)) throw erro(400, 'Escolha um idioma da lista.');
    novo.idioma = dados.idioma;
  }
  if (dados?.escolha !== undefined) {
    const { agente, modelo, esforco } = dados.escolha ?? {};
    if (!ID_AGENTE.test(String(agente)) || typeof modelo !== 'string' || !REF.test(modelo) || (esforco != null && (typeof esforco !== 'string' || !REF.test(esforco)))) throw erro(400, 'Escolha de modelo inválida.');
    novo.escolhas = { ...(atual.escolhas && typeof atual.escolhas === 'object' ? atual.escolhas : {}), [agente]: { modelo, ...(esforco && { esforco }) } };
  }
  mkdirSync(pasta(raiz), { recursive: true });
  writeFileSync(join(pasta(raiz), id + '.json'), JSON.stringify(novo, null, 2) + '\n');
  return preferenciasDe(raiz, id);
}

export const lerPerfil = (raiz, id) => ({ id: conferir(id), nome: nomeDe(raiz, id), foto: Boolean(fotoDe(raiz, id)) });

export function salvarNome(raiz, id, nome) {
  conferir(id);
  const limpo = String(nome ?? '').trim();
  if (!limpo || limpo.length > 60 || CONTROLE.test(limpo)) throw erro(400, 'Escreva um nome de até 60 letras.');
  mkdirSync(pasta(raiz), { recursive: true });
  writeFileSync(join(pasta(raiz), id + '.json'), JSON.stringify({ ...lerPerfilJson(raiz, id), nome: limpo }, null, 2) + '\n');
  return lerPerfil(raiz, id);
}

export function definirFoto(raiz, id, buf) {
  conferir(id);
  if (!buf?.length) throw erro(400, 'Escolha uma imagem.');
  if (buf.length > MAX_FOTO) throw erro(413, 'A foto passa de 2 MB.');
  const ext = Object.keys(TIPOS).find(e => MAGIC[e](buf));
  if (!ext) throw erro(400, 'Use uma foto png, jpg ou webp.');
  removerFoto(raiz, id, true);
  mkdirSync(pasta(raiz), { recursive: true });
  writeFileSync(join(pasta(raiz), `${id}.${ext}`), buf);
  return lerPerfil(raiz, id);
}

export function removerFoto(raiz, id, calado = false) {
  const atual = fotoDe(raiz, id);
  if (!atual) { if (calado) return lerPerfil(raiz, id); throw erro(404, 'Não há foto para remover.'); }
  rmSync(atual.caminho);
  return lerPerfil(raiz, id);
}
