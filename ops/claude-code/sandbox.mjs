// Does the Claude Code sandbox (bubblewrap on Linux) exist here? Only the agent restricted to some projects uses it
// (ops/empresa/projetos-do-agente.mjs): without it, Bash would read the whole disk, so the restricted one is left without Bash.
import { spawnSync } from "node:child_process";
import { readdirSync, realpathSync, rmSync, rmdirSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";

// Start a real bwrap, and not just find the binary: container and AppArmor leave the program installed and refuse the namespace.
export function sondarSandbox({ plataforma = process.platform, rodar = spawnSync } = {}) {
  if (plataforma !== "linux") return false;
  const ok = (bin, args) => { try { const r = rodar(bin, args, { stdio: "ignore", timeout: 10_000 }); return r.status === 0 && !r.error; } catch { return false; } };
  return ok("socat", ["-V"]) && ok("bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--unshare-net", "--tmpfs", "/tmp", "true"]);
}

// One probe per process: the machine does not gain a sandbox midway.
let sabido = null;
export const temSandbox = () => (sabido ??= sondarSandbox());

// A node installed inside home (nvm, fnm, asdf), which the box hides: the version folder, which only has node. Outside that format,
// nothing: reopening a bigger home folder would open what is in it.
export function nodeDaHome({ node = process.execPath, casa = homedir() } = {}) {
  try {
    const pasta = dirname(dirname(realpathSync(node))), dentro = pasta.startsWith(realpathSync(casa) + sep);
    return dentro && /^v?\d+(\.\d+)*$|^installation$/.test(basename(pasta)) ? pasta : null;
  } catch { return null; }
}

// Names Claude Code protects in the working folder. What does not exist it creates empty, to mount the lock on top, and removes when the
// command ends. What is left over (the turn may have been killed midway) would go into the server commit.
export const DA_CAIXA = Object.freeze([".gitconfig", ".gitmodules", ".bashrc", ".bash_profile", ".zshrc", ".zprofile", ".profile", ".ripgreprc", ".mcp.json", ".vscode", ".idea", ".claude", "HEAD", "objects", "refs", "hooks", "config"]);
const QUARENTENA = /^\.git\.claude-sandbox-quarantine-[0-9a-f]+$/; // the .git it does not recognize goes aside
/** Removes the box leftovers from `cwd`. `rastreados`: the files with these names git already has, and which really stay empty. */
export function tirarSobrasDaCaixa(cwd, rastreados = []) {
  const itens = (pasta) => { try { return readdirSync(pasta, { withFileTypes: true }); } catch { return []; } };
  const tirarVazio = (i, rel) => {
    const f = join(cwd, rel);
    if (i.isDirectory()) { try { rmdirSync(f); } catch { /* it has something inside: stays */ } }
    else if (i.isFile() && !rastreados.includes(rel) && statSync(f).size === 0) unlinkSync(f);
  };
  for (const i of itens(cwd)) {
    if (QUARENTENA.test(i.name)) { rmSync(join(cwd, i.name), { recursive: true, force: true }); continue; }
    if (!DA_CAIXA.includes(i.name)) continue;
    if (i.name === ".claude" && i.isDirectory()) {
      rmSync(join(cwd, ".claude", ".cc-writes"), { recursive: true, force: true }); // its scratch folder
      for (const d of itens(join(cwd, ".claude"))) tirarVazio(d, `.claude/${d.name}`); // here its list of names grows with every version
    }
    tirarVazio(i, i.name);
  }
}
