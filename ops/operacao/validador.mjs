// The dashboard side of the validator that stays open (ops/agente/validador-config.mjs, through `gateway.sh --validador`): one
// process per dashboard, opened when the screen that saves an agent opens (`aquecer`) or on the first request, and closed after
// `ociosoMs` without use (some 300 MB while open). Requests go one at a time.
//
// `validar()` resolves with the accepted validation response, rejects with `recusada: true` when OpenClaw refused the
// config, and with `indisponivel: true` when it could not validate here (validator does not start, fell, timed out, or
// .env/OpenClaw changed since start): then the requester validates through the CLI, as before.
// `jaValidada()`: the config in use and .env are the same as the last accepted validation (sha256 of both).
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ambienteComRaizes, scriptDoMotor } from "../comum/raizes.mjs";
import { MARCA } from "../agente/validador-config.mjs";

export const OCIOSO_MS = 10 * 60_000;
const PRAZO_MS = 120_000;
const hash = (texto) => createHash("sha256").update(texto).digest("hex");
const lerOuNada = (arquivo) => { try { return readFileSync(arquivo, "utf8"); } catch { return null; } };
const indisponivel = (motivo) => Object.assign(new Error(`validador indisponível: ${motivo}`), { indisponivel: true });

const GATEWAY_SH = scriptDoMotor("ops/agente/gateway.sh", { barra: true });
const abrirPeloGateway = (raiz) => spawn("bash", [GATEWAY_SH, "--validador"], { cwd: raiz, env: ambienteComRaizes(raiz), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });

export function criarValidador({ raiz, ociosoMs = OCIOSO_MS, prazoMs = PRAZO_MS, abrir = () => abrirPeloGateway(raiz) } = {}) {
  let filho = null, relogio = null, seq = 0, fila = Promise.resolve(), aceita = null;
  // The requests waiting for an answer, per process: one leaving only drops its own.
  const esperandoDe = new WeakMap();
  const largar = (f, motivo) => { const esperando = esperandoDe.get(f); for (const p of esperando.values()) { clearTimeout(p.prazo); p.reject(indisponivel(motivo)); } esperando.clear(); };
  // Closes through stdin (the validator exits by itself; on Windows killing bash does not kill its node) and only then kills.
  function fechar() {
    clearTimeout(relogio);
    const f = filho; filho = null;
    if (!f) return;
    try { f.stdin.end(); } catch { /* already closed */ }
    setTimeout(() => { try { f.kill(); } catch { /* already exited */ } }, 5000).unref();
    largar(f, "fechado");
  }
  const adiarFechamento = () => { clearTimeout(relogio); relogio = setTimeout(fechar, ociosoMs); relogio.unref(); };

  function abrirSeFechado() {
    if (filho) return filho;
    const f = abrir(); filho = f;
    const esperando = new Map(); esperandoDe.set(f, esperando);
    let resto = "", erros = "";
    f.stdout.setEncoding("utf8");
    f.stdout.on("data", (d) => {
      resto += d;
      for (let i; (i = resto.indexOf("\n")) >= 0;) {
        const linha = resto.slice(0, i).replace(/\r$/, ""); resto = resto.slice(i + 1);
        if (!linha.startsWith(MARCA)) continue;
        let r; try { r = JSON.parse(linha.slice(MARCA.length)); } catch { continue; }
        const p = esperando.get(r.id);
        if (p) { esperando.delete(r.id); clearTimeout(p.prazo); p.resolve(r); }
      }
    });
    f.stderr.setEncoding("utf8");
    f.stderr.on("data", (d) => { erros = (erros + d).slice(-2000); });
    f.stdin.on("error", () => {});
    const saiu = () => { if (filho === f) { filho = null; clearTimeout(relogio); } largar(f, erros.trim().split("\n").pop() || "o validador saiu"); };
    f.on("exit", saiu); f.on("error", saiu);
    // The dashboard does not wait for the validator to exit.
    f.unref?.(); for (const s of [f.stdin, f.stdout, f.stderr]) s?.unref?.();
    return f;
  }

  function pedir() {
    const f = abrirSeFechado(), id = ++seq, esperando = esperandoDe.get(f);
    return new Promise((resolve, reject) => {
      const prazo = setTimeout(() => { esperando.delete(id); reject(indisponivel("passou do prazo")); if (filho === f) fechar(); }, prazoMs);
      // The deadline is ref'd: while there is a request waiting, the process does not exit (the validator and pipes do not hold the dashboard).
      esperando.set(id, { resolve, reject, prazo });
      f.stdin.write(JSON.stringify({ id }) + "\n");
    });
  }

  async function validarAgora() {
    adiarFechamento();
    let r;
    try { r = await pedir(); } finally { if (filho) adiarFechamento(); }
    if (r.velho) { fechar(); throw indisponivel(r.erro ?? "o .env ou o OpenClaw mudaram"); }
    if (!r.ok) { aceita = null; throw Object.assign(new Error(r.erro || "config recusada"), { recusada: true }); }
    aceita = { caminho: r.caminho, config: r.config, arquivoEnv: r.arquivoEnv, env: r.env };
    return r;
  }

  const validar = () => { const vez = fila.then(validarAgora); fila = vez.catch(() => {}); return vez; };

  return {
    validar,
    jaValidada() {
      if (!aceita) return false;
      const config = lerOuNada(aceita.caminho), env = lerOuNada(aceita.arquivoEnv);
      return config !== null && hash(config) === aceita.config && hash(env ?? "") === aceita.env;
    },
    // The screen that saves an agent opened: starts the validator (and validates the config in use) so saving finds everything loaded.
    aquecer() { if (filho) adiarFechamento(); else { abrirSeFechado(); validar().catch(() => {}); } },
    parar: fechar,
    get aberto() { return filho !== null; },
  };
}
