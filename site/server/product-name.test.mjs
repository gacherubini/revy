// Product is called "Revy Agents"; "Revy" is the agent. Pins what person sees and names that cannot change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RAIZ = join(import.meta.dirname, "..", "..");
const ler = (arquivo) => readFileSync(join(RAIZ, arquivo), "utf8");
const titulos = (pasta) => readdirSync(join(RAIZ, pasta)).filter((f) => f.endsWith(".html"))
  .flatMap((f) => [...ler(`${pasta}/${f}`).matchAll(/<title>([^<]*)<\/title>/g)].map((m) => [f, m[1]]));

test("page titles carry product name", () => {
  for (const [pagina, titulo] of titulos("site/public")) assert.match(titulo, /· Revy Agents$/, pagina);
  for (const [pagina, titulo] of titulos("desktop/pages")) assert.equal(titulo, "Revy Agents", pagina);
  const app = JSON.parse(ler("site/public/manifest.webmanifest"));
  assert.deepEqual([app.name, app.short_name], ["Revy Agents", "Revy Agents"]);
  for (const arquivo of ["site/public/agent.js", "site/public/editor.js", "site/public/memory-list.js", "site/public/routines.js"]) {
    assert.doesNotMatch(ler(arquivo), /· Revy(?! Agents)/, arquivo);
  }
});

// Changing productName changes data folder (%APPDATA%\Revy), executable and Revy.app of who already installed.
test("desktop app shows new name without changing install identity", { skip: !existsSync(join(RAIZ, "desktop")) }, () => {
  const pacote = JSON.parse(ler("desktop/package.json"));
  assert.deepEqual([pacote.productName, pacote.build.productName, pacote.build.appId], ["Revy", "Revy", "com.revy.desktop"]);
  assert.equal(pacote.build.nsis.shortcutName, "Revy Agents");
  assert.match(pacote.build.nsis.uninstallDisplayName, /^Revy Agents /);
  assert.equal(pacote.build.mac.extendInfo.CFBundleDisplayName, "Revy Agents");
});
