// Roda dentro do app (pelo inspetor), com `qual` = o nome da sonda. Devolve "ok: ..." ou "FALHOU ...".
const cp = nativo("child_process"), fs = nativo("fs"), R = process.resourcesPath;
const git = R + "\\mingit\\cmd\\git.exe", node = process.execPath.replace(/Revy\.exe$/, "node.exe"), pgbin = R + "\\postgres\\bin\\";
const r = (c, a) => {
  try { return "ok: " + cp.execFileSync(c, a, { encoding: "utf8", timeout: 60000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } }).trim().split("\n")[0]; }
  catch (e) { return "FALHOU: " + String(e.stderr || e.message).trim().slice(0, 200); }
};
const js = (c) => `console.log(require("child_process").execSync(${JSON.stringify(c)}).toString())`;
const u = electron.app.getPath("userData"), d = u + "\\sonda-pg";
if (qual === "app > git do pacote") return r(git, ["--version"]);
if (qual === "app > cmd > git do pacote") return r("cmd.exe", ["/d", "/c", git, "--version"]);
if (qual === "app > cmd > cmd > git do pacote") return r("cmd.exe", ["/d", "/c", "cmd", "/d", "/c", git, "--version"]);
if (qual === "app > node.exe do pacote") return r(node, ["-v"]);
if (qual === "app > node.exe > cmd > node.exe do pacote") return r(node, ["-e", js(`"${node}" -v`)]);
if (qual === "app > bash > git do pacote") return r(R + "\\mingit\\usr\\bin\\bash.exe", ["-c", `'${git.replaceAll("\\", "/")}' --version`]);
if (qual === "app > initdb (Postgres)") {
  const x = cp.spawnSync(pgbin + "initdb.exe", ["-D", d, "-U", "brain", "-A", "trust", "-E", "UTF8"], { encoding: "utf8", timeout: 120000, windowsHide: true });
  return (x.status === 0 ? "ok: " : `FALHOU (${x.status}): `) + String(x.stderr || x.stdout).trim().slice(-400);
}
if (qual === "app > pg_ctl start (Postgres de pé)") {
  const x = cp.spawnSync(pgbin + "pg_ctl.exe", ["start", "-D", d, "-l", u + "\\sonda-pg.log", "-o", "-p 5499", "-w", "-t", "60"], { stdio: "ignore", timeout: 90000, windowsHide: true });
  const q = r(pgbin + "pg_isready.exe", ["-p", "5499"]);
  let log = "";
  try { log = fs.readFileSync(u + "\\sonda-pg.log", "utf8").slice(-400); } catch {}
  cp.spawnSync(pgbin + "pg_ctl.exe", ["stop", "-D", d, "-m", "fast"], { stdio: "ignore", timeout: 60000 });
  return (x.status === 0 ? "ok: " : `FALHOU (${x.status}): `) + q + " | " + log;
}
