// GitHub reading by the PR watcher, with the server gh. Read only; the only write is `gh run rerun --failed`.
// Every failure becomes null (or { erro }): the watcher tries again on the next pass, nothing here throws.
import { executar as executarPadrao } from "../claude-code/proc.mjs";
import { ambienteGit } from "../claude-code/safe-git.mjs";
import { semSuperados } from "./watchdog-rules.mjs";

const UMA_HORA = 3_600_000;
const FIM_DO_LOG = 8000;
const CORTADA = Symbol("cortada");

export function numeroDaPR(url) {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/.exec(String(url ?? "").trim());
  return m ? { slug: m[1], numero: Number(m[2]) } : null;
}

const json = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };
const linhas = (texto) => String(texto ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

export function criarLeitorGitHub({ executar = executarPadrao, agora = Date.now } = {}) {
  const gh = async (args, extra = {}) => {
    try {
      const r = await executar("gh", args, { ambiente: ambienteGit({ GIT_TERMINAL_PROMPT: "0" }), ...extra });
      return r.status === 0 ? r : null;
    } catch { return null; }
  };

  let eu = null; // { login, ate }
  async function quemSouEu() {
    if (eu && agora() < eu.ate) return eu.login;
    const r = await gh(["api", "user", "--jq", ".login"]);
    const login = r ? r.stdout.trim() : "";
    if (!login) return null;
    eu = { login, ate: agora() + UMA_HORA };
    return login;
  }

  async function lerPR({ slug, numero }) {
    const r = await gh(["pr", "view", String(numero), "--repo", slug, "--json", "state,headRefOid,headRefName"]);
    const pr = r && json(r);
    if (!pr?.state || !pr.headRefOid) return null;
    return { estado: pr.state, sha: pr.headRefOid, branch: pr.headRefName };
  }

  async function runsDoCommit({ slug, branch, sha }) {
    const r = await gh(["run", "list", "--repo", slug, "--branch", branch, "--limit", "50", "--json", "databaseId,name,status,conclusion,attempt,headSha,startedAt,workflowDatabaseId,event"]);
    const lista = r && json(r);
    if (!Array.isArray(lista)) return null;
    const outros = await deFora(slug, sha);
    return outros && [...semSuperados(lista.filter((x) => x.headSha === sha).map((x) => ({ id: x.databaseId, nome: x.name, status: x.status, conclusao: x.conclusion || null, tentativa: x.attempt ?? 1, inicio: x.startedAt || null,
      ...(x.workflowDatabaseId && { fluxo: `${x.workflowDatabaseId} ${x.event}` }) }))), ...outros];
  }

  // Checks and statuses other services (CircleCI, Vercel) put on a commit; Actions jobs are already in `run list`. `fora`: their page
  // (no rerun and no log from here). All pages, trimmed by jq so a large matrix fits. null: could not read them all.
  async function deFora(slug, ref) {
    const ler = async (rota, jq) => {
      const lista = await itens(`repos/${slug}/commits/${ref}/${rota}?per_page=100`, jq);
      return lista === CORTADA ? null : lista;
    };
    const checks = await ler("check-runs", ".check_runs[] | {id,name,status,conclusion,started_at,html_url,app:{slug:.app.slug}} | tojson");
    const statuses = checks && await ler("status", ".statuses[] | {id,context,state,target_url,created_at} | tojson");
    return statuses && [
      ...checks.filter((c) => c.app?.slug !== "github-actions").map((c) => ({ id: `check-${c.id}`, nome: c.name, status: c.status, conclusao: c.conclusion || null, tentativa: 1, inicio: c.started_at || null, fora: c.html_url ?? "" })),
      ...statuses.map((s) => ({ id: `status-${s.id}`, nome: s.context, status: s.state === "pending" ? "in_progress" : "completed", conclusao: s.state === "pending" ? null : s.state === "success" ? "success" : "failure", tentativa: 1, inicio: s.created_at || null, fora: s.target_url ?? "" })),
    ];
  }

  // Does the repo have an active Actions workflow? null: could not know.
  async function temWorkflows({ slug }) {
    const r = await gh(["api", `repos/${slug}/actions/workflows?per_page=100`]);
    const lido = r && json(r), lista = lido?.workflows;
    if (!Array.isArray(lista)) return null;
    return lista.some((w) => w?.state === "active") || lido.total_count > lista.length;
  }

  // Does the repo have tests on GitHub (an active Actions workflow, or an outside check on the default branch or on a recent PR, for
  // the services that only run there)? null: could not know.
  async function temTestes({ slug }) {
    const actions = await temWorkflows({ slug });
    if (actions !== false) return actions;
    const outros = await deFora(slug, "HEAD");
    if (!outros || outros.length) return outros && true;
    const p = await gh(["pr", "list", "--repo", slug, "--state", "all", "--limit", "10", "--json", "statusCheckRollup"]);
    const prs = p && json(p);
    if (!Array.isArray(prs)) return null;
    return prs.some((pr) => (pr.statusCheckRollup ?? []).some((c) => c.__typename === "StatusContext" || !c.workflowName));
  }

  async function rodarDeNovo({ slug, id }) {
    const r = await gh(["run", "rerun", String(id), "--failed", "--repo", slug]);
    return r ? { ok: true } : { erro: `não consegui rodar de novo o run ${id}` };
  }

  async function logDaFalha({ slug, id }) {
    // `fim`: executar keeps the end of the log, not the first 4 MB (the end is where the job broke).
    const r = await gh(["run", "view", String(id), "--repo", slug, "--log-failed"], { tempo: 60_000, fim: FIM_DO_LOG });
    return r ? r.stdout.slice(-FIM_DO_LOG) : `(não consegui ler o log do run ${id})`;
  }

  // null: gh failed. CORTADA: the output passed executar's cap and the list would come half.
  async function itens(caminho, jq = ".[] | tojson") {
    const r = await gh(["api", "--paginate", caminho, "--jq", jq]);
    if (!r) return null;
    if (r.cortado) return CORTADA;
    const out = [];
    for (const l of linhas(r.stdout)) {
      try { out.push(JSON.parse(l)); } catch { return null; }
    }
    return out;
  }

  const converter = (prefixo, x, local = null) => ({ id: `${prefixo}-${x.id}`, autor: x.user?.login ?? "", bot: x.user?.type === "Bot", texto: x.body ?? "", url: x.html_url ?? "", local });

  // A partial list never comes back: with cut output, { erro } (the watcher warns on the card); with gh failing, null. Stops at the
  // first source that fails.
  async function comentarios({ slug, numero }) {
    const base = `repos/${slug}`;
    const fontes = [];
    for (const caminho of [`${base}/issues/${numero}/comments`, `${base}/pulls/${numero}/comments`, `${base}/pulls/${numero}/reviews`]) {
      const lista = await itens(caminho);
      if (lista === CORTADA) return { erro: "a lista de comentários desta PR passou do teto de 4 MB do executar" };
      if (!lista) return null;
      fontes.push(lista);
    }
    const [gerais, deLinha, reviews] = fontes;
    return [
      ...gerais.map((x) => converter("ic", x)),
      ...deLinha.map((x) => converter("rc", x, x.path ? `${x.path}:${x.line ?? x.original_line ?? ""}` : null)),
      ...reviews.filter((x) => String(x.body ?? "").trim()).map((x) => converter("rv", x)),
    ];
  }

  return { quemSouEu, lerPR, runsDoCommit, temTestes, temWorkflows, rodarDeNovo, logDaFalha, comentarios };
}
