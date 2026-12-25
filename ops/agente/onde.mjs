// Where gateway.sh runs: the workspace, the OpenClaw profile and whether the installation is local (the client's PC).
// A local installation (cliente.json `local: true`) or an engine with estado/instalacao.json does not run on the default profile
// (~/.openclaw): without a profile, it refuses. The usual engine, with neither, stays on the default profile as before.
//
//   node ops/agente/onde.mjs     three lines: workspace (with /), profile, 1|0; refusal on stderr and code 3
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { lerCliente, perfilDoOpenClaw } from "../comum/cliente.mjs";
import { lerInstalacao, raizDoMotor, raizDoWorkspace } from "../comum/raizes.mjs";

export const RECUSA_PERFIL_PADRAO = 'instalação local sem perfil: recuso o perfil padrão do OpenClaw (~/.openclaw). Ponha "perfil" no config/cliente.json do workspace.';

export function ondeRodar({ env = process.env, motor = raizDoMotor() } = {}) {
  const workspace = raizDoWorkspace({ env, motor });
  const cliente = lerCliente(workspace);
  const local = cliente.local === true;
  // Local ignores the shell's BRAIN_PERFIL, which may belong to another brain on the same PC: gateway.sh would write into its config. With
  // BRAIN_CONFIG along, it is the caller (the skills gate, the evals) asking for a disposable profile with a ready config: without
  // it, that config would go to the brain's profile.
  const descartavel = local && env.BRAIN_CONFIG && env.BRAIN_PERFIL;
  const perfil = descartavel || (local ? (cliente.perfil ?? "") : perfilDoOpenClaw({ env, raiz: workspace }));
  if (!perfil && (local || lerInstalacao({ motor }))) throw new Error(RECUSA_PERFIL_PADRAO);
  return { workspace, perfil, local };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let onde;
  try {
    onde = ondeRodar();
  } catch (err) {
    if (err.message !== RECUSA_PERFIL_PADRAO) throw err;
    console.error(err.message);
    process.exit(3);
  }
  process.stdout.write(`${onde.workspace.split(sep).join("/")}\n${onde.perfil}\n${onde.local ? 1 : 0}\n`);
}
