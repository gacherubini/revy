# AGENTS.md

For whoever changes this code, a person or a coding agent.

**English is the language of this project:** write new names, comments, tests, docs, commits, issues and pull requests in English.
Don't rename existing code outside the stages of [issue #81](https://github.com/gacherubini/revy-agents/issues/81). Many names are still Portuguese:
[docs/en/glossary.md](docs/en/glossary.md) translates them.

## Two folders

- **Engine** (this repo): the agent gateway (OpenClaw), MCP servers, dashboard, timer and operations.
- **Installing on someone's computer:** follow [INSTALAR.md](INSTALAR.md), or [docs/en/install.md](docs/en/install.md) in English.
- **Workspace** (each installation's private repo): `config/`, `estado/`, `privado/`, `Skills/`, `Projects/`, `.env`.

The engine finds the workspace through `BRAIN_WORKSPACE`. Machine names and enabled modules come from the workspace's
`config/cliente.json`, read by `ops/common/client.mjs`.

## Map

| Folder | What lives there |
|---|---|
| `ops/agent/` | the gateway config, generated from `config/pessoas.json`; agents, delegation, the `brain-tetos` plugin |
| `ops/claude-code/` | runs the official `claude`: one worktree per chat, permissions and git locks |
| `ops/pipeline/` | the Developer agent's pipeline, from request to PR |
| `ops/approval/` | the "yes" before an action with an outside effect; scheduled routines |
| `ops/routines/` | event routines: queue, sources, review delivery |
| `ops/open-source/` | the agent that watches a public GitHub repository: reads what strangers write, with no terminal and no access to the rest |
| `ops/company/` | the knowledge folder: `brain` MCP, proposals, search, memory, git sync |
| `ops/connections/` | Composio, external MCPs, browser |
| `ops/channel/` | Telegram, WhatsApp, notices |
| `ops/people/` | people, owner and team member roles, passwords |
| `ops/docker/` | the image's entry point and service supervisor |
| `ops/operations/` | services, timer, installer, diagnostics, backup, spending |
| `ops/observability/` | one row per answer (table `turnos`), for the Monitor screen |
| `ops/common/` | shared base: roots, database, paths |
| `ops/files/` | generates PDF, HTML, Word, spreadsheets, CSV and presentations from structured content |
| `ops/evals/` | runs evaluation cases against the gateway and saves results in the workspace |
| `ops/skills/` | skill script execution, simulation, backups and permission handling |
| `desktop/` | the Windows and Mac desktop app, which connects to a server or runs locally |
| `landing/` | the public product website in Portuguese and English, built with plain HTML, CSS and JS |
| `site/server/` | the dashboard server, one module per screen |
| `site/public/` | the dashboard's plain HTML, CSS and JS; design rules in `site/DESIGN.md` |
| `signin/` | the Cloudflare Worker that "Continue with Google" passes through; it doesn't run in the installation ([signin/README.md](signin/README.md)) |
| `templates/` | the templates for a new workspace and for the demo |
| `vendor/` | copies of third-party skills, with their licenses and origins |

`ops/operacao/servico.mjs` and `ops/docker/atualizar.sh` only forward installations made before the English names to the new addresses.

Some modules named `prospecting` are empty: they hold the place of an agent that isn't part of this repository. Leave them.

## Test

- `npm ci`, then `node --test <file>`. One file at a time while you work.
- Tests with Postgres need `BRAIN_DB_URL_TESTE`, a database only for tests. Without it they skip.
- Screen tests (`site/server/*-layout.test.mjs`) need Chrome. Without it they skip.

## Rules the tests enforce

- No real person's name in code, tools or screens.
- The client's data comes from `raizDoWorkspace()` and code from `raizDoMotor()`. Never climb folders with `../..`.
- On-screen text is Portuguese inside `tx('...')`, with English in `site/public/languages/en.mjs`.
- Secrets never go in the repo. State files are written with `gravarAtomico`.
- A new module stays behind `modulos.<name>` in `config/cliente.json`, off by default.
