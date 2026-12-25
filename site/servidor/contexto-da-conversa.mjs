// What the chat carries to the agent besides the text, the same on both engines (gateway and Claude Code): the chosen skill, the
// conversation's project and the summary of one continuing another conversation. Each note says where the agent finds the file. `base` null: path
// relative to Revy's folder (the gateway reads through brain__ler). `base` = root: absolute path, for Claude Code, which runs in a
// worktree and receives these folders as read-only --add-dir (pastasDoContexto).
import { skillsForaDoAgente } from '../../ops/skills/quem-usa.mjs';
import { existsSync, realpathSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import { erro, validarTexto, listarSkill } from './skills.mjs';
import { lerProjeto, podeVer } from '../../ops/empresa/projetos.mjs';
import { agenteVe } from '../../ops/empresa/projetos-do-agente.mjs';

// Project note: the listed sources fit in the excerpt, with a cap on items and size.
const MAX_FONTES_NOTA = 5;
const LIMITE_TRECHO_FONTES = 500;

const caminho = (base, ...partes) => (base ? join(base, ...partes) : partes.join('/'));
const pasta = (base, ...partes) => `${caminho(base, ...partes)}${base ? sep : '/'}`;

// The skill chosen in chat: invalid (crooked name, missing folder, symbolic link inside) is 400 on both engines.
export function conferirSkill(raiz, skill) {
  try { listarSkill(raiz, skill); } catch { throw erro(400, 'Skill inválida.'); }
}
export function notaDaSkill(raiz, skill, { chamada = false, base = null, agente = 'revy' } = {}) {
  conferirSkill(raiz, skill);
  if (skillsForaDoAgente(raiz, agente).includes(skill)) throw erro(400, 'Essa skill não é deste agente. Escolha quem a usa em Ajustes, Skills.');
  const arquivo = caminho(base, 'Skills', skill, 'SKILL.md');
  return chamada === true
    ? `[Painel: o dono chamou a skill \`${skill}\`. Siga ${arquivo}.]`
    : `[Painel: o dono está com a skill \`${skill}\` aberta, arquivo ${arquivo}.]`;
}

// The conversation's project: that it exists, that the person sees it (podeVer, the same rule as brain__ler) and that the agent sees it. What the agent
// does not see answers the same as what does not exist.
export function projetoDaConversa(raiz, projeto, pessoa, agente = null) {
  const p = lerProjeto(raiz, projeto);
  if (!p || !agenteVe(raiz, agente || 'revy', `Projects/${p.slug}`)) throw erro(400, 'Projeto inválido.');
  if (!podeVer(raiz, pessoa, `Projects/${p.slug}`)) throw erro(403, 'Sem acesso a esse projeto.');
  return p;
}

// Excerpt with the project's own sources (notion/drive/web) for the conversation note.
// Cuts by size: the first sources that fit in the cap go in, at most MAX_FONTES_NOTA.
function trechoFontes(fontes) {
  const abre = ' Fontes do projeto: ', fecha = '. Consulte quando o pedido tocar nelas.';
  const itens = [];
  for (const f of fontes.slice(0, MAX_FONTES_NOTA)) {
    const item = `${f.tipo}: ${f.url}`;
    if ((abre + [...itens, item].join(', ') + fecha).length > LIMITE_TRECHO_FONTES) break;
    itens.push(item);
  }
  return itens.length ? `${abre}${itens.join(', ')}${fecha}` : '';
}

// `p` comes from projetoDaConversa. The gateway proposes new facts through brain__propor; Claude Code does not have that tool, so it reads
// the facts from MEMORY.md and the project folder stays read only for it.
export function notaDoProjeto(p, { base = null } = {}) {
  const dele = pasta(base, 'Projects', p.slug);
  const skills = p.skills.length ? ` Skills do projeto: ${p.skills.map(s => `\`${s}\``).join(', ')}. Quando o pedido tocar nelas, abra ${caminho(base, 'Skills', '<nome>', 'SKILL.md')} na pasta da Revy.` : '';
  const fatos = base
    ? ` Os fatos do projeto estão em ${dele}MEMORY.md. A pasta do projeto é só leitura aqui.`
    : ` Fatos novos do projeto vão por brain__propor para Projects/${p.slug}/MEMORY.md.`;
  return `[Painel: esta conversa é do projeto "${p.nome}" (${base ? dele : `Projects/${p.slug}/`}). Antes de responder, leia ${dele}INSTRUCOES.md e use os arquivos em ${dele}arquivos/ quando o pedido tocar neles.${skills}${trechoFontes(p.fontes)}${fatos}]`;
}

// Folders Claude Code needs to read to follow the notes above: the skill's, the project's and those of the project skills.
// Only a real folder inside the root (no link leading outside); a project skill that does not pass listarSkill stays out.
export function pastasDoContexto(raiz, { skill = null, projeto = null } = {}) {
  let real;
  try { real = realpathSync(raiz); } catch { return []; }
  const dentro = (p) => { try { const r = relative(real, realpathSync(p)); return r !== '' && !r.startsWith('..') && !isAbsolute(r); } catch { return false; } };
  const skillOk = (s) => { try { listarSkill(raiz, s); return true; } catch { return false; } };
  const pastas = [];
  if (skill && skillOk(skill)) pastas.push(join(raiz, 'Skills', skill));
  if (projeto) {
    pastas.push(join(raiz, 'Projects', projeto.slug));
    for (const s of projeto.skills) if (typeof s === 'string' && skillOk(s)) pastas.push(join(raiz, 'Skills', s));
  }
  return [...new Set(pastas)].filter((p) => existsSync(p) && dentro(p));
}

// "Summarize and continue in a new conversation" (company agent spec, section 1): the summary is requested on the same session, which already
// is cached, and returns on the first send of the new conversation as a note. The same request and note on both engines.
export const MAX_RESUMO = 8000;
export const PEDIDO_DE_RESUMO = [
  '[Painel: o dono vai continuar esta conversa numa conversa nova, que começa só com o seu resumo. Não use ferramentas, não leia nem grave arquivos e não proponha nada.]',
  'Escreva o resumo desta conversa para você mesmo retomar o trabalho: o objetivo, o que já foi decidido ou feito, fatos e números que importam (com a fonte), arquivos e caminhos citados e o que ainda falta.',
  'Até 400 palavras, português do Brasil, listas curtas em markdown. Responda só com o resumo.',
].join('\n');
// Some models wrap the reply in ``` even when we ask them not to: removes only the outer fence.
export const semCerca = t => t.trim().replace(/^```[a-z]*\n([\s\S]*?)\n```$/i, '$1').replace(/^<instrucoes>\n?([\s\S]*?)\n?<\/instrucoes>$/, '$1').trim();

// The summary returning from the model. It goes to the agent on the first send, through the same text validation: refuses here, not there.
export function resumoDaResposta(texto) {
  const resumo = semCerca(texto).slice(0, MAX_RESUMO);
  try { validarTexto(resumo, 4 * MAX_RESUMO); } catch { throw erro(502, 'O resumo veio com algo que parece senha ou chave. Resuma à mão ou continue nesta conversa.'); }
  return resumo;
}
// The summary arriving on the first send of the new conversation.
export function conferirResumo(resumo) {
  if (typeof resumo !== 'string' || !resumo.trim() || resumo.length > MAX_RESUMO) throw erro(400, 'Resumo inválido.');
  try { validarTexto(resumo, 4 * MAX_RESUMO); } catch (e) { throw erro(400, e.message); }
}
export const notaDoResumo = (resumo) => `[Painel: esta conversa continua outra. Resumo: ${resumo.trim()}]`;
