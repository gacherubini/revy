import test from "node:test";
import assert from "node:assert/strict";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import {
  LISTAS_PADRAO, apagarRascunho, compilar, lerListas, lerNicho, listarNichos, salvarListas, salvarNicho, validarListas, validarNicho,
} from "./niches.mjs";

const base = { slug: "marmoraria", nome: "Marmoraria", canal: "whatsapp", buscas: ["marmoraria"], cidades: [{ nome: "Porto Alegre", lat: -30.03, lon: -51.23 }], entra: ["marmor"], corta: [], link: null };

test("crooked, catastrophic or huge regex refused with field in sentence", () => {
  for (const r of ["(a+)+$", "(abc", "x".repeat(201)]) assert.throws(() => validarNicho({ ...base, entra: [r] }), /entra/);
  assert.throws(() => validarNicho({ ...base, corta: ["(a*)*b"] }), /corta/);
});

test("repeated group with repetition or choice inside refused at any depth, and sentence says what to do", () => {
  const pesadas = ["((\\w+ ?))+!", "((\\w+))+!", "(\\w|\\w\\w)+!", "(a+)+$", "(a*)*b", "(a?){30}", "(?:a|b)*c", "(((a{2,})))+", "(?<nome>a+)+", "(?=a+)*", "([)]|a)+", "(\\(a+)+", "(a[^)]+)+", "x(y(z|w)q){2}", "(a+)+?", "((a)+b)+"];
  for (const r of pesadas) {
    assert.throws(() => validarNicho({ ...base, entra: [r] }), (e) => e.status === 400 && /^O campo entra tem um trecho entre parênteses que se repete/.test(e.message) && /Tire o sinal/.test(e.message), r);
  }
});

test("too many signs or high number refused: compiling expression would already hang dashboard", () => {
  const v = (n, s) => s.repeat(n), recusa = (r, frase) => assert.throws(() => validarNicho({ ...base, corta: [r] }), (e) => e.status === 400 && e.message.startsWith("O campo corta ") && frase.test(e.message), r);
  // No time limit interrupts V8 while compiling: `a?` 60 times and 60 letters stopped process 54 s.
  for (const r of [v(60, "a?") + v(60, "a"), v(60, "\\w?") + "a", v(11, "a{0,3}"), v(11, "a*"), v(11, "a+?"), v(6, "a+") + v(5, "(?:b|c)"), v(39, "(a|)") + v(40, "a"), `(${v(11, "a|")}b)`]) recusa(r, /sinais demais.*Divida em duas/);
  for (const r of ["a{51}", "a{2,51}", "a{51,}", "(ab){1,999}"]) recusa(r, /repetição acima de 50/);
  // `?` of `(?:` and lazy one do not count, nor escaped or bracketed sign, nor choice outside parentheses.
  for (const r of [v(10, "a?") + "b", v(10, "a+?"), v(10, "(?:ab)?"), v(10, "(?=ab)") + v(10, "c*"), v(20, "\\?") + "[*+?{}|]+", v(60, "a|") + "b", v(5, "a+") + v(5, "(b|c)"), "a{50}", "a{0,50}"]) assert.ok(validarNicho({ ...base, corta: [r] }), r);
});

test("common expression passes: choice without surrounding repetition, escaped or bracketed sign, brace that is just text", () => {
  // Forms of expressions in use: word list, brackets with accent, optional letter, group at end and word border.
  const emUso = ["pedra|sob medida|vidr|lou[çc]a|t[áa]bua", "pe[çc]a(s|is)|lou[çc]as|p[õo]e?s?|rest", "pedr[áa]|vidros?\\b|caixa para loja", "aut[óo]|\\baut\\b|fot[óo]x|pe[çc]a(l|is)", "\\bl[óo]ia", "ra[çc][ãa]o|loja de"];
  for (const r of [...emUso, "(l|is)?", "(abc)+", "\\(a+\\)+", "[(a+)]+", "[\\](a+)]+", "a+b+", "a{x}", "(a{x})+", "(a\\+)+", "(?:ab)+", "(?<!x)a+", "(a)(b|c)"]) assert.ok(validarNicho({ ...base, entra: [r], corta: [r] }), r);
});

test("niche limits: slug, name, empty entra, searches, cities, depth, link, excerpts", () => {
  assert.ok(validarNicho(base));
  const ruim = [
    { slug: "A" }, { slug: "x" }, { nome: "n".repeat(61) }, { entra: [] }, { entra: Array(21).fill("a") }, { buscas: [] },
    { buscas: ["a\nb"] }, { buscas: ["b".repeat(101)] }, { canal: "sms" }, { profundidade: 21 }, { profundidade: 0 },
    { cidades: [{ nome: "X", lat: 91, lon: 0 }] }, { cidades: [{ nome: "X", lat: 0, lon: 181 }] },
    { link: "http://x.com" }, { link: `https://${"a".repeat(200)}` }, { alvo: ["qualquer"] }, { preco: ["a"] },
    { trechos: { publico: "p".repeat(301), busca: "", concorrente: "", pedidoQueSePerde: "" } }, { inventado: 1 },
  ];
  for (const r of ruim) assert.throws(() => validarNicho({ ...base, ...r }), { status: 400 }, JSON.stringify(r).slice(0, 60));
  const cheio = validarNicho({ ...base, profundidade: 5, alvo: ["sem-site"], notaMin: 4.2, avaliacoesMin: 10, exigeCelular: false, preco: [997, 847], link: "https://exemplo.com/x",
    trechos: { publico: "a", busca: "b", concorrente: "c", pedidoQueSePerde: "d" } });
  assert.equal(cheio.profundidade, 5);
});

test("compilar returns regex with i flag", () => {
  const { entra, corta } = compilar(validarNicho({ ...base, corta: ["franquia"] }));
  assert.ok(entra[0].test("MARMORARIA Silva") && entra[0].flags.includes("i"));
  assert.ok(corta[0].test("Franquia X"));
});

test("draft niche stays out of listarNichos({ estados: ['ativo'] }) until activated; version rises on each save", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  const a = await salvarNicho(b, { agente: "vendas", nicho: base, estado: "rascunho" });
  assert.equal(a.versao, 1);
  assert.deepEqual(await listarNichos(b, "vendas", { estados: ["ativo"] }), []);
  assert.equal((await listarNichos(b, "vendas")).length, 1);
  assert.equal((await lerNicho(b, "vendas", "marmoraria")).estado, "rascunho");
  const c = await salvarNicho(b, { agente: "vendas", nicho: { ...base, nome: "Marmoraria 2" }, estado: "ativo" });
  assert.deepEqual([c.id, c.versao], [a.id, 2]);
  const ativos = await listarNichos(b, "vendas", { estados: ["ativo"] });
  assert.equal(ativos.length, 1);
  assert.equal(ativos[0].nome, "Marmoraria 2");
  assert.deepEqual(ativos[0].entra, ["marmor"]);
  assert.equal(await lerNicho(b, "outro", "marmoraria"), null);
});

test("a draft does not demote an active niche; only draft is deleted", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  await salvarNicho(b, { agente: "vendas", nicho: base, estado: "ativo" });
  await assert.rejects(salvarNicho(b, { agente: "vendas", nicho: base, estado: "rascunho" }), { status: 409 });
  assert.equal(await apagarRascunho(b, "vendas", "marmoraria"), false);
  assert.equal((await lerNicho(b, "vendas", "marmoraria")).estado, "ativo");
  await salvarNicho(b, { agente: "vendas", nicho: { ...base, slug: "vidraca" }, estado: "rascunho" });
  assert.equal(await apagarRascunho(b, "vendas", "vidraca"), true);
  assert.equal(await lerNicho(b, "vendas", "vidraca"), null);
});

test("agent lists: default empty, save and read back", { skip: semBanco }, async (t) => {
  const b = await bancoDeTeste(t, { migrado: true });
  assert.deepEqual(await lerListas(b, "vendas"), LISTAS_PADRAO);
  const listas = { franquias: ["Rede X"], regiao: ["Canoas"], cidades: [{ nome: "Canoas", lat: -29.9, lon: -51.1 }], ignorar: ["Loja Exemplo"], persona: "Consultor local" };
  await salvarListas(b, "vendas", listas);
  assert.deepEqual(await lerListas(b, "vendas"), listas);
  await salvarListas(b, "vendas", { ...listas, persona: null });
  assert.equal((await lerListas(b, "vendas")).persona, null);
  assert.deepEqual(await lerListas(b, "outro"), LISTAS_PADRAO);
});

test("validarListas refuses wrong type and unknown key; completes missing with default", () => {
  assert.deepEqual(validarListas({}), LISTAS_PADRAO);
  assert.throws(() => validarListas({ franquias: "x" }), /franquias/);
  assert.throws(() => validarListas({ ignorar: [1] }), /ignorar/);
  assert.throws(() => validarListas({ cidades: [{ nome: "X", lat: 99, lon: 0 }] }), /cidades/);
  assert.throws(() => validarListas({ outra: [] }), { status: 400 });
});

test("N12: screenshot preview without mold is 400; mold with .. or invalid name refused; default is preview none", () => {
  assert.throws(() => validarNicho({ ...base, previa: "print" }), (e) => e.status === 400 && /Escolha um molde para a prévia\./.test(e.message));
  assert.throws(() => validarNicho({ ...base, previa: "foto" }), (e) => e.status === 400 && /previa/.test(e.message));
  for (const molde of ["../fora", "a/b", "..", "A B", "", "x".repeat(41), 7]) assert.throws(() => validarNicho({ ...base, molde }), (e) => e.status === 400 && /molde/.test(e.message), JSON.stringify(molde));
  const n = validarNicho(base);
  assert.deepEqual([n.molde, n.previa], [null, "nada"]);
  assert.deepEqual([validarNicho({ ...base, molde: "moveis", previa: "print" }).molde, validarNicho({ ...base, molde: "moveis" }).previa], ["moveis", "nada"]);
});
