// Language choice on first opening screens, in Chrome: swaps at once, does not lose typed and goes to app.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { encontrarChrome } from "../ops/files/files.mjs";

const CHROME = encontrarChrome(), PAGINAS = join(dirname(fileURLToPath(import.meta.url)), "pages");
let navegador;
after(() => navegador?.close());

async function abrir(t, nome, { idioma = "pt", largura = 1280, altura = 820 } = {}) {
  navegador ??= await chromium.launch({ executablePath: CHROME, headless: true });
  const p = await navegador.newPage({ viewport: { width: largura, height: altura } });
  t.after(() => p.close());
  const erros = [];
  p.on("pageerror", (e) => erros.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") erros.push(m.text()); }); // what CSP bars comes out here
  // preload.cjs bridge, which only Electron sets.
  await p.addInitScript(() => {
    window.pedidos = [];
    window.revy = {
      trocarIdioma: async (i) => { window.pedidos.push(i); return true; }, escolherModo: async () => {}, voltar: async () => {}, pastaPadrao: async () => "C:\\Documentos\\Revy", escolherPasta: async () => null,
      comecarLocal: async () => ({ ok: false, erros: { email: "Confira o e-mail." } }), salvarEndereco: async () => ({ ok: false, erro: "Esse endereço não serve. Use o do seu painel, com https." }),
    };
  });
  await p.goto(`${pathToFileURL(join(PAGINAS, `${nome}.html`)).href}?idioma=${idioma}`);
  return { p, erros, pedidos: () => p.evaluate(() => window.pedidos), opcao: (nome) => p.getByRole("radio", { name: nome, exact: true }) };
}

test("first screen: English switches whole screen at once, tells app and holds after Reload; Português returns same", { skip: !CHROME, timeout: 60000 }, async (t) => {
  const { p, erros, pedidos, opcao } = await abrir(t, "mode"), corpo = () => p.locator("main").innerText(), portugues = await corpo();
  assert.ok(await opcao("Português").isChecked());
  await p.locator(".idioma label", { hasText: "English" }).click();
  assert.equal(await p.locator("h1").innerText(), "Where will Revy Agents run?");
  assert.doesNotMatch(await corpo(), /[ãçé]/);
  assert.equal(await p.locator("html").getAttribute("lang"), "en");
  assert.deepEqual(await p.locator(".idioma span").allInnerTexts(), ["English", "Português"]); // each in own language
  assert.ok(await p.getByRole("group", { name: "Language" }).isVisible());
  assert.deepEqual(await pedidos(), ["en"]);
  await p.reload();
  assert.equal(await p.locator("h1").innerText(), "Where will Revy Agents run?");
  await p.locator(".idioma label", { hasText: "Português" }).click();
  assert.equal(await corpo(), portugues);
  assert.equal(await p.locator("html").getAttribute("lang"), "pt-BR");
  assert.deepEqual(erros, []);
});

test("keyboard: focus starts on mode choice, language one a Tab before, arrows switch", { skip: !CHROME, timeout: 60000 }, async (t) => {
  const { p, pedidos, opcao } = await abrir(t, "mode", { idioma: "en" });
  await p.waitForFunction(() => document.activeElement?.dataset.modo === "local"); // autofocus comes with the first frame, which may be late
  await p.keyboard.press("Shift+Tab");
  assert.ok(await opcao("English").evaluate((e) => e === document.activeElement));
  assert.equal(await p.locator(".idioma :focus-visible + span").evaluate((e) => getComputedStyle(e).outlineStyle), "solid");
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator("h1").innerText(), "Onde o Revy Agents vai rodar?");
  assert.deepEqual(await pedidos(), ["pt"]);
});

test("forms: typed stays, on-screen error switches along", { skip: !CHROME, timeout: 60000 }, async (t) => {
  const { p } = await abrir(t, "local");
  await p.locator("#nome").fill("Ana");
  await p.locator('input[value="completo"]').check();
  await p.locator("#criar").click();
  await p.locator('[data-erro="email"]', { hasText: "Confira o e-mail." }).waitFor();
  await p.locator(".idioma label", { hasText: "English" }).click();
  assert.equal(await p.locator('[data-erro="email"]').innerText(), "Check the email.");
  assert.equal(await p.locator("#nome").inputValue(), "Ana");
  assert.equal(await p.locator("#pasta").inputValue(), "C:\\Documentos\\Revy");
  assert.ok(await p.locator('input[value="completo"]').isChecked());

  const r = await abrir(t, "first");
  await r.p.locator("#endereco").fill("x");
  await r.p.locator("button").click();
  await r.p.locator("#erro", { hasText: "Esse endereço não serve" }).waitFor();
  await r.p.locator(".idioma label", { hasText: "English" }).click();
  assert.match(await r.p.locator("#erro").innerText(), /^That address doesn't work/);
  assert.equal(await r.p.locator("#endereco").getAttribute("placeholder"), "panel.yourcompany.com");
  await r.p.locator(".idioma label", { hasText: "Português" }).click();
  assert.equal(await r.p.locator("#endereco").getAttribute("placeholder"), "painel.suaempresa.com.br");
});

test("address field: name and description for screen readers, in both languages", { skip: !CHROME, timeout: 60000 }, async (t) => {
  const { p, erros } = await abrir(t, "first");
  const field = (name) => p.getByRole("textbox", { name, exact: true });
  const described = (name) => field(name).evaluate((e) => document.getElementById(e.getAttribute("aria-describedby"))?.textContent);
  assert.equal(await described("Endereço do painel"), "Cole o endereço do seu painel, o mesmo que você abre no navegador.");
  await p.locator(".idioma label", { hasText: "English" }).click();
  assert.equal(await described("Dashboard address"), "Paste your dashboard's address, the same one you open in the browser.");
  await p.locator(".idioma label", { hasText: "Português" }).click();
  assert.equal(await field("Endereço do painel").count(), 1);
  assert.deepEqual(erros, []);
});

test("choice does not touch rest of screen, at usual and smallest window", { skip: !CHROME, timeout: 60000 }, async (t) => {
  for (const nome of ["mode", "first", "local"]) for (const [largura, altura] of [[1280, 820], [380, 500]]) for (const idioma of ["pt", "en"]) {
    const { p } = await abrir(t, nome, { idioma, largura, altura });
    const batidas = await p.evaluate(() => {
      const a = document.querySelector(".idioma").getBoundingClientRect(), dentro = a.top >= 0 && a.right <= innerWidth;
      const bate = [...document.querySelectorAll("main > *")].filter((e) => { const b = e.getBoundingClientRect(); return b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top; });
      return { dentro, bate: bate.map((e) => e.outerHTML.slice(0, 60)) };
    });
    assert.deepEqual(batidas, { dentro: true, bate: [] }, `${nome} ${idioma} ${largura}x${altura}`);
  }
});
