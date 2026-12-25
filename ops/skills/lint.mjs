#!/usr/bin/env node
// Brain workspace lint. Read only, only the Node standard library.
//
// Usage:
//   node ops/skills/lint.mjs          readable output (the workspace comes from BRAIN_WORKSPACE, otherwise the engine folder)
//   node ops/skills/lint.mjs --json   structured output
//
// Exits with code 1 when there is an error, so cron knows without reading the text.
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { lerIntegracoesAtivas } from "../connections/integrations.mjs";
import { scriptsDoCabecalho, validarCasos } from "./scripts.mjs";
import { corpoDaSecao, MARCADOR_VAZIO, problemasDaSkill } from "./skills.mjs";
import { lerContas } from "../claude-code/accounts.mjs";
import { moduloLigado } from "../common/client.mjs";
import { moduloDesligado, nomeDeSkillDoMotor, origemDaSkill, pastaSoComLog, SO_DO_WORKSPACE } from "./engine-skills.mjs";
import { raizDoMotor, raizDoWorkspace } from "../common/roots.mjs";
import { lerFato } from "../company/facts.mjs";
import { COM_INDICE, DATADO, citadosNoIndice, itensDoIndice } from "../company/indexes.mjs";
import { pathToFileURL } from "node:url";

const RAIZ = raizDoWorkspace();
const IGNORAR = new Set([".git", "node_modules", ".superpowers", ".claude", "site", "privado", "fila"]);
const PASTAS = [...COM_INDICE, "Skills"];
// AGENTS.md plus what it tells to read. The skeleton is about 6 KB; the rest is slack
// for MEMORY.md to grow before lint asks for a fact to become a rule or go to the client.
// 8.5 KB since 2026-12-02: at 8 KB the entry reached 8185 bytes and the prospecting tool did not fit in TOOLS.md.
export const LIMITE_ENTRADA = 8.5 * 1024;

const FATO_COM_DATA = /^- \d{4}-\d{2}-\d{2}: \S/;

function ler(caminho) {
  return readFileSync(caminho, "utf8");
}

function ehPasta(caminho) {
  return existsSync(caminho) && statSync(caminho).isDirectory();
}

function* arquivosMd(raiz, pasta = raiz) {
  for (const nome of readdirSync(pasta).sort()) {
    if (IGNORAR.has(nome)) continue;
    const caminho = join(pasta, nome);
    if (lstatSync(caminho).isSymbolicLink()) continue; // skill externa linkada, fora do brain
    if (ehPasta(caminho)) yield* arquivosMd(raiz, caminho);
    else if (nome.endsWith(".md")) yield caminho;
  }
}

function* subpastas(pasta) {
  yield pasta;
  for (const nome of readdirSync(pasta).sort()) {
    const caminho = join(pasta, nome);
    if (!nome.startsWith(".") && ehPasta(caminho)) yield* subpastas(caminho);
  }
}

function frontmatter(texto) {
  const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const campos = {};
  for (const linha of m[1].split(/\r?\n/)) {
    const c = linha.match(/^([a-z_-]+):\s*(.*)$/i);
    if (c) campos[c[1]] = c[2].trim();
  }
  return campos;
}

// First column of a markdown table, only what is in backticks.
function idsDaTabela(texto) {
  const ids = new Map();
  texto.split(/\r?\n/).forEach((linha, i) => {
    const m = linha.match(/^\s*\|\s*`([^`]+)`\s*\|/);
    if (m) ids.set(m[1], i + 1);
  });
  return ids;
}

// `motor`: a cited path that only exists in the code (ops/, site/) also counts.
export function lint(raiz = RAIZ, { motor = raizDoMotor() } = {}) {
  const categorias = [];
  const rel = (caminho) => caminho.slice(raiz.length + 1).replaceAll("\\", "/");
  const cat = (id, titulo, nivel = "erro") => {
    const c = { id, titulo, nivel, achados: [] };
    categorias.push(c);
    return (mensagem, arquivo = null, linha = null, mais = {}) => c.achados.push({ arquivo, linha, mensagem, ...mais });
  };

  // 1. Paths cited in backticks that do not exist
  const caminho = cat("caminhos", "Caminhos citados que não existem");
  const ehCaminho = (tok) =>
    /\.(md|mjs|py|json|sh|ps1)$/.test(tok) ? tok.includes("/") : PASTAS.some((p) => tok === `${p}/`);
  // A dated note, docs/historico.md and the diary are records of the day: they cite the path of then and are not rewritten.
  const ehRegistro = (r) => DATADO.test(r.split("/").pop()) || r === "docs/historico.md" || r === "docs/superpowers/diario.md";
  for (const arquivo of arquivosMd(raiz)) {
    if (ehRegistro(rel(arquivo))) continue;
    ler(arquivo).split(/\r?\n/).forEach((linha, i) => {
      for (const [, bruto] of linha.matchAll(/`([^`\n]+)`/g)) {
        const tok = bruto.trim();
        // estado/ is runtime state, outside git by design: only exists where the brain runs (the Claude Code worktree does not have it).
        if (/[<>*| ]/.test(tok) || /^(\.|~|https?:)/.test(tok) || tok.startsWith("estado/") || tok.includes("AAAA") || !ehCaminho(tok)) continue;
        // `references/...` in Passos is checked in the quality category, with the skill message.
        if (/^Skills\/[^/]+\/SKILL\.md$/.test(rel(arquivo)) && tok.startsWith("references/")) continue;
        if (!existsSync(join(raiz, tok)) && !existsSync(join(motor, tok))) caminho(`\`${tok}\` não existe`, rel(arquivo), i + 1);
      }
    });
  }


  // 1b. Composio tool names the account does not have: the agent called and heard "does not exist".
  // Name = 3+ uppercase parts with the prefix of a connected app (GMAIL_, GITHUB_...), with or without `composio...__` in front.
  // Excluded are the variables of the engine and workspace .env.example. Without config/integracoes.json, nothing to check.
  const nomesTool = cat("tools", "Ferramentas citadas que não existem");
  const conhecidas = (() => {
    try {
      // Active list (config + discovered catalog); if the file does not validate, falls back to the raw, tolerant read of before.
      let c;
      try { c = lerIntegracoesAtivas(raiz).composio; } catch { c = JSON.parse(ler(join(raiz, "config", "integracoes.json"))).composio; }
      if (!c) return null;
      const toolkits = c.toolkits && typeof c.toolkits === "object" ? c.toolkits : {};
      const tools = new Set([...Object.values(toolkits).flat(), ...(Array.isArray(c.tools) ? c.tools : [])].filter((t) => typeof t === "string"));
      return { tools, prefixos: Object.keys(toolkits).map((a) => `${a.toUpperCase()}_`) };
    } catch { return null; }
  })();
  if (conhecidas) {
    const variaveis = new Set();
    for (const base of new Set([raiz, motor])) {
      try { for (const l of ler(join(base, ".env.example")).split(/\r?\n/)) { const m = l.match(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/); if (m) variaveis.add(m[1]); } } catch { /* without .env.example */ }
    }
    const alvos = [join(raiz, "TOOLS.md")];
    try { for (const n of readdirSync(join(raiz, "Skills")).sort()) alvos.push(join(raiz, "Skills", n, "SKILL.md")); } catch { /* without Skills */ }
    for (const arquivo of alvos) {
      if (!existsSync(arquivo)) continue;
      ler(arquivo).split(/\r?\n/).forEach((linha, i) => {
        for (const [, bruto] of linha.matchAll(/`([^`\n]+)`/g)) {
          const nome = bruto.replace(/^composio[A-Za-z0-9_-]*__/, "");
          if (!/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+){2,}$/.test(nome) || variaveis.has(nome)) continue;
          if (!conhecidas.prefixos.some((p) => nome.startsWith(p)) || conhecidas.tools.has(nome)) continue;
          nomesTool(`\`${nome}\` não é uma ferramenta da Composio deste workspace (config/integracoes.json)`, rel(arquivo), i + 1);
        }
      });
    }
  }

  // 2. Indexes: every folder has `_indice.md`, one line per item. `semIndice` and `foraDoIndice` say the path of what the server can put in
  // the index by itself (ops/company/indexes.mjs).
  const indice = cat("indices", "Índices desatualizados");
  for (const topo of COM_INDICE) {
    if (!ehPasta(join(raiz, topo))) {
      indice(`pasta \`${topo}/\` não existe`, topo);
      continue;
    }
    for (const pasta of subpastas(join(raiz, topo))) {
      const arq = join(pasta, "_indice.md");
      if (!existsSync(arq)) {
        indice("pasta sem `_indice.md`", rel(pasta), null, { semIndice: rel(pasta) });
        continue;
      }
      const citados = citadosNoIndice(ler(arq));
      for (const nome of itensDoIndice(pasta)) {
        if (!citados.has(nome)) indice(`\`${nome}\` existe mas não está no índice`, rel(arq), null, { foraDoIndice: `${rel(pasta)}/${nome}` });
      }
      for (const [nome, linha] of citados) {
        if (!existsSync(join(pasta, nome))) indice(`\`${nome}\` citado no índice mas não existe`, rel(arq), linha);
      }
    }
  }

  // 3. Skills/ and the SKILLS.md index
  const skill = cat("skills", "Skills fora de padrão");
  const vazio = cat("aprendizados", "Aprendizados vazios", "info");
  const tool = cat("tools", "Tools declaradas que não existem no TOOLS.md");
  const pastaSkills = join(raiz, "Skills");
  // A symlink in Skills/ points to an external Claude Code skill (the owner's skill kit), not an agent skill.
  const nomes = ehPasta(pastaSkills) ? readdirSync(pastaSkills).filter((n) => ehPasta(join(pastaSkills, n)) && !lstatSync(join(pastaSkills, n)).isSymbolicLink()).sort() : [];
  const listadas = existsSync(join(raiz, "SKILLS.md")) ? idsDaTabela(ler(join(raiz, "SKILLS.md"))) : new Map();
  const tools = existsSync(join(raiz, "TOOLS.md")) ? idsDaTabela(ler(join(raiz, "TOOLS.md"))) : new Map();
  const linhasSkills = existsSync(join(raiz, "SKILLS.md")) ? ler(join(raiz, "SKILLS.md")).split(/\r?\n/) : [];
  for (const [nome, linha] of listadas) {
    if ((!nomes.includes(nome) || pastaSoComLog(raiz, nome)) && origemDaSkill(raiz, nome) !== "motor") {
      const modulo = moduloDesligado(raiz, nome);
      if (modulo) skill(`\`${nome}\` listada no SKILLS.md, mas a skill do motor está desligada (modulos.${modulo})`, "SKILLS.md", linha);
      else skill(`\`${nome}\` listada no SKILLS.md mas não existe em Skills/`, "SKILLS.md", linha);
    }
    const cols = (linhasSkills[linha - 1] ?? "").split("|").map((s) => s.trim());
    if (!cols[2]) skill(`\`${nome}\` sem "Quando usar" no SKILLS.md`, "SKILLS.md", linha);
  }
  for (const nome of nomes) {
    const arq = join(pastaSkills, nome, "SKILL.md");
    if (!existsSync(arq)) {
      if (nomeDeSkillDoMotor(nome) && readdirSync(join(pastaSkills, nome)).every((item) => SO_DO_WORKSPACE.includes(item))) continue;
      skill(`\`Skills/${nome}/\` sem SKILL.md`, `Skills/${nome}`);
      continue;
    }
    if (!listadas.has(nome)) skill(`\`${nome}\` existe em Skills/ mas não está no SKILLS.md`, rel(arq));
    const texto = ler(arq);
    const fm = frontmatter(texto);
    if (!fm) {
      skill("frontmatter não abre o arquivo (precisa começar com `---`)", rel(arq), 1);
      continue;
    }
    for (const t of (fm.tools ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
      if (!tools.has(t)) tool(`\`${t}\` não consta no TOOLS.md`, rel(arq));
    }
    const corpo = (corpoDaSecao(texto, "Aprendizados") ?? "").trim();
    if (!corpo || MARCADOR_VAZIO.test(corpo)) vazio("Aprendizados vazio", rel(arq));
  }

  // 3a. Quality contract: the contract is the single source; lint only adds
  // what depends on disk (tools, references/ and the SKILL.md size).
  const qualidade = cat("skills-qualidade", "Skills fora do contrato de qualidade");
  const qualidadeInfo = cat("skills-qualidade-info", "Avisos de qualidade das skills", "info");
  for (const nome of nomes) {
    const arq = join(pastaSkills, nome, "SKILL.md");
    if (!existsSync(arq)) continue;
    const texto = ler(arq);
    const fm = frontmatter(texto);
    if (!fm) continue;

    const arqCasos = join(pastaSkills, nome, "casos.json");
    let casos = null;
    if (existsSync(arqCasos)) {
      try {
        casos = JSON.parse(ler(arqCasos));
      } catch (e) {
        qualidade(`casos.json inválido: ${e.message}`, rel(arqCasos));
      }
    }
    // Only with accounts connected: off, the field sits in the file and is worth nothing.
    const contrato = problemasDaSkill({ nome, conteudo: texto, casos, ...(moduloLigado("contasClaude", raiz) && { contas: lerContas(raiz) }) });
    for (const erro of contrato.erros) qualidade(erro, /^(caso|casos|nenhum caso)/.test(erro) ? rel(arqCasos) : rel(arq));
    // The size warning belongs to lint, which knows whether `references/` exists; the contract's would repeat.
    for (const aviso of contrato.avisos.filter((a) => !/150 linhas/.test(a))) qualidadeInfo(aviso, /^(caso|casos|nenhum caso)/.test(aviso) ? rel(arqCasos) : rel(arq));

    const passos = texto.match(/^## Passos\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m);
    for (const [, ref] of (passos?.[1] ?? "").matchAll(/`(references\/[^`\s]*)`/g)) {
      if (!existsSync(join(pastaSkills, nome, ref))) qualidade(`\`${ref}\` citado no Passos não existe`, rel(arq));
    }

    if (texto.split(/\r?\n/).length > 150 && !ehPasta(join(pastaSkills, nome, "references"))) {
      qualidadeInfo(`SKILL.md com mais de 150 linhas sem \`references/\``, rel(arq));
    }
  }

  // 3b. Scripts declared in the header: each with .mjs and a valid .casos.json; nothing loose in scripts/
  const scripts = cat("scripts", "Scripts de skill fora do contrato");
  for (const nome of nomes) {
    const arq = join(pastaSkills, nome, "SKILL.md");
    if (!existsSync(arq)) continue;
    let declarados = [];
    try { declarados = scriptsDoCabecalho(ler(arq)); } catch (e) { scripts(e.message, rel(arq)); }
    const pasta = join(pastaSkills, nome, "scripts");
    for (const { acao } of declarados) {
      for (const f of [`${acao}.mjs`, `${acao}.casos.json`]) {
        if (!existsSync(join(pasta, f))) scripts(`script declarado sem \`${f}\``, rel(arq));
      }
      const casos = join(pasta, `${acao}.casos.json`);
      if (existsSync(casos)) {
        try { validarCasos(ler(casos)); } catch (e) { scripts(`\`${acao}.casos.json\` inválido: ${e.message}`, rel(casos)); }
      }
    }
    if (!ehPasta(pasta)) continue;
    const nomesDeclarados = new Set(declarados.map((d) => `${d.acao}.mjs`));
    for (const f of readdirSync(pasta).sort()) {
      if (f.endsWith(".test.mjs")) scripts(`\`${f}\` em scripts/: o teste de script agora é \`<acao>.casos.json\``, rel(join(pasta, f)));
      else if (f.endsWith(".mjs") && !nomesDeclarados.has(f)) scripts(`\`${f}\` em scripts/ sem declaração no cabeçalho`, rel(join(pasta, f)));
    }
  }

  // 4. Memory: one fact per line, with date
  const memoria = cat("memoria", "Fatos sem data na memória");
  for (const arquivo of arquivosMd(raiz)) {
    const r = rel(arquivo);
    if (r !== "MEMORY.md" && !/^Spaces\/.+\/MEMORY\.md$/.test(r)) continue;
    ler(arquivo).split(/\r?\n/).forEach((linha, i) => {
      if (linha.startsWith("- ") && !FATO_COM_DATA.test(linha) && !(lerFato(linha)?.texto)) {
        memoria("fato sem data (formato: `- AAAA-MM-DD: fato` ou `- AAAA-MM-DD [tipo · ...]: fato`)", r, i + 1);
      }
    });
  }

  // 5. Entry: CLAUDE.md → AGENTS.md → what it tells to read
  const entrada = cat("entrada", "Arquivos de entrada");
  let entradaBytes = 0;
  const claude = join(raiz, "CLAUDE.md");
  const linhasClaude = existsSync(claude) ? ler(claude).split(/\r?\n/).filter((l) => l.trim()) : [];
  if (linhasClaude.length !== 1 || !linhasClaude[0].includes("AGENTS.md")) {
    entrada("CLAUDE.md precisa ter uma linha só, apontando para AGENTS.md", "CLAUDE.md");
  }
  const agents = join(raiz, "AGENTS.md");
  if (!existsSync(agents)) {
    entrada("AGENTS.md não existe", "AGENTS.md");
  } else {
    const texto = ler(agents);
    entradaBytes = Buffer.byteLength(texto);
    texto.split(/\r?\n/).forEach((linha, i) => {
      const m = linha.match(/^\s*\d+\.\s+`([A-Z_]+\.md)`/);
      if (!m) return;
      const alvo = join(raiz, m[1]);
      if (existsSync(alvo)) entradaBytes += statSync(alvo).size;
      else entrada(`\`${m[1]}\` está na ordem de leitura mas não existe`, "AGENTS.md", i + 1);
    });
    if (entradaBytes > LIMITE_ENTRADA) {
      const kb = (n) => (n / 1024).toFixed(1);
      entrada(`AGENTS.md e o que ele manda ler somam ${kb(entradaBytes)} KB (limite ${kb(LIMITE_ENTRADA)} KB)`, "AGENTS.md");
    }
  }

  const soma = (nivel) => categorias.filter((c) => (c.nivel === "erro") === nivel).reduce((n, c) => n + c.achados.length, 0);
  return { raiz, categorias, entradaBytes, contagem: { erros: soma(true), infos: soma(false) } };
}

// The errors, without warnings, in one list. The `chave` finds the same error in another run: without the line number, which changes when someone writes
// above it, and without the entry size, which changes with each fact.
export const errosDo = (r) => r.categorias.filter((c) => c.nivel === "erro").flatMap((c) => c.achados.map((a) => ({
  ...a, regra: c.id, chave: `${c.id}|${a.arquivo ?? ""}|${c.id === "entrada" ? a.mensagem.replace(/\d+(?:\.\d+)?/g, "#") : a.mensagem}`,
})));
/** The errors of `depois` that were not in `antes`. The same error twice in the file, where there was one before, counts as a new one. */
export function errosNovos(depois, antes) {
  const havia = new Map();
  for (const { chave } of antes) havia.set(chave, (havia.get(chave) ?? 0) + 1);
  return depois.filter(({ chave }) => { const n = havia.get(chave) ?? 0; if (n) havia.set(chave, n - 1); return !n; });
}

function imprimir(r) {
  console.log("=== lint do brain ===");
  for (const c of r.categorias) {
    if (!c.achados.length) continue;
    console.log(`\n[${c.nivel}] ${c.titulo} (${c.achados.length})`);
    for (const a of c.achados) {
      const onde = a.arquivo ? `${a.arquivo}${a.linha ? `:${a.linha}` : ""}: ` : "";
      console.log(`  - ${onde}${a.mensagem}`);
    }
  }
  console.log(`\n${"-".repeat(40)}`);
  console.log(`Entrada: ${(r.entradaBytes / 1024).toFixed(1)} KB de ${(LIMITE_ENTRADA / 1024).toFixed(1)} KB`);
  console.log(`Total: ${r.contagem.erros} erro(s) | ${r.contagem.infos} info`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const r = lint();
  if (process.argv.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else imprimir(r);
  process.exitCode = r.contagem.erros ? 1 : 0; // no process.exit: it cuts the output still going through the pipe
}
