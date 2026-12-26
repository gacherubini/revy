#!/usr/bin/env bash
# Starts the brain gateway on the development machine, or runs an OpenClaw
# command in the same profile.
#
#   ops/agent/gateway.sh                 starts the gateway (stays in the foreground)
#   ops/agent/gateway.sh models list     any openclaw command, in the brain profile
#   ops/agent/gateway.sh --so-config     only generates the profile config and exits (the dashboard chat turn)
#
# The profile config is generated from config/pessoas.json by ops/agent/config.mjs on every startup.
# BRAIN_CONFIG points to a ready config file, which is copied as is instead of generated
# (used in the spike and the evals).
#
# Code comes from the engine (this script's folder, ../..); data and secrets (.env) come from the workspace
# (BRAIN_WORKSPACE, otherwise the engine's estado/instalacao.json, otherwise the same folder). The profile comes from
# BRAIN_PERFIL (ignored in local mode), otherwise from "perfil" in config/cliente.json; state lives in ~/.openclaw-<perfil>, outside the repo.
# Without a profile the default (~/.openclaw) applies, which is refused in local mode (cliente.json "local": true) and
# when the engine has estado/instalacao.json: ops/agent/where.mjs decides. In local mode openclaw is only
# the one from the engine runtime ($MOTOR/runtime), never the one on PATH.
#
# Official outside plugins, installed separately at the same version as the gateway (`gateway.sh plugins install <package>@<version>`):
#   @openclaw/groq-provider@<version>   always
#   @openclaw/parallel-plugin@<version> always (web search without a key). On first install the config still asks for
#                                      the plugin; install with BRAIN_CONFIG_GERAR=0 and without tools.web.search.provider.
#   @openclaw/whatsapp@<version>        only where the whatsapp module is on and someone has a number
set -euo pipefail

MOTOR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

# OpenClaw 2026.9.9 requires Node >= 24.16: the system Node will do.
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>24||(a===24&&b>=16)?0:1)' || { echo "precisa de Node >= 24.16" >&2; exit 1; }

# Workspace, profile and local mode (1|0). Refusing the default profile comes from here, before touching any state.
ONDE="$(node "$MOTOR/ops/agent/where.mjs")" || exit $?
{ read -r WS; read -r PERFIL; read -r LOCAL; } <<< "$ONDE"
WS="$(cd "$WS" && pwd)"
PERFIL_ARGS=()
if [ -n "$PERFIL" ]; then
  PERFIL_ARGS=(--profile "$PERFIL")
  # The children (config.mjs, dashboard, scripts) find the same profile without rereading cliente.json.
  export BRAIN_PERFIL="$PERFIL"
fi

[ -f "$WS/.env" ] || { echo "falta $WS/.env (modelo em $MOTOR/.env.example)" >&2; exit 1; }
# Telegram tokens: .env is the only source. The dashboard inherits the launch environment and passes it to this script; a token
# it kept from before (bot swapped or removed from the screen) must not beat the file.
for V in $(compgen -v | grep '^TELEGRAM_BOT_TOKEN' || true); do unset "$V"; done
# What already came from the environment beats .env: an empty line there (COMPOSIO_MCP_URL=)
# would erase the value the evals pass.
AMBIENTE="$(export -p)"
set -a
# shellcheck disable=SC1091
. "$WS/.env"
set +a
eval "$AMBIENTE"
# CLAUDE_API_KEY is the name used in the pilot's .env; the provider reads ANTHROPIC_API_KEY.
export ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-${CLAUDE_API_KEY:-}}"
: "${OPENCLAW_GATEWAY_TOKEN:?OPENCLAW_GATEWAY_TOKEN vazia no .env}"
# No connected model does not block startup: the dashboard asks to connect one.
node --input-type=module -e 'import { pathToFileURL } from "node:url"; const { credencialDoPrimario } = await import(pathToFileURL(process.argv[1]+"/ops/agent/model.mjs")); const c=credencialDoPrimario(process.argv[2]); if(c.estado==="falta"){console.error(`falta ${c.variavel} para o modelo escolhido`);process.exit(1);} if(c.estado==="nenhuma")console.error("aviso: nenhum modelo conectado; o gateway sobe sem modelo e o painel pede para conectar um");' "$MOTOR" "$WS"

# Path Windows node understands (C:/...). The desktop app's MinGit does not bring cygpath: there the swap is by hand.
paraNode() {
  if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"
  elif [[ "$1" =~ ^/([A-Za-z])(/.*)?$ ]] && [ -n "${WINDIR:-}" ]; then printf '%s:%s\n' "${BASH_REMATCH[1]^^}" "${BASH_REMATCH[2]:-/}"
  else printf '%s\n' "$1"; fi
}
# The opposite, for bash's PATH (C:/x becomes /c/x; with "C:" the ":" would break PATH).
paraBash() {
  if [[ "$1" =~ ^([A-Za-z]):[\\/](.*)$ ]]; then local resto="${BASH_REMATCH[2]//\\//}"; printf '/%s/%s\n' "${BASH_REMATCH[1],,}" "$resto"
  else printf '%s\n' "$1"; fi
}
export BRAIN_MOTOR="$(paraNode "$MOTOR")"
export BRAIN_WORKSPACE="$(paraNode "$WS")"
ESTADO="$(paraNode "$HOME")/.openclaw${PERFIL:+-$PERFIL}"

# Local mode: only the OpenClaw the installer put in the engine, never one from PATH. Outside it, an installation of this
# profile can use its own runtime, without replacing the personal OpenClaw.
# The desktop app keeps OpenClaw in its data folder and says where through BRAIN_RUNTIME.
if [ "$LOCAL" = 1 ]; then
  RUNTIME="$(paraBash "${BRAIN_RUNTIME:-$MOTOR/runtime}")"
  [ -x "$RUNTIME/node_modules/.bin/openclaw" ] || { echo "falta o OpenClaw da instalação em $RUNTIME: rode node ops/operations/install.mjs" >&2; exit 1; }
  PATH="$RUNTIME/node_modules/.bin:$PATH"
elif [ -x "$ESTADO/runtime/node_modules/.bin/openclaw" ]; then
  PATH="$ESTADO/runtime/node_modules/.bin:$PATH"
fi

# Private area of each profile, outside the repo (used by the spike config).
export BRAIN_PRIVADO="$ESTADO/privado"

# OpenClaw's compile cache gains files on every start and nothing deletes them (ops/agent/compile-cache.mjs has the numbers).
# It stays off, except for whoever points NODE_COMPILE_CACHE (environment or .env) at a folder of their own.
[ -n "${NODE_COMPILE_CACHE:-}" ] || export NODE_DISABLE_COMPILE_CACHE=1
# glibc gives each thread its own memory pool, up to 8 per core, and seldom hands them back; the gateway has about 20 threads.
# With 2 pools it holds about 100 MB less, at the same speed (4 cores, Dec 26, 2026). The environment or .env changes the number.
[ "$(uname -s)" != Linux ] || export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"

# The dashboard validator (ops/agent/config-validator.mjs): the environment of `config validate`, in a node that stays open and
# validates the config in use on each request, without starting the CLI again. It does not generate the config: the asker runs --so-config first.
# The config path is the one this script writes, with or without a profile.
if [ "${1:-}" = "--validador" ]; then
  [ -n "$PERFIL" ] && export OPENCLAW_PROFILE="$PERFIL"
  export OPENCLAW_STATE_DIR="$ESTADO" OPENCLAW_CONFIG_PATH="$ESTADO/openclaw.json"
  OPENCLAW_BIN="$(command -v openclaw)" || { echo "não achei o openclaw" >&2; exit 1; }
  exec node "$MOTOR/ops/agent/config-validator.mjs" "$(paraNode "$OPENCLAW_BIN")" "$(paraNode "$WS/.env")"
fi

# The profile config is always the repo's: changes to the config are made in ops/agent/config.mjs
# or in config/pessoas.json. Generates into a temporary file and only then moves it, so a
# node failure does not leave a half-written config.
mkdir -p "$ESTADO"
if [ "${BRAIN_CONFIG_GERAR:-1}" = 0 ]; then
  [ -f "$ESTADO/openclaw.json" ] || { echo "falta config gerada do gateway" >&2; exit 1; }
elif [ -n "${BRAIN_CONFIG:-}" ]; then
  # Ready config: absolute path (the evals', in the engine) or relative to the workspace (the skills gate's).
  case "$BRAIN_CONFIG" in
    /*|[A-Za-z]:*) cp "$BRAIN_CONFIG" "$ESTADO/openclaw.json" ;;
    *) cp "$WS/$BRAIN_CONFIG" "$ESTADO/openclaw.json" ;;
  esac
else
  # The name cannot be TEMP: on Windows that is the temp folder variable, and OpenClaw
  # and npm would start creating folders inside the state (measured on 10 Oct 2026).
  # The brain- prefix tells the temporary apart from an openclaw.json.<something> copy of someone who uses OpenClaw: the installer accepts a
  # profile folder that only has these (ops/operations/install-owners.mjs).
  NOVA="$(mktemp "$ESTADO/openclaw.json.brain-XXXXXX")"
  trap 'rm -f "$NOVA"' EXIT
  node "$MOTOR/ops/agent/config.mjs" --raiz "$BRAIN_WORKSPACE" > "$NOVA"
  # Preserves the install receipts and the OpenClaw revision. Without meta the gateway
  # restores an old config; load.paths must be absolute for plugin discovery, and skills.load.extraDirs
  # too (OpenClaw only expands ~ in it).
  node --input-type=module -e 'import fs from "node:fs"; const [nova,anterior]=process.argv.slice(1); const cfg=JSON.parse(fs.readFileSync(nova,"utf8"));try{const velho=JSON.parse(fs.readFileSync(anterior,"utf8"));if(velho.meta)cfg.meta=velho.meta;if(velho.plugins?.installs)cfg.plugins.installs=velho.plugins.installs;}catch{}const abs=p=>p.replace("${BRAIN_MOTOR}",process.env.BRAIN_MOTOR).replace("${BRAIN_WORKSPACE}",process.env.BRAIN_WORKSPACE);cfg.plugins.load.paths=cfg.plugins.load.paths.map(abs);if(cfg.skills?.load?.extraDirs)cfg.skills.load.extraDirs=cfg.skills.load.extraDirs.map(abs);if(process.env.ANTHROPIC_WORKSPACE_ID)cfg.models.providers.anthropic.headers={"anthropic-workspace-id":"${ANTHROPIC_WORKSPACE_ID}"};fs.writeFileSync(nova,JSON.stringify(cfg,null,2));' "$NOVA" "$ESTADO/openclaw.json"
  # Equal to the one there: do not rewrite. Every dashboard call passes through here, and rewriting
  # the same content made the gateway try to reload the config (13 times in 2 min, 11 Nov 2026).
  if cmp -s "$NOVA" "$ESTADO/openclaw.json"; then rm -f "$NOVA"; else mv "$NOVA" "$ESTADO/openclaw.json"; fi
fi

# Only the config: the dashboard, before each chat turn, which it sends straight to the gateway over WebSocket. Generates and exits, without
# starting the OpenClaw CLI (about 4 s and 200 MB per turn, measured on the VPS on 20 Dec 2026).
if [ "${1:-}" = "--so-config" ]; then exit 0; fi

if [ $# -eq 0 ]; then
  # Only on gateway startup, so as not to clutter every command's stderr.
  # The fallback does not block startup, but without the key it does not exist: provider down = silent agent.
  [ -n "${GROQ_API_KEY:-}" ] || echo "aviso: GROQ_API_KEY vazia no .env, áudio não será transcrito" >&2
  [ -n "${DEEPSEEK_API_KEY:-}" ] || echo "aviso: DEEPSEEK_API_KEY vazia no .env, o gateway sobe sem reserva de modelo" >&2
  # Reinstalling OpenClaw undoes the deepseek-v4.1-flash patch; reapply before starting.
  OPENCLAW_BIN="$(command -v openclaw || true)"
  if [ -n "$OPENCLAW_BIN" ]; then
    PASTA_BIN="$(dirname "$OPENCLAW_BIN")"
    command -v cygpath >/dev/null 2>&1 && PASTA_BIN="$(cygpath -m "$PASTA_BIN")"
    node "$MOTOR/ops/agent/openclaw-patch.mjs" "$PASTA_BIN" || true
    [ -n "${NODE_COMPILE_CACHE:-}" ] || node "$MOTOR/ops/agent/compile-cache.mjs" "$(paraNode "$OPENCLAW_BIN")" || true
  fi
  # A gateway killed in the middle of startup leaves ownerless locks (this one would wait up to 5 minutes for them) or the state
  # database with a half write (this one would never start).
  node "$MOTOR/ops/agent/plugins-lock.mjs" "$ESTADO" || true
  # V8 gets less room for new objects, by the computer's memory (gateway-memory.mjs). Straight to node, not through NODE_OPTIONS,
  # which every process the gateway starts would inherit. Without an answer, openclaw starts as it always did.
  PARTIDA=""
  [ -z "$OPENCLAW_BIN" ] || PARTIDA="$(node "$MOTOR/ops/agent/gateway-memory.mjs" "$(paraNode "$OPENCLAW_BIN")" || true)"
  { read -r PROGRAMA && read -r OPCAO; } <<< "$PARTIDA" || true
  if [ -n "${PROGRAMA:-}" ] && [ -n "${OPCAO:-}" ]; then
    exec node "$OPCAO" "$PROGRAMA" ${PERFIL_ARGS[@]+"${PERFIL_ARGS[@]}"} gateway
  fi
  exec openclaw ${PERFIL_ARGS[@]+"${PERFIL_ARGS[@]}"} gateway
fi
# The Mac's bash 3.2 treats an empty list as an unset variable: hence the ${...+...}.
exec openclaw ${PERFIL_ARGS[@]+"${PERFIL_ARGS[@]}"} "$@"
