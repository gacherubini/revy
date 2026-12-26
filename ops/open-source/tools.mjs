// The tools of a round. The thread, the repository and the commit come from the round, never from a field the model fills in.
// Reading stays inside the repository. A round ends exactly once, and the end is only saved: nothing here writes to GitHub
// (publish.mjs does, after the claude is over).
import { ehObjeto, erro } from "../common/util.mjs";
import { limpo } from "../common/invisible.mjs";
import { problemOf } from "./check.mjs";

export const SERVER = "github";
const MAX_REPLY = 4_000, MAX_REVIEW = 6_000, MAX_LINE_COMMENT = 2_000, MAX_COMMENTS = 30, MAX_REASON = 600;

export const text = (description) => ({ type: "string", description });
export const object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });

export const DEFINITIONS = Object.freeze([
  { name: "read_thread", description: "Reads this issue or pull request with its comments and reviews. With `number`, reads another one of the same repository (reading only: you can't answer it).", inputSchema: object({ number: { type: "integer", description: "another issue or pull request of this repository" } }, []) },
  { name: "read_changes", description: "Reads the changed files and the diff of this pull request. `truncated: true` means part of it didn't fit.", inputSchema: object({}) },
  { name: "read_file", description: "Reads a file, or lists a folder, of this repository.", inputSchema: object({ path: text("path inside the repository, like src/index.js"), version: { type: "string", enum: ["base", "pull_request"], description: "`base`: the main branch. `pull_request`: with this pull request's changes." } }) },
  { name: "search_code", description: "Searches the main branch for an exact text and returns the paths.", inputSchema: object({ text: text("the exact text, up to 200 characters") }) },
  { name: "search_threads", description: "Searches the issues or the pull requests of this repository, open and closed.", inputSchema: object({ text: text("the exact text, up to 200 characters"), kind: { type: "string", enum: ["issues", "pulls"] } }) },
  { name: "read_tests", description: "Reads the test results of this pull request, with the end of the log of what failed.", inputSchema: object({}) },
  { name: "reply", description: "Ends the round with one comment on this issue or pull request.", inputSchema: object({ text: text("the comment, in Markdown"), reserve: { type: "boolean", description: "true only when the person who wrote asked to work on this issue and it is free: the engine marks it as theirs before your comment goes out" } }, ["text"]) },
  { name: "review", description: "Ends the round with one review of this pull request. `ready` needs read_changes with the whole diff.", inputSchema: object({ text: text("the body of the review, in Markdown"), comments: { type: "array", description: "comments on lines of the new version that appear in the diff", items: object({ path: text("the file"), line: { type: "integer" }, text: text("the comment") }) }, verdict: { type: "string", enum: ["ready", "needs-changes"] } }) },
  { name: "ask_owner", description: "Ends the round with a question to the maintainer, in private. Nothing is published.", inputSchema: object({ question: text("the question, with what they need to decide") }) },
  { name: "nothing_to_do", description: "Ends the round without answering.", inputSchema: object({ reason: text("why, in one sentence") }) },
]);
export const toolNames = () => DEFINITIONS.map((d) => `mcp__${SERVER}__${d.name}`);

const refuse = (message, status = 400) => erro(status, message);

/** The arguments exactly as the schema says: no field missing, none extra. The model's own client doesn't have to be trusted. */
export function checkArgs(definition, args) {
  if (!ehObjeto(args)) throw refuse("the arguments must be an object");
  const { properties, required } = definition.inputSchema;
  for (const k of Object.keys(args)) if (!Object.hasOwn(properties, k)) throw refuse(`${definition.name} has no field ${JSON.stringify(k.slice(0, 40))}: the thread, the repository and the commit come from the round`);
  for (const k of required) if (args[k] === undefined) throw refuse(`${definition.name} needs ${k}`);
  for (const [k, v] of Object.entries(args)) if (properties[k].enum && !properties[k].enum.includes(v)) throw refuse(`${k} is one of: ${properties[k].enum.join(", ")}`);
}

/** What will be read by people: no hidden characters, not empty, not too long. */
function written(value, max, field) {
  const t = typeof value === "string" ? limpo(value).trim() : "";
  if (!t) throw refuse(`${field} can't be empty`);
  if (t.length > max) throw refuse(`${field} is too long: ${t.length} characters, the limit is ${max}`);
  return t;
}

/** The lines of the new version that a patch shows: GitHub only takes a comment on those. */
export function rightLines(patch) {
  const lines = new Set();
  let at = 0;
  for (const l of String(patch ?? "").split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (hunk) at = Number(hunk[1]);
    else if (at && (l[0] === "+" || l[0] === " ")) lines.add(at++);
  }
  return lines;
}

async function checkComments(comments, { gh, round }) {
  if (!Array.isArray(comments) || comments.length > MAX_COMMENTS) throw refuse(`comments is a list of up to ${MAX_COMMENTS}`);
  // Read again even with no comment: it also proves that the commit is still the one of the round.
  const { files } = await gh.changes(round.number, round.notes.headSha);
  const shown = new Map(files.map((f) => [f.path, rightLines(f.patch)]));
  return comments.map((c) => {
    if (!ehObjeto(c) || Object.keys(c).some((k) => !["path", "line", "text"].includes(k)) || typeof c.path !== "string" || !Number.isSafeInteger(c.line)) throw refuse("each comment has path, line and text, and nothing else");
    if (!shown.get(c.path)?.has(c.line)) throw refuse(`${c.path.slice(0, 200)}:${c.line} isn't a line of the diff: use a line that it shows, or put this in the body`);
    if (/[\p{C}`]/u.test(c.path)) throw refuse("this file has a strange name: put the comment in the body, without writing the name");
    return { path: c.path, line: c.line, text: written(c.text, MAX_LINE_COMMENT, "the comment") };
  });
}

/** Runs one tool of `round` ({ number, repo, notes, result }). `gh` only reads; `store` saves the notes and the end of the round. `limits`: { secrets, isPrivatePath } of check.mjs. */
export async function runTool({ round, name, args, gh, store, limits = {} }) {
  const definition = DEFINITIONS.find((d) => d.name === name);
  if (!definition) throw refuse("this tool doesn't exist");
  checkArgs(definition, args);
  if (round.result) throw refuse("this round has already ended", 409);
  const { isPull, headSha, baseSha } = round.notes;
  const onlyPull = () => { if (!isPull) throw refuse("this is an issue, not a pull request"); };
  const end = async (result) => {
    if (!await store.setResult(round.id, result)) throw refuse("this round has already ended", 409);
    return { ended: true };
  };
  /** What people will read on GitHub is checked here, so that the model can write it again. */
  const allowed = async (texts) => {
    const problem = problemOf({ texts, people: await gh.people(round.number, Boolean(isPull)), repo: round.repo, ...limits });
    if (problem) throw refuse(problem);
  };
  switch (name) {
    case "read_thread": return gh.thread(args.number ?? round.number);
    case "read_changes": {
      onlyPull();
      const changes = await gh.changes(round.number, headSha);
      await store.noteRound(round.id, { changes: changes.truncated ? "cut" : "whole" });
      return changes;
    }
    case "read_file":
      if (args.version === "pull_request") onlyPull();
      return gh.file(args.path, args.version === "pull_request" ? headSha : baseSha);
    case "search_code": return gh.searchCode(args.text);
    case "search_threads": return gh.searchThreads(args.text, args.kind);
    case "read_tests": onlyPull(); return gh.tests(headSha, { logs: true });
    case "reply": {
      const body = written(args.text, MAX_REPLY, "text");
      if (args.reserve !== undefined && typeof args.reserve !== "boolean") throw refuse("reserve is true or false");
      if (args.reserve && isPull) throw refuse("only an issue can be reserved");
      await allowed([body]);
      return end({ action: "reply", text: body, ...(args.reserve && { reserve: true }) });
    }
    case "review": {
      onlyPull();
      if (args.verdict === "ready" && round.notes.changes !== "whole") throw refuse(round.notes.changes ? "the diff didn't fit whole, so this pull request can't be `ready`: use needs-changes or ask_owner" : "read the changes before saying it is ready");
      const body = written(args.text, MAX_REVIEW, "text");
      const comments = await checkComments(args.comments, { gh, round });
      await allowed([body, ...comments.map((c) => c.text)]);
      return end({ action: "review", text: body, comments, verdict: args.verdict, commit: headSha });
    }
    case "ask_owner": return end({ action: "ask", text: written(args.question, MAX_REPLY, "question") });
    default: return end({ action: "nothing", text: written(args.reason, MAX_REASON, "reason") });
  }
}
