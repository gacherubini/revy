// Puts desktop/recursos/ (engine, git, Postgres, npm, OpenClaw) in the app's resources/. Not extraResources because
// electron-builder removes every node_modules folder there, and engine and npm need theirs. Runs before signing.
const { execFileSync } = require("node:child_process");
const { copyFileSync, cpSync, existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const PASTAS = { win32: ["motor", "mingit", "postgres", "npm", "openclaw"], darwin: ["motor", "git", "postgres", "npm", "openclaw"] };
const ARQUITETURA = { 1: "x64", 3: "arm64" }; // electron-builder's Arch enum

exports.default = async function depoisDeEmpacotar({ appOutDir, electronPlatformName, arch, packager }) {
  const pastas = PASTAS[electronPlatformName];
  if (!pastas) return;
  const origem = join(__dirname, "recursos");
  const mac = electronPlatformName === "darwin";
  const conteudo = mac ? join(appOutDir, `${packager.appInfo.productFilename}.app`, "Contents") : appOutDir;
  if (mac) {
    // recursos/ is of one architecture only: an Intel dmg with Apple-chip binary would open nothing.
    const de = existsSync(join(origem, "arquitetura")) ? readFileSync(join(origem, "arquitetura"), "utf8").trim() : "nenhuma";
    if (de !== ARQUITETURA[arch]) throw new Error(`recursos/ é de ${de} e o app é ${ARQUITETURA[arch]}: rode npm run recursos num Mac dessa arquitetura`);
  }
  for (const pasta of pastas) {
    const de = join(origem, pasta);
    if (!existsSync(de)) throw new Error(`falta recursos/${pasta}: rode npm run recursos`);
    // On Mac there are symlinks (libraries, .bin): without verbatim Node would swap them for this machine's absolute path.
    cpSync(de, join(conteudo, mac ? "Resources" : "resources", pasta), { recursive: true, ...(mac && { verbatimSymlinks: true }) });
  }
  if (!mac) return;
  // The app executable under the name `node`, beside it: with ELECTRON_RUN_AS_NODE it is the services' Node (on Windows the
  // app creates node.exe on opening; here a new file after signing would break it). About 50 KB: the rest is the Framework.
  const node = join(conteudo, "MacOS", "node");
  copyFileSync(join(conteudo, "MacOS", packager.appInfo.productFilename), node);
  // Intel Electron comes unsigned, and codesign refuses the app with an unsigned program beside the main one.
  execFileSync("codesign", ["--force", "--sign", "-", "--timestamp=none", node], { stdio: "inherit" });
};
