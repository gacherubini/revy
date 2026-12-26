import test from "node:test";
import assert from "node:assert/strict";
import { TOKENS_PADRAO, assinaturaSegura, linhaDaNota, montarHtmlVitrine, tokensDaVitrine } from "./showcase.mjs";

const TOKENS = {
  dark: "#16181B", paper: "#E9EAE8", ink: "#131517", muted: "#53575B", destaque: "#E2703F",
  display: "'Barlow Condensed', sans-serif", texto: "'Barlow', sans-serif", peso: 600, tracking: "0", caixa: "uppercase",
  fontes: "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600&family=Barlow:wght@400;500;600&display=block",
};
const DADOS = { nome: "Loja Exemplo", nota: 4.8, avaliacoes: 132, cidade: "Canoas", assinatura: "Ana Exemplo" };
const html = (dados = DADOS, tokens = TOKENS) => montarHtmlVitrine({ tokens, dados, pc: "/_vitrine/pc.png", cel: "/_vitrine/cel.png" });

test("rating line: high rating, reviews and city", () => {
  assert.deepEqual(linhaDaNota({ nota: 4.8, avaliacoes: 132, cidade: "Canoas" }), { estrela: true, html: "<b>4,8</b> no Google, 132 avaliações em Canoas" });
  assert.deepEqual(linhaDaNota({ nota: 5, avaliacoes: 1, cidade: "" }), { estrela: true, html: "<b>5,0</b> no Google, 1 avaliação" });
  assert.deepEqual(linhaDaNota({ nota: 4.7, avaliacoes: 1234, cidade: "Novo Hamburgo" }), { estrela: true, html: "<b>4,7</b> no Google, 1.234 avaliações em Novo Hamburgo" });
  assert.deepEqual(linhaDaNota({ nota: 4.9, avaliacoes: 0, cidade: "Canoas" }), { estrela: true, html: "<b>4,9</b> no Google em Canoas" });
});

test("rating line: low rating shows reviews only; without rating, city only; with nothing, vanishes", () => {
  assert.deepEqual(linhaDaNota({ nota: 4.2, avaliacoes: 20, cidade: "Canoas" }), { estrela: true, html: "20 avaliações no Google em Canoas" });
  assert.deepEqual(linhaDaNota({ nota: null, avaliacoes: null, cidade: "Canoas" }), { estrela: false, html: "Canoas" });
  assert.deepEqual(linhaDaNota({ nota: 0, avaliacoes: 0, cidade: " " }), null);
  assert.deepEqual(linhaDaNota({}), null);
});

test("vitrine puts name, rating, city and signature", () => {
  const out = html();
  assert.match(out, /<h1 class="nome">Loja Exemplo<\/h1>/);
  assert.match(out, /<span class="estrelas" aria-hidden="true">★<\/span><span><b>4,8<\/b> no Google, 132 avaliações em Canoas<\/span>/);
  assert.match(out, /Prévia feita para vocês por <b>Ana Exemplo<\/b>/);
  assert.match(out, /<img src="\/_vitrine\/pc\.png"/);
  assert.match(out, /<img src="\/_vitrine\/cel\.png"/);
  assert.match(out, /background:#16181B/);
  assert.match(out, /\.estrelas\{color:#E2703F/);
});

test("line vanishes without rating, reviews and city; without star when only city", () => {
  assert.doesNotMatch(html({ nome: "X", cidade: "" }), /class="nota"/);
  const soCidade = html({ nome: "X", cidade: "Canoas" });
  assert.match(soCidade, /<p class="nota"><span>Canoas<\/span><\/p>/);
  assert.doesNotMatch(soCidade, /★/);
});

test("lead text enters escaped", () => {
  const out = html({ nome: '<img src=x onerror="y">', nota: 4.8, avaliacoes: 9, cidade: "<script>a</script>", assinatura: "<b>Ana</b>" });
  assert.doesNotMatch(out, /<img src=x/);
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /&lt;img src=x onerror=&quot;y&quot;&gt;/);
  assert.match(out, /em &lt;script&gt;a&lt;\/script&gt;/);
  assert.match(out, /por <b>&lt;b&gt;Ana&lt;\/b&gt;<\/b>/);
});

test("uppercase only when mold asks", () => {
  assert.match(html(), /\.nome\{[^}]*text-transform:uppercase/);
  const minusculo = html(DADOS, { ...TOKENS, caixa: "none" });
  assert.match(minusculo, /\.nome\{[^}]*text-transform:none/);
  assert.doesNotMatch(minusculo, /uppercase/);
  assert.match(html(DADOS, null), /text-transform:none/);
});

test("without signature: only 'Prévia feita para vocês'; long or broken signature does not enter", () => {
  assert.match(html({ ...DADOS, assinatura: null }), /<p class="assina">Prévia feita para vocês<\/p>/);
  assert.equal(assinaturaSegura("x".repeat(61)), null);
  assert.equal(assinaturaSegura("Ana\nB"), null);
  assert.equal(assinaturaSegura("  Ana Exemplo "), "Ana Exemplo");
});

test("long name shrinks font", () => {
  assert.match(html({ ...DADOS, nome: "Loja Curta" }), /font-size:118px/);
  assert.match(html({ ...DADOS, nome: "Vidraçaria Horizonte" }), /font-size:104px/);
  assert.match(html({ ...DADOS, nome: "Marmoraria e Granitos Serra Alta Ltda" }), /font-size:84px/);
});

test("tokens: defaults for missing, refuses out-of-format or unknown field", () => {
  assert.deepEqual(tokensDaVitrine(undefined), { ...TOKENS_PADRAO });
  assert.equal(tokensDaVitrine({ dark: "#000" }).dark, "#000");
  assert.equal(tokensDaVitrine({ dark: "#000" }).paper, TOKENS_PADRAO.paper);
  for (const ruim of [
    { dark: "red;}body{x" }, { display: "x;}</style><script>" }, { peso: 450 }, { tracking: "1em;x" }, { caixa: "lowercase" },
    { fontes: "https://evil.example/css2?family=X" }, { fontes: 'https://fonts.googleapis.com/css2?family=X"><script>' }, { outro: 1 },
  ]) assert.throws(() => tokensDaVitrine(ruim), /molde: vitrine/, JSON.stringify(ruim));
  assert.throws(() => tokensDaVitrine([]), /molde: vitrine/);
});
