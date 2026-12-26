import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { CAMINHO_TEMPORARIO, basesDasTemporarias, criarTemporaria, varrerTemporarias } from "./temporary.mjs";

const MODULO = new URL("./temporary.mjs", import.meta.url).href;
function base(t) {
  const pasta = mkdtempSync(join(tmpdir(), "bt-"));
  t.after(() => rmSync(pasta, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }));
  return pasta;
}
const NINGUEM = () => false;
// A number no process has: the one of a process that already ended.
const pidMorto = () => spawnSync(process.execPath, ["-e", "0"]).pid;

test("where the folder is born: on disk when the system's one is a RAM disk, otherwise where it was", () => {
  const linux = (montagens, sistema = "/tmp") => basesDasTemporarias({ plataforma: "linux", sistema, montagens: () => montagens });
  const raiz = "/dev/sda1 / ext4 rw,relatime 0 0\n", ram = "tmpfs /tmp tmpfs rw,nosuid 0 0\n";
  assert.deepEqual(linux(raiz + ram), ["/var/tmp", "/tmp"]);
  assert.deepEqual(linux(raiz), ["/tmp"]);
  assert.deepEqual(linux(""), ["/tmp"], "without /proc it stays as it was");
  assert.deepEqual(linux(`${raiz}${ram}tmpfs /var/tmp tmpfs rw 0 0\n`), ["/tmp"], "/var/tmp is memory too");
  assert.deepEqual(linux(`${raiz}${ram}/dev/sdb1 /var ext4 rw,noexec 0 0\n`), ["/tmp"], "a test binary would not run there");
  assert.deepEqual(linux(raiz + ram, "/tmp/revy-12-abcdef"), ["/var/tmp", "/tmp/revy-12-abcdef"]);
  assert.deepEqual(linux(raiz + ram, "/var/tmp/revy-12-abcdef"), ["/var/tmp/revy-12-abcdef"], "a run inside another stays inside it");
  assert.deepEqual(linux(`${raiz}tmpfs /tmpo tmpfs rw 0 0\n`), ["/tmp"]);
  const doMac = "/var/folders/ab/cdefghijklmnopqrstuvwxyz012345/T";
  assert.deepEqual(basesDasTemporarias({ plataforma: "darwin", sistema: doMac }), ["/private/tmp", doMac]);
  assert.deepEqual(basesDasTemporarias({ plataforma: "darwin", sistema: "/private/tmp/revy-1-abcdef" }), ["/private/tmp/revy-1-abcdef"]);
  assert.deepEqual(basesDasTemporarias({ plataforma: "win32", sistema: "C:\\Temp" }), ["C:\\Temp"]);
});

test("the path leaves room for a socket: Chrome's, the longest seen, still fits", { skip: process.platform === "win32" }, () => {
  const chrome = "/org.chromium.Chromium.abcdef/SingletonSocket";
  for (const b of ["/var/tmp", "/private/tmp"]) assert.ok(`${b}/revy-4194304-abcdef/cc-abcdef${chrome}`.length < 104);
});

test("its own folder, private, in the variables of each system, and gone after `apagar`", async (t) => {
  const b = base(t), a = criarTemporaria({ bases: [b], plataforma: "linux" }), c = criarTemporaria({ bases: [b], plataforma: "win32" });
  assert.notEqual(a.pasta, c.pasta);
  assert.deepEqual(a.env, { TMPDIR: a.pasta }); assert.deepEqual(c.env, { TEMP: c.pasta, TMP: c.pasta });
  if (process.platform !== "win32") assert.equal(statSync(a.pasta).mode & 0o777, 0o700);
  mkdirSync(join(a.pasta, "x", "y"), { recursive: true }); writeFileSync(join(a.pasta, "x", "y", "z"), "1");
  assert.equal(await a.apagar(), true); assert.equal(await a.apagar(), true, "twice does no harm"); await c.apagar();
  assert.deepEqual(readdirSync(b), []);
});

test("no folder can be created: the run goes on with the system's", async (t) => {
  const b = base(t), nada = criarTemporaria({ bases: [join(b, "nao-existe")] });
  assert.equal(nada.pasta, null); assert.deepEqual(nada.env, {}); assert.equal(await nada.apagar(), false);
  const a = criarTemporaria({ bases: [join(b, "nao-existe"), b] });
  assert.equal(dirname(a.pasta), b, "the second place serves");
  await a.apagar();
});

test("the same session gets the same name again, and another one while it is in use", async (t) => {
  const b = base(t), um = criarTemporaria({ chave: "a1b2c3", bases: [b] }), junto = criarTemporaria({ chave: "a1b2c3", bases: [b] });
  assert.equal(basename(um.pasta), `revy-${process.pid}-a1b2c3`); assert.notEqual(junto.pasta, um.pasta);
  await um.apagar(); await junto.apagar();
  const dois = criarTemporaria({ chave: "a1b2c3", bases: [b] });
  assert.equal(dois.pasta, um.pasta);
  await dois.apagar();
  const torta = criarTemporaria({ chave: "../../x", bases: [b] });
  assert.equal(dirname(torta.pasta), b);
  await torta.apagar();
});

test("symbolic links go, what they point to stays, inside the folder and in its place", async (t) => {
  const b = base(t), fora = base(t);
  mkdirSync(join(fora, "docs")); writeFileSync(join(fora, "docs", "carta.txt"), "minha");
  const a = criarTemporaria({ bases: [b] });
  symlinkSync(join(fora, "docs"), join(a.pasta, "atalho"), "junction");
  if (process.platform !== "win32") symlinkSync(join(fora, "docs", "carta.txt"), join(a.pasta, "arquivo"));
  assert.equal(await a.apagar(), true); assert.equal(existsSync(a.pasta), false);
  assert.equal(readFileSync(join(fora, "docs", "carta.txt"), "utf8"), "minha");
  // Swapped by a link while it ran, or planted with our name: nothing is deleted through it.
  const trocada = criarTemporaria({ bases: [b] });
  rmSync(trocada.pasta, { recursive: true }); symlinkSync(join(fora, "docs"), trocada.pasta, "junction");
  assert.equal(await trocada.apagar(), false);
  symlinkSync(join(fora, "docs"), join(b, `revy-${pidMorto()}-abcdef`), "junction");
  assert.equal(await varrerTemporarias({ bases: [b], vivo: NINGUEM }), 0);
  assert.equal(readFileSync(join(fora, "docs", "carta.txt"), "utf8"), "minha");
});

test("a folder without write permission goes too, and the link inside it keeps the target's permission", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async (t) => {
  const b = base(t), fora = base(t), a = criarTemporaria({ bases: [b] }), presa = join(a.pasta, "presa");
  mkdirSync(join(presa, "dentro"), { recursive: true }); writeFileSync(join(presa, "dentro", "x"), "1"); symlinkSync(fora, join(presa, "fora"));
  chmodSync(fora, 0o755); chmodSync(join(presa, "dentro"), 0o500); chmodSync(presa, 0o500);
  assert.equal(await a.apagar(), true); assert.equal(existsSync(a.pasta), false);
  assert.equal(statSync(fora).mode & 0o777, 0o755);
});

test("the dashboard died in the middle: the next start deletes its folder, and none while it lived", async (t) => {
  const b = base(t);
  const filho = spawn(process.execPath, ["--input-type=module", "-e", `import { criarTemporaria } from ${JSON.stringify(MODULO)}; import { writeFileSync } from "node:fs";
    const a = criarTemporaria({ bases: [process.argv[1]] }); writeFileSync(a.pasta + "/x", "1"); console.log(a.pasta); setInterval(() => {}, 1000);`, b], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => filho.kill("SIGKILL"));
  const pasta = await new Promise((ok) => filho.stdout.once("data", (d) => ok(String(d).trim())));
  assert.equal(await varrerTemporarias({ bases: [b] }), 0); assert.equal(existsSync(join(pasta, "x")), true, "its owner is alive");
  const morreu = new Promise((ok) => filho.once("exit", ok));
  filho.kill("SIGKILL"); await morreu;
  assert.equal(existsSync(pasta), true, "a crash leaves it");
  assert.equal(await varrerTemporarias({ bases: [b] }), 1); assert.equal(existsSync(pasta), false);
});

test("the sweep only touches our name, never what is in use, and does not trust an old number", async (t) => {
  const b = base(t), agora = Date.now(), criar = (nome, dias = 0) => { mkdirSync(join(b, nome)); const s = (agora - dias * 86_400_000) / 1000; utimesSync(join(b, nome), s, s); };
  const emUso = criarTemporaria({ bases: [b] });
  for (const nome of ["revy-12-abcdef", `revy-${process.pid}-antiga`, "revy-1-abc", "brain-abcdef", "agentes-abcdef", "meu-revy-12-abcdef", "revy-x-abcdef"]) criar(nome, 30);
  criar("revy-77-abcdef"); criar("revy-77-velhas", 4);
  writeFileSync(join(b, "revy-12-arquiv"), "um arquivo");
  assert.equal(await varrerTemporarias({ bases: [b, b, join(b, "nao-existe")], agora, vivo: (pid) => pid === 77 }), 3);
  assert.deepEqual(readdirSync(b).sort(), [basename(emUso.pasta), "agentes-abcdef", "brain-abcdef", "meu-revy-12-abcdef", "revy-1-abc", "revy-12-arquiv", "revy-77-abcdef", "revy-x-abcdef"].sort());
  await emUso.apagar();
});

test("the path in a text: the part that changes at each run comes out", () => {
  const sem = (s) => s.replace(CAMINHO_TEMPORARIO, "");
  assert.equal(sem("ENOENT: open '/var/tmp/revy-81-a1B2c3/loja-x9/pedido.json'"), "ENOENT: open ''");
  assert.equal(sem("em C:\\Temp\\revy-81-a1B2c3\\x falhou"), "em  falhou");
  assert.equal(sem("open '/srv/app/x'"), "open '/srv/app/x'");
});
