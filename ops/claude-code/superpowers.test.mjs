import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PASTA_SUPERPOWERS, skillsDoSuperpowers } from "./superpowers.mjs";

test("superpowers copy has plugin manifest, start hook and license", () => {
  assert.equal(JSON.parse(readFileSync(join(PASTA_SUPERPOWERS, ".claude-plugin", "plugin.json"), "utf8")).name, "superpowers");
  for (const f of ["hooks/hooks.json", "hooks/session-start", "hooks/run-hook.cmd", "LICENSE", "ORIGIN.md"]) assert.ok(existsSync(join(PASTA_SUPERPOWERS, f)), f);
});

test("skills: superpowers ones minus two that fight dashboard flow; folder name equals name", () => {
  const nomes = skillsDoSuperpowers();
  assert.equal(nomes.length, 13);
  for (const n of ["brainstorming", "writing-plans", "executing-plans", "test-driven-development", "systematic-debugging", "verification-before-completion", "subagent-driven-development", "using-superpowers"]) assert.ok(nomes.includes(n), n);
  for (const n of ["using-git-worktrees", "finishing-a-development-branch"]) assert.ok(!nomes.includes(n), n);
  for (const n of nomes) assert.match(readFileSync(join(PASTA_SUPERPOWERS, "skills", n, "SKILL.md"), "utf8"), new RegExp(`^name: ${n}$`, "m"), n);
});

test("without folder, no skill", () => {
  assert.deepEqual(skillsDoSuperpowers(join(PASTA_SUPERPOWERS, "nao-existe")), []);
});
