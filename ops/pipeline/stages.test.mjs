import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { lerEntregas } from "./deliveries.mjs";
import { comSecaoDaSeguranca, lerSegurancaDoReview, ABERTURA_DO_QA, precisa, relatorioDaFala, semRelatorio, cortarTitulo, reservaDoTitulo, semPrefixoDoRepo, tituloDaPr, tituloDoPedido, ETAPAS_NO_AR, EMBUTIDAS, areaDoLote, areaDoTicket, loteAtual, loteDoTicket, mecanicoDoTicket, criteriosDoSpec, desdeDaChecagem, blocoDeMensagens, lerDiscordancias, linhaDoEstado, linhaDosTestes, pedidoDeContinuacao, lerQa, lerReview, reviewLegivel, rodadaAnterior, semDescartados, skillsDaEtapa, ultimoRetorno, voltaDoReview, SKILLS_DA_ETAPA, lerMarcador, lerTickets, pedidoDaEtapa, pronta, seguinte, falasDoDono, pedeDesfazer } from "./stages.mjs";

const todas = { grill: true, produto: true, design: true, dev: true, qa: true, review: true, seguranca: true };
const pasta = () => mkdtempSync(join(tmpdir(), "etapas-"));
const marcador = (o) => `# Decisões\n\n<!-- esteira ${JSON.stringify({ tipo: "feature", tamanho: "medio", tela: true, checagem: "npm test", preparo: "", ...o })} -->\n`;

test("seguinte: pequeno and refactor skip produto and design", () => {
  assert.equal(seguinte({ etapa: "grill", tamanho: "pequeno" }, todas), "aprovacao");
  assert.equal(seguinte({ etapa: "grill", tipo: "refactor" }, todas), "aprovacao");
});
test("seguinte: without screen skips design; after produto comes approval", () => {
  assert.equal(seguinte({ etapa: "grill", tamanho: "medio", tela: false }, todas), "produto");
  assert.equal(seguinte({ etapa: "produto", tamanho: "medio", tela: false }, todas), "aprovacao");
});
test("seguinte: with screen and design on, produto goes to design; off, skips", () => {
  assert.equal(seguinte({ etapa: "produto", tamanho: "medio", tela: true }, todas), "design");
  assert.equal(seguinte({ etapa: "produto", tamanho: "medio", tela: true }, { ...todas, design: false }), "aprovacao");
  assert.equal(seguinte({ etapa: "grill", tamanho: "medio", tela: true }, { ...todas, produto: false }), "design");
});
test("seguinte: produto off skips; dev goes to pr", () => {
  assert.equal(seguinte({ etapa: "grill", tamanho: "medio", tela: false }, { ...todas, produto: false }), "aprovacao");
  assert.equal(seguinte({ etapa: "dev" }, { ...todas, qa: false, review: false, seguranca: false }), "pr");
});

test("seguinte by level: rapid skips produto, design, approval and QA; normal, cuidadosa and level-less card stay equal", () => {
  const caminho = (card, ligadas) => {
    const passos = [];
    for (let etapa = "grill"; etapa !== "pr"; etapa = seguinte({ ...card, etapa }, ligadas)) passos.push(etapa);
    return passos;
  };
  const card = { tipo: "feature", tamanho: "grande", tela: true };
  assert.deepEqual(caminho({ ...card, nivel: "rapida" }, todas), ["grill", "dev", "review"]);
  assert.deepEqual(caminho({ ...card, nivel: "rapida" }, { ...todas, review: false }), ["grill", "dev"]);
  for (const nivel of [undefined, null, "normal", "cuidadosa"]) {
    assert.deepEqual(caminho({ ...card, nivel }, todas), ["grill", "produto", "design", "aprovacao", "dev", "review", "qa"], String(nivel));
    // Off, Security still runs on careful.
    const so = caminho({ ...card, nivel }, { ...todas, qa: false, review: false, seguranca: false });
    assert.deepEqual(so, ["grill", "produto", "design", "aprovacao", "dev", ...(nivel === "cuidadosa" ? ["seguranca"] : [])], String(nivel));
  }
  // Became fast with Product or Design open: the next one is Dev.
  for (const etapa of ["produto", "design", "aprovacao"]) assert.equal(seguinte({ ...card, etapa, nivel: "rapida" }, todas), "dev");
});

test("pedidoDaEtapa grill: command on first line, note with research-skills-matt, request and messages", () => {
  const t = pedidoDaEtapa({ card: { titulo: "Botão", pedido: "faz o botão azul" }, etapa: "grill", pasta: "/p/1", comandos: {}, mensagens: ["e no mobile também"] });
  assert.equal(t.split("\n")[0], "/grilling");
  assert.ok(t.includes("research-skills-matt"));
  assert.ok(t.indexOf("research-skills-matt") < t.indexOf("faz o botão azul"));
  assert.ok(t.indexOf("faz o botão azul") < t.indexOf("e no mobile também"));
  assert.ok(t.includes("AskUserQuestion") && t.includes(join("/p/1", "decisoes.md")));
  assert.ok(!t.includes("Primeiro card deste repo"));
  assert.ok(!t.includes("checagem"), "o grill não propõe nem grava comando");
});
test("pedidoDaEtapa grill: with detected commands, text does not mention check or Settings", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "grill", pasta: "/p", comandos: { checagem: "npm test", preparo: "npm ci" }, mensagens: [] });
  assert.ok(!t.includes("Primeiro card deste repo"));
  assert.ok(!t.includes("checagem"));
  assert.ok(!t.includes("Configurar"));
  assert.ok(t.includes('<!-- esteira {"tipo":"feature|bug|refactor","tamanho":"pequeno|medio|grande","tela":true|false,"nivel":"rapida|normal|cuidadosa","porque":"<motivo do nivel>","titulo":"<nome curto>"} -->'));
});
test("pedidoDaEtapa grill: note starts with level choice, with examples, and spares rapid questions and skills", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "grill", pasta: "/p", mensagens: [] });
  const ordem = ["escolha o nível da tarefa", "Na dúvida entre dois, escolha o do meio", "- rapida: texto, nome, constante, cor", "Mudança só de texto, nome ou constante é sempre rapida", "- normal: tela ou função nova", "- cuidadosa: muda quem pode fazer algo, mexe em login ou segredo, ou muda o que o servidor aceita ou publica sem conferir", "já confere tudo é normal", "antes ele recusava é cuidadosa", "no máximo uma pergunta, e nenhuma se o pedido já é claro", "não abra as skills research-skills-matt nem domain-modeling", "Isso são N cards: A, B e C. Qual primeiro?", "pedido-card-<curto>.md", "AskUserQuestion"].map((x) => t.indexOf(x));
  assert.ok(ordem.every((i) => i > 0), String(ordem));
  assert.deepEqual(ordem, [...ordem].sort((a, b) => a - b));
});
test("pedidoDaEtapa dev rapid: without /implement or skills; smallest change, area tests only and usual rules", () => {
  const dev = (card, extra = {}) => pedidoDaEtapa({ card: { pedido: "troca o texto", nivel: "rapida", ...card }, etapa: "dev", pasta: "/p", mensagens: [], ...extra });
  const t = dev({ tela: false });
  assert.doesNotMatch(t, /\/implement|\btdd\b|ponytail|390px|design\.html/);
  for (const x of ["menor mudança", join("/p", "spec.md"), "escreva um teste", "Não rode a suíte inteira, só os testes da área", "Não faça commit nem push", "npm ci", "Nunca ligue node_modules por atalho", "`Commit: <resumo em inglês do que mudou, no imperativo, até 60 caracteres, sem as palavras Claude, painel ou panel>`", "troca o texto"]) assert.ok(t.includes(x), x);
  const tela = dev({ tela: true });
  for (const x of ["390px", "browser_take_screenshot", join("/p", "prints"), "rapida-<curto>.png", "Se não der, diga em uma frase"]) assert.ok(tela.includes(x), x);
  assert.ok(dev({}, { falha: "boom" }).endsWith("boom"), "a volta da checagem segue no fim");
});
test("pedidoDaEtapa dev normal and cuidadosa: /implement with prohibitions; level-less card equal to normal", () => {
  const dev = (nivel) => pedidoDaEtapa({ card: { pedido: "x", nivel }, etapa: "dev", pasta: "/p", mensagens: [] });
  for (const nivel of ["normal", "cuidadosa"]) {
    assert.equal(dev(nivel).split("\n")[0], "/implement");
    assert.ok(dev(nivel).includes("Não rode a suíte inteira, só os testes da área. Não abra code-review nem faça commit: há etapas só para isso."));
  }
  assert.equal(dev(undefined), dev("normal"));
});
test("rodadaAnterior: last stage close, green commit before and report kept by next start", () => {
  const ev = (tipo, dados = {}) => ({ tipo, dados });
  const primeira = [ev("checagem", { ok: true, cabeca: "aaa" }), ev("etapa", { etapa: "qa", nova: true }), ev("volta", { origem: "qa", itens: [{ numero: 2, passou: false }] })];
  assert.equal(rodadaAnterior([], "qa"), null);
  assert.equal(rodadaAnterior(primeira.slice(0, 2), "qa"), null, "ainda não fechou");
  assert.equal(rodadaAnterior(primeira, "review"), null);
  assert.deepEqual(rodadaAnterior(primeira, "qa"), { commit: "aaa", rodada: 1, criterios: [{ numero: 2, passou: false }], arquivado: undefined });
  const segunda = [...primeira, ev("checagem", { ok: false }), ev("checagem", { ok: true, cabeca: "bbb" })];
  assert.equal(rodadaAnterior(segunda, "qa").commit, "aaa", "a verde de depois do fecho não é a que ele olhou");
  const comecou = [...segunda, ev("etapa", { etapa: "qa", nova: true, arquivado: "qa-volta-1.md" }), ev("etapa", { etapa: "qa", nova: true, arquivado: "qa-volta-1-2.md" })];
  assert.equal(rodadaAnterior(comecou, "qa").arquivado, "qa-volta-1.md", "o do segundo começo é de uma sessão que não fechou");
  assert.equal(rodadaAnterior([...segunda, ev("etapa", { etapa: "qa", nova: true })], "qa").arquivado, null);
  const fechou = [...comecou, ev("qa", { criterios: [{ numero: 1, passou: true }] })];
  assert.deepEqual(rodadaAnterior(fechou, "qa"), { commit: "bbb", rodada: 2, criterios: [{ numero: 1, passou: true }], arquivado: undefined });
  assert.equal(rodadaAnterior([...fechou, ev("nivel", { de: "normal", para: "cuidadosa" })], "qa"), null);
  assert.equal(rodadaAnterior([...fechou, ev("nivel", { de: "cuidadosa", para: "cuidadosa" }), ev("nivel", { de: "rapida", para: "normal" })], "qa").rodada, 2);
  assert.equal(rodadaAnterior([ev("checagem", { ok: true }), ev("qa")], "qa"), null, "checagem de antes de guardar o commit");
});
test("pedidoDoDono does not change with level", () => {
  const p = (nivel) => pedidoDaEtapa({ card: { pedido: "x", tela: true, nivel }, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem: "dono", itens: ["oi"], ids: ["m1"] } });
  for (const nivel of ["rapida", "cuidadosa"]) assert.equal(p(nivel), p(undefined));
});
test("skillsDaEtapa: rapid needs no implement, only cuidadosa needs code-review", () => {
  assert.equal(skillsDaEtapa("dev", { nivel: "rapida" }).abertura, null);
  assert.equal(skillsDaEtapa("dev", {}).abertura, "implement");
  for (const nivel of ["rapida", "normal", null]) assert.deepEqual(skillsDaEtapa("review", { nivel }), { abertura: null, skills: [] });
  assert.deepEqual(skillsDaEtapa("review", { nivel: "cuidadosa" }).skills, SKILLS_DA_ETAPA.review);
  for (const etapa of ["grill", "produto", "design", "qa"]) assert.equal(skillsDaEtapa(etapa, { nivel: "rapida" }).abertura, SKILLS_DA_ETAPA[etapa][0]);
});
test("pedidoDaEtapa: with project instructions, every stage gets line with path; without project, nothing", () => {
  const linha = "Instruções do projeto no brain: /w/Projects/app/INSTRUCOES.md. Leia antes de começar.";
  for (const etapa of ["grill", "produto", "design", "dev", "qa", "review"]) {
    const com = pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p", mensagens: [], instrucoes: "/w/Projects/app/INSTRUCOES.md" });
    assert.ok(com.includes(linha), etapa);
    assert.ok(com.indexOf(linha) < com.indexOf("Pedido do card"), etapa);
    const sem = pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p", mensagens: [], instrucoes: null });
    assert.ok(!sem.includes("Instruções do projeto no brain"), etapa);
  }
});
test("pedidoDaEtapa design opens with /frontend-design and asks design.html in folder, up to 1 MB", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "design", pasta: "/p/2", mensagens: [] });
  assert.equal(t.split("\n")[0], "/frontend-design");
  assert.ok(t.includes(join("/p/2", "design.html")));
  for (const trecho of ["/frontend-design", "design.html", "1 MB", "codebase-design"]) assert.ok(t.includes(trecho), trecho);
  assert.ok(t.includes("Não mexa no repo do card: o design.html fica só na pasta do card."));
  assert.ok(!t.includes("versão anterior"));
  const volta = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "design", pasta: "/p/2", mensagens: [], designAnterior: join("/p/2", "design-volta-0.html") });
  assert.ok(volta.includes(`A versão anterior da tela está em \`${join("/p/2", "design-volta-0.html")}\``));
  for (const trecho of ["copie esse arquivo para design.html e edite a cópia", "mude só o que o dono apontou", "o resto fica igual, byte a byte", "Não gere a página de novo", "confira só as partes que mudaram"]) assert.ok(volta.includes(trecho), trecho);
  assert.ok(!t.includes("byte a byte"), "a primeira rodada segue como era");
});
test("Design: owner message changing what will be done updates only spec.md part it touches; visual only touches screen only", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "design", pasta: "/p/2", mensagens: [] });
  assert.ok(t.includes(`Se o dono pedir algo que muda o que será feito (escopo, comportamento, critério), atualize você mesmo ${join("/p/2", "spec.md")} nesta sessão`), t);
  assert.match(t, /só as seções afetadas, sem reescrever o resto/);
  assert.match(t, /Se o pedido é só visual, mude só a tela\./);
});

test("pedidoDaEtapa dev: screen follows design.html, if present", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p/2", mensagens: [] });
  assert.ok(t.includes(`Se existir \`${join("/p/2", "design.html")}\`, a tela segue ele. Não copie o design.html para o repo; ele é só a referência da tela.`));
});
test("pedidoDaEtapa produto and dev open with right command", () => {
  assert.equal(pedidoDaEtapa({ card: { pedido: "x" }, etapa: "produto", pasta: "/p", mensagens: [] }).split("\n")[0], "/to-spec");
  assert.equal(pedidoDaEtapa({ card: { pedido: "x", subcard: 1 }, etapa: "dev", pasta: "/p", mensagens: [] }).split("\n")[0], "/implement");
});
test("pedidoDaEtapa dev: failure ends text; without failure no section; ticket is subcard + 1", () => {
  const com = pedidoDaEtapa({ card: { pedido: "x", subcard: 1 }, etapa: "dev", pasta: "/p", mensagens: [], falha: "boom" });
  assert.ok(com.endsWith("boom"));
  assert.ok(com.includes("ticket 2"));
  assert.ok(com.includes("Commit: <resumo em inglês"));
  const sem = pedidoDaEtapa({ card: { pedido: "x", subcard: 0 }, etapa: "dev", pasta: "/p", mensagens: [], falha: "" });
  assert.ok(!sem.includes("checagem anterior"));
});

// List comes from gustavo-kit manifest (or GUSTAVO_KIT) and vendor/superpowers; skips if there is no esteira block.
const raiz = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const kit = process.env.GUSTAVO_KIT ? resolve(process.env.GUSTAVO_KIT) : resolve(raiz, "../gustavo-kit");
const manifesto = existsSync(join(kit, "manifest.json")) ? JSON.parse(readFileSync(join(kit, "manifest.json"), "utf8")) : null;
test("every SKILLS_DA_ETAPA name exists in kit or vendor/superpowers", { skip: !manifesto?.esteira && "gustavo-kit sem o bloco esteira (clone atrasado ou ausente)" }, () => {
  const doKit = new Set(manifesto.esteira.map((s) => s.name));
  const vendor = new Set(readdirSync(join(raiz, "vendor/superpowers/skills")));
  const faltam = Object.values(SKILLS_DA_ETAPA).flat().filter((n) => !EMBUTIDAS.includes(n) && !doKit.has(n) && !vendor.has(n));
  assert.deepEqual(faltam, []);
});

test("lerMarcador reads block without check, old one with it, and gives null with broken JSON or invalid field", () => {
  assert.deepEqual(lerMarcador('<!-- esteira {"tipo":"feature","tamanho":"medio","tela":false} -->'), { tipo: "feature", tamanho: "medio", tela: false, nivel: "normal" });
  assert.deepEqual(lerMarcador(marcador({ tela: false, preparo: "npm i" })), { tipo: "feature", tamanho: "medio", tela: false, nivel: "normal" });
  assert.equal(lerMarcador("<!-- esteira {quebrado -->"), null);
  assert.equal(lerMarcador(marcador({ tamanho: "gigante" })), null);
  assert.equal(lerMarcador("sem bloco"), null);
});
test("lerMarcador: level optional and unknown counts as normal", () => {
  for (const nivel of ["rapida", "normal", "cuidadosa"]) assert.equal(lerMarcador(marcador({ nivel })).nivel, nivel);
  for (const nivel of ["urgente", 3, null]) assert.equal(lerMarcador(marcador({ nivel })).nivel, "normal");
});
test("lerMarcador: level reason is one short line, optional, only counts with valid level", () => {
  assert.equal(lerMarcador(marcador({ nivel: "rapida", porque: "Muda só\num texto" })).porque, "Muda só um texto");
  assert.ok(lerMarcador(marcador({ nivel: "normal", porque: "palavra ".repeat(40) })).porque.length <= 120);
  for (const x of [{ nivel: "normal" }, { nivel: "normal", porque: 3 }, { nivel: "normal", porque: " " }, { nivel: "urgente", porque: "x" }]) assert.equal("porque" in lerMarcador(marcador(x)), false);
});
test("pronta grill: rapid requires short spec.md; level owner chose beats marker's", () => {
  const p = pasta();
  writeFileSync(join(p, "decisoes.md"), marcador({ nivel: "rapida" }));
  assert.equal(pronta("grill", p, { ligadas: todas }).ok, false);
  assert.equal(pronta("grill", p, { ligadas: todas, card: { nivel: null } }).ok, false);
  assert.equal(pronta("grill", p, { ligadas: todas, card: { nivel: "normal" } }).ok, true);
  writeFileSync(join(p, "decisoes.md"), marcador({ nivel: "normal" }));
  assert.equal(pronta("grill", p, { ligadas: todas, card: { nivel: "rapida" } }).ok, false);
});
test("lerTickets returns one text per numbered item", () => {
  const spec = "## Critérios de aceite\n1. a. Como verificar: x\n\n## Tickets\n1. Um\n2. Dois\n   continua\n3. Três\n";
  assert.deepEqual(lerTickets(spec), ["Um", "Dois\ncontinua", "Três"]);
  assert.deepEqual(lerTickets("sem seção"), []);
});

test("pronta produto: criterion without Como verificar; complete passes; without file fails", () => {
  const p = pasta();
  assert.equal(pronta("produto", p).ok, false);
  writeFileSync(join(p, "spec.md"), "## Critérios de aceite\n1. Faz A. Como verificar: abrir\n2. Faz B\n");
  assert.deepEqual(pronta("produto", p), { ok: false, motivo: 'critério 2 sem "Como verificar"' });
  writeFileSync(join(p, "spec.md"), "## Critérios de aceite\n1. Faz A\n   Como verificar: abrir\n2. Faz B. Como verificar: rodar\n");
  assert.deepEqual(pronta("produto", p), { ok: true });
});
test("seguinte: dev goes to review (Review and Security), then qa, then pr; skips off", () => {
  const sem = (...e) => ({ ...todas, ...Object.fromEntries(e.map((x) => [x, false])) });
  assert.equal(seguinte({ etapa: "dev" }, todas), "review");
  assert.equal(seguinte({ etapa: "dev" }, sem("review")), "seguranca");
  for (const etapa of ["review", "seguranca"]) assert.equal(seguinte({ etapa }, todas), "qa");
  assert.equal(seguinte({ etapa: "qa" }, todas), "pr");
  assert.equal(seguinte({ etapa: "review" }, sem("qa")), "pr");
  assert.equal(seguinte({ etapa: "dev" }, sem("review", "seguranca")), "qa");
  assert.equal(seguinte({ etapa: "dev" }, sem("review", "seguranca", "qa")), "pr");
});
test("precisa: Security always runs in cuidadosa, in normal if on and never in rapid; agent without stored key has it", () => {
  const seg = (nivel, seguranca) => precisa({ nivel }, "seguranca", seguranca === undefined ? {} : { seguranca });
  for (const ligada of [true, false, undefined]) { assert.equal(seg("cuidadosa", ligada), true); assert.equal(seg("rapida", ligada), false); }
  assert.deepEqual([seg("normal", true), seg("normal", false), seg("normal"), seg(null)], [true, false, true, true]);
  assert.equal(precisa({ nivel: "rapida" }, "qa", todas), false);
  assert.equal(precisa({ nivel: "rapida" }, "review", todas), true);
});
test("ETAPAS_NO_AR has design, qa, review and seguranca", () => {
  for (const e of ["design", "qa", "review", "seguranca"]) assert.ok(ETAPAS_NO_AR.includes(e), e);
});
test("rodadaAnterior: review fails by its event; round of both sides does not count again", () => {
  const ev = (tipo, dados = {}) => ({ tipo, dados });
  const S1 = { id: "S1", bloqueante: true, local: "a.mjs:1", texto: "x" };
  const lidos = [ev("checagem", { ok: true, cabeca: "aaa" }), ev("reprovou", { etapa: "seguranca", achados: [S1], itens: [S1], commit: "bbb" }), ev("review", { achados: [], commit: "bbb" }), ev("volta", { origem: "review", conferentes: ["seguranca"], itens: [S1] })];
  assert.deepEqual(rodadaAnterior(lidos, "seguranca"), { commit: "bbb", rodada: 1, achados: [S1], arquivado: undefined });
  assert.deepEqual(rodadaAnterior(lidos, "review"), { commit: "bbb", rodada: 1, achados: [], arquivado: undefined }, "o Review passou: a volta da Segurança não é dele");
});
test("pronta grill: card without Produto (pequeno, refactor, produto off) requires short spec.md", () => {
  const motivo = "card sem Produto precisa de spec.md curto com critérios de aceite";
  for (const [m, lig] of [[{ tamanho: "pequeno" }, todas], [{ tipo: "refactor" }, todas], [{ tamanho: "medio" }, { ...todas, produto: false }]]) {
    const p = pasta();
    writeFileSync(join(p, "decisoes.md"), marcador(m));
    assert.deepEqual(pronta("grill", p, { ligadas: lig }), { ok: false, motivo });
    writeFileSync(join(p, "spec.md"), "## Critérios de aceite\n1. A. Como verificar: x\n");
    assert.deepEqual(pronta("grill", p, { ligadas: lig }), { ok: true });
  }
  const q = pasta();
  writeFileSync(join(q, "decisoes.md"), marcador({ tamanho: "medio" }));
  assert.deepEqual(pronta("grill", q, { ligadas: todas }), { ok: true });
});
test("pronta grill: needs marker; pequeno requires spec.md; medio no", () => {
  const p = pasta();
  assert.equal(pronta("grill", p).ok, false);
  writeFileSync(join(p, "decisoes.md"), "sem bloco");
  assert.equal(pronta("grill", p).ok, false);
  writeFileSync(join(p, "decisoes.md"), marcador({ tamanho: "pequeno" }));
  assert.deepEqual(pronta("grill", p), { ok: false, motivo: "card sem Produto precisa de spec.md curto com critérios de aceite" });
  writeFileSync(join(p, "spec.md"), "## Critérios de aceite\n1. A. Como verificar: x\n");
  assert.deepEqual(pronta("grill", p), { ok: true });
  const q = pasta();
  writeFileSync(join(q, "decisoes.md"), marcador({ tamanho: "medio" }));
  assert.deepEqual(pronta("grill", q), { ok: true });
});
test("pronta design: exists, up to 1 MB and is HTML document", () => {
  const p = pasta(), arq = join(p, "design.html");
  assert.deepEqual(pronta("design", p), { ok: false, motivo: "design.html não existe" });
  writeFileSync(arq, "<!doctype html>" + "x".repeat(1_048_577 - 15));
  assert.deepEqual(pronta("design", p), { ok: false, motivo: "design.html maior que 1 MB" });
  writeFileSync(arq, "# Tela\n\n<html></html>\n");
  assert.deepEqual(pronta("design", p), { ok: false, motivo: "design.html não é um documento HTML" });
  for (const fora of ["<htmlfoo></htmlfoo>", "<!doctype htmlx><html></html>"]) {
    writeFileSync(arq, fora);
    assert.deepEqual(pronta("design", p), { ok: false, motivo: "design.html não é um documento HTML" }, fora);
  }
  writeFileSync(arq, "<html>\n</html>");
  assert.deepEqual(pronta("design", p), { ok: true });
  writeFileSync(arq, "\uFEFF  <!DOCTYPE html><html></html>");
  assert.deepEqual(pronta("design", p), { ok: true });
  writeFileSync(arq, "\n<HTML lang=\"pt\"></HTML>");
  assert.deepEqual(pronta("design", p), { ok: true });
});
test("pronta dev is always ok", () => assert.deepEqual(pronta("dev", "/nao/existe"), { ok: true }));

const SPEC3 = "## Critérios de aceite\n1. A. Como verificar: x\n2. B. Como verificar: y\n3. C. Como verificar: z\n";
const QA = "## Summary\nAdds a button.\nSecond line.\n## Criteria\n- C1 [pass] List — evidence: saw the list (print: c1-lista.png)\n- C2 [fail] Empty — evidence: crashed\n";

test("criteriosDoSpec returns number and text", () => {
  assert.deepEqual(criteriosDoSpec(SPEC3).map((c) => c.numero), [1, 2, 3]);
  assert.ok(criteriosDoSpec(SPEC3)[1].texto.startsWith("B."));
});
test("lerQa reads summary, result, evidence and screenshots", () => {
  const q = lerQa(QA);
  assert.equal(q.resumo, "Adds a button.\nSecond line.");
  assert.deepEqual(q.criterios[0].prints, ["c1-lista.png"]);
  assert.equal(q.criterios[0].passou, true);
  assert.equal(q.criterios[0].evidencia, "saw the list");
  assert.equal(q.criterios[0].titulo, "List");
  assert.equal(q.criterios[1].passou, false);
  assert.deepEqual(q.criterios[1].prints, []);
  assert.deepEqual(lerQa("(print: a.png, b.png)\n## Criteria\n- C1 [pass] t — evidence: e (print: a.png, b.png)").criterios[0].prints, ["a.png", "b.png"]);
  // Real QA wrote one more sentence after screenshots: they vanished from criterion and PR.
  const { prints, evidencia } = lerQa("## Criteria\n- C3 [pass] t — evidence: the error was empty (print: a.png, b.png). The only console error was the expected 400 (print: c.png).").criterios[0];
  assert.deepEqual([prints, evidencia], [["a.png", "b.png", "c.png"], "the error was empty. The only console error was the expected 400."]);
});
test("lerReview: blocking, non-blocking and None.", () => {
  const r = lerReview("## Findings\n- R1 [blocking] src/a.mjs:12 — quebra\n- R2 [non-blocking] src/b.mjs:40 — gosto\n");
  assert.equal(r.achados.length, 2);
  assert.deepEqual(r.achados.filter((a) => a.bloqueante).map((a) => a.id), ["R1"]);
  assert.equal(r.achados[0].local, "src/a.mjs:12");
  assert.deepEqual(lerReview("## Findings\nNone.\n"), { achados: [], ilegiveis: [] });
  assert.equal(lerReview("sem seção").ilegiveis, null);
});
test("semDescartados matches by location and text, not number", () => {
  const achados = [{ id: "R1", bloqueante: true, local: "a.mjs:3", texto: "Quebra  o X" }, { id: "R2", bloqueante: true, local: "b.mjs:1", texto: "outro" }];
  assert.deepEqual(semDescartados(achados, ["R7 [blocking] a.mjs:3 — quebra o x"]).map((a) => a.id), ["R2"]);
  assert.deepEqual(semDescartados(achados, [{ local: "a.mjs:3", texto: "diferente" }]).length, 2);
});
test("lerDiscordancias", () => {
  assert.deepEqual(lerDiscordancias("...\nDiscordo de R2: o teste já cobre\nCommit: Fix list"), [{ achado: "R2", motivo: "o teste já cobre" }]);
});
test("pronta qa: criterion without result, without evidence, missing screenshot, all right", () => {
  const p = pasta();
  writeFileSync(join(p, "spec.md"), SPEC3);
  assert.deepEqual(pronta("qa", p), { ok: false, motivo: "falta o qa.md" });
  writeFileSync(join(p, "qa.md"), "## Criteria\n- C1 [pass] a — evidence: ok\n- C2 [pass] b — evidence: ok\n");
  assert.deepEqual(pronta("qa", p), { ok: false, motivo: "critério 3 sem resultado no qa.md" });
  writeFileSync(join(p, "qa.md"), "## Criteria\n- C1 [pass] a — evidence: ok\n- C2 [pass] b\n- C3 [fail] c — evidence: x\n");
  assert.deepEqual(pronta("qa", p), { ok: false, motivo: "critério 2 sem evidência" });
  writeFileSync(join(p, "qa.md"), "## Criteria\n- C1 [pass] a — evidence: ok\n- C2 [pass] b — evidence: ok\n- C3 [fail] c — evidence: x\n");
  assert.deepEqual(pronta("qa", p), { ok: true });
  assert.deepEqual(pronta("qa", p, { card: { tela: true } }), { ok: false, motivo: "card com tela e nenhum print" });
  writeFileSync(join(p, "qa.md"), "## Criteria\n- C1 [pass] a — evidence: ok\n- C2 [pass] b — evidence: ok (print: c2-x.png)\n- C3 [pass] c — evidence: x\n");
  assert.deepEqual(pronta("qa", p, { card: { tela: true } }), { ok: false, motivo: "card com tela e nenhum print" });
  mkdirSync(join(p, "prints"));
  writeFileSync(join(p, "prints", "c2-x.png"), "x");
  assert.deepEqual(pronta("qa", p, { card: { tela: true } }), { ok: true });
});
test("pronta qa requires at least one criterion in spec", () => {
  const p = pasta();
  writeFileSync(join(p, "spec.md"), "# sem critérios\n");
  writeFileSync(join(p, "qa.md"), "## Criteria\n");
  assert.equal(pronta("qa", p).ok, false);
});
test("pronta review: needs readable Findings section", () => {
  const p = pasta();
  assert.deepEqual(pronta("review", p), { ok: false, motivo: "review.md sem a seção Findings" });
  writeFileSync(join(p, "review.md"), "sem seção");
  assert.equal(pronta("review", p).ok, false);
  writeFileSync(join(p, "review.md"), "## Findings\nNone.\n");
  assert.deepEqual(pronta("review", p), { ok: true });
  writeFileSync(join(p, "review.md"), "## Findings\n- R1 [blocking] a.mjs:1 — x\n");
  assert.deepEqual(pronta("review", p), { ok: true });
  writeFileSync(join(p, "review.md"), "## Findings\nlixo\n");
  assert.deepEqual(pronta("review", p), { ok: true });
});
test("pronta review: bad-format line does not reopen; only reopens without Findings section or empty one", () => {
  const p = pasta();
  writeFileSync(join(p, "review.md"), "## Findings\n- R1 [blocking] src/a.mjs:12: texto\n- R2 sem local\n");
  assert.deepEqual(pronta("review", p), { ok: true });
  writeFileSync(join(p, "review.md"), `## Findings\n- R1 [blocking] ${"x".repeat(100)}\n`);
  assert.deepEqual(pronta("review", p), { ok: true });
  writeFileSync(join(p, "review.md"), "# Review\n- R1 [blocking] a.mjs:1 — x\n");
  assert.deepEqual(pronta("review", p), { ok: false, motivo: "review.md sem a seção Findings" });
  writeFileSync(join(p, "review.md"), "## Findings\n\n## Outra\n");
  assert.deepEqual(pronta("review", p), { ok: false, motivo: "a seção Findings do review.md está vazia; sem achado, escreva None." });
});
test("ultimoRetorno: round counts until green check", () => {
  const volta = { tipo: "volta", dados: { origem: "qa", itens: [{ numero: 2 }], contarProgresso: false } };
  assert.deepEqual(ultimoRetorno([volta, { tipo: "checagem", dados: { ok: false } }]), volta.dados);
  assert.equal(ultimoRetorno([volta, { tipo: "checagem", dados: { ok: true } }]), null);
  assert.equal(ultimoRetorno([]), null);
});
test("ultimoRetorno: red check during QA and Review phase carries their unclosed round as pending", () => {
  const qa = { tipo: "volta", dados: { origem: "qa", itens: [{ numero: 2 }] } };
  const vermelha = { tipo: "volta", dados: { origem: "checagem", itens: ["FAIL x"] } };
  const naoPassou = { tipo: "checagem", dados: { ok: false } };
  assert.deepEqual(ultimoRetorno([qa, naoPassou, vermelha]), { origem: "checagem", itens: ["FAIL x"], pendente: qa.dados });
  assert.deepEqual(ultimoRetorno([qa, naoPassou, vermelha, naoPassou, vermelha]).pendente, qa.dados, "segue aberta depois de duas vermelhas");
  // A green check closed the QA round: the next red one goes alone.
  assert.deepEqual(ultimoRetorno([qa, { tipo: "checagem", dados: { ok: true } }, vermelha]), vermelha.dados);
  assert.deepEqual(ultimoRetorno([vermelha]), vermelha.dados);
  const review = { tipo: "volta", dados: { origem: "review", itens: [{ id: "R1" }] } };
  assert.equal(voltaDoReview(ultimoRetorno([review, naoPassou, vermelha])), review.dados);
  assert.equal(voltaDoReview(ultimoRetorno([qa, naoPassou, vermelha])), null);
});
test("pedidoDaEtapa dev: check round with QA pending carries both, criterion before output, and looks at whole card", () => {
  const retorno = { origem: "checagem", itens: ["FAIL x.test"], pendente: { origem: "qa", itens: [{ numero: 2, titulo: "Empty", evidencia: "crashed" }] } };
  const p = pedidoDaEtapa({ card: { pedido: "x", subcard: 1 }, etapa: "dev", pasta: "/p", mensagens: [], retorno });
  assert.match(p, /O QA reprovou estes critérios[^\n]*:\n- C2 \[fail\] Empty — evidence: crashed\n\nA checagem anterior falhou\. Saída:\nFAIL x\.test$/);
  assert.ok(p.includes("corrija o que voltou, em qualquer ticket do spec"));
});
test("pedidoDaEtapa qa opens with ABERTURA_DO_QA and note cites run and format", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x", tela: true }, etapa: "qa", pasta: "/p", comandos: { preparo: "npm ci" }, mensagens: [] });
  assert.equal(t.split("\n")[0], ABERTURA_DO_QA);
  assert.ok(t.includes("skill run") && t.includes("browser_take_screenshot") && t.includes("npm ci") && t.includes("8787"));
  assert.ok(!pedidoDaEtapa({ card: { pedido: "x" }, etapa: "qa", pasta: "/p", mensagens: [] }).includes("browser_take_screenshot"));
});
test("Abrir o app recipe asked to QA of card with screen, and of screenless only when owner asked", () => {
  const qa = (card, mais) => pedidoDaEtapa({ card: { pedido: "x", ...card }, etapa: "qa", pasta: "/p", mensagens: [], ...mais });
  assert.match(qa({ tela: true }), /app\.json[\s\S]*Antes de terminar, pare o que você subiu/); assert.doesNotMatch(qa({}), /app\.json/); assert.match(qa({}, { abrirApp: true }), /app\.json/);
  assert.doesNotMatch(pedidoDaEtapa({ card: { pedido: "x", tela: true }, etapa: "dev", pasta: "/p", mensagens: [], abrirApp: true }), /app\.json/);
});
test("pedidoDaEtapa review cuidadosa: /code-review, fixed point, without security which is other stage, and discarded", () => {
  const card = { pedido: "x", nivel: "cuidadosa" };
  const t = pedidoDaEtapa({ card, etapa: "review", pasta: "/p", mensagens: [], padrao: "main", descartados: ["R2: a.mjs:1 — x"] });
  assert.ok(t.startsWith("/code-review") && t.split("\n")[0].includes("origin/main"));
  assert.match(t, /Use também a skill ponytail-review/);
  assert.doesNotMatch(t, /security-review/);
  assert.ok(t.includes("não repita"));
  const aParte = pedidoDaEtapa({ card, etapa: "review", pasta: "/p", mensagens: [], segurancaAParte: true });
  assert.match(aParte, /A segurança é conferida à parte, por outro agente, neste mesmo código: não a analise aqui\./);
  assert.match(aParte, /quebra um critério de aceite, os testes ou dado\./);
  assert.match(t, /quebra um critério de aceite, os testes, segurança ou dado\./, "sem a etapa Segurança, o Review segue de olho");
  for (const x of [t, aParte]) for (const y of ["atrapalha no uso (erro, resultado errado, dado perdido ou exposto, algo pedido que faltou), mesmo que nenhum critério de aceite fale disso", "o botão não faz nada", "nome de variável", "risco só teórico", "caso concreto"]) assert.ok(x.includes(y), y);
  assert.ok(!pedidoDaEtapa({ card, etapa: "review", pasta: "/p", mensagens: [] }).includes("não repita"));
});
test("pedidoDaEtapa review rapid, normal and level-less: one diff read, no skill or subagent", () => {
  for (const nivel of ["rapida", "normal", undefined]) {
    const t = pedidoDaEtapa({ card: { pedido: "x", nivel }, etapa: "review", pasta: "/p", mensagens: [], padrao: "develop", diff: { completo: "/p/diff-completo.patch" }, descartados: ["R2: a.mjs:1 — x"] });
    assert.doesNotMatch(t, /^\/|ponytail|Use também/m, String(nivel));
    for (const x of ["contra origin/develop", "/p/diff-completo.patch", "uma vez", "sem subagentes", "sem abrir code-review", "## Findings", "não repita"]) assert.ok(t.includes(x), x);
  }
});
test("pedidoDaEtapa security: read only, what it looks for, format with S<n>, and rest with Review", () => {
  const p = (o = {}) => pedidoDaEtapa({ card: { pedido: "x", nivel: "cuidadosa" }, etapa: "seguranca", pasta: "/p", mensagens: [], diff: { completo: "/p/diff-completo.patch", novo: "/p/diff-novo.patch" }, ...o });
  const t = p({ descartados: ["S2: a.mjs:1 — x"], codigoAParte: true });
  for (const x of ["etapa Segurança", "não tem terminal", "/p/diff-completo.patch", "SQL", "segredo", "- S1 [blocking]", "caminho concreto", "não repita: S2: a.mjs:1 — x", "Qualidade do código e critérios de aceite são conferidos à parte"]) assert.ok(t.includes(x), x);
  assert.doesNotMatch(t, /^\//, "sem skill de abertura");
  assert.doesNotMatch(p(), /conferidos à parte|diff-novo/);
  assert.match(t, /Bloqueante é a falha com caminho concreto/);
  assert.doesNotMatch(t, /atrapalha no uso/);
  const volta = p({ anterior: { arquivo: "/p/seguranca-volta-0.md", commit: "abc", achados: [], rodada: 1 } });
  for (const x of ["/p/seguranca-volta-0.md", "/p/diff-novo.patch", "Confira se cada achado aberto do relatório anterior foi resolvido", "com o mesmo número"]) assert.ok(volta.includes(x), x);
});
test("Review and Security only read: request says send report in last message and does not mention writing file", () => {
  for (const etapa of ["review", "seguranca"]) for (const nivel of ["rapida", "normal", "cuidadosa"]) {
    const t = pedidoDaEtapa({ card: { pedido: "x", nivel }, etapa, pasta: "/p", mensagens: [] });
    assert.match(t, /Você só lê: não tem terminal/, `${etapa} ${nivel}`);
    assert.match(t, /Sua última mensagem é o relatório inteiro/);
    assert.doesNotMatch(t, new RegExp(`Grave|${etapa}\\.md`), `${etapa} ${nivel}`);
  }
});
test("lerReview: the line for the owner is a field apart, never part of the finding; wrong or missing, the finding stays whole", () => {
  const ler = (linha) => lerReview(`## Findings\n- R1 [non-blocking] a.mjs:1 — nome confuso\n${linha}- R2 [blocking] b.mjs:2 — quebra\n`).achados;
  const puro = { id: "R1", bloqueante: false, local: "a.mjs:1", texto: "nome confuso" };
  assert.deepEqual(ler("  For the owner [skip]: O nome não ajuda. | Só quem\n  programa vê.\n")[0], { ...puro, dono: { texto: "O nome não ajuda.", vale: false, motivo: "Só quem programa vê." } });
  assert.deepEqual(ler("- For the owner [fix]: The total is off by a cent. | It takes one line.\n")[0].dono, { texto: "The total is off by a cent.", vale: true, motivo: "It takes one line." });
  assert.deepEqual(ler("Para o dono [fix]: O total erra. | É rápido.\n")[0].dono, { texto: "O total erra.", vale: true, motivo: "É rápido." });
  for (const ruim of ["", "For the owner: sem marca\n", "For the owner [maybe]: x | y\n", "For the owner [fix]: sem motivo\n"]) {
    const r = ler(ruim);
    assert.deepEqual([r.length, r[0]], [2, puro], ruim);
  }
  const descartado = [{ local: "a.mjs:1", texto: "nome confuso" }];
  assert.deepEqual(semDescartados(ler("For the owner [fix]: x. | y.\n"), descartado).map((a) => a.id), ["R2"], "descarte de antes da linha");
  assert.equal(lerReview("## Findings\nFor the owner [fix]: x | y\n").achados.length, 1, "linha solta não vira relatório limpo");
});
test("lerReview: bold owner line is read; any other 'For the owner' line is dropped, never part of a finding", () => {
  const ler = (linha) => lerReview(`## Findings\n- R1 [non-blocking] a.mjs:1 — nome confuso\n${linha}\n`).achados;
  const puro = { id: "R1", bloqueante: false, local: "a.mjs:1", texto: "nome confuso" };
  assert.deepEqual(ler("**For the owner [fix]:** O nome erra. | É rápido."), [{ ...puro, dono: { texto: "O nome erra.", vale: true, motivo: "É rápido." } }]);
  for (const ruim of ["For the owner (fix): x | y", "**Para o dono** (skip): x | y", "- For the owner - fix: x | y"]) assert.deepEqual(ler(ruim), [puro], ruim);
});
test("comSecaoDaSeguranca: any Security heading becomes the Security section, out of the Findings", () => {
  for (const titulo of ["### Security findings", "## Security", "**Security findings:**", "### Segurança"]) {
    const txt = comSecaoDaSeguranca(`## Findings\nNone.\n\n${titulo}\n- S1 [non-blocking] a.mjs:1 — fraco\n`);
    assert.deepEqual(lerReview(txt).achados, [], titulo);
    assert.deepEqual(lerSegurancaDoReview(txt).map((a) => a.id), ["S1"], titulo);
  }
  const comum = "## Findings\n- R1 [blocking] security.mjs:1 — security headers are missing\n";
  assert.equal(comSecaoDaSeguranca(comum), comum);
});

test("review and Security ask for the line for the owner in their language", () => {
  for (const etapa of ["review", "seguranca"]) {
    const p = (idioma) => pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p", mensagens: [], idioma });
    assert.match(p("pt"), /For the owner \[skip\]: [^\n]* \| [\s\S]*em português simples/);
    assert.match(p("en"), /For the owner \[skip\]: [^\n]* \| [\s\S]*na língua em que o dono escreveu/);
  }
});
test("relatorioDaFala: takes report from last talk having it, without fence or prior chat; semRelatorio is rest", () => {
  const r = "## Findings\n- S1 [blocking] a.mjs:1 — x\n";
  assert.equal(relatorioDaFala(["Vou olhar.", `Pronto.\n\n${r}`]), r);
  assert.equal(relatorioDaFala(["Pronto.\r\n```markdown\r\n## Findings\r\n- S1 [blocking] a.mjs:1 — x\r\n```\r\n"]), r);
  assert.equal(relatorioDaFala(["## Findings\nNone.", "Acabei."]), "## Findings\nNone.\n", "uma frase depois não esconde o relatório");
  for (const sem of [[], [null], ["achei a seção ## Findings no texto"], undefined]) assert.equal(relatorioDaFala(sem), null);
  assert.equal(semRelatorio(`Pronto.\n\n${r}`), "Pronto.");
  assert.equal(semRelatorio(r), "");
  assert.equal(semRelatorio("só uma fala"), "só uma fala");
});
test("Security lerReview: numbers come with S, unique, whatever letter written", () => {
  const txt = "## Findings\n- S1 [blocking] a.mjs:1 — x\n- R1 [blocking] b.mjs:2 — y\n- [non-blocking] c.mjs:3 — z\n";
  const ids = lerReview(txt, "seguranca").achados.map((a) => a.id);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every((id) => /^S\d+$/.test(id)), ids.join());
  assert.deepEqual(lerReview("## Findings\n- S4 [blocking] a.mjs:1 — x\n").achados.map((a) => a.id), ["R4"]);
  assert.deepEqual(lerDiscordancias("Discordo de S4: já é validado antes"), [{ achado: "S4", motivo: "já é validado antes" }]);
});
test("pedidoDaEtapa dev: review round says who found", () => {
  const p = (conferentes) => pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem: "review", conferentes, itens: ["S1 [blocking] a.mjs:3 — x"] } });
  assert.match(p(["review", "seguranca"]), /O Review e a Segurança acharam estes bloqueantes/);
  assert.match(p(["seguranca"]), /A Segurança achou estes bloqueantes/);
  assert.match(p(undefined), /O Review achou estes bloqueantes/);
});
test("pedidoDaEtapa dev with review, qa and decision return", () => {
  const r = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem: "review", itens: ["R1 [blocking] a.mjs:3 — x"] } });
  assert.ok(r.includes("receiving-code-review") && r.includes("Discordo de <número do achado, como R1 ou S1>") && r.includes("R1 [blocking] a.mjs:3 — x"));
  const q = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem: "qa", itens: [{ numero: 2, titulo: "Empty", evidencia: "crashed" }] } });
  assert.ok(q.includes("C2 [fail] Empty") && q.endsWith("crashed"));
  const d = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem: "decisao", itens: ["R1: corrigir"] } });
  assert.ok(d.includes("o dono decidiu") || d.includes("O dono decidiu"));
});
test("pedidoDaEtapa dev: QA, Review or owner round looks at whole card; check one and first stay on ticket", () => {
  const card = { pedido: "x", subcard: 1 };
  for (const origem of ["qa", "review", "decisao"]) {
    const p = pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem, itens: ["item"] } });
    assert.ok(p.includes("corrija o que voltou, em qualquer ticket do spec") && !p.includes("trabalhe só no ticket"), origem);
  }
  for (const retorno of [null, { origem: "checagem", itens: ["FAIL"] }]) {
    assert.ok(pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", mensagens: [], retorno }).includes("trabalhe só no ticket 2"));
  }
});
test("lerReview fails closed: bad-format blocking line becomes blocking finding, never vanishes", () => {
  const txt = "## Findings\n- R1 [non-blocking] a.mjs:1 — gosto\n- R2 [blocking] quebrou tudo sem local\n";
  const r = lerReview(txt);
  assert.deepEqual(r.achados.map((a) => [a.id, a.bloqueante, a.local]), [["R1", false, "a.mjs:1"], ["R2", true, ""]]);
  assert.equal(r.achados[1].texto, "quebrou tudo sem local");
  assert.equal(reviewLegivel(txt), true);
  assert.equal(reviewLegivel("## Findings\nNone.\n"), true);
  assert.equal(reviewLegivel("## Findings\n"), false);
  assert.equal(reviewLegivel("sem seção"), false);
});
test("lerReview: location without letter, number, slash or dot stays empty; finding stays", () => {
  assert.deepEqual(lerReview("## Findings\n- R1 [blocking] — — x\n").achados.map((a) => [a.id, a.bloqueante, a.local]), [["R1", true, ""]]);
  assert.deepEqual(lerReview("## Findings\n- R1 [blocking] - — x\n").achados.map((a) => [a.id, a.bloqueante, a.local]), [["R1", true, ""]]);
});
// The three lines that reopened card 3 (rebuilt by the format described in its analysis) and Review Focus item 5.
test("pronta qa: screenshot with * matches prints/ files; cited missing ignored", () => {
  const p = pasta();
  writeFileSync(join(p, "spec.md"), "## Critérios de aceite\n9. Cabe em 390px. Como verificar: abrir no celular\n");
  writeFileSync(join(p, "qa.md"), "## Criteria\n- C9 [pass] Fits at 390px — evidence: no horizontal scroll on the list or the detail (prints: c9-*-390.png, c9-sumiu.png)\n");
  assert.deepEqual(pronta("qa", p, { card: { tela: true } }), { ok: false, motivo: "card com tela e nenhum print" });
  mkdirSync(join(p, "prints"));
  for (const n of ["c9-lista-390.png", "c9-detalhe-390.png", "c9-lista-1280.png", "c1-lista-390.png"]) writeFileSync(join(p, "prints", n), "x");
  assert.deepEqual(pronta("qa", p, { card: { tela: true } }), { ok: true });
  const existentes = readdirSync(join(p, "prints"));
  assert.deepEqual(lerQa(readFileSync(join(p, "qa.md"), "utf8"), { prints: existentes }).criterios[0].prints.sort(), ["c9-detalhe-390.png", "c9-lista-390.png"]);
  // Without the list, reader returns what is written.
  assert.deepEqual(lerQa(readFileSync(join(p, "qa.md"), "utf8")).criterios[0].prints, ["c9-*-390.png", "c9-sumiu.png"]);
  // A path instead of a name never matches a file in prints/.
  assert.deepEqual(lerQa("## Criteria\n- C1 [pass] a — evidence: e (print: ../c9-lista-390.png, */c9-lista-390.png)", { prints: existentes }).criterios[0].prints, []);
});
test("lerReview: finding without dash and continuation line", () => {
  const txt = [
    "## Findings",
    "- R1 [non-blocking] site/public/carregamentos.js:88 the empty state still says \"No loads\" in English",
    "  Suggest \"Nenhum carregamento ainda\", as the spec asks.",
    "- R2 [non-blocking] site/public/carregamentos.css:40 — the row gap is 6px; DESIGN.md asks for 8px",
    "",
  ].join("\n");
  const r = lerReview(txt);
  assert.deepEqual(r.achados.map((a) => [a.id, a.bloqueante, a.local]), [["R1", false, "site/public/carregamentos.js:88"], ["R2", false, "site/public/carregamentos.css:40"]]);
  assert.equal(r.achados[0].texto, 'the empty state still says "No loads" in English Suggest "Nenhum carregamento ainda", as the spec asks.');
  assert.equal(reviewLegivel(txt), true);
  const p = pasta();
  writeFileSync(join(p, "review.md"), txt);
  assert.deepEqual(pronta("review", p), { ok: true });
});
test("lerReview: bad-format line (with -, * or number) saying blocking counts as blocking; non-blocking no", () => {
  const r = lerReview([
    "## Findings",
    "- R1 blocking: the new route skips the owner check",
    "* [blocking] ops/approval/approval.mjs anyone can approve",
    "- R3 non-blocking — naming",
    "- R4 (Non-Blocking) a.mjs:3 — naming",
    "- this one is blocking the merge",
    "7. R7 [blocking] b.mjs:1 numbered instead of a dash",
  ].join("\n"));
  assert.deepEqual(r.achados.map((a) => [a.id, a.bloqueante, a.local]), [
    ["R1", true, ""], ["R8", true, "ops/approval/approval.mjs"], ["R3", false, ""], ["R4", false, "a.mjs:3"], ["R9", true, ""], ["R7", true, "b.mjs:1"],
  ]);
  assert.equal(r.achados[0].texto, "the new route skips the owner check");
  assert.equal(r.achados[1].texto, "anyone can approve");
});
test("criteriosDoSpec ignores numbered steps inside criterion", () => {
  const spec = "## Critérios de aceite\n1. A. Como verificar:\n   1. abrir\n   2. clicar\n2. B. Como verificar: y\n   5. nada\n";
  assert.deepEqual(criteriosDoSpec(spec).map((c) => c.numero), [1, 2]);
  assert.ok(criteriosDoSpec(spec)[0].texto.includes("2. clicar"));
});
test("criteriosDoSpec: first criterion more indented than others does not swallow following; QA with C1 only does not pass", () => {
  const spec = "## Critérios de aceite\n  1. A. Como verificar: x\n2. B. Como verificar: y\n3. C. Como verificar: z\n";
  assert.deepEqual(criteriosDoSpec(spec).map((c) => c.numero), [1, 2, 3]);
  assert.equal(criteriosDoSpec(spec)[0].texto, "A. Como verificar: x");
  const p = pasta();
  writeFileSync(join(p, "spec.md"), spec);
  writeFileSync(join(p, "qa.md"), "## Criteria\n- C1 [pass] a — evidence: ok\n");
  assert.deepEqual(pronta("qa", p), { ok: false, motivo: "critério 2 sem resultado no qa.md" });
});
test("criterion with repeated number (1. 1. 1.): spec does not count; produto refuses, short grill refuses and QA blocks", () => {
  const spec = "## Critérios de aceite\n1. A. Como verificar: x\n1. B. Como verificar: y\n1. C. Como verificar: z\n";
  assert.deepEqual(criteriosDoSpec(spec).map((c) => c.numero), [1, 1, 1]);
  const p = pasta();
  writeFileSync(join(p, "spec.md"), spec);
  assert.deepEqual(pronta("produto", p), { ok: false, motivo: "critério 1 repetido no spec.md; numere os critérios em sequência (1, 2, 3)" });
  writeFileSync(join(p, "decisoes.md"), marcador({ tamanho: "pequeno" }));
  assert.equal(pronta("grill", p).ok, false);
  writeFileSync(join(p, "qa.md"), "## Criteria\n- C1 [pass] a — evidence: ok\n");
  assert.deepEqual(pronta("qa", p), { ok: false, travar: true, motivo: "critério 1 repetido no spec.md; numere os critérios em sequência (1, 2, 3) e clique em Retomar" });
});
test("pedidoDaEtapa dev: CI round carries log end; comments one carries items; both look at whole card", () => {
  const card = { pedido: "x", subcard: 1 };
  const ci = pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem: "ci", itens: ["log do run 1\nexit 1", "log do run 2"] } });
  assert.ok(ci.endsWith("O CI da PR quebrou de novo depois de uma nova tentativa. Fim do log dos jobs que falharam:\nlog do run 1\nexit 1\n\nlog do run 2"), ci);
  assert.ok(ci.includes("corrija o que voltou, em qualquer ticket do spec"));
  const c = pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", mensagens: [], retorno: { origem: "comentario", itens: ["a.mjs:3 troque o nome (https://x/1)"] } });
  assert.ok(c.endsWith("Comentários na PR para atender:\n- a.mjs:3 troque o nome (https://x/1)"), c);
  assert.ok(c.includes("corrija o que voltou, em qualquer ticket do spec"));
});
test("ultimoRetorno: red check after CI or comments round carries it as pending", () => {
  const vermelha = { tipo: "volta", dados: { origem: "checagem", itens: ["FAIL x"] } };
  const naoPassou = { tipo: "checagem", dados: { ok: false } };
  for (const origem of ["ci", "comentario"]) {
    const v = { tipo: "volta", dados: { origem, itens: ["item"] } };
    assert.deepEqual(ultimoRetorno([v, naoPassou, vermelha]).pendente, v.dados, origem);
  }
});

test("every stage but Grill asks to tell what it does in plain Portuguese; in Dev, Commit: line stays last in note", () => {
  for (const etapa of ["produto", "design", "dev", "qa", "review"]) {
    assert.match(pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p", mensagens: [] }), /fale com o dono em português simples[^\n]*uma frase ao começar/, etapa);
  }
  assert.doesNotMatch(pedidoDaEtapa({ card: { pedido: "x" }, etapa: "grill", pasta: "/p", mensagens: [] }), /uma frase ao começar/);
  const dev = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", mensagens: [] });
  assert.match(dev, /A última linha da sua resposta é `Commit: [^\n]*\n\nPedido do card/);
});

const DONO = { origem: "dono", itens: ["já está no ar?"], ids: ["m1"] };
test("short request: Dev opened by owner message carries no programming script, and carries where it is and what to do if changing", () => {
  const t = pedidoDaEtapa({ card: { titulo: "Botão", pedido: "x" }, etapa: "dev", pasta: "/p/3", mensagens: ["e no celular?"], retorno: DONO, situacao: "Situação agora: PR aberta.", instrucoes: "/w/INSTRUCOES.md", anexos: ["/p/3/anexos/a.png"] });
  assert.doesNotMatch(t, /\/implement|tdd|Leia|ponytail/);
  for (const x of ["Situação agora: PR aberta.", join("/p/3", "spec.md"), join("/p/3", "decisoes.md"), "/w/INSTRUCOES.md", "- /p/3/anexos/a.png", "- já está no ar?\n- e no celular?", "Comece respondendo a ele", "Não faça commit nem push", "npm ci", "só os testes da área", "`Commit: "]) assert.ok(t.includes(x), x);
});
test("short request: with conflict, or red check after it, full request goes", () => {
  for (const extra of [{ retorno: DONO, conflitos: ["a.css"] }, { retorno: { origem: "checagem", itens: ["FAIL"], pendente: DONO } }]) {
    assert.equal(pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", mensagens: [], ...extra }).split("\n")[0], "/implement");
  }
});
test("situation enters every stage request", () => {
  for (const etapa of ["grill", "produto", "design", "dev", "qa", "review"]) assert.ok(pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p", mensagens: [], situacao: "Situação agora: x." }).includes("Situação agora: x."), etapa);
});
test("short request: answered round with new message: only new one asks answer", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", mensagens: ["e no celular?"], retorno: { ...DONO, respondida: true } });
  assert.match(t, /- já está no ar\?\n\nVocê já respondeu a ele/);
  assert.match(t, /Mensagens do dono:\n- e no celular\?\n\nComece respondendo a ele/);
});

test("pedidoDaEtapa qa: without screen says not to open browser; with screen no", () => {
  const qa = (tela) => pedidoDaEtapa({ card: { pedido: "x", tela, nivel: "normal" }, etapa: "qa", pasta: "/p", mensagens: [] });
  for (const tela of [false, undefined]) assert.ok(qa(tela).includes('Este card não tem tela: não abra o navegador e não tire prints. Execute os "Como verificar" do spec e registre a saída.'));
  assert.ok(!qa(true).includes("não abra o navegador"));
});
test("pedidoDaEtapa review: does not say to look at commit messages", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x", nivel: "normal" }, etapa: "review", pasta: "/p", mensagens: [] });
  assert.ok(!/mensagem de commit/i.test(t));
});
test("tituloDaPr: first line of spec Summary, cut at 72 at last word; without Summary, request", () => {
  assert.equal(tituloDaPr("# Spec\n\n## Summary\n\nRename the Flash model to 1214.\nMais texto", "pedido"), "Rename the Flash model to 1214.");
  const longa = "Rename the Flash model so that every place that mentions the old name uses the new one";
  const t = tituloDaPr(`## Summary\n\n${longa}\n`, "p");
  assert.ok(t.length <= 72 && t.endsWith("…") && longa.startsWith(t.slice(0, -1)) && longa[t.length - 1] === " ", t);
  assert.equal(tituloDaPr("## Criteria\n- C1", "Troca o texto\noutra linha"), "Troca o texto");
  assert.ok(tituloDaPr("", longa).length <= 72);
});
test("card title: without repo prefix, cut at whole word with ellipsis", () => {
  const pedido = "No repo gustavocardoso/revy-teste-cards: adicione um arquivo de configuração do bot com as chaves e um exemplo de uso";
  const t = tituloDoPedido(pedido, "gustavocardoso/revy-teste-cards");
  assert.ok(t.startsWith("Adicione um arquivo de configuração"), t);
  assert.ok(t.length <= 70 && t.endsWith("…") && !/\s…$/.test(t), t);
  assert.ok(pedido.includes(t.slice(1, -1)), "corta numa palavra inteira");
  assert.equal(tituloDoPedido("No revy-teste-cards: troque o texto", "gustavocardoso/revy-teste-cards"), "Troque o texto");
  assert.equal(tituloDoPedido("No repo acme/app:\ncrie a tela X\nmais", null), "Crie a tela X");
  // "No geral:" is not a repo; without "repo" and slash, only the card repo name comes out.
  assert.equal(tituloDoPedido("No geral: troque o texto", "acme/app"), "No geral: troque o texto");
  assert.equal(tituloDoPedido("Troque o texto do botão"), "Troque o texto do botão");
  assert.equal(semPrefixoDoRepo("No repo acme/app, troque", "acme/app"), "Troque");
  assert.equal(cortarTitulo("palavra ".repeat(20), 30).length <= 30, true);
  assert.equal(cortarTitulo("curto", 30), "curto");
  assert.equal(cortarTitulo("Adicione o arquivo de exemplo e um texto de uso", 30), "Adicione o arquivo de exemplo…");
});
test("PR title: without Summary uses name Grill gave; without it, request without repo prefix", () => {
  const pedido = "No repo gustavocardoso/revy-teste-cards: adicione um arquivo de configuração do bot com as chaves e um exemplo de uso";
  const card = { pedido, repo: "gustavocardoso/revy-teste-cards", titulo: tituloDoPedido(pedido, "gustavocardoso/revy-teste-cards") };
  const semGrill = tituloDaPr("", reservaDoTitulo(card), card.repo);
  assert.ok(semGrill.startsWith("Adicione um arquivo de configuração do bot") && semGrill.length <= 72 && semGrill.endsWith("…"), semGrill);
  assert.equal(tituloDaPr("", reservaDoTitulo({ ...card, titulo: "Arquivo de configuração do bot" }), card.repo), "Arquivo de configuração do bot");
  assert.equal(tituloDaPr("## Summary\n\nAdd the bot config file.\n", reservaDoTitulo({ ...card, titulo: "Arquivo de configuração do bot" }), card.repo), "Add the bot config file.");
  // Old card: title is request cut at 70; PR uses the request.
  assert.ok(tituloDaPr("", reservaDoTitulo({ ...card, titulo: pedido.slice(0, 70) }), card.repo).startsWith("Adicione"));
});
test("lerMarcador: card short name comes in titulo, without prefix and up to 60 characters", () => {
  const com = (titulo) => lerMarcador(`<!-- esteira {"tipo":"feature","tamanho":"pequeno","tela":false,"nivel":"rapida","titulo":${JSON.stringify(titulo)}} -->`);
  assert.equal(com("Arquivo de configuração do bot").titulo, "Arquivo de configuração do bot");
  assert.equal(com("No repo acme/app: tela nova").titulo, "Tela nova");
  assert.ok(com("x ".repeat(50)).titulo.length <= 60);
  assert.equal(com("").titulo, undefined);
  assert.equal(com("linha\nquebrada").titulo, undefined);
  assert.equal(lerMarcador('<!-- esteira {"tipo":"feature","tamanho":"medio","tela":false} -->').titulo, undefined);
});
test("lerQa: [pending] criterion counts as passed, with pendente: true", () => {
  const c = lerQa("## Criteria\n- C2 [pending] Bot responde — evidence: conferir no Telegram\n- C3 [pass] t — evidence: e").criterios;
  assert.equal(c[0].numero, 2); assert.equal(c[0].passou, true); assert.equal(c[0].pendente, true);
  assert.equal(c[0].evidencia, "conferir no Telegram");
  assert.equal(c[1].pendente, false);
});
test("lerReview: commit <hash> in place of file:line accepted", () => {
  const r = lerReview("## Findings\n- R1 [blocking] commit 63de011 — mensagem genérica\n");
  assert.equal(r.achados.length, 1); assert.equal(r.achados[0].id, "R1"); assert.equal(r.achados[0].bloqueante, true);
  assert.equal(r.achados[0].local, "commit 63de011"); assert.equal(r.achados[0].texto, "mensagem genérica");
});
test("lerReview: R8 with long dash, em dash or hyphen accepted with same format", () => {
  for (const t of ["—", "–", "-", "--", "---"]) {
    const r = lerReview(`## Findings\n- R8 [non-blocking] src/a.mjs:3 ${t} detalhe\n`);
    assert.deepEqual(r.achados.map((a) => [a.id, a.bloqueante, a.local, a.texto]), [["R8", false, "src/a.mjs:3", "detalhe"]], t);
  }
});
test("lerReview: line without finding number gets one later, does not become nonexistent number", () => {
  assert.equal(lerReview("## Findings\n- [blocking] src/a.mjs — x\n").achados[0].id, "R1");
});
test("lerQa: criterion line without number does not count", () => {
  assert.deepEqual(lerQa("## Criteria\n- C [pass] t — evidence: e\n- [pass] t — evidence: e").criterios, []);
});
test("lerQa: screenshot with wildcard c9-*-390.png matches existing c9-lista-390.png", () => {
  const c = lerQa("## Criteria\n- C9 [pass] t — evidence: e (print: c9-*-390.png)", { prints: ["c9-lista-390.png", "outro.png"] }).criterios;
  assert.deepEqual(c[0].prints, ["c9-lista-390.png"]);
});

test("QA request: says when to use [pending] and never from laziness", () => {
  const t = pedidoDaEtapa({ card: { pedido: "x", tela: false }, etapa: "qa", pasta: "/p", mensagens: [] });
  assert.match(t, /`\[pending\]`/);
  assert.match(t, /exige o ambiente no ar/);
  assert.match(t, /o que verificou localmente/);
  assert.match(t, /Nunca use `\[pending\]` por preguiça/);
});

test("desdeDaChecagem: last green head, only on ticket not last", () => {
  const lidos = [
    { tipo: "checagem", dados: { ok: true, cabeca: "aaa1111" } },
    { tipo: "checagem", dados: { ok: true, cabeca: "bbb2222" } },
    { tipo: "checagem", dados: { ok: false } },
    { tipo: "checagem", dados: { ok: true, semTestes: true } },
  ];
  assert.equal(desdeDaChecagem(lidos, { tickets: 3, subcard: 1 }), "bbb2222");
  assert.equal(desdeDaChecagem(lidos, { tickets: 3, subcard: 2 }), null, "último ticket: o card inteiro");
  assert.equal(desdeDaChecagem(lidos, { tickets: 0, subcard: 0 }), null, "sem tickets");
  assert.equal(desdeDaChecagem([], { tickets: 3, subcard: 0 }), null, "sem verde antes");
});

test("Dev: request lists tests server runs later and says run only those of changed; without list, no mention of tests", () => {
  const pasta = "/p";
  const card = { titulo: "t", pedido: "p", subcard: 0 };
  const com = pedidoDaEtapa({ card, etapa: "dev", pasta, testes: ["ops/a.test.mjs", "site/a-layout.test.mjs"] });
  assert.match(com, /Quando você terminar, o servidor roda logo em seguida estes testes, e mais os ligados ao que você mudar; o que falhar volta para você aqui:\n- ops\/a\.test\.mjs\n- site\/a-layout\.test\.mjs\nPor isso não rode a lista inteira\. Rode só os testes do comportamento que você mudou/);
  assert.match(com, /Os de tela \(`\*-layout\.test\.mjs`\) também rodam neste servidor/);
  assert.match(com, /conte só o que você viu passar; o resto quem prova é o servidor/);
  const rapida = pedidoDaEtapa({ card: { ...card, nivel: "rapida" }, etapa: "dev", pasta, testes: [] });
  assert.match(rapida, /o servidor roda logo em seguida todos os testes ligados ao que você mudar/);
  assert.doesNotMatch(pedidoDaEtapa({ card, etapa: "dev", pasta }), /o servidor roda logo em seguida/);
  assert.equal(linhaDosTestes(null), null);
});

test("QA: what check already proved this commit goes in request, with skipped and non-proving ones; other stages and without it, nothing", () => {
  const card = { titulo: "t", pedido: "p" }, passaram = { comando: "node --test a.test.mjs", falhas: [], pulados: 0 };
  const pedido = (p, etapa = "qa") => pedidoDaEtapa({ card, etapa, pasta: "/p", passaram: p });
  assert.match(pedido(passaram), /neste mesmo commit, e eles passaram:\n`node --test a\.test\.mjs`\nEssa é a prova fresca que a skill pede: não rode de novo esses arquivos nem a suíte/);
  assert.doesNotMatch(pedido(passaram), /Teste pulado não prova|não passaram de primeira/);
  const pulou = pedido({ ...passaram, pulados: 362 });
  assert.match(pulou, /nenhum falhou, mas 362 foram pulados:/);
  assert.match(pulou, /Teste pulado não prova nada/);
  assert.doesNotMatch(pulou, /eles passaram/);
  assert.match(pedido({ ...passaram, pulados: 1 }), /mas 1 foi pulado:/);
  assert.match(pedido({ ...passaram, falhas: ["às vezes"] }), /não passaram de primeira, ou já falham na branch padrão; não os use como prova:\n- às vezes/);
  assert.ok(pedido({ ...passaram, comando: `node --test ${"x".repeat(4000)}` }).includes(`${"x".repeat(1400)}`), "o comando longo é cortado, não some");
  for (const t of [pedido(null), pedido(passaram, "review"), pedido(passaram, "dev")]) assert.doesNotMatch(t, /O servidor acabou de rodar/);
});

test("ticket area: mark (Área: x), without accent or case", () => {
  assert.equal(areaDoTicket("Lista de conversas (Área: Chat)"), "chat");
  assert.equal(areaDoTicket("Botão\nPassos: x (area: Configurações )"), "configuracoes");
  assert.equal(areaDoTicket("Sem marca"), null);
  assert.equal(areaDoTicket(undefined), null);
});

test("Produto asks Entregas section (2 to 3 on medium, 4 to 6 on large), with title, criteria, area, batch and Mecânico", () => {
  const t = pedidoDaEtapa({ card: { titulo: "t", pedido: "p" }, etapa: "produto", pasta: "/p" });
  assert.match(t, /"## Entregas", uma lista numerada: de 2 a 3 entregas no médio, de 4 a 6 no grande/);
  assert.doesNotMatch(t, /## Tickets/);
  for (const trecho of ["`(Critérios: 1, 2, 5-7)`", "`(Área: chat)`", "`(Lote: 1)`", "`(Mecânico)`", "não dependem uma da outra nem mexem nos mesmos arquivos", "título curto"]) assert.ok(t.includes(trecho), trecho);
});

test("ticket batch: number of mark (Lote: N), any case; null without it", () => {
  assert.equal(loteDoTicket("Lista (Área: chat) (Lote: 2)"), 2);
  assert.equal(loteDoTicket("Lista (lote:3 )"), 3);
  assert.equal(loteDoTicket("Lista ( LOTE : 10 )"), 10);
  assert.equal(loteDoTicket("Lista (Lote: dois)"), null);
  assert.equal(loteDoTicket("Lista (Área: lote)"), null);
  assert.equal(loteDoTicket(undefined), null);
});

test("mechanical ticket: mark (Mecânico), with or without accent, any case", () => {
  assert.equal(mecanicoDoTicket("Renomear (Área: chat) (Lote: 1) (Mecânico)"), true);
  assert.equal(mecanicoDoTicket("Renomear (mecanico)"), true);
  assert.equal(mecanicoDoTicket("Renomear ( MECÂNICO )"), true);
  assert.equal(mecanicoDoTicket("Renomear (Mecânica)"), true);
  assert.equal(mecanicoDoTicket("Trocar o trabalho mecânico por um cálculo (Área: chat)"), false, "a palavra solta não vale");
  assert.equal(mecanicoDoTicket(undefined), false);
});

test("pedidoDeContinuacao: only what is new, for continuing session", () => {
  const checagem = pedidoDeContinuacao({ card: { subcard: 0 }, motivo: "checagem", retorno: { origem: "checagem", itens: ["FAIL a"], pendente: { origem: "qa", itens: [{ numero: 2, titulo: "T", evidencia: "e" }] } }, mensagens: ["e aí?"], testes: ["a.test.mjs"] });
  assert.match(checagem, /^\[Painel: depois da sua última volta o servidor commitou e rodou a checagem, que falhou/);
  assert.match(checagem, /O QA reprovou[^\n]*\n- C2 \[fail\] T — evidence: e\n\nA checagem anterior falhou\. Saída:\nFAIL a\n/);
  assert.match(checagem, /- a\.test\.mjs/);
  assert.match(checagem, /Mensagens do dono:\n- e aí\?/);
  assert.match(checagem, /Não faça commit nem push: o servidor commita\. A última linha da sua resposta é `Commit:/);
  assert.doesNotMatch(checagem, /Pedido do card|Leia /);
  const ticket = pedidoDeContinuacao({ card: { subcard: 2 }, motivo: "ticket", ticket: "Envio (Área: chat)", testes: null });
  assert.match(ticket, /^\[Painel: o ticket 2 passou na checagem e o servidor já commitou\. Agora trabalhe só no ticket 3 do spec, da mesma área, com as mesmas regras de antes:\]\nEnvio \(Área: chat\)/);
  assert.doesNotMatch(ticket, /o servidor roda logo em seguida/);
});

test("linhaDoEstado: ticket of how many, stage and context when known; with nothing, empty", () => {
  assert.equal(linhaDoEstado({ etapa: "dev", ticket: 3, tickets: 10, contexto: 182_400 }),
    "[Estado agora, escrito pelo servidor: ticket 3 de 10 do spec (2 já passaram na checagem); etapa Dev; contexto desta sessão: 182 mil tokens (compacta sozinha em 400 mil). Use estes números se ele perguntar.]");
  assert.equal(linhaDoEstado({ etapa: "dev", ticket: 2, tickets: 3 }), "[Estado agora, escrito pelo servidor: ticket 2 de 3 do spec (1 já passou na checagem); etapa Dev. Use estes números se ele perguntar.]");
  assert.match(linhaDoEstado({ etapa: "qa", ticket: 3, tickets: 3 }), /os 3 tickets do spec já passaram na checagem; etapa QA\./);
  assert.equal(linhaDoEstado({ etapa: "grill", ticket: 1, tickets: 0, contexto: 0 }), "[Estado agora, escrito pelo servidor: etapa Grill. Use estes números se ele perguntar.]");
  assert.equal(linhaDoEstado({}), "");
});

test("owner messages: question gets direct answer first; status line goes along", () => {
  const b = blocoDeMensagens("dev", ["quantas entregas faltam?"], "[Estado agora, escrito pelo servidor: etapa Dev.]");
  assert.match(b, /Se ele fez uma pergunta, a primeira coisa é a resposta direta a ela/);
  assert.match(b, /\n\[Estado agora, escrito pelo servidor: etapa Dev\.\]$/);
  assert.doesNotMatch(blocoDeMensagens("dev", ["x"]), /Estado agora/);
  const t = pedidoDaEtapa({ card: { titulo: "t", pedido: "p", subcard: 0 }, etapa: "dev", pasta: "/p", mensagens: ["e aí?"], estado: "[Estado agora, escrito pelo servidor: etapa Dev.]" });
  assert.match(t, /Mensagens do dono:\n- e aí\?[\s\S]*\[Estado agora, escrito pelo servidor: etapa Dev\.\]/);
});

test("loteAtual: consecutive tickets of same batch, up to maximum; without mark, one only; spec order rules", () => {
  const t = ["A (Lote: 1)", "B (Lote: 1)", "C (Lote: 2)", "D (Lote: 2)", "E (Lote: 2)", "F", "G (Lote: 3)", "H (Lote: 2)"];
  assert.deepEqual(loteAtual(t, 0, 2), { inicio: 0, fim: 2 });
  assert.deepEqual(loteAtual(t, 0, 4), { inicio: 0, fim: 2 }, "para no lote seguinte");
  assert.deepEqual(loteAtual(t, 2, 2), { inicio: 2, fim: 4 }, "o máximo corta o lote de 3");
  assert.deepEqual(loteAtual(t, 4, 2), { inicio: 4, fim: 5 }, "o resto do lote cortado");
  assert.deepEqual(loteAtual(t, 2, 3), { inicio: 2, fim: 5 });
  assert.deepEqual(loteAtual(t, 5, 4), { inicio: 5, fim: 6 }, "sem marca é sozinho");
  assert.deepEqual(loteAtual(t, 6, 4), { inicio: 6, fim: 7 }, "o lote 2 depois do 3 não junta");
  assert.deepEqual(loteAtual(t, 1, 1), { inicio: 1, fim: 2 });
  assert.deepEqual(loteAtual(["A (Lote: 1)", "B (Lote: 1)"], 0, undefined), { inicio: 0, fim: 1 }, "sem máximo, um por vez");
  assert.deepEqual(loteAtual([], 0, 3), { inicio: 0, fim: 1 }, "sem tickets");
  assert.deepEqual(loteAtual(["A", "B"], 0, 3), { inicio: 0, fim: 1 }, "sem marcas, como antes");
});

test("areaDoLote: area only when all batch tickets have it equal", () => {
  const t = ["A (Área: chat) (Lote: 1)", "B (área: Chat) (Lote: 1)", "C (Área: conta) (Lote: 1)", "D (Lote: 2)"];
  assert.equal(areaDoLote(t, { inicio: 0, fim: 2 }), "chat");
  assert.equal(areaDoLote(t, { inicio: 0, fim: 3 }), null);
  assert.equal(areaDoLote(t, { inicio: 3, fim: 4 }), null);
  assert.equal(areaDoLote([], { inicio: 0, fim: 1 }), null);
});

test("desdeDaChecagem with batch: last batch looks at whole card", () => {
  const lidos = [{ tipo: "checagem", dados: { ok: true, cabeca: "aaa1111" } }];
  assert.equal(desdeDaChecagem(lidos, { tickets: 4, subcard: 1, fim: 3 }), "aaa1111");
  assert.equal(desdeDaChecagem(lidos, { tickets: 4, subcard: 2, fim: 4 }), null);
});

test("batched Dev: tickets X to Y, one subagent per ticket, without screen or commit in them; batch of one stays as was", () => {
  const card = { titulo: "t", pedido: "p", subcard: 1 };
  const lote = pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", ate: 3 });
  assert.match(lote, /Trabalhe nos tickets 2 a 3 do "## Entregas" do spec/);
  assert.match(lote, /ferramenta Agent, um subagente por ticket, todos ao mesmo tempo e neste mesmo worktree/);
  assert.match(lote, /mudar o mesmo arquivo, faça esses você mesmo, um depois do outro/);
  assert.match(lote, /não rode `\*-layout\.test\.mjs` nem nada que abra navegador, e não faça commit/);
  assert.match(lote, /rode você mesmo, uma vez, os testes do que eles mudaram; o servidor roda o resto/);
  assert.doesNotMatch(lote, /trabalhe só no ticket/);
  assert.equal(pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", ate: 2 }), pedidoDaEtapa({ card, etapa: "dev", pasta: "/p" }), "lote de um: o texto de antes");
  assert.match(pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", ate: 2 }), /trabalhe só no ticket 2;/);
  assert.doesNotMatch(pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", ate: 3, cardInteiro: true }), /subagente/, "na fase do QA, o card inteiro");
  const seguindo = pedidoDeContinuacao({ card: { subcard: 2 }, motivo: "ticket", ticket: "C", tickets: ["C (Área: chat)", "D (Área: chat)"], ate: 4 });
  assert.match(seguindo, /^\[Painel: os tickets anteriores passaram na checagem[^\n]*tickets 3 a 4 do spec, da mesma área[^\n]*\]\n3\. C \(Área: chat\)\n4\. D \(Área: chat\)\n\nOs tickets 3 a 4 são do mesmo lote/);
  assert.equal(pedidoDeContinuacao({ card: { subcard: 2 }, motivo: "ticket", ticket: "C", tickets: ["C"], ate: 3 }), pedidoDeContinuacao({ card: { subcard: 2 }, motivo: "ticket", ticket: "C" }));
  assert.match(linhaDoEstado({ etapa: "dev", ticket: 2, ate: 3, tickets: 5 }), /tickets 2 a 3 de 5 do spec \(1 já passou na checagem\)/);
  assert.match(linhaDoEstado({ etapa: "dev", ticket: 2, ate: 2, tickets: 5 }), /: ticket 2 de 5 do spec/);
});

// Card 10 (19 Dec): Grill closed "only the plan, outside repo"; then owner asked cleanup twice, QA barred by
// old criterion and Dev undid. Owner's words after plan beat old spec.
const ev = (tipo, dados, quando = "2026-12-20T01:28:00Z") => ({ tipo, dados, quando });
test("falasDoDono: only after last concluida of Grill, Produto or Design; message, owner answer and owner return, with date, without repeating", () => {
  const lidos = [
    ev("resposta", { id: "repo-1", respostas: { "Em qual repo é este pedido?": "acme/app" } }),
    ev("resposta", { id: "g1", respostas: { "O que entra?": "Só o plano agora (recomendado)" } }),
    ev("concluida", { etapa: "grill" }),
    ev("mensagem", { id: "m1", texto: "nao tem nada nessa PR" }),
    ev("volta", { origem: "dono", de: "pr-pronta", ids: ["m1"], itens: ["nao tem nada nessa PR"] }),
    ev("resposta", { id: "d1", respostas: { "O que eu faço nesta PR?": "Tudo do plano" } }),
    ev("resposta", { id: "d2", respostas: { "Sigo?": "Sim (recomendado)" }, automatica: true }),
    ev("volta", { origem: "dono", itens: ["tu n fez a limpeza ainda? nao faz sentido eu te pedi pra fazer"] }),
    ev("volta", { origem: "qa", itens: [{ numero: 8, titulo: "Request must not change repo files" }] }),
  ];
  assert.deepEqual(falasDoDono(lidos), [
    "[2026-12-20 01:28 UTC] nao tem nada nessa PR",
    "[2026-12-20 01:28 UTC] Sobre \"O que eu faço nesta PR?\": Tudo do plano",
    "[2026-12-20 01:28 UTC] tu n fez a limpeza ainda? nao faz sentido eu te pedi pra fazer",
  ]);
  assert.deepEqual(falasDoDono(lidos.slice(0, 3)), [], "sem fala depois do plano");
  assert.deepEqual(falasDoDono([ev("mensagem", { id: "x", texto: "oi" })]), [], "sem plano fechado, o spec ainda é o combinado");
  // Reopened Product (Change the plan) rewrites spec: talk before it already entered.
  assert.deepEqual(falasDoDono([...lidos, ev("concluida", { etapa: "produto" }), ev("mensagem", { id: "m9", texto: "e o botão?" })]), ["[2026-12-20 01:28 UTC] e o botão?"]);
});

test("pedeDesfazer: QA round ordering revert or failing because repo changed; undo feature does not count", () => {
  assert.equal(pedeDesfazer([{ titulo: "Request must not change repo files", evidencia: "138 files changed" }]), true);
  assert.equal(pedeDesfazer([{ titulo: "Este pedido não altera nenhum arquivo do repo.", evidencia: "" }]), true);
  assert.equal(pedeDesfazer([{ titulo: "Cleanup", evidencia: "please revert the cleanup commit" }]), true);
  assert.equal(pedeDesfazer(["Desfaça a limpeza"]), true);
  assert.equal(pedeDesfazer([{ titulo: "Exporta em CSV", evidencia: "o botão não aparece" }]), false);
  assert.equal(pedeDesfazer([{ titulo: "Undo button works", evidencia: "clicking undo does nothing" }]), false);
  assert.equal(pedeDesfazer([{ titulo: "Botão desfazer", evidencia: "não mudou nada no código" }]), false);
  assert.equal(pedeDesfazer([]), false);
});

test("Dev updates spec when owner changes scope: instruction goes in normal Dev, rapid and owner-answering one", () => {
  const regra = /atualize [\\/]p[\\/]spec\.md antes de implementar: reescreva ou retire os critérios que a fala nova contradiz e acrescente os novos\. Registre a mudança em [\\/]p[\\/]decisoes\.md, com a fala dele entre aspas e a data\./;
  const normal = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p" });
  assert.match(normal, regra);
  assert.match(pedidoDaEtapa({ card: { pedido: "x", nivel: "rapida" }, etapa: "dev", pasta: "/p" }), regra);
  assert.match(pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", retorno: { origem: "dono", itens: ["faz a limpeza"] } }), regra);
  assert.match(normal, /se o QA, o Review ou a Segurança pedirem para desfazer o que ele pediu, não desfaça/);
  assert.doesNotMatch(pedidoDaEtapa({ card: { pedido: "x" }, etapa: "qa", pasta: "/p" }), /antes de implementar/);
});

test("QA and Review get owner talks after plan: contradicted criterion comes out as superseded, never as undo request", () => {
  const falas = ["[2026-12-20 02:06 UTC] tu n fez a limpeza ainda? nao faz sentido eu te pedi pra fazer"];
  const qa = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "qa", pasta: "/p", falasDoDono: falas });
  assert.match(qa, /O dono falou isto depois que o plano fechou, da fala mais antiga para a mais nova:\n- \[2026-12-20 02:06 UTC\] tu n fez a limpeza/);
  assert.match(qa, /Uma decisão posterior do dono vale mais que um critério antigo do spec\./);
  assert.match(qa, /marque `\[pass\]` com a evidence `superseded by the owner: "<fala dele>"`\. Nunca reprove pedindo para desfazer ou reverter o que ele pediu\./);
  const review = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "review", pasta: "/p", falasDoDono: falas });
  assert.match(review, /tu n fez a limpeza/);
  assert.match(review, /não é achado bloqueante, mesmo contra um critério antigo/);
  const dev = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", falasDoDono: falas, retorno: { origem: "qa", itens: [{ numero: 8, titulo: "t", evidencia: "e" }] } });
  assert.match(dev, /tu n fez a limpeza[\s\S]*O QA reprovou estes critérios/, "a volta do QA segue no fim do pedido");
  // Without owner talk, the request is the previous.
  for (const etapa of ["qa", "review", "dev"]) {
    assert.equal(pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p", falasDoDono: [] }), pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p" }));
    assert.doesNotMatch(pedidoDaEtapa({ card: { pedido: "x" }, etapa, pasta: "/p" }), /O dono falou isto depois/);
  }
  // Talk already in "Mensagens do dono" does not repeat.
  const comMsg = pedidoDaEtapa({ card: { pedido: "x" }, etapa: "qa", pasta: "/p", mensagens: ["faz a limpeza"], falasDoDono: ["[2026-12-20 02:06 UTC] faz a limpeza"] });
  assert.doesNotMatch(comMsg, /O dono falou isto depois/);
});

test("dev and qa warn nothing runs after stage and how to check slow things", () => {
  for (const nivel of ["normal", "rapida", "cuidadosa"]) for (const etapa of ["dev", "qa"]) {
    const pedido = pedidoDaEtapa({ card: { pedido: "x", tela: true, nivel }, etapa, pasta: "/p", comandos: {}, mensagens: [] });
    assert.match(pedido, /Nada roda depois que você encerra/, `${etapa} ${nivel}`);
    assert.match(pedido, /relógio falso/, `${etapa} ${nivel}`);
  }
});

test("English install: no stage orders speaking Portuguese, and asked sections and marks are read back", () => {
  for (const etapa of ["grill", "produto", "design", "dev", "qa", "review", "seguranca"]) for (const nivel of ["rapida", "normal"]) {
    const card = { titulo: "Remove item", pedido: "Button to remove an item from the cart", nivel, tela: true };
    const texto = pedidoDaEtapa({ card, etapa, pasta: "/p", mensagens: ["Is it ready?"], idioma: "en" });
    assert.doesNotMatch(texto, /portugu[êe]s|Critérios de aceite"|Como verificar|## Entregas|recomendado/i, `${etapa} ${nivel}`);
    assert.match(pedidoDaEtapa({ card, etapa, pasta: "/p", mensagens: ["Já está pronto?"] }), /português simples/, etapa);
  }
  assert.match(pedidoDaEtapa({ card: { pedido: "x" }, etapa: "grill", pasta: "/p", idioma: "en" }), /o nome do card na língua em que o dono escreveu o pedido \(na dúvida, em inglês\)/);
  const volta = { origem: "dono", itens: ["Make it red"], de: "pr-pronta" };
  assert.doesNotMatch(pedidoDaEtapa({ card: { pedido: "x" }, etapa: "dev", pasta: "/p", retorno: volta, idioma: "en" }), /português/);
  assert.doesNotMatch(pedidoDeContinuacao({ card: {}, motivo: "ticket", ticket: "x", mensagens: ["Hi"], idioma: "en" }), /português/);
  const spec = "# Cart\n\n## Acceptance criteria\n\n1. The button removes the item.\n   How to verify: click it.\n\n## Deliverables\n\n1. Button in the cart (Criteria: 1 and 2) (Area: cart) (Batch: 2)\n2. Rename files (Mechanical) (Batch: 2)\n";
  const [um, dois] = lerTickets(spec);
  assert.equal(criteriosDoSpec(spec).length, 1); assert.equal(areaDoTicket(um), "cart"); assert.equal(loteDoTicket(um), 2); assert.equal(mecanicoDoTicket(um), false); assert.equal(mecanicoDoTicket(dois), true);
  assert.deepEqual(lerEntregas(spec), [{ numero: 1, titulo: "Button in the cart", criterios: [1, 2] }, { numero: 2, titulo: "Rename files", criterios: [] }]);
  const p = pasta(); writeFileSync(join(p, "spec.md"), spec);
  assert.deepEqual(pronta("produto", p), { ok: true });
});

test("QA: criterion only partly holding is fail, and test-own doubt has limit", () => {
  const pedido = pedidoDaEtapa({ card: { numero: 1, titulo: "T", pedido: "x", nivel: "normal", tela: true }, etapa: "qa", pasta: "/tmp/p", comandos: {} });
  assert.match(pedido, /só vale em parte é `\[fail\]`/);
  assert.match(pedido, /se a falha é da app ou do seu próprio teste/);
});

test("Dev: tests in the foreground, same command again without the turn, browser only at the end and closed; in every Dev request", () => {
  const card = { numero: 1, titulo: "T", pedido: "x", tela: true };
  const volta = { origem: "dono", itens: ["Deixa vermelho"], de: "pr-pronta" };
  for (const p of [...["rapida", "normal", "cuidadosa"].map((nivel) => pedidoDaEtapa({ card: { ...card, nivel }, etapa: "dev", pasta: "/p" })), pedidoDaEtapa({ card, etapa: "dev", pasta: "/p", retorno: volta })])
    for (const x of ["em primeiro plano", "rode de novo o mesmo comando", "navegador só no fim", "browser_close"]) assert.equal(p.split(x).length, 2, x);
  for (const etapa of ["grill", "produto", "design", "review", "seguranca"]) assert.doesNotMatch(pedidoDaEtapa({ card, etapa, pasta: "/p" }), /browser_close/, etapa);
});
