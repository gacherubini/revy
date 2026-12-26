#!/usr/bin/env node
// Puts existing threads in the agent's queue, to rehearse on conversations from before it started.
// Usage, on the installation: node ops/open-source/enqueue.mjs <agent id> <number> [<number>...]
// The dashboard takes them in its next check, in up to 2 minutes.
import { pathToFileURL } from "node:url";
import { lerAgentes } from "../agent/agents.mjs";
import { abrir, urlDoBanco } from "../common/database.mjs";
import { raizDoWorkspace } from "../common/roots.mjs";
import { tokenDoServidor } from "../routines/github.mjs";
import { createGithub } from "./github.mjs";
import { isOpenSource } from "./guard.mjs";
import { createStore } from "./store.mjs";

export async function enqueue({ agents, agent, numbers, store, createClient, now = Date.now() }) {
  const card = Object.hasOwn(agents, agent ?? "") ? agents[agent] : null;
  if (!card || !isOpenSource(card)) throw new Error("this agent doesn't exist or isn't an open source one");
  const { repo, state } = card.openSource;
  if (state === "stopped") throw new Error("this agent is stopped: a stopped agent throws its queue away");
  if (!numbers.length || !numbers.every((n) => /^[1-9]\d{0,8}$/.test(n))) throw new Error("say the numbers of the issues or pull requests");
  const gh = createClient({ repo });
  for (const n of numbers.map(Number)) {
    const t = await gh.thread(n), kind = t.isPull ? "pull" : "issue";
    await store.enqueue({ agent, repo, event: { kind, number: n, author: t.author, title: t.title, url: `https://github.com/${repo}/${t.isPull ? "pull" : "issues"}/${n}`, at: now } });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const raiz = raizDoWorkspace(), [agent, ...numbers] = process.argv.slice(2);
  const banco = abrir(urlDoBanco({ raiz, env: process.env }));
  try {
    const token = await tokenDoServidor();
    await enqueue({ agents: lerAgentes(raiz), agent, numbers, store: createStore(banco), createClient: ({ repo }) => createGithub({ repo, token }) });
    console.log(`${numbers.length} in the queue`);
  } catch (e) { console.error(e.message); process.exitCode = 1; } finally { await banco.fechar(); }
}
