// OpenClaw state folder and its profile. No side effects, so the plugin and the test
// can import it without loading the rest. OpenClaw's default profile is ~/.openclaw (profile ""); only
// BRAIN_PERFIL asks for another, never assume a name.
import { join } from "node:path";

export function pastaDoEstado(env, casa) {
  if (env.OPENCLAW_STATE_DIR) return env.OPENCLAW_STATE_DIR;
  return join(casa, env.BRAIN_PERFIL ? `.openclaw-${env.BRAIN_PERFIL}` : ".openclaw");
}

export function perfilDoEstado(pasta) {
  const nome = pasta.split(/[\\/]/).filter(Boolean).pop() || "";
  return nome.replace(/^\.openclaw-?/, "");
}
