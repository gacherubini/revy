// Separate delegation process: node ops/agent/delegation-process.mjs <request file>
// Runs the agent in its entry, saves the reply and delivers it to the channel if the tool has already stopped waiting.
import { dirname, resolve } from "node:path";
import { rodarDelegacao } from "./delegation.mjs";

const arquivo = process.argv[2];
if (!arquivo) { console.error("uso: delegation-process.mjs <arquivo do pedido>"); process.exit(2); }
// <raiz>/estado/delegacoes/<pessoa>/agentes/<agente>/<id>.pedido.json
const raiz = process.env.BRAIN_WORKSPACE ? resolve(process.env.BRAIN_WORKSPACE) : dirname(dirname(dirname(dirname(dirname(dirname(resolve(arquivo)))))));
try {
  await rodarDelegacao(resolve(arquivo), { raiz });
} catch (err) {
  console.error(err?.message ?? err);
  process.exit(1);
}
