// "apresentacao" template (PDF and HTML 16:9) and design per person.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { encontrarChrome, gerarArquivo, lerTokens, TOKENS_PADRAO } from "./files.mjs";
import { raizDoMotor } from "../common/roots.mjs";
import { idiomaDeTeste } from "../tests/language-fixture.mjs";

const DESIGN = join(raizDoMotor(), "ops", "files", "fixtures", "design");
const CHROME = encontrarChrome();
const LOGO = join(DESIGN, "logo.png");

function raiz() {
  const r = mkdtempSync(join(tmpdir(), "apresentacao-"));
  cpSync(DESIGN, join(r, "Resources", "design"), { recursive: true });
  return r;
}
const zipDe = (caminho) => unzipSync(new Uint8Array(readFileSync(caminho)));
const gerarHtml = async (r, conteudo, pessoa = "ana") => readFileSync((await gerarArquivo({ raiz: r, pessoa, formato: "html", conteudo })).caminho, "utf8");

const proposta = {
  modelo: "apresentacao",
  rotulo: "Proposta comercial · Consultoria",
  titulo: "Plano de trabalho para o *Projeto Alfa*",
  subtitulo: "Cliente fictício · São Paulo",
  data: "Novembro de 2026",
  detalhes: [{ rotulo: "Para", texto: "Empresa X" }],
  secoes: [
    { rotulo: "Objetivo", titulo: "Um plano pronto para *decidir*.", paragrafos: ["Texto com **negrito** e <tag>."] },
    { tipo: "divisoria", titulo: "Como se faz *isso*?" },
    { titulo: "Já fizemos *antes*", numeros: [{ valor: "R$ 12 bi", rotulo: "movimentados" }, { valor: "200+", rotulo: "projetos", destaque: true }], conclusao: "Faixa de conclusão." },
    { titulo: "Cinco dias", colunas: [{ rotulo: "Dia 1", titulo: "Premissas" }, { rotulo: "Dia 2", titulo: "Custo" }] },
    { titulo: "Oito respostas", pares: [{ termo: "Custo", texto: "Terreno e obra." }] },
    { titulo: "Resultado", tabela: { colunas: ["Conta", "Valor"], formatos: ["texto", "moeda"], linhas: [["Receita", 100], ["Custo", 40], ["Resultado", 60]], destaques: [0], resultado: true, nota: "Premissas do cálculo." } },
    { titulo: "Investimento", escuro: true, preco: { linhas: [{ rotulo: "Referência", valor: "R$ 15.000" }], total: { rotulo: "Valor", valor: "R$ 7.000" }, nota: "Validade de 60 dias." } },
  ],
  encerramento: { titulo: "Uma boa ideia vira projeto quando a conta *fecha*.", nome: "Fulana", linhas: ["Sócia"] },
};

test("presentation: 16:9 page, cover, divider, pieces and closing in HTML", async () => {
  const html = await gerarHtml(raiz(), proposta);
  assert.match(html, /@page\{size:1280px 720px;margin:0\}/);
  assert.equal((html.match(/<section class="pg/g) ?? []).length, 1 + proposta.secoes.length + 1);
  assert.match(html, /<em>Projeto Alfa<\/em>/);
  assert.match(html, /<strong>negrito<\/strong> e &lt;tag&gt;/);
  assert.match(html, /class="pg divisoria escuro"/);
  assert.match(html, /class="cartao destaque"/);
  assert.match(html, /<p class="conclusao">Faixa de conclusão\.<\/p>/);
  assert.match(html, /class="colunas" style="--n:2"/);
  assert.match(html, /<dl class="pares">/);
  assert.match(html, /<tr class="destaque">/);
  assert.match(html, /<tr class="resultado">/);
  assert.match(html, /<p class="nota">Premissas do cálculo\.<\/p>/);
  assert.match(html, /class="pg com-preco escuro"/);
  assert.match(html, /class="pg encerramento"/);
});

test("presentation: the page says it is in the language of the person the file is for", async (t) => {
  idiomaDeTeste(t, { instalacao: "pt", dono: "rui", perfis: { ana: "en", bia: "pt" } });
  assert.match(await gerarHtml(raiz(), proposta, "ana"), /<html lang="en-US">/);
  assert.match(await gerarHtml(raiz(), proposta, "bia"), /<html lang="pt-BR">/);
});

test("presentation: default footer comes from content, without client name", async () => {
  const html = await gerarHtml(raiz(), proposta);
  assert.match(html, /<footer><span>Proposta comercial<\/span>/);
  const sem = await gerarHtml(raiz(), { modelo: "apresentacao", titulo: "Revisão *anual*", secoes: [{ titulo: "A", paragrafos: ["x"] }] });
  assert.match(sem, /<footer><span>Revisão anual<\/span>/);
  const com = await gerarHtml(raiz(), { modelo: "apresentacao", titulo: "X", rodape: "Meu rodapé", secoes: [{ titulo: "A", paragrafos: ["x"] }] });
  assert.match(com, /<footer><span>Meu rodapé<\/span>/);
});

test("presentation: long table continues on next pages; result and note only on last", async () => {
  const linhas = Array.from({ length: 30 }, (_, i) => [`Linha ${i}`, i]);
  const c = { modelo: "apresentacao", titulo: "Longa", secoes: [{ titulo: "Tabela", tabela: { colunas: ["Item", "Valor"], linhas, resultado: true, nota: "Nota final." } }] };
  const paginas = (await gerarHtml(raiz(), c)).split('<section class="pg com-tabela').slice(1);
  assert.ok(paginas.length >= 3, `páginas: ${paginas.length}`);
  assert.match(paginas[1], /\(continuação\)/);
  assert.equal(paginas.filter((p) => p.includes('class="resultado"')).length, 1);
  assert.equal(paginas.filter((p) => p.includes("Nota final.")).length, 1);
  assert.match(paginas.at(-1), /Linha 29/);
});

test("presentation: what does not fit page returns as error to split section", async () => {
  const gera = (secao) => gerarArquivo({ raiz: raiz(), pessoa: "ana", formato: "html", conteudo: { modelo: "apresentacao", titulo: "X", secoes: [secao] } });
  await assert.rejects(gera({ titulo: "A", numeros: [{ valor: "1", rotulo: "a" }], pares: [{ termo: "b", texto: "c" }] }), /um bloco só/);
  await assert.rejects(gera({ titulo: "A", paragrafos: ["1", "2", "3", "4"] }), /até 3 por página/);
  await assert.rejects(gera({ tipo: "divisoria", titulo: "A", paragrafos: ["x"] }), /divisória leva só/);
  await assert.rejects(gera({ titulo: "A", tabela: { colunas: ["a"], linhas: [["x"]], destaques: [3] } }), /destaques\[0\]/);
  await assert.rejects(gerarArquivo({ raiz: raiz(), pessoa: "ana", formato: "html", conteudo: { modelo: "deck", titulo: "X", secoes: [] } }), /modelo: use/);
});

test("presentation in Word and A4 report: pieces become items and paragraphs, without asterisks", async () => {
  const r = raiz();
  const html = await gerarHtml(r, { ...proposta, modelo: "relatorio" });
  assert.match(html, /<li>R\$ 12 bi: movimentados<\/li>/);
  assert.match(html, /<li>Dia 1, Premissas<\/li>/);
  assert.match(html, /<li>Valor: R\$ 7\.000<\/li>/);
  assert.doesNotMatch(html, /\*Alfa\*|\*\*negrito\*\*/);
  const doc = strFromU8(zipDe((await gerarArquivo({ raiz: r, pessoa: "ana", formato: "docx", conteudo: proposta })).caminho)["word/document.xml"]);
  assert.match(doc, /R\$ 12 bi: movimentados/);
});

test("presentation in PDF: 960 x 540 pt pages", { skip: !CHROME }, async () => {
  const pdf = readFileSync((await gerarArquivo({ raiz: raiz(), pessoa: "ana", formato: "pdf", conteudo: proposta })).caminho, "latin1");
  assert.match(pdf, /\/MediaBox \[0 0 960 540\]/);
  assert.equal((pdf.match(/\/Type \/Page\b/g) ?? []).length, 1 + proposta.secoes.length + 1);
});

// ---- Fotos ----

function raizComFotos() {
  const r = raiz();
  mkdirSync(join(r, "Projects", "x"), { recursive: true });
  for (const n of ["a.png", "b.png", "c.png", "d.png"]) cpSync(LOGO, join(r, "Projects", "x", n));
  return r;
}
const F = (n, legenda) => ({ arquivo: `Projects/x/${n}.png`, ...(legenda ? { legenda } : {}) });
const comFotos = {
  modelo: "apresentacao",
  titulo: "Com fotos",
  secoes: [
    { rotulo: "Lugar", titulo: "A vida no *campo*", foto: F("a", "Vista do lote") },
    { titulo: "Ao lado", fotoLado: { ...F("b", "Render"), lado: "direita" }, paragrafos: ["Texto curto."], itens: ["um", "dois"] },
    { titulo: "Mosaico", paragrafos: ["Três vistas."], mosaico: [F("a", "Um"), F("b"), F("c")], conclusao: "Faixa." },
  ],
};

test("photos: whole photo, side photo and mosaic enter embedded in HTML", async () => {
  const html = await gerarHtml(raizComFotos(), comFotos);
  assert.match(html, /class="pg foto-inteira escuro"><img class="fundo" src="data:image\/png;base64,/);
  assert.match(html, /<p class="leg">Vista do lote<\/p>/);
  assert.match(html, /\.foto-inteira \.sobre\{position:absolute/);
  assert.match(html, /\.mosaico\{flex:1/);
  assert.doesNotMatch(html, /\.foto-(inteira|lado) \.foto-/);
  assert.match(html, /class="pg foto-lado invertida"/);
  assert.match(html, /class="mosaico m3"/);
  assert.equal((html.match(/class="tile"/g) ?? []).length, 3);
});

test("photos: path outside folder, wrong format and limits return as error", async () => {
  const r = raizComFotos();
  const gera = (secao) => gerarArquivo({ raiz: r, pessoa: "ana", formato: "html", conteudo: { modelo: "apresentacao", titulo: "X", secoes: [secao] } });
  await assert.rejects(gera({ foto: { arquivo: "../fora.png" } }), /não pode subir de pasta/);
  await assert.rejects(gera({ foto: { arquivo: "C:/Windows/x.png" } }), /caminho relativo/);
  await assert.rejects(gera({ foto: { arquivo: "/etc/x.png" } }), /caminho relativo/);
  await assert.rejects(gera({ foto: { arquivo: "https://site.com/x.png" } }), /caminho relativo/);
  await assert.rejects(gera({ foto: { arquivo: "Projects/x/a.svg" } }), /precisa ser png, jpg, jpeg, webp/);
  await assert.rejects(gera({ foto: F("a"), paragrafos: ["x"] }), /foto inteira leva só/);
  await assert.rejects(gera({ foto: F("a"), numeros: [{ valor: "1", rotulo: "a" }] }), /um bloco só/);
  await assert.rejects(gera({ fotoLado: F("a"), paragrafos: ["1", "2", "3"] }), /até 2 por página/);
  await assert.rejects(gera({ fotoLado: F("a"), paragrafos: ["x".repeat(401)] }), /ao lado da foto cabem até 400/);
  await assert.rejects(gera({ fotoLado: { ...F("a"), lado: "cima" } }), /esquerda/);
  await assert.rejects(gera({ mosaico: [F("a")] }), /2 a 4 fotos/);
  await assert.rejects(gera({ mosaico: [F("a"), F("b")], itens: ["x"] }), /mosaico não leva itens/);
});

test("photos: missing or non-image image errors without exposing path to user", async () => {
  const r = raizComFotos();
  writeFileSync(join(r, "Projects", "x", "falso.png"), "isto não é uma imagem");
  const gera = (a) => gerarHtml(r, { modelo: "apresentacao", titulo: "X", secoes: [{ foto: { arquivo: a } }] });
  await assert.rejects(gera("Projects/x/nao-existe.png"), /não achei essa imagem.*brain__listar.*sem citar o caminho/);
  await assert.rejects(gera("Projects/x/falso.png"), /não é uma imagem/);
});

test("photos: another person's privado/ and unseen project answer same as not found", async () => {
  const r = raizComFotos();
  mkdirSync(join(r, "privado", "beto"), { recursive: true });
  cpSync(LOGO, join(r, "privado", "beto", "foto.png"));
  mkdirSync(join(r, "privado", "ana"), { recursive: true });
  cpSync(LOGO, join(r, "privado", "ana", "dela.png"));
  mkdirSync(join(r, "config"), { recursive: true });
  writeFileSync(join(r, "config", "pessoas.json"), JSON.stringify({ ana: { nome: "Ana" }, beto: { nome: "Beto", dono: true } }));
  mkdirSync(join(r, "Projects", "sigilo"), { recursive: true });
  writeFileSync(join(r, "Projects", "sigilo", "projeto.json"), JSON.stringify({ colaboradores: ["beto"] }));
  cpSync(LOGO, join(r, "Projects", "sigilo", "planta.png"));
  const gera = (a, pessoa = "ana") => gerarHtml(r, { modelo: "apresentacao", titulo: "X", secoes: [{ foto: { arquivo: a } }] }, pessoa);
  const igual = /^Error: secoes\[0\]\.foto: não achei essa imagem na pasta do brain/;
  const msgs = [];
  for (const a of ["privado/beto/foto.png", "privado/ana/dela.png", "Projects/sigilo/planta.png", ".claude/x.png", "Projects/x/nao-existe.png"]) {
    await assert.rejects(gera(a), (e) => { msgs.push(String(e.message).replace(a, "<ARQ>")); return /não achei essa imagem/.test(e.message); });
  }
  assert.equal(new Set(msgs).size, 1, "todas as recusas têm o mesmo texto");
  assert.ok(igual.test(`Error: ${msgs[0]}`));
  // who may see, sees: owner opens closed project
  assert.match(await gera("Projects/sigilo/planta.png", "beto"), /data:image\/png;base64,/);
  // photo sent in chat is only of who sent it
  mkdirSync(join(r, "privado", "ana", "arquivos"), { recursive: true });
  cpSync(LOGO, join(r, "privado", "ana", "arquivos", "recebido.png"));
  assert.match(await gera("arquivos/recebido.png"), /data:image\/png;base64,/);
  await assert.rejects(gera("arquivos/recebido.png", "beto"), /não achei essa imagem/);
});

test("photos in Word, spreadsheet, slides and report: become text caption and do not break", async () => {
  const r = raizComFotos();
  for (const formato of ["docx", "xlsx", "pptx"]) assert.ok((await gerarArquivo({ raiz: r, pessoa: "ana", formato, conteudo: comFotos })).bytes > 1000, formato);
  const html = await gerarHtml(r, { ...comFotos, modelo: "relatorio" });
  assert.match(html, /Imagem: Vista do lote/);
  assert.doesNotMatch(html, /foto-inteira|class="tile"/);
});

test("photos in PDF: three pieces generate 16:9 pages", { skip: !CHROME }, async () => {
  const pdf = readFileSync((await gerarArquivo({ raiz: raizComFotos(), pessoa: "ana", formato: "pdf", conteudo: comFotos })).caminho, "latin1");
  assert.match(pdf, /\/MediaBox \[0 0 960 540\]/);
  assert.equal((pdf.match(/\/Type \/Page\b/g) ?? []).length, 1 + comFotos.secoes.length);
});

// ---- Design per person ----

const roxo = { cores: { verde: "#3B1D5A", laranja: "#E0A100" }, fontes: { texto: "Verdana", titulo: "Georgia" } };
function comDesignDe(r, pessoa, tokens, comLogo = true) {
  const pasta = join(r, "privado", pessoa, "design");
  mkdirSync(pasta, { recursive: true });
  if (comLogo) cpSync(LOGO, join(pasta, "logo.png"));
  writeFileSync(join(pasta, "tokens.json"), JSON.stringify({ ...tokens, ...(comLogo ? { logo: `privado/${pessoa}/design/logo.png` } : {}) }));
}

test("design: person's beats install's, which beats embedded default", async () => {
  const r = raiz();
  comDesignDe(r, "ana", roxo);
  const ana = lerTokens(r, "ana"), beto = lerTokens(r, "beto"), sem = lerTokens(mkdtempSync(join(tmpdir(), "vazia-")), "ana");
  assert.equal(ana.origem, "pessoa");
  assert.equal(ana.cores.verde, "#3B1D5A");
  assert.equal(ana.fontes.texto, "Verdana");
  assert.ok(ana.logoUri?.startsWith("data:image/png"));
  assert.equal(beto.origem, "instalacao");
  assert.equal(beto.cores.verde, "#2E3D38");
  assert.equal(sem.origem, "padrao");
  assert.equal(sem.cores.verde, TOKENS_PADRAO.cores.verde);
  const html = await gerarHtml(r, proposta);
  assert.match(html, /\.pg\.escuro\{background:#3B1D5A/);
  assert.match(html, /font:400 15px\/1\.55 "Verdana"/);
  assert.match(await gerarHtml(r, proposta, "beto"), /\.pg\.escuro\{background:#2E3D38/);
});

test("design: new install, without any tokens.json, generates with default instead of error", async () => {
  const r = mkdtempSync(join(tmpdir(), "nova-"));
  for (const formato of ["html", "docx", "xlsx", "pptx"]) assert.ok((await gerarArquivo({ raiz: r, pessoa: "ana", formato, conteudo: proposta })).bytes > 500, formato);
  assert.match(await gerarHtml(r, proposta), new RegExp(`\\.pg\\.escuro\\{background:${TOKENS_PADRAO.cores.verde}`));
});

test("design: agent on behalf of person never uses another's design", async () => {
  const r = raiz();
  comDesignDe(r, "ana", roxo);
  assert.equal(lerTokens(r, "beto").origem, "instalacao");
  for (const ruim of ["../ana", "ana/../ana", "ANA", "", undefined, null, "ana\\x"]) assert.notEqual(lerTokens(r, ruim).origem, "pessoa", String(ruim));
  // beto's tokens.json points to ana's logo: logo ignored
  comDesignDe(r, "beto", { cores: { verde: "#112233" } }, false);
  writeFileSync(join(r, "privado", "beto", "design", "tokens.json"), JSON.stringify({ cores: { verde: "#112233" }, logo: "privado/ana/design/logo.png" }));
  const beto = lerTokens(r, "beto");
  assert.equal(beto.origem, "pessoa");
  assert.equal(beto.logoUri, null);
  assert.equal(beto.cores.verde, "#112233");
});

test("design: person tokens with invalid color or font fall to reserve value; unreadable file falls to install", () => {
  const r = raiz();
  comDesignDe(r, "ana", { cores: { verde: "red; background:url(x)", laranja: "#abc" }, fontes: { texto: "a;b{}" } });
  const t = lerTokens(r, "ana");
  assert.equal(t.cores.verde, "#2E3D38");
  assert.equal(t.fontes.texto, "sans-serif");
  writeFileSync(join(r, "privado", "ana", "design", "tokens.json"), "{ não é json");
  assert.equal(lerTokens(r, "ana").origem, "instalacao");
});
