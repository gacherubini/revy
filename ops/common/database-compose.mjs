// The docker compose for the brain's Postgres. Kept outside database.mjs, which imports pg: --atualizar and --desinstalar must be able to open
// with an empty node_modules, after an npm ci cut off halfway.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const COMPOSE = join(dirname(fileURLToPath(import.meta.url)), "database", "compose.yml");

// The compose project name (and the container's, <project>-banco-1) comes only from config/cliente.json. It goes as
// BRAIN_DB_PROJETO in the environment, which beats --env-file; compose.yml refuses to start without it.
// A COMPOSE_PROJECT_NAME in the .env would still beat both: `fixarProjeto` adds -p, which beats everything. The local install uses it.
const comandoDoCompose = ({ workspace, projeto, fixarProjeto = false }, fim) => ({
  args: ["compose", ...(fixarProjeto ? ["-p", projeto] : []), "--env-file", join(workspace, ".env"), "-f", COMPOSE, ...fim],
  env: { BRAIN_DB_PROJETO: projeto },
});

export const comandoDeSubir = ({ workspace, projeto, fixarProjeto }) => comandoDoCompose({ workspace, projeto, fixarProjeto }, ["up", "-d"]);

// Stops the container and keeps the data; with `apagarVolume`, removes the container and the data volume.
export const comandoDeParar = ({ workspace, projeto, apagarVolume = false }) => comandoDoCompose({ workspace, projeto, fixarProjeto: true }, apagarVolume ? ["down", "-v"] : ["stop"]);
