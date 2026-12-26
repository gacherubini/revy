// INSTALAR.md is the script a code agent follows on another person's computer: the commands it cites must
// exist, installer exit codes must all be explained, and the text carries no owner name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { raizDoMotor } from "../common/roots.mjs";
import { SAIDA } from "./install.mjs";

const arquivo = join(raizDoMotor(), "INSTALAR.md");
const texto = existsSync(arquivo) ? readFileSync(arquivo, "utf8") : "";

test("INSTALAR.md exists at engine root", () => {
  assert.ok(existsSync(arquivo), arquivo);
});

test("every node <file> in INSTALAR.md exists in engine", () => {
  const citados = [...texto.matchAll(/node (ops\/[\w./-]+\.mjs)/g)].map(([, rel]) => rel);
  assert.ok(citados.length > 0, "nenhum comando node ops/...");
  for (const rel of citados) assert.ok(existsSync(join(raizDoMotor(), rel)), rel);
});

test("INSTALAR.md covers password, key, stable tag, update, uninstall and own profile", () => {
  for (const termo of ["install.mjs senha", "chave opencode-go", "chave anthropic", "checkout --detach estavel", "--atualizar", "--desinstalar", "--apagar-dados", "~/.openclaw-revy", "Telegram"]) {
    assert.ok(texto.includes(termo), termo);
  }
});

test("every installer exit code explained", () => {
  for (const [nome, codigo] of Object.entries(SAIDA)) if (codigo >= 10) assert.match(texto, new RegExp("`" + codigo + "`"), nome);
});

test("README.md and AGENTS.md point to INSTALAR.md; no owner name in text", () => {
  for (const arq of ["README.md", "AGENTS.md"]) assert.match(readFileSync(join(raizDoMotor(), arq), "utf8"), /INSTALAR\.md/, arq);
  assert.doesNotMatch(texto, /gustavo|gustavo|vanusa|vanusa/i);
});

// The text's code: each fenced block line and each backtick span, with what comes before (to know who runs).
function trechosDeCodigo(md) {
  const trechos = [];
  const partes = md.split(/^```.*$/m);
  partes.forEach((parte, i) => {
    if (i % 2 === 1) {
      const antes = partes[i - 1].trim().split(/\r?\n/).slice(-3).join("\n");
      for (const linha of parte.split(/\r?\n/).filter((l) => l.trim())) trechos.push({ codigo: linha, antes });
    } else {
      for (const linha of parte.split(/\r?\n/)) for (const [, codigo] of linha.matchAll(/`([^`]+)`/g)) trechos.push({ codigo, antes: linha });
    }
  });
  return trechos;
}

test("no INSTALAR.md command prints environment variable value, .env or gateway log", () => {
  const trechos = trechosDeCodigo(texto);
  assert.ok(trechos.length > 50);
  const PERIGOS = [
    [/Get-ChildItem\s+Env:|\b(gci|ls|dir)\s+Env:/i, (c) => !/-ExpandProperty\s+Name|\)\.Name\b/.test(c)],
    [/(^|[|;&(]\s*)env\b/, (c) => !/^\s*env\s*\|\s*cut -d= -f1\b/.test(c)],
    [/\b(printenv|export -p|Get-Variable)\b/i, () => true],
    [/\b(echo|printf|Write-Host|Write-Output)\b[^|]*\$/i, () => true],
    [/\b(cat|type|Get-Content|gc|more|less|head|tail|grep|Select-String|notepad|code|nano|vi|vim)\b.*(\.env\b|brain-servico-)/i, () => true],
  ];
  for (const { codigo } of trechos) for (const [padrao, ruim] of PERIGOS) assert.ok(!(padrao.test(codigo) && ruim(codigo)), codigo);
});

test("every sudo and enable-linger in INSTALAR.md goes to person terminal", () => {
  const PESSOA = /terminal (dela|da pessoa)/;
  const comSenha = trechosDeCodigo(texto).filter(({ codigo }) => /(^|[\s;&|(])sudo\s|enable-linger/.test(codigo));
  assert.ok(comSenha.length > 0);
  for (const { codigo, antes } of comSenha) assert.match(antes, PESSOA, codigo);
});

// The English guide is the same script: same commands, same order, same exit codes.
test("docs/en/install.md brings same commands and codes as INSTALAR.md", () => {
  const ingles = readFileSync(join(raizDoMotor(), "docs", "en", "install.md"), "utf8");
  const blocos = (md) => [...md.matchAll(/^```(?:bash|powershell)\n([\s\S]*?)^```/gm)].map(([, b]) => b.replace(/\s+#.*$/gm, "").trim());
  assert.deepEqual(blocos(ingles), blocos(texto));
  for (const [nome, codigo] of Object.entries(SAIDA)) if (codigo >= 10) assert.match(ingles, new RegExp("`" + codigo + "`"), nome);
});

test("both guides show a new workspace's modules, the same as the template", () => {
  const { modulos } = JSON.parse(readFileSync(join(raizDoMotor(), "templates", "workspace", "config", "cliente.json"), "utf8"));
  for (const guia of ["INSTALAR.md", "docs/en/install.md"]) {
    const json = /```json\n(\{\n {2}"nome": "Ana"[\s\S]*?)```/.exec(readFileSync(join(raizDoMotor(), guia), "utf8"))[1];
    assert.deepEqual(JSON.parse(json).modulos, modulos, guia);
  }
});
