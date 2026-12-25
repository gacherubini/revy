// Product is called "Revy Agents"; "Revy" is the agent. Pins what person sees and names that cannot change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RAIZ = join(import.meta.dirname, "..", "..");
const ler = (arquivo) => readFileSync(join(RAIZ, arquivo), "utf8");
const titulos = (pasta) => readdirSync(join(RAIZ, pasta)).filter((f) => f.endsWith(".html"))
  .flatMap((f) => [...ler(`${pasta}/${f}`).matchAll(/<title>([^<]*)<\/title>/g)].map((m) => [f, m[1]]));

test("os títulos de página levam o nome do produto", () => {
  for (const [pagina, titulo] of titulos("site/publico")) assert.match(titulo, /· Revy Agents$/, pagina);
  for (const [pagina, titulo] of titulos("desktop/paginas")) assert.equal(titulo, "Revy Agents", pagina);
  const app = JSON.parse(ler("site/publico/manifest.webmanifest"));
  assert.deepEqual([app.name, app.short_name], ["Revy Agents", "Revy Agents"]);
  for (const arquivo of ["site/publico/agente.js", "site/publico/editor.js", "site/publico/memoria-lista.js", "site/publico/rotinas.js"]) {
    assert.doesNotMatch(ler(arquivo), /· Revy(?! Agents)/, arquivo);
  }
});

// Changing productName changes data folder (%APPDATA%\Revy), executable and Revy.app of who already installed.
test("o app de desktop mostra o nome novo sem mudar a identidade da instalação", { skip: !existsSync(join(RAIZ, "desktop")) }, () => {
  const pacote = JSON.parse(ler("desktop/package.json"));
  assert.deepEqual([pacote.productName, pacote.build.productName, pacote.build.appId], ["Revy", "Revy", "com.revy.desktop"]);
  assert.equal(pacote.build.nsis.shortcutName, "Revy Agents");
  assert.match(pacote.build.nsis.uninstallDisplayName, /^Revy Agents /);
  assert.equal(pacote.build.mac.extendInfo.CFBundleDisplayName, "Revy Agents");
});
