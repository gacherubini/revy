# Glossary

*[Em português](../glossario.md)*

The code and the commits use Portuguese words for the product's concepts. One line each; the details are in the file shown.

| Term in the code | In English | What it means | Where |
|---|---|---|---|
| **motor** | engine | This repo: the same code for every installation. | `AGENTS.md` |
| **workspace** | workspace | An installation's data repo (config, people, skills, projects, `.env`). | `ops/common/roots.mjs` |
| **Revy Agents** | Revy Agents | The product; "Revy" for short. | `README.md` |
| **Revy** | Revy | Each person's default agent; it always exists. | `ops/agent/agents.mjs` |
| **dono** | owner | The person with `dono: true`. One per installation. Approves actions. | `ops/people/person.mjs` |
| **colaborador** | team member | Anyone registered who isn't the owner. | `ops/people/person.mjs` |
| **agente** | agent | A person's persona, with its own job and accounts (`financas`, `vendas`...). | `config/agentes.json` |
| **dona** (of an account) | account owner | Whose Composio account it is: `"empresa"` ("Team", can reach team members through agents) or the owner ("Only mine", never leaves them). | `ops/connections/composio-owners.mjs` |
| **entrada** | entry | The id the gateway uses for an agent: `person` (Revy) or `person--agent`. | `ops/agent/agents.mjs` |
| **brain** | brain | The knowledge folder the agent reads and proposes changes to. Also the engine's old name. | `ops/company/brain.mjs` |
| **proposta** | proposal | A change to the brain suggested by the agent; it only goes in after a "yes". | `ops/company/queue.mjs` |
| **"sim"** | "yes" | The owner's approval before an action with an effect outside the chat. | `ops/approval/approval.mjs` |
| **rotina** | routine | A scheduled task the agent runs on time. | `ops/approval/routines.mjs` |
| **módulo** | module | A piece you turn on in `modulos` in `config/cliente.json`; off by default. A new workspace starts with the ones in the template on. | `ops/common/client.mjs` |
| **esteira** | pipeline | The Developer agent's line from request to PR. | `ops/pipeline/` |
| **card** | card | A request inside the pipeline, with a number, a state and an event log. | `ops/pipeline/cards.mjs` |
| **repo do card** | card's repo | The GitHub `owner/name` the card works on: it comes from the request or the repo question, never from a list; fixed once chosen. | `ops/pipeline/pipeline.mjs` |
| **etapa** | stage | A step of the card: `grill`, `produto`, `design`, `dev`, `qa`, `review`, `seguranca`. | `ops/pipeline/config.mjs` |
| **rodada** | run | One execution of a stage (one `claude`); only the run that holds the card's `despacho` writes. | `ops/pipeline/pipeline.mjs` |
| **volta** | loop | One Dev + check cycle (or QA, review) inside the card. | `ops/pipeline/brakes.mjs` |
| **freios** | brakes | Limits that stop the card: loops, no progress, same failure. | `ops/pipeline/brakes.mjs` |
| **tique** | tick | The pipeline's periodic dispatcher. | `ops/pipeline/pipeline.mjs` |
| **vez pesada** | heavy turn | The turn to run tests or the browser. Tasks write code at the same time and only this part waits, in one queue per installation. | `ops/pipeline/heavy-turn.mjs` |
| **abrir o app** | open the app | Start what reached main and show it in the browser, from the chat's green card. One per installation. | `ops/pipeline/open-app.mjs` |
| **receita do app** | app recipe | How the app is prepared and started (`app.json`): QA writes it, the merge keeps it per repo. | `ops/pipeline/app-recipe.mjs` |
| **porta dos apps** | apps port | The address, separate from the dashboard, where the app opens; only whoever opened it from the dashboard gets in. | `site/server/apps-port.mjs` |
| **delegação** | delegation | Revy hands a request to another agent of the same person. | `ops/agent/delegation.mjs` |
| **ajudante** | helper (subagent) | A copy of the same agent, opened mid-turn to do part of the request with the same permissions; dashboard only, up to 4 per chat, and it can't open another (`subagentes` module). | `ops/agent/helpers.mjs` |
| **bot do agente** | agent's bot | An agent's own Telegram bot, connected with its token in the agent's settings (`telegramAgentes` module); Revy stays on the main bot. | `ops/agent/agents.mjs` |
| **canal** | channel | Telegram, WhatsApp or the dashboard: where the person talks. | `ops/channel/` |
| **aprende com você** | learns from you | The agent's `aprende` switch: it notes the person's preferences by itself, with a "Noted: ..." line in the chat. | `ops/company/preferences.mjs` |
| **trilho** | sidebar | The bar on the left of the dashboard: the menu, the agents and their conversations. | `site/public/rail.js` |
| **sino** | bell | The notification bell: what arrived, from whom, and one action for each item. | `site/public/bell-items.mjs` |
| **fato** | fact | Something the agents keep in memory about the person or the company, sometimes with an end date. | `site/public/fact-text.mjs` |
| **fila** | queue | The proposals waiting for a "yes" (table `propostas`). | `ops/company/queue.mjs` |
| **personagem** | character | The drawing that represents an agent. | `site/public/characters.mjs` |
