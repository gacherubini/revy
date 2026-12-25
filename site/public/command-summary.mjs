// A step's shell command ("Running a command") said in people's words, for the work block line and the live
// sentence at top: `node --test a b c` becomes "Running tests · 3 files". The whole command stays in the Trace and the line's "see command".
// Calculation only, without `document`. Applies to every agent: looks only at command text.

import { tx } from './language.mjs';
const MAX_CRU = 60;
const TESTE = /\.(test|spec)\.[cm]?[jt]sx?$/;

// Splits the command into top parts (`;`, `&&`, `||`, line break), without entering quotes, $(...) or heredoc. What comes
// after a `<<'EOF'` up to the EOF line is the heredoc body: not a command.
function partes(cmd) {
  const fora = [];
  let atual = '', aspa = null, fundo = 0, heredoc = null;
  const linhas = String(cmd).split('\n');
  for (let n = 0; n < linhas.length; n++) {
    const linha = linhas[n];
    if (heredoc) { if (linha.trim() === heredoc) heredoc = null; continue; }
    for (let i = 0; i < linha.length; i++) {
      const ch = linha[i], dois = linha.slice(i, i + 2);
      if (aspa) { atual += ch; if (ch === '\\' && aspa === '"') { atual += linha[++i] ?? ''; } else if (ch === aspa) aspa = null; continue; }
      if (ch === '\\') { atual += ch + (linha[++i] ?? ''); continue; }
      if (ch === '"' || ch === "'") { aspa = ch; atual += ch; continue; }
      if (dois === '$(') { fundo++; atual += dois; i++; continue; }
      if (ch === ')' && fundo) { fundo--; atual += ch; continue; }
      if (!fundo && (dois === '&&' || dois === '||')) { fora.push(atual); atual = ''; i++; continue; }
      if (!fundo && ch === ';') { fora.push(atual); atual = ''; continue; }
      atual += ch;
    }
    const doc = /<<-?\s*['"]?(\w+)['"]?/.exec(linha);
    if (doc && !aspa) heredoc = doc[1];
    if (!aspa && !fundo) { fora.push(atual); atual = ''; } else atual += '\n';
  }
  fora.push(atual);
  return fora.map((p) => p.trim()).filter(Boolean);
}

// A part without what is noise for the reader: the pipe and what follows, redirects, variables in front
// (`FOO=1 node`), prefixes `timeout 300`, `env -u X`, `sudo`, `time`, `nice`.
function limpar(parte) {
  let p = parte;
  const pipe = cortarNoPipe(p); if (pipe != null) p = pipe;
  p = p.replace(/\s*\d?>>?\s*&?\s*\S+/g, '').replace(/\s*<<-?\s*['"]?\w+['"]?/g, '').replace(/\s*<\s*\S+/g, '');
  for (let antes = ''; antes !== p;) {
    antes = p;
    p = p.replace(/^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s*/, '')
      .replace(/^timeout\s+(?:-\S+\s+)*\d+\w?\s+/, '')
      .replace(/^env(?:\s+-u\s+\S+|\s+-i|\s+[A-Za-z_]\w*=\S+)*\s+/, '')
      .replace(/^(?:sudo|time|nice|command|exec)\s+/, '');
  }
  return p.trim();
}
function cortarNoPipe(p) {
  let aspa = null;
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (aspa) { if (ch === aspa) aspa = null; continue; }
    if (ch === '"' || ch === "'") { aspa = ch; continue; }
    if (ch === '|' && p[i + 1] !== '|') return p.slice(0, i);
  }
  return null;
}
const palavras = (p) => p.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
const semAspas = (w) => w.replace(/^["']|["']$/g, '');
const nome = (caminho) => semAspas(caminho).split('/').pop();
const arquivosDeTeste = (ws) => ws.map(semAspas).filter((w) => TESTE.test(w) || /\*/.test(w) && /test/.test(w));

// What counts as "not the work": entering the folder, exporting, echoing a separator, waiting.
const RUIDO = /^(cd|pushd|popd|export|echo|printf|true|:|sleep|set|source|\.|clear)\b/;

// Each rule reads a clean part and returns { frase, detalhe?, peso }. The weight picks the main one when there are several: test
// beats installation, which beats the rest (first in order, among equal weight).
function ler(p) {
  const ws = palavras(p), [c0 = '', c1 = '', c2 = ''] = ws.map(semAspas);
  if (!c0) return null;
  // for f in a.test.mjs b.test.mjs; do ... — the test files loop
  if (c0 === 'for') {
    const lista = ws.slice(3).map(semAspas).filter((w) => w !== 'do' && !w.startsWith('do ') && w !== ';');
    const fim = lista.findIndex((w) => w === 'do' || w.endsWith(';'));
    const itens = (fim >= 0 ? lista.slice(0, fim + 1) : lista).map((w) => w.replace(/;$/, '')).filter(Boolean);
    const testes = arquivosDeTeste(itens);
    if (testes.length && /node\s+--test|npm\s+(run\s+)?test|vitest|jest|mocha|playwright/.test(p) || testes.length === itens.length && testes.length) return testesDe(testes, 3);
    return null;
  }
  if (c0 === 'node' && ws.some((w) => w === '--test' || w.startsWith('--test'))) return testesDe(arquivosDeTeste(ws), 3);
  if ((c0 === 'npm' || c0 === 'pnpm' || c0 === 'yarn') && (c1 === 'test' || c1 === 't' || (c1 === 'run' || c1 === '-s') && /^test/.test(ws.map(semAspas).find((w, i) => i > 1 && !w.startsWith('-')) ?? ''))) return { frase: 'Rodando testes', peso: 3 };
  if ((c0 === 'npx' || c0 === 'pnpx') && c1 === 'playwright' && c2 === 'test') return testesDe(arquivosDeTeste(ws), 3, 'Rodando testes de tela');
  if (/^(vitest|jest|mocha|pytest)$/.test(c0) || c0 === 'python3' && c1 === '-m' && c2 === 'pytest') return testesDe(arquivosDeTeste(ws), 3);
  if ((c0 === 'npm' || c0 === 'pnpm' || c0 === 'yarn') && /^(ci|i|install|add)$/.test(c1)) return { frase: 'Instalando dependências', peso: 2 };
  if (c0 === 'pip' || c0 === 'pip3' || c0 === 'python3' && c1 === '-m' && c2 === 'pip') return /install/.test(p) ? { frase: 'Instalando dependências', peso: 2 } : null;
  if ((c0 === 'npm' || c0 === 'pnpm') && (c1 === 'run' || c1 === '-s')) {
    const script = ws.map(semAspas).slice(2).find((w) => !w.startsWith('-')) ?? '';
    if (/lint/.test(script)) return { frase: 'Conferindo o estilo do código', peso: 1 };
    if (/build/.test(script)) return { frase: 'Montando o projeto', peso: 1 };
    return script ? { frase: 'Rodando um script', detalhe: script, peso: 1 } : null;
  }
  if (c0 === 'eslint' || c0 === 'npx' && c1 === 'eslint') return { frase: 'Conferindo o estilo do código', peso: 1 };
  if ((c0 === 'ls' || c0 === 'test') && ws.some((w) => /node_modules/.test(w))) return { frase: 'Conferindo as dependências', peso: 0 };
  if (c0 === 'git') {
    const sub = ws.map(semAspas).slice(1).find((w, i, l) => !w.startsWith('-') && l[i - 1] !== '-C') ?? '';
    if (/^(diff|status|log|show|ls-files|rev-parse|merge-base|shortlog|blame)$/.test(sub)) return { frase: 'Conferindo o que mudou', peso: 1 };
    if (/^(fetch|pull)$/.test(sub)) return { frase: 'Atualizando do GitHub', peso: 1 };
    if (/^(add|commit|stash|restore|reset|checkout|switch|worktree|cherry-pick|revert|rebase|merge)$/.test(sub)) return { frase: 'Mexendo no git', detalhe: sub, peso: 1 };
    if (sub === 'push') return { frase: 'Mandando para o GitHub', peso: 1 };
    if (sub === 'clone') return { frase: 'Baixando o repositório', peso: 1 };
    return { frase: 'Usando o git', detalhe: sub, peso: 0 };
  }
  if (c0 === 'gh') {
    if (c1 === 'pr' && c2 === 'create') return { frase: 'Abrindo a PR', peso: 1 };
    if (c1 === 'pr' || c1 === 'run' || c1 === 'api') return { frase: 'Olhando o GitHub', peso: 1 };
    return { frase: 'Olhando o GitHub', peso: 0 };
  }
  if (/^(grep|rg|find|fd|ag)$/.test(c0)) return { frase: 'Procurando nos arquivos', peso: 0 };
  if (/^(cat|head|tail|sed|less|wc|awk|jq|nl|stat|file)$/.test(c0) || c0 === 'ls') return { frase: 'Lendo arquivos', peso: 0 };
  if (c0 === 'python3' || c0 === 'python') return { frase: 'Rodando um script', detalhe: ws.length > 1 && c1 !== '-' && c1 !== '-c' ? nome(c1) : tx('Python'), peso: 0 };
  if (c0 === 'node' && (c1 === '-e' || c1 === '--eval' || c1 === '-p')) return { frase: 'Rodando um script', detalhe: tx('Node'), peso: 0 };
  if (/^(systemctl|journalctl|ps|pgrep|free|df|uptime|top)$/.test(c0)) return { frase: 'Olhando o servidor', peso: 0 };
  if (c0 === 'curl' || c0 === 'wget') return { frase: 'Chamando um endereço', peso: 0 };
  if (/^(rm|mkdir|cp|mv|touch|ln|chmod)$/.test(c0)) return { frase: 'Mexendo nos arquivos', peso: 0 };
  return null;
}
function testesDe(arquivos, peso, frase = 'Rodando testes') {
  const unicos = [...new Set(arquivos)];
  if (!unicos.length) return { frase, peso, arquivos: [] };
  return { ...contarTestes(unicos, frase), peso, arquivos: unicos };
}
function contarTestes(unicos, frase) {
  if (unicos.length === 1 && !/\*/.test(unicos[0])) return { frase, detalhe: nome(unicos[0]) };
  if (unicos.some((a) => /\*/.test(a))) return { frase, detalhe: unicos.length === 1 ? nome(unicos[0]) : tx`${unicos.length} grupos de arquivos` };
  return { frase, detalhe: tx`${unicos.length} arquivos` };
}

// `cmd`: the command as the step kept it. Returns { frase, detalhe } (detalhe may be ''). A command no rule reads: the
// sentence stays "Running a command" and the detail is the first real command, without redirect or pipe, cut.
export function resumirComando(cmd) {
  const texto = typeof cmd === 'string' ? cmd.trim() : '';
  if (!texto) return { frase: 'Rodando um comando', detalhe: '' };
  const limpas = partes(texto).map(limpar).filter(Boolean);
  // The `for` loop falls into parts ("for f in a b", "do node --test $f", "done"): rejoins for the loop rule to read.
  const juntas = [];
  for (let i = 0; i < limpas.length; i++) {
    if (/^for\s/.test(limpas[i])) { let j = i; const bloco = []; while (j < limpas.length) { bloco.push(limpas[j]); if (/^done\b/.test(limpas[j])) break; j++; } juntas.push(bloco.join('; ')); i = j; }
    else if (!/^(do|done|then|fi|else)\b/.test(limpas[i])) juntas.push(limpas[i]);
    else juntas.push(limpas[i].replace(/^(do|then|else)\s+/, ''));
  }
  const uteis = juntas.filter((p) => p && !RUIDO.test(p) && !/^(done|fi)$/.test(p));
  const lidas = uteis.map(ler).filter(Boolean);
  // A weak read (weight 0: ls, cat, grep) of a middle part does not take the place of the first command no rule reads.
  const fraco = !lidas.some((l) => l.peso > 0) && uteis.length && !ler(uteis[0]);
  if (lidas.length && !fraco) {
    const melhor = lidas.reduce((a, b) => (b.peso > a.peso ? b : a));
    // Several `node --test` in a row: the files of all count together.
    const todos = [...new Set(lidas.filter((l) => l.arquivos && l.frase === melhor.frase).flatMap((l) => l.arquivos))];
    if (melhor.arquivos && todos.length > 1) return contarTestes(todos, melhor.frase);
    return { frase: melhor.frase, detalhe: melhor.detalhe ?? '' };
  }
  // Only entered a folder (`cd` alone): says which.
  if (!uteis.length && /^cd\s+\S/.test(juntas[0] ?? '')) return { frase: 'Entrando na pasta', detalhe: nome(palavras(juntas[0])[1].replace(/\/+$/, '')) };
  const primeiro = (uteis[0] ?? juntas[0] ?? texto.split('\n')[0]).replace(/\s+/g, ' ').trim();
  return { frase: 'Rodando um comando', detalhe: primeiro.length > MAX_CRU ? `${primeiro.slice(0, MAX_CRU - 1).trimEnd()}…` : primeiro };
}
