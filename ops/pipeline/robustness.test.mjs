// The card that cannot get stuck: flickering database, crashing dashboard, orphan process, vanishing slot, expired login. Test database and
// fake `rodarEtapa`. Each test born from a defect proven in the 22 Dec 2026 audit.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bancoDeTeste, semBanco } from "../tests/database-fixture.mjs";
import { mandar, verde } from "../tests/whole-pipeline.mjs";
import { criarCard as novoCard, evento, eventos, lerCard, listarCards, mudar } from "./cards.mjs";
import { criarEsteira } from "./pipeline.mjs";
import { pastaDeTrabalho } from "./folder.mjs";
import { definirBrain } from "./config.mjs";

definirBrain("gustavocardoso/gustavo-brain");

const SKILLS = ["grilling", "research-skills-matt", "domain-modeling", "to-spec", "to-tickets", "frontend-design", "prototype", "codebase-design",
  "implement", "tdd", "ponytail", "diagnosing-bugs", "receiving-code-review", "verification-before-completion", "code-review", "ponytail-review"];
const SPEC = "# Spec\n\nExporta o relatório.\n\n## Critérios de aceite\n\n1. Exporta em CSV.\n   Como verificar: clicar em Exportar.\n";
const PR = "https://github.com/gustavocardoso/x/pull/1";
const DEV = { texto: "feito\nCommit: Add x", textos: ["feito\nCommit: Add x"], erro: null };
const nunca = () => new Promise(() => {});
const cancelado = () => Object.assign(new Error("cancelado"), { cancelado: true });

function pasta(t, prefixo) {
  const p = mkdtempSync(join(tmpdir(), prefixo));
  t.after(() => rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return p;
}
async function ate(cond, ms = 5000) {
  const fim = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > fim) throw new Error("a condição não chegou");
    await new Promise((r) => setTimeout(r, 10));
  }
}

// `rodar(o, n)`: claude's role, in any stage. `relogio.ms`: pipeline time, which test advances. `onde`: root and home of
// another assembly (dashboard restarted on same workspace).
function montar(t, banco, { rodar = async () => DEV, ciclo = {}, etapas = { qa: false, review: false, seguranca: false }, onde = null, login = null, ...extra } = {}) {
  const raiz = onde?.raiz ?? pasta(t, "rob-raiz-"), home = onde?.home ?? pasta(t, "rob-home-");
  if (!onde) {
    mkdirSync(join(raiz, "config"), { recursive: true });
    writeFileSync(join(raiz, "config", "agentes.json"), JSON.stringify({ agentes: { dev: { nome: "Dev", personagem: "trabalho", faz: "programa", instrucoes: "x", modelo: "claude", contas: [], esteira: { etapas } } } }));
    writeFileSync(join(raiz, "config", "cliente.json"), JSON.stringify({ esteira: { donosMain: ["gustavocardoso"], orgsBarradas: [], qaBarrado: [] } }));
    for (const s of SKILLS) { mkdirSync(join(home, ".claude", "skills", s), { recursive: true }); writeFileSync(join(home, ".claude", "skills", s, "SKILL.md"), `# ${s}\n`); }
  }
  const chamadas = [], falas = [], relogio = { ms: Date.now() };
  const rodarEtapa = async (o) => {
    chamadas.push(o);
    const abortou = new Promise((_, rej) => { const f = () => rej(cancelado()); if (o.sinal.aborted) f(); else o.sinal.addEventListener("abort", f, { once: true }); });
    abortou.catch(() => {});
    return Promise.race([Promise.resolve().then(() => rodar(o, chamadas.length)), abortou]);
  };
  const esteira = criarEsteira({
    raiz, banco, home, claudeCode: { rodarEtapa, ...(login && { estado: login }) }, agora: () => relogio.ms,
    ciclo: {
      alcancaRepo: async () => ({ ok: true, permissao: "ADMIN", arquivado: false, privado: true, dono: "gustavocardoso", slug: "gustavocardoso/x" }),
      estadoDe: () => ({ worktree: "/wt", padrao: "main" }), commitarCard: async () => ({ mudou: true }), salvarWip: async () => ({ mudou: false }), entregarCard: async () => ({ pr: PR }),
      naoRastreados: async () => [], descartarMudancas: async () => ({ descartou: false, novos: [] }), cabecaDoCard: async () => "c0ffee", arquivosMudados: async () => ["src/a.mjs"],
      naBranch: async () => true, estadoDaPR: async () => null, conflitoComPadrao: async () => ({ estado: "limpo", main: "m1" }), mandarNaPadrao: async () => ({ main: "main", commit: "abc1234" }), soOCommit: async () => true, ...ciclo,
    },
    checagem: { rodarChecagem: async () => ({ ok: true, saida: "ok", assinatura: "" }), checagemDoBrain: async () => ({ ok: true, saida: "ok", assinatura: "" }) },
    base: { rodarNaBase: async () => null }, limites: { ler: () => ({}) }, sincronizar: async () => ({ status: "feito" }),
    detectar: () => ({ checagem: "npm test", preparo: "" }),
    conversas: { registrar: async (p, c) => { falas.push(...(c.mensagens ?? [])); return { id: c.id }; } }, registrarPasso: () => {},
    temporizador: { definir: (fn, ms) => ({ fn, ms }), limpar: () => {} },
    ...extra,
  });
  // Closes what stayed open before the test database goes.
  t.after(async () => { for (const c of await listarCards(banco).catch(() => [])) await esteira.cancelar(c.numero).catch(() => {}); });
  return { raiz, home, esteira, chamadas, falas, relogio };
}
async function cardEm(m, banco, campos = {}) {
  const c = await novoCard(banco, { agente: "dev", pessoa: "gustavo", repo: "gustavocardoso/x", titulo: "Botão", pedido: "Botão", conversa: randomUUID() });
  writeFileSync(join(pastaDeTrabalho(m.raiz, c.numero), "spec.md"), SPEC);
  return mudar(banco, c.numero, { estado: "na-fila", etapa: "dev", despacho: randomUUID(), tipo: "feature", tamanho: "medio", tela: false, ...campos });
}
// A tick with the dashboard clock minute passed.
const minuto = async (m) => { m.relogio.ms += 60_000; await m.esteira.tique(); await new Promise((r) => setTimeout(r, 30)); };
const tipos = async (banco, numero, tipo) => (await eventos(banco, numero)).filter((e) => e.tipo === tipo);
// The falling database: `queda.fora` refuses everything, like Postgres restarting.
function comQueda(banco) {
  const queda = { fora: false };
  return { queda, banco: { ...banco, consultar: (...a) => (queda.fora ? Promise.reject(Object.assign(new Error("Banco fora do ar"), { status: 503 })) : banco.consultar(...a)) } };
}

test("database dropping at stage end: card left without owner and second tick returns it to queue; it reaches PR", { skip: semBanco }, async (t) => {
  const real = await bancoDeTeste(t, { migrado: true }), { banco, queda } = comQueda(real);
  const m = montar(t, banco, { rodar: async (_, n) => { if (n === 1) queda.fora = true; return DEV; } });
  const c = await cardEm(m, real);
  await m.esteira.tique(); await m.esteira.ocioso();
  queda.fora = false;
  assert.equal((await lerCard(real, c.numero)).estado, "fazendo");
  await minuto(m); await m.esteira.ocioso();
  assert.equal((await lerCard(real, c.numero)).estado, "fazendo", "um tique só não basta: pode ser uma troca de etapa");
  await minuto(m); await m.esteira.ocioso();
  assert.equal((await lerCard(real, c.numero)).estado, "pr-pronta");
  assert.equal(m.chamadas[1].primeira, false, "segue na mesma sessão");
});

test("two ticks in a row, without time passing, are not enough to call card lost", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco);
  const c = await cardEm(m, banco, { estado: "fazendo" });
  for (let i = 0; i < 4; i++) await m.esteira.tique();
  assert.equal((await lerCard(banco, c.numero)).estado, "fazendo");
});

test("ownerless Grill: reopens same session on second tick; with open question or no repo, waits", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { rodar: nunca });
  const despacho = randomUUID(), sessao = randomUUID();
  const perdido = await cardEm(m, banco, { estado: "grill", etapa: "grill", despacho, sessao });
  await evento(banco, perdido.numero, "etapa", { etapa: "grill", despacho, nova: true });
  const comPergunta = await cardEm(m, banco, { estado: "grill", etapa: "grill" });
  await evento(banco, comPergunta.numero, "etapa", { etapa: "grill", despacho: comPergunta.despacho, nova: true });
  await evento(banco, comPergunta.numero, "pergunta", { id: "q1", perguntas: [] });
  const semRepo = await cardEm(m, banco, { estado: "grill", etapa: "grill", repo: null });
  await minuto(m); await minuto(m); await minuto(m); await minuto(m);
  assert.deepEqual(m.chamadas.map((c) => [c.card.numero, c.sessao, c.primeira]), [[perdido.numero, sessao, false]]);
  for (const c of [comPergunta, semRepo]) assert.equal((await lerCard(banco, c.numero)).despacho, c.despacho, "não mexeu");
});

test("live card never called lost: stage running, check, PR opening, process closing, going to main and answer waiting slot", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const quatro = async (m) => { for (let i = 0; i < 4; i++) await minuto(m); };
  const intacto = async (m, c, nome, chamadas = 1) => {
    const antes = await lerCard(banco, c.numero);
    await quatro(m);
    const depois = await lerCard(banco, c.numero);
    assert.deepEqual([depois.estado, depois.despacho], [antes.estado, antes.despacho], nome);
    assert.equal(m.chamadas.filter((x) => x.card.numero === c.numero).length, chamadas, nome);
    assert.equal((await tipos(banco, c.numero, "recuperado")).length, 0, nome);
    await m.esteira.cancelar(c.numero);
  };
  { // `vivas`: the Dev claude and the Grill one.
    const m = montar(t, banco, { rodar: nunca });
    const c = await cardEm(m, banco); await m.esteira.tique(); await ate(() => m.chamadas.length === 1);
    await intacto(m, c, "Dev rodando");
    const g = await m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Outro" });
    await ate(() => m.chamadas.length === 2);
    await intacto(m, g, "Grill rodando");
  }
  { // `vivas` alone: the run waits for the computer slot and claude has not even opened.
    const m = montar(t, banco, { vagas: { livres: () => 1, tentar: () => null, esperar: () => () => {} } });
    const c = await cardEm(m, banco); await m.esteira.tique(); await ate(async () => (await lerCard(banco, c.numero)).sessao);
    await intacto(m, c, "esperando a vaga do computador", 0);
  }
  { // Open question with live process.
    const m = montar(t, banco, { rodar: async (o) => { await o.aoPergunta({ id: "q", perguntas: [] }); return nunca(); } });
    const g = await m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Pergunta" });
    await ate(() => m.esteira.perguntaAberta(g.numero).length === 1);
    await intacto(m, g, "pergunta aberta");
  }
  { // `fases`: the check, and Resume's PR, which has no run.
    let checando = false;
    const m = montar(t, banco, { checagem: { rodarChecagem: () => { checando = true; return nunca(); } } });
    const c = await cardEm(m, banco); await m.esteira.tique(); await ate(() => checando);
    await intacto(m, c, "checagem");
  }
  {
    let abrindo = false;
    const m = montar(t, banco, { ciclo: { entregarCard: () => { abrindo = true; return nunca(); } } });
    const c = await cardEm(m, banco, { estado: "travou", motivo: "gh fora" });
    await evento(banco, c.numero, "etapa", { etapa: "dev", nova: true }); await evento(banco, c.numero, "checagem", { ok: true, saida: "" });
    m.esteira.retomar({ numero: c.numero }).catch(() => {}); await ate(() => abrindo);
    assert.equal(m.esteira.vivo(c.numero), false, "a PR do Retomar corre sem rodada");
    await intacto(m, c, "PR do Retomar", 0);
  }
  { // `rodando`: the run left, the process still closes (rodarEtapa not back).
    let fechar;
    const m = montar(t, banco, { claudeCode: { rodarEtapa: () => new Promise((ok) => { fechar = () => ok(DEV); }) } });
    const c = await cardEm(m, banco); await m.esteira.tique(); await ate(() => fechar);
    await m.esteira.parar(c.numero);
    await mudar(banco, c.numero, { estado: "fazendo", motivo: null });
    assert.equal(m.esteira.vivo(c.numero), false);
    await intacto(m, c, "processo fechando", 0);
    fechar();
  }
  { // `mandando`: the card changes state from outside while push runs.
    let indo = false;
    const m = montar(t, banco, { github: verde(), ciclo: { mandarNaPadrao: () => { indo = true; return nunca(); } } });
    const c = await cardEm(m, banco, { estado: "pr-pronta", pr: PR });
  await evento(banco, c.numero, "pr", { commit: "s1" });
    mandar(m, banco, c.numero).catch(() => {}); await ate(() => indo);
    await mudar(banco, c.numero, { estado: "fazendo" });
    await intacto(m, c, "indo para a main", 0);
  }
  { // `presos`: the owner answered, but another card has them. The answer waits for the slot; nobody opens from outside.
    const m = montar(t, banco, { rodar: async (o) => { if (o.card.titulo === "Primeiro") await o.aoPergunta({ id: "qa", perguntas: [] }); return nunca(); } });
    const a = await m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Primeiro" });
    await ate(() => m.esteira.perguntaAberta(a.numero).length === 1);
    const b = await m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Segundo" });
    await ate(() => m.chamadas.length === 2);
    assert.equal((await m.esteira.responder({ numero: a.numero, id: "qa", respostas: { x: "1" } })).guardada, true);
    await intacto(m, a, "esperando a vaga");
    await m.esteira.cancelar(b.numero);
  }
});

test("ownerless Grill with another card already with owner: waits turn, taking nobody's slot, and opens when it frees", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { rodar: async (o) => { if (o.card.titulo === "Vivo") await o.aoPergunta({ id: "q", perguntas: [] }); return nunca(); } });
  const vivo = await m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Vivo" });
  await ate(() => m.esteira.perguntaAberta(vivo.numero).length === 1);
  const perdido = await cardEm(m, banco, { estado: "grill", etapa: "grill" });
  for (let i = 0; i < 4; i++) await minuto(m);
  assert.equal(m.esteira.vivo(vivo.numero), true, "o card parado na pergunta segue com o processo dele");
  assert.equal(m.chamadas.length, 1);
  await m.esteira.cancelar(vivo.numero);
  await ate(() => m.chamadas.length === 2);
  assert.equal(m.chamadas[1].card.numero, perdido.numero);
});

test("stage failing to open after taking card: blocks with reason, does not stay fazendo", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { etapas: { qa: true, review: false, seguranca: false }, detectar: () => { throw new Error("não li o package.json"); } });
  const c = await cardEm(m, banco, { etapa: "qa" });
  await m.esteira.tique(); await m.esteira.ocioso();
  const depois = await lerCard(banco, c.numero);
  assert.equal(depois.estado, "travou");
  assert.equal(depois.etapa, "qa");
  assert.match(depois.motivo, /não li o package\.json/);
  assert.equal(m.esteira.vivo(c.numero), false);
});

test("dashboard falling without systemd: claude and check pid stay on card, and return kills orphan before touching card", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let checando = false;
  const m = montar(t, banco, {
    rodar: async (o) => { o.aoProcesso({ pid: 4321 }); await ate(async () => (await lerCard(banco, o.card.numero)).pid === 4321); return DEV; },
    checagem: { rodarChecagem: (o) => { o.aoProcesso({ pid: 8765 }); checando = o.marca; return nunca(); } },
  });
  const c = await cardEm(m, banco);
  await m.esteira.tique(); await ate(async () => (await lerCard(banco, c.numero)).pid === 8765);
  const vivo = await lerCard(banco, c.numero);
  assert.equal(checando, vivo.despacho, "a checagem leva o despacho na linha de comando");
  // Another dashboard on the same workspace: the previous one died without closing anything.
  const ordem = [];
  const outro = montar(t, banco, { onde: m, rodar: nunca, ciclo: { salvarWip: async () => { ordem.push("wip"); return { mudou: true, commit: "1" }; } },
    matarOrfao: async (o) => { ordem.push([o.pid, o.marca, o.nome ?? "claude"]); return o.nome ? "matou" : "outro"; } });
  await outro.esteira.recuperar();
  assert.deepEqual(ordem, [[8765, vivo.sessao, "claude"], [8765, vivo.despacho, "revy-checagem"]], "o Dev já tinha fechado e o trabalho dele está no commit: não há WIP a guardar");
  assert.equal((await lerCard(banco, c.numero)).estado, "na-fila");
  // Crashed with Dev working: first the orphan dies, then WIP.
  const d = await cardEm(m, banco, { estado: "fazendo", sessao: randomUUID(), pid: 5555 });
  ordem.length = 0;
  await outro.esteira.recuperar();
  assert.deepEqual(ordem.map((x) => (x === "wip" ? x : x[0])), [5555, 5555, "wip"]);
  assert.equal((await lerCard(banco, d.numero)).estado, "na-fila");
});

test("orphan claude not dying: card blocks with reason, without opening second on same worktree", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { rodar: nunca, matarOrfao: async () => "nao-morreu" });
  const c = await cardEm(m, banco, { estado: "fazendo", sessao: randomUUID(), pid: 4321 });
  await m.esteira.recuperar(); await m.esteira.tique();
  const depois = await lerCard(banco, c.numero);
  assert.equal(depois.estado, "travou"); assert.match(depois.motivo, /4321/);
  assert.equal(m.chamadas.length, 0);
});

test("check killed by out of memory: card says so, without returning to Dev as failed test", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { checagem: { rodarChecagem: async () => ({ ok: false, semMemoria: true, saida: "not ok 1 - a\nFaltou memória para os testes.", assinatura: "sem memória", fase: "checagem" }) } });
  const c = await cardEm(m, banco);
  await m.esteira.tique(); await m.esteira.ocioso();
  const depois = await lerCard(banco, c.numero);
  assert.equal(depois.estado, "travou"); assert.match(depois.motivo, /[Ff]altou memória/);
  assert.equal(m.chamadas.length, 1, "o Dev não foi chamado de novo");
  assert.equal(m.falas.some((f) => /testes falharam/i.test(f.texto)), false);
  // Resume runs the check of what stayed, instead of taking the request as answered.
  assert.equal((await tipos(banco, c.numero, "wip")).length, 1);
});

test("repo with default branch master: failure it already has does not return to Dev", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const refs = [], falha = { ok: false, saida: "not ok 1 - velha", assinatura: "v", fase: "checagem" };
  const m = montar(t, banco, { ciclo: { estadoDe: () => ({ worktree: "/wt", padrao: "master" }) }, checagem: { rodarChecagem: async () => falha },
    base: { rodarNaBase: async (o) => { refs.push(o.ref); return o.ref === "origin/master" ? falha : null; } } });
  const c = await cardEm(m, banco);
  await m.esteira.tique(); await m.esteira.ocioso();
  assert.deepEqual(refs, ["origin/master"]);
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
});

test("npm ci without network or disk: check repeats once; if passes, goes without Dev", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let n = 0;
  const m = montar(t, banco, { checagem: { rodarChecagem: async () => (++n === 1 ? { ok: false, saida: "npm error code ETIMEDOUT", assinatura: "a", fase: "preparo", codigo: 1 } : { ok: true, saida: "ok", assinatura: "" }) } });
  const c = await cardEm(m, banco);
  await m.esteira.tique(); await m.esteira.ocioso();
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  assert.equal(n, 2); assert.equal(m.chamadas.length, 1);
});

test("npm ci failing twice by network: card blocks with real reason; code prepare failure goes to Dev", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  for (const [saida, frase] of [["npm error code ENOTFOUND registry.npmjs.org", /internet/], ["npm error ENOSPC: no space left on device", /disco/]]) {
    let n = 0;
    const m = montar(t, banco, { checagem: { rodarChecagem: async () => { n++; return { ok: false, saida, assinatura: "a", fase: "preparo", codigo: 1 }; } } });
    const c = await cardEm(m, banco);
    await m.esteira.tique(); await m.esteira.ocioso();
    const depois = await lerCard(banco, c.numero);
    assert.equal(depois.estado, "travou"); assert.match(depois.motivo, frase);
    assert.equal(n, 2); assert.equal(m.chamadas.length, 1, "o Dev não foi chamado para uma falha que não é dele");
    assert.equal((await tipos(banco, c.numero, "wip")).length, 1);
  }
  let n = 0;
  const m = montar(t, banco, { rodar: async (_, vez) => (vez === 1 ? DEV : nunca()), checagem: { rodarChecagem: async () => { n++; return { ok: false, saida: "npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync", assinatura: "a", fase: "preparo", codigo: 1 }; } } });
  const c = await cardEm(m, banco);
  await m.esteira.tique(); await m.esteira.ocioso();
  assert.equal(n, 1); assert.equal((await lerCard(banco, c.numero)).estado, "na-fila");
  assert.equal((await tipos(banco, c.numero, "volta")).at(-1).dados.origem, "checagem");
});

test("new card whose Grill does not open: owned since creation, blocks with reason and returns on Resume; answer carries card", { skip: semBanco }, async (t) => {
  const real = await bancoDeTeste(t, { migrado: true });
  let cai = 1;
  const banco = { ...real, consultar: (sql, v) => (/update esteira_cards set .*sessao/.test(sql) && cai-- > 0 ? Promise.reject(new Error("Banco fora do ar")) : real.consultar(sql, v)) };
  const m = montar(t, banco, { rodar: nunca });
  const c = await m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Exportar" });
  assert.equal(c.estado, "travou"); assert.equal(c.etapa, "grill"); assert.match(c.motivo, /Banco fora do ar/);
  await m.esteira.retomar({ numero: c.numero });
  await ate(() => m.chamadas.length === 1);
  assert.equal(m.chamadas[0].etapa, "grill");
});

test("database dropping right after creating card: not even block writes, and tick opens Grill when back", { skip: semBanco }, async (t) => {
  const real = await bancoDeTeste(t, { migrado: true });
  let fora = false;
  const banco = { ...real, consultar: (sql, v) => { if (/update esteira_cards set .*sessao/.test(sql)) fora ??= true; return fora ? Promise.reject(new Error("Banco fora do ar")) : real.consultar(sql, v); } };
  const m = montar(t, banco, { rodar: nunca });
  fora = null;
  const c = await m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Exportar" });
  fora = false;
  assert.ok((await lerCard(real, c.numero)).despacho);
  await minuto(m); await minuto(m);
  await ate(() => m.chamadas.length === 1);
  assert.equal(m.chamadas[0].etapa, "grill");
});

test("two messages on blocked card: one turn at a time, second answered right after first", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let juntos = 0, pico = 0; const soltar = [];
  const m = montar(t, banco, { rodar: async (o) => { juntos++; pico = Math.max(pico, juntos); await new Promise((ok) => soltar.push(ok)); juntos--; return { texto: `resposta ${o.texto.match(/> (.*)/)[1]}`, erro: null }; } });
  const c = await cardEm(m, banco, { estado: "travou", motivo: "freio" });
  await m.esteira.mensagem({ numero: c.numero, texto: "um" }); await ate(() => soltar.length === 1);
  await m.esteira.mensagem({ numero: c.numero, texto: "dois" }); await m.esteira.tique(); await new Promise((r) => setTimeout(r, 50));
  assert.equal(soltar.length, 1, "a segunda espera a primeira acabar");
  soltar[0](); await ate(() => soltar.length === 2); soltar[1](); await m.esteira.ocioso();
  assert.equal(pico, 1);
  assert.deepEqual(m.falas.filter((f) => f.role === "assistant").map((f) => f.texto), ["resposta um", "resposta dois"]);
  assert.equal(m.chamadas.length, 2);
});

test("message tick finds unanswered (dashboard restarted): turn runs apart, without holding dispatcher", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let soltar;
  const m = montar(t, banco, { rodar: async (o) => (o.etapa === "resposta" ? new Promise((ok) => { soltar = () => ok({ texto: "foi o freio", erro: null }); }) : nunca()) });
  const c = await cardEm(m, banco, { estado: "travou", motivo: "freio" });
  await evento(banco, c.numero, "mensagem", { id: "m1", texto: "o que houve?", entregue: false });
  const outro = await cardEm(m, banco);
  await Promise.race([m.esteira.tique(), new Promise((_, nao) => setTimeout(() => nao(new Error("o tique ficou preso na resposta")), 3000))]);
  await ate(() => soltar && m.chamadas.some((x) => x.card.numero === outro.numero));
  soltar(); await ate(async () => (await tipos(banco, c.numero, "respondida")).length === 1);
});

test("blocked card without computer slot: message gets one line only, no other claude opens, answered when slot frees", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let livres = 0;
  const vagas = { livres: () => livres, esperar: () => {}, tentar: () => (livres > 0 ? (livres--, () => { livres++; }) : null) };
  const m = montar(t, banco, { vagas, rodar: async () => ({ texto: "foi o freio", erro: null }) });
  const c = await cardEm(m, banco, { estado: "travou", motivo: "freio" });
  await m.esteira.mensagem({ numero: c.numero, texto: "o que houve?" });
  await m.esteira.ocioso(); await m.esteira.tique(); await m.esteira.tique(); await m.esteira.ocioso();
  assert.equal(m.chamadas.length, 0);
  assert.deepEqual((await tipos(banco, c.numero, "andamento")).map((e) => e.dados.texto), ["Li. Já te respondo."]);
  livres = 1;
  await m.esteira.tique(); await m.esteira.ocioso();
  assert.equal(m.falas.at(-1).texto, "foi o freio");
  assert.equal(livres, 1, "a vaga voltou");
});

test("new card without gh installed: refusal says how to install", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const m = montar(t, banco, { ciclo: { alcancaRepo: async () => ({ erro: "x", dica: "Instale o GitHub CLI." }) } });
  await assert.rejects(m.esteira.criarCard({ pessoa: "gustavo", agente: "dev", repo: "gustavocardoso/x", pedido: "Exportar" }), (e) => e.status === 400 && e.message === "Instale o GitHub CLI.");
});

test("expired Claude login: first card blocks with notice and others of account wait in queue; login back, they move", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let logado = false; const consultas = [];
  const m = montar(t, banco, {
    login: async (o) => { consultas.push(o.conta); return { estado: logado ? "logado" : "expirou" }; },
    rodar: async (o) => (logado || o.card.modelo ? DEV : { erro: "O login do Claude expirou.", fraseDoPainel: true, semLogin: true }),
  });
  const cards = [];
  for (let i = 0; i < 3; i++) cards.push(await cardEm(m, banco));
  const deepseek = await cardEm(m, banco, { modelo: "claude-code-deepseek" });
  for (let i = 0; i < 4; i++) { await m.esteira.tique(); await m.esteira.ocioso(); }
  const estados = async () => Promise.all([...cards, deepseek].map(async (c) => (await lerCard(banco, c.numero)).estado));
  assert.deepEqual(await estados(), ["travou", "na-fila", "na-fila", "pr-pronta"], "o DeepSeek não usa a conta");
  assert.equal((await lerCard(banco, cards[1].numero)).motivo, "login da conta pessoal expirado");
  for (let i = 0; i < 8; i++) await minuto(m);
  assert.deepEqual(await estados(), ["travou", "na-fila", "na-fila", "pr-pronta"]);
  assert.ok(consultas.length >= 1 && consultas.length <= 4, `perguntou ${consultas.length} vezes pelo login`);
  logado = true;
  for (let i = 0; i < 8; i++) { await minuto(m); await m.esteira.ocioso(); }
  assert.deepEqual(await estados(), ["travou", "pr-pronta", "pr-pronta", "pr-pronta"]);
  assert.equal((await lerCard(banco, cards[1].numero)).motivo, null);
});

test("expired login and owner taps Resume on blocked card: account queue moves at once", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let logado = false;
  const m = montar(t, banco, { login: async () => ({ estado: "expirou" }), rodar: async () => { if (logado) return DEV; throw Object.assign(new Error("O login do Claude expirou."), { semLogin: true }); } });
  const [a, b] = [await cardEm(m, banco), await cardEm(m, banco)];
  for (let i = 0; i < 2; i++) { await m.esteira.tique(); await m.esteira.ocioso(); }
  assert.deepEqual([(await lerCard(banco, a.numero)).estado, (await lerCard(banco, b.numero)).estado], ["travou", "na-fila"]);
  logado = true;
  await m.esteira.retomar({ numero: a.numero });
  for (let i = 0; i < 3; i++) { await m.esteira.tique(); await m.esteira.ocioso(); }
  assert.deepEqual([(await lerCard(banco, a.numero)).estado, (await lerCard(banco, b.numero)).estado], ["pr-pronta", "pr-pronta"]);
});

test("Mandar na main with watcher midway: PR own send closed does not cancel card, and CI does not return it to Dev", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let seguir, lidas = 0;
  const m = montar(t, banco, { ciclo: { estadoDaPR: async () => "fechada", mandarNaPadrao: () => new Promise((ok) => { seguir = () => ok({ main: "main", commit: "abc1234", commitInteiro: "a".repeat(40) }); }) },
    github: verde("s1", { get pr() { lidas++; return { estado: "OPEN", sha: "s1", branch: "card-1" }; } }) });
  const c = await cardEm(m, banco, { estado: "pr-pronta", pr: PR });
  await evento(banco, c.numero, "pr", { commit: "s1" });
  const indo = mandar(m, banco, c.numero); await ate(() => seguir);
  const antes = lidas;
  await m.esteira.vigiarFechadas(); await m.esteira.vigiarPRs();
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  assert.equal(lidas, antes, "o vigia não leu a PR");
  seguir();
  assert.equal((await indo).estado, "feito");
});

test("watcher already asking PR when owner tapped Mandar na main: stale answer does not cancel card", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  let responder, seguir;
  const m = montar(t, banco, { github: verde(), ciclo: { estadoDaPR: () => new Promise((ok) => { responder = ok; }), mandarNaPadrao: () => new Promise((ok) => { seguir = () => ok({ main: "main", commit: "abc1234" }); }) } });
  const c = await cardEm(m, banco, { estado: "pr-pronta", pr: PR });
  await evento(banco, c.numero, "pr", { commit: "s1" });
  const vigia = m.esteira.vigiarFechadas(); await ate(() => responder);
  const indo = mandar(m, banco, c.numero); await ate(() => seguir);
  responder("fechada"); await vigia;
  assert.equal((await lerCard(banco, c.numero)).estado, "pr-pronta");
  seguir(); assert.equal((await indo).estado, "feito");
});

test("dashboard fell between push to main and card end: closed PR with code on main becomes feito; without code, cancelado; unknown, waits", { skip: semBanco }, async (t) => {
  const banco = await bancoDeTeste(t, { migrado: true });
  const sha = "b".repeat(40);
  for (const [entrou, estado] of [[async () => ({ commit: sha, main: "main" }), "feito"], [async () => null, "cancelado"], [async () => { throw new Error("sem rede"); }, "pr-pronta"]]) {
    const m = montar(t, banco, { ciclo: { estadoDaPR: async () => "fechada", entrouNaPadrao: entrou } });
    const c = await cardEm(m, banco, { estado: "pr-pronta", pr: PR });
    await m.esteira.vigiarFechadas();
    assert.equal((await lerCard(banco, c.numero)).estado, estado);
    if (estado === "feito") assert.equal((await tipos(banco, c.numero, "entrou")).at(-1).dados.commit, sha);
    await mudar(banco, c.numero, { estado: "feito" });
  }
});
