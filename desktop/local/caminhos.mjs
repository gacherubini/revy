// Where the pieces going inside the app are (engine, Postgres, git, npm, packaged OpenClaw) and those it puts in the
// data folder.
// Packaged, all is in resources/ (outside asar: programs and scripts another process runs). In
// development, come from the repo: engine is the folder above desktop/, and git comes from `npm run recursos` (on Mac, Postgres
// too). `mingit` is the git folder on both systems: MinGit on Windows, GitHub Desktop's on Mac.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), "..");

export function recursos({ resourcesPath = process.resourcesPath, existe = existsSync, plataforma = process.platform } = {}) {
  const mac = plataforma === "darwin";
  if (resourcesPath && existe(join(resourcesPath, "motor", "package.json"))) {
    return {
      motor: join(resourcesPath, "motor"),
      postgres: join(resourcesPath, "postgres", "bin"),
      mingit: join(resourcesPath, mac ? "git" : "mingit"),
      npm: join(resourcesPath, "npm", "bin", "npm-cli.js"),
      openclaw: join(resourcesPath, "openclaw"),
    };
  }
  return {
    motor: join(DESKTOP, ".."),
    postgres: mac ? join(DESKTOP, "recursos", "postgres", "bin") : join(DESKTOP, "node_modules", "@embedded-postgres", "windows-x64", "native", "bin"),
    mingit: join(DESKTOP, "recursos", mac ? "git" : "mingit"),
    npm: join(DESKTOP, "node_modules", "npm", "bin", "npm-cli.js"),
    openclaw: join(DESKTOP, "recursos", "openclaw"),
  };
}

// What the app keeps in its data folder (userData, or REVY_DADOS in tests). The person's workspace stays outside.
export function pastasDeDados(dados) {
  return {
    banco: join(dados, "banco"),
    runtime: join(dados, "openclaw"),
    claude: join(dados, "claude-code"),
    logs: join(dados, "logs"),
    bin: join(dados, "bin"), // npm and npx calling the app's node
    gh: join(dados, "gh"), // the Developer's GitHub CLI (bin/gh), downloaded when the person signs into GitHub
    ghConfig: join(dados, "gh-config"), // gh login (GH_CONFIG_DIR), of this app only
    navegadores: join(dados, "navegadores"), // QA and agents' Chromium (PLAYWRIGHT_BROWSERS_PATH)
    perfilNavegador: join(dados, "navegador-perfil"), // agents' browser logins (BRAIN_NAVEGADOR_PERFIL), owner only
  };
}

// MinGit's bash: its sh.exe is bash 5; packaging puts a copy named bash.exe (the service's `exec bash`).
export const bashDoMinGit = (mingit) => join(mingit, "usr", "bin", "bash.exe");
export const gitDoMinGit = (mingit, plataforma = process.platform) => (plataforma === "darwin" ? join(mingit, "bin", "git") : join(mingit, "cmd", "git.exe"));
