// What GitHub Actions says about the tests of a main commit. Users: the deploy with `esperarTestes` (deploy.mjs) and the nightly
// suite (suite-noturna.mjs), so as not to confuse a failed test with a test that did not even run (quota, payment, runner).
export const WORKFLOW_DOS_TESTES = "testes.yml";
// Without seeing any run of the commit for this time (GitHub did not open it, or gh does not answer), tests count as not run.
const SEM_VER_MS = 30 * 60 * 1000;
// Really red. `cancelled` (someone stopped it by hand) and `skipped` are not.
const VERMELHAS = new Set(["failure", "timed_out", "startup_failure"]);
export const vermelha = (x) => VERMELHAS.has(String(x?.conclusion ?? ""));

// The red jobs of a run (`gh run view --json jobs`). `rodou`: at least one of them executed a step; a red job without any
// step is GitHub refusing it.
export function falhasDosJobs(jobs) {
  const falhos = (Array.isArray(jobs) ? jobs : []).filter(vermelha);
  return { nomes: falhos.map((j) => String(j.name)), rodou: falhos.some((j) => j.steps?.length > 0) };
}

// { estado: "verde" | "rodando" | "falhou" | "nao-rodou", ... }. `gh(args)` returns the parsed JSON, or null if it failed. `antes`: what the
// previous run returned for this sha (saves querying jobs); `desde`: when it started waiting.
export function testesDoCommit({ sha, slug, antes = null, desde, agora, gh }) {
  const semVer = () => {
    if (antes && antes.estado !== "rodando") return antes;
    const visto = antes?.visto ?? desde;
    return agora - Date.parse(visto) >= SEM_VER_MS ? { estado: "nao-rodou" } : { estado: "rodando", visto };
  };
  if (!/^[0-9a-f]{40}$/.test(sha) || !/^\w[\w.-]*\/[\w.-]+$/.test(slug ?? "")) return semVer();
  // Only `push`: a run of an outside PR does not count as a main test.
  const lista = gh(["run", "list", "--repo", slug, "--workflow", WORKFLOW_DOS_TESTES, "--commit", sha, "--event", "push", "--limit", "5", "--json", "databaseId,attempt,status,conclusion,headSha,createdAt,url"]);
  const run = (Array.isArray(lista) ? lista : []).filter((r) => r?.headSha === sha).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
  if (!run) return semVer();
  if (run.status !== "completed") return { estado: "rodando", visto: new Date(agora).toISOString() };
  if (run.conclusion === "success") return { estado: "verde" };
  const id = `${run.databaseId}:${run.attempt ?? 1}`;
  if (antes?.run === id) return antes;
  const jobs = vermelha(run) ? gh(["run", "view", String(run.databaseId), "--repo", slug, "--json", "jobs"])?.jobs : [];
  if (!jobs) return semVer();
  const { nomes, rodou } = falhasDosJobs(jobs);
  return { estado: rodou ? "falhou" : "nao-rodou", run: id, link: run.url, ...(rodou && { jobs: nomes }) };
}
