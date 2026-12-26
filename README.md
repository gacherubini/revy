<h1 align="center">
  <img src="site/public/characters/revy.png" alt="" width="132"><br>
  Revy Agents
</h1>

<p align="center">
  <strong>Ask for a feature in the chat. Get a pull request, planned, built and tested.</strong><br>
  An open source software factory on your own computer, with AI agents for the rest of your day too.
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a>
  &nbsp; · &nbsp;
  <a href="#try-it-with-made-up-data">Try the demo</a>
  &nbsp; · &nbsp;
  <a href="https://revyapp.com.br">Website</a>
  &nbsp; · &nbsp;
  <a href="https://github.com/gacherubini/revy-agents/discussions">Discussions</a>
  &nbsp; · &nbsp;
  <a href="README.pt.md">Português</a>
</p>

<p align="center">
  <img src="docs/media/software-factory.gif" alt="Four requests in the chat, the plan to approve, the board with one column per agent and the finished pull request" width="900"><br>
  <sub>A real run in a sample shop. The waits are sped up.</sub>
</p>

> [!WARNING]
> On Docker, the agents have a shell and it doesn't ask. Your “yes” covers the apps you connect, not commands inside the
> container. [What a command can reach](#security), and how to turn it off.

## Your software factory

Ask for a feature the way you would ask a person.

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/media/task-life-phone.en.webp">
    <img src="docs/media/task-life.en.webp" alt="The life of a task: you ask, the PM plans, the Designer draws, you approve, the Dev builds, the Reviewer checks, the QA tests and you merge. A problem found on the way goes back to the Dev." width="900">
  </picture>
</p>

A team of agents takes it from the request to a pull request in your repository:

1. The **PM** understands the request, asks what is missing and writes a plan. You approve it.
2. The **Designer** draws the screen, when there is one, and the **Dev** writes the code and the tests.
3. The **Reviewer** reads the change and checks its security. The **QA** uses it like a person would.
   What they find goes back to the Dev, and from then on only what changed is read again.
4. The PR waits for you.
5. Once it is on main, **Open the app** starts the result on your computer, so you can try it.

Send as many tasks as you like: they line up, and the board shows who has each one. Ask in the chat why one is taking long, and
the Developer looks it up and answers. It works in any repository you connect, and on the Claude plan you already pay for.

The plan and the code use the task's model. Checking and small corrections run on a lighter one, to spend less of your plan.

## And a team for everything else

The same Revy Agents is an assistant for your day and a team of agents for your company.

<p align="center">
  <img src="docs/media/revy.gif" alt="Revy Agents: the team, a chat about the day, the routines calendar and a new agent" width="900">
</p>

- **Simple to use.** You talk to it. Creating an agent is choosing a template or describing the job, and the screens show one
  thing at a time.
- **Agents with a job.** Create one for finance, one for support, one for your diet. Each has its own accounts, memory and
  character, and they can ask each other for help.
- **Routines.** “Every day at 8, summarize my email.” “When someone opens a PR in this repo, review it.” A calendar shows
  what ran, what failed and what comes next.
- **Memory you can read.** What it learns about you is kept in Markdown files, in a folder that is yours.
- **Any model you have.** Claude with your Pro or Max plan, or DeepSeek and others through OpenCode. Pick the model
  and the effort for each agent.
- **You choose how much it does alone.** Out of the box, an agent asks before it sends an email, creates an event or opens a
  PR. Turn on “Acts on its own” for the ones you trust: they still ask before spending money, deleting something for good or
  touching passwords and access.
- **Connected apps.** Gmail, Calendar, Drive, GitHub, WhatsApp, any MCP server and a browser of its own.
- **More than one person.** One owner and as many people as you want, each with a private area.
- **A spending limit.** Calls per turn, and money per person per day.
- **A Monitor.** What each agent answered, how long it took, how much it used and what failed, with the steps of each answer.

The dashboard and the agents speak English and Portuguese. The desktop app and Docker start in English.
You can switch to Portuguese on the app's first screen, and each person can change theirs in **Settings**.

## Install

You need Git, Docker with Compose 2 (keep Docker Desktop running on Windows and Mac), 4 GB of memory, 8 GB of free disk and
a model:

- a **Claude account** (Pro or Max) is enough for the chat in the dashboard and for the Developer;
- an **OpenCode Go key** is enough for the chat too, and it is what Telegram and routines run on.

Either one gets you started. Composio and GitHub, the other two steps in Setup, can wait.

```sh
git clone https://github.com/gacherubini/revy-agents.git
cd revy-agents
docker compose up -d           # the first time builds the image: about 5 minutes
docker compose logs -f revy    # the address that opens the dashboard. Ctrl+C leaves the log
```

Open the address in the line `to sign in, open:` and connect the model in **Setup**. There is no password on your computer.

### Try it with made-up data

```sh
REVY_DEMO=1 REVY_PORTA=8797 REVY_PORTA_APPS=8798 docker compose -p revy-demo up -d
```

In PowerShell, on Windows:

```powershell
$env:REVY_DEMO="1"; $env:REVY_PORTA="8797"; $env:REVY_PORTA_APPS="8798"; docker compose -p revy-demo up -d
Remove-Item Env:REVY_DEMO, Env:REVY_PORTA, Env:REVY_PORTA_APPS
```

`docker compose -p revy-demo logs -f revy` shows the address to open. It runs next to your own Revy. To delete it: `docker compose -p revy-demo down -v`.

### Desktop app

The installers are in [revy-releases](https://github.com/gacherubini/revy-releases/releases/latest). They aren't signed yet, so
the system warns you the first time.

| | Runs on this computer | Opens a Revy Agents on your server |
| --- | --- | --- |
| Windows | Yes | Yes |
| Mac | Yes, on Apple chips and Intel | Yes |
| Linux | Use Docker | Use the browser |

The first screen asks which of the two you want. To change later, open **Settings › This computer** in the app.

To keep it on all the time, one line installs it on a new Ubuntu server, with HTTPS: [docs/en/where-to-install.md](docs/en/where-to-install.md) has
the three ways to run it, with prices.

Updating, backups, a VPS by hand and your own domain with HTTPS are in [docs/en/docker.md](docs/en/docker.md). To install straight on
your computer, point your code agent at [docs/en/install.md](docs/en/install.md) (in Portuguese, [INSTALAR.md](INSTALAR.md)).

## How it works

```
Telegram / dashboard ──► gateway (OpenClaw) ──► agent ──► tools
                                                  │       (brain MCP, Composio, browser, your MCPs)
                                                  ▼
                                      effect outside the chat?
                                          │            │
                                         no           yes ──► asks for your "yes" ──► you approve ──► runs
                                          ▼
                                       answers
```

- **Engine** (this repo): gateway, MCP servers, dashboard, timer and approvals.
- **Workspace** (a folder on your computer): memory, people, skills, projects and `.env`. Revy Agents creates it on the first start.
  Backing it up to a private repo of yours is optional.

It is Node 24 with no build step, Postgres, OpenClaw and MCP, with plain HTML, CSS and JS in the dashboard. More in
[docs/en/architecture.md](docs/en/architecture.md).

English is the language of this project. The code started in Portuguese, so some names still are, like `esteira` for pipeline: the
[glossary](docs/en/glossary.md) translates them, and [issue #81](https://github.com/gacherubini/revy-agents/issues/81) shows the move to English and how to help.

## Security

The permission model is in [docs/en/architecture.md](docs/en/architecture.md#permission-model). Found a
vulnerability? Follow [SECURITY.md](SECURITY.md) and don't open a public issue.

**On Docker, the agents have a shell, and it doesn't ask.** Your Revy, Claude in the chat and the Developer run commands inside
the container without waiting for your "yes", which covers the tools of your connected apps. A command can reach everything in
the container: Revy's files and keys, the sessions you signed in to, the backups, the internet and the network services of
your computer. It can't reach your computer's folders. Turn it off with `docker compose exec revy revy terminal desligar`
and `docker compose restart revy`; what changes is in
[What the agents can reach](docs/en/docker.md#what-the-agents-can-reach).

## Privacy

Revy Agents has no telemetry. "Continue with Google" is optional and passes through an address of ours that stores nothing. That, and what
the agents send to the model and to the apps you connect, is in the [privacy policy](PRIVACY.md).

## Installer warnings

The installers aren't signed yet, so the first time you open one, Windows and macOS warn that they don't know the publisher.
[How to open it](docs/en/install.md#12-no-terminal-the-revy-agents-app). They are built by
[GitHub Actions](https://github.com/gacherubini/revy-agents/blob/main/.github/workflows/desktop-release.yml) from this repository.

## Contributing

Issues and pull requests are welcome, in English. You don't need to know Portuguese.

- **Something small to start:** the [good first issues](https://github.com/gacherubini/revy-agents/labels/good%20first%20issue) say which file to
  change and how to check it.
- **Something big and fun:** a [pixel office](https://github.com/gacherubini/revy-agents/issues/56) where you watch your agents work, a
  [companion on your desktop](https://github.com/gacherubini/revy-agents/issues/57), [agents on Discord](https://github.com/gacherubini/revy-agents/issues/59)
  and [more like these](https://github.com/gacherubini/revy-agents/labels/help%20wanted).
- **A question or an idea:** the [Discussions](https://github.com/gacherubini/revy-agents/discussions).

[CONTRIBUTING.md](CONTRIBUTING.md) shows how to run it and what a pull request needs.

## License

[MIT](LICENSE). What comes from others, and under which license, is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The names "Revy Agents" and "Revy" aren't part of the license: forks need another name.
