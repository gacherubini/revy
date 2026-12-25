// Who points to a Claude account by name: each skill's SKILL.md `conta-claude:` and each project's projeto.json `contaClaude`.
// Renaming the account swaps the name in both; removing (`para` null) removes the field. Without this
// the skill and project would point to an account that does not exist. Returns the touched paths, for the commit.
// `mexidos` is filled as it writes: if it blows midway, the caller still knows what already changed.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gravarAtomico } from '../../ops/common/util.mjs';
import { trocarContaDaSkill } from './skills.mjs';

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const pastas = (dir) => { try { return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return []; } };

export function trocarReferencias(raiz, de, para, mexidos = []) {
  for (const skill of pastas(join(raiz, 'Skills'))) {
    const arquivo = join(raiz, 'Skills', skill, 'SKILL.md');
    if (!existsSync(arquivo)) continue;
    const texto = readFileSync(arquivo, 'utf8');
    const conta = FRONTMATTER.exec(texto)?.[1].match(/^conta-claude:\s*(.*)$/m)?.[1].replace(/^["']|["']$/g, '').trim();
    if (conta !== de) continue;
    gravarAtomico(arquivo, trocarContaDaSkill(texto, para));
    mexidos.push(`Skills/${skill}/SKILL.md`);
  }
  for (const slug of pastas(join(raiz, 'Projects'))) {
    const arquivo = join(raiz, 'Projects', slug, 'projeto.json');
    let dados;
    try { dados = JSON.parse(readFileSync(arquivo, 'utf8')); } catch { continue; }
    if (dados?.contaClaude !== de) continue;
    if (para) dados.contaClaude = para; else delete dados.contaClaude;
    gravarAtomico(arquivo, JSON.stringify(dados, null, 2) + '\n');
    mexidos.push(`Projects/${slug}/projeto.json`);
  }
  return mexidos;
}
