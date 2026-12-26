// How much memory V8 may use for new objects in the gateway. gateway.sh calls this before starting it.
//
// Node 24 lets each V8 thread grow two spaces of 64 MB for new objects (--max-semi-space-size), whatever the computer has, and the
// gateway runs about 15 threads. Smaller spaces are cleaned more often, so memory goes down and a little processor time goes up. This is
// not a ceiling: what is still in use moves to the main heap, which stays without a limit of ours, because at that limit the gateway
// dies with everyone's conversations (OpenClaw 2026.9.6 died with 320 MB in the test of 26 Dec 2026).
//
// Measured on Linux with 4 cores and 7 agents, 35 turns, together with MALLOC_ARENA_MAX=2: peak from 2.0-2.2 GB to 1.6-1.7 GB, and
// 45 s later from 1.7 GB to 1.4-1.5 GB. Cleaning went from 1 s to 2.6 s of about 80 s of processor time, with turns within the test's noise.
//
// The size follows the computer: half of its GB, in MB (8 GB: 4; 16 GB: 8; 32 GB: 16), from 4 up to Node's own 64.
// BRAIN_GATEWAY_SEMI_ESPACO_MB chooses another one; 0 leaves Node's.
//
//   node ops/agent/gateway-memory.mjs <openclaw binary>      prints openclaw.mjs's path and node's option, one per line
import { existsSync } from "node:fs";
import { totalmem } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { pacoteDoOpenclaw } from "./config-validator.mjs";

const GB = 1024 ** 3, MENOR = 4, DO_NODE = 64;

// In a container with a memory limit, the limit is the computer. Without one, Node answers 0 or a huge number.
export const memoriaDaMaquina = ({ total = totalmem(), limite = process.constrainedMemory() } = {}) => (limite > 0 ? Math.min(total, limite) : total);

// MB for --max-semi-space-size, or null to leave Node's.
export function semiEspaco({ env = process.env, memoria = memoriaDaMaquina() } = {}) {
  const pedido = (env.BRAIN_GATEWAY_SEMI_ESPACO_MB ?? "").trim();
  if (/^\d{1,4}$/.test(pedido)) return Number(pedido) || null;
  if (pedido) console.error(`aviso: BRAIN_GATEWAY_SEMI_ESPACO_MB=${pedido} não é um número de MB; uso o tamanho desta máquina`);
  // V8 only takes powers of 2. A server sold as 8 GB shows 7.6.
  const mb = Math.max(MENOR, 2 ** Math.round(Math.log2(memoria / GB / 2)));
  return mb < DO_NODE ? mb : null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const mb = semiEspaco(), programa = join(pacoteDoOpenclaw(process.argv[2]), "openclaw.mjs");
    if (mb && existsSync(programa)) console.log(`${programa.replaceAll("\\", "/")}\n--max-semi-space-size=${mb}`);
  } catch (e) {
    console.error(`aviso: o gateway sobe com a memória padrão do Node: ${e.message}`);
  }
}
