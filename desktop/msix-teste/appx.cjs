// Só para o teste do MSIX (.github/workflows/msix-teste.yml): a config do package.json com o alvo appx.
const { build } = require("../package.json");
const { copyFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");
const depois = require("../depois-de-empacotar.cjs").default;

module.exports = {
  ...build,
  directories: { output: `dist/msix-${process.env.VARIANTE}` },
  extraMetadata: { version: process.env.VERSAO },
  // Na variante ajustada, a cópia node.exe já vai no pacote: a pasta instalada é só leitura.
  afterPack: async (c) => {
    await depois(c);
    const node = join(c.appOutDir, "node.exe");
    if (process.env.VARIANTE !== "cru" && !existsSync(node)) copyFileSync(join(c.appOutDir, "Revy.exe"), node);
  },
  win: { ...build.win, target: "appx" },
  appx: { identityName: "Revy.Teste", applicationId: "Revy", publisher: "CN=RevyTeste", publisherDisplayName: "Revy Teste", displayName: "Revy Agents", artifactName: "Revy-${version}.appx" },
};
