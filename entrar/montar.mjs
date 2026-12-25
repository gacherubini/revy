// Copies to publico/ what pages use from the dashboard sign-in screen: one look only, without a second copy in git.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
export const DO_PAINEL = join(AQUI, '..', 'site', 'publico');
export const ARQUIVOS = ['entrar.css', 'revy-tokens.css', 'fundo.svg', 'favicon.svg', 'personagens/ideias.png', 'fonts/manrope.ttf', 'fonts/sora.ttf', 'fonts/jetbrains-mono.ttf', 'fonts/OFL.txt', 'fonts/OFL-sora.txt', 'fonts/OFL-jetbrains-mono.txt'];

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const arquivo of ARQUIVOS) {
  const destino = join(AQUI, 'publico', arquivo);
  mkdirSync(dirname(destino), { recursive: true });
  copyFileSync(join(DO_PAINEL, arquivo), destino);
}
