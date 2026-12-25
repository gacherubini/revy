// What is left of the computer now, so the pipeline knows how many `claude` fit at once. Read only, stateless.
//   medirRecursos() -> { livre, total } in bytes, or null if it could not measure (the caller assumes nothing else fits)
//   medirRecursos({ cpu: true }) -> also { nucleos, cpu }: how many processors there are and how much of them is in use (0 to 1, null without a measure)
// Linux: MemAvailable, and what is left to the cgroup limit (container) when it is smaller. macOS: os.freemem does not count what the
// system gives back at once (inactive pages), so vm_stat applies. Windows: os.freemem is already available memory.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";

export const GB = 1024 ** 3;
// Reviewers together (Review and Security): each only reads, without terminal or browser. The reserve is for the dashboard, database and system.
// The two together ask for 3 GB free. Measured on a Windows PC on 23 Dec 2026 (claude 2.1): reviewing a 5-line diff, each reached
// 0.3 GB; three ordinary long sessions reached 0.3, 0.6 and 0.7 GB. The 0.75 is for a big diff. Not measured on Linux yet.
export const POR_REVISOR = 0.75 * GB;
export const RESERVA = 1.5 * GB;
export const cabeMais = (r, n, { cada = POR_REVISOR, reserva = RESERVA } = {}) => Number.isFinite(r?.livre) && r.livre - reserva >= n * cada;

const numero = (t) => { const s = String(t ?? "").trim(); return /^\d+$/.test(s) ? Number(s) : null; };
const campo = (texto, nome) => { const m = new RegExp(`^${nome}:?\\s+(\\d+)`, "m").exec(texto ?? ""); return m ? Number(m[1]) : null; };

// The cgroup memory limit and what of it is in use. The inactive file cache leaves the count: the kernel returns it on its own.
async function doCgroup(ler) {
  for (const [max, uso, stat, nome] of [
    ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory.stat", "inactive_file"],
    ["/sys/fs/cgroup/memory/memory.limit_in_bytes", "/sys/fs/cgroup/memory/memory.usage_in_bytes", "/sys/fs/cgroup/memory/memory.stat", "total_inactive_file"],
  ]) {
    const limite = numero(await ler(max)), usado = numero(await ler(uso));
    if (limite === null || usado === null) continue;
    return { limite, livre: Math.max(0, limite - Math.max(0, usado - (campo(await ler(stat), nome) ?? 0))) };
  }
  return null;
}

const vmStat = () => new Promise((ok) => { execFile("/usr/bin/vm_stat", { timeout: 3000 }, (e, saida) => ok(e ? "" : String(saida))); });

// How much CPU is in use, between two reads of the system counter (os.loadavg is always 0 on Windows).
async function usoDaCpu(so, esperar) {
  const ler = () => so.cpus().reduce((s, c) => { const t = Object.values(c.times).reduce((a, b) => a + b, 0); return { total: s.total + t, parado: s.parado + c.times.idle }; }, { total: 0, parado: 0 });
  const antes = ler();
  await esperar();
  const depois = ler(), total = depois.total - antes.total;
  return total > 0 ? Math.min(1, Math.max(0, 1 - (depois.parado - antes.parado) / total)) : null;
}
// The processors this process may use: the container may have a smaller quota than the machine.
async function nucleosDe(so, plataforma, ler) {
  const todos = so.cpus().length || 1;
  const cota = plataforma === "linux" ? /^(\d+) (\d+)/.exec((await ler("/sys/fs/cgroup/cpu.max")) ?? "") : null;
  return cota ? Math.max(1, Math.min(todos, Math.floor(Number(cota[1]) / Number(cota[2])))) : todos;
}

const UM_SEGUNDO = () => new Promise((ok) => { setTimeout(ok, 1000); });
export async function medirRecursos({ cpu = false, plataforma = process.platform, ler = (p) => readFile(p, "utf8").catch(() => null), rodarVmStat = vmStat, so = os, esperar = UM_SEGUNDO } = {}) {
  try {
    let total = so.totalmem(), livre = so.freemem();
    if (plataforma === "linux") {
      const info = await ler("/proc/meminfo");
      const disponivel = campo(info, "MemAvailable");
      if (disponivel !== null) livre = disponivel * 1024;
      const c = await doCgroup(ler);
      if (c && c.limite < total) { total = c.limite; livre = Math.min(livre, c.livre); }
    } else if (plataforma === "darwin") {
      const t = await rodarVmStat();
      const pagina = Number(/page size of (\d+) bytes/.exec(t)?.[1]);
      const paginas = ["Pages free", "Pages inactive", "Pages speculative", "Pages purgeable"].map((n) => Number(new RegExp(`^${n}:\\s+(\\d+)`, "m").exec(t)?.[1] ?? NaN));
      if (!Number.isFinite(pagina) || !Number.isFinite(paginas[0]) || !Number.isFinite(paginas[1])) return null;
      livre = Math.min(total, pagina * paginas.reduce((s, n) => s + (Number.isFinite(n) ? n : 0), 0));
    }
    if (!Number.isFinite(livre) || !Number.isFinite(total) || total <= 0) return null;
    return { livre, total, ...(cpu && { nucleos: await nucleosDe(so, plataforma, ler), cpu: await usoDaCpu(so, esperar) }) };
  } catch { return null; }
}
