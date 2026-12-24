// Só para o teste do MSIX (.github/workflows/msix-teste.yml): a config do package.json com o alvo appx.
const { build } = require("../package.json");
const { cpSync } = require("node:fs");
const { join } = require("node:path");
const depois = require("../depois-de-empacotar.cjs").default;

module.exports = {
  ...build,
  directories: { output: `dist/msix-${process.env.VARIANTE}` },
  extraMetadata: { version: process.env.VERSAO },
  // Sonda: a cópia node.exe dentro do pacote. Ajustada (c, d): um Node de verdade, que o app copia para fora do pacote.
  afterPack: async (c) => {
    await depois(c);
    if (process.env.VARIANTE === "a") cpSync(join(c.appOutDir, "Revy.exe"), join(c.appOutDir, "node.exe"));
    else cpSync(process.execPath, join(c.appOutDir, "resources", "node-real", "node.exe"));
  },
  win: { ...build.win, target: "appx" },
  appx: { identityName: "Revy.Teste", applicationId: "Revy", publisher: "CN=RevyTeste", publisherDisplayName: "Revy Teste", displayName: "Revy Agents", artifactName: "Revy-${version}.appx" },
};
