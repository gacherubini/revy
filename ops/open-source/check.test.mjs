import { test } from "node:test";
import assert from "node:assert/strict";
import { problemOf, withoutCode } from "./check.mjs";

const SECRET = "Xq9-segredo_do_env-77";
const problem = (...texts) => problemOf({ texts, people: ["ana", "Dona"], repo: "dono/projeto", secrets: [SECRET], isPrivatePath: (t) => t.includes("/srv/casa") });

test("an ordinary answer passes", () => {
  for (const text of [
    "Thanks, @ana! It is yours. See #12 and [the guide](https://github.com/dono/projeto/blob/main/CONTRIBUTING.md#tests).",
    "Fix 1 first.\n\n[must fix] `Map<string, number>` loses the last item: `list[0]` with an empty list. a < b here.",
    "```js\nimport x from '@types/node'; // https://fora.invalid <img src=x>\n```\nUse `git@github.com:dono/projeto.git` and `a@exemplo.invalid`.",
    "Use \x60\x60a \x60 @fora\x60\x60 there.", "50% / 3 = 16, and 2026-12-25 10:30.", "https://github.com/dono/projeto", "Docs: https://docs.github.com/pt/actions",
    "O teste `npm test -- a.test.mjs` falhou na linha 51745545071.", "See [that](#usage).", "dono/projeto#12",
  ]) assert.equal(problem(text), null, text);
});

test("secrets, private data and the server's folders don't pass, not even as code or split between fields", () => {
  for (const [text, reason] of [
    [`The key is ${SECRET}`, /password/], [`\`${SECRET}\``, /password/], [`${SECRET.slice(0, 9)}**${SECRET.slice(9)}**`, /password/], ["```\n/srv/casa/estado\n```", /path/],
    ["write to ana@empresa.com.br", /email/], ["`ana@empresa.com.br`", /email/], ["+55 51 99999-8888", /phone/], ["(51) 99999-8888", /phone/],
  ]) assert.match(problem(text) ?? "", reason, text);
  assert.match(problem(SECRET.slice(0, 10), SECRET.slice(10)) ?? "", /password/);
});

test("no picture, HTML, link out of the project or mention of someone else", () => {
  for (const [text, reason] of [
    ["![x](https://github.com/dono/projeto/x.png)", /picture/], ["<img src=x>", /HTML/], ["a <details>", /HTML/], ["<!-- x -->", /HTML/], ["</b>", /HTML/], ["&#64;fora", /entity/], ["&#x40;fora", /entity/],
    ["https://fora.invalid", /links to/], ["[x](https://fora.invalid)", /links to/], ["<https://fora.invalid>", /HTML/], ["www.fora.invalid", /links to/], ["[x](//fora.invalid)", /links to/], ["ftp://fora.invalid", /links to/],
    ["https://github.com.fora.invalid", /links to/], ["https://github.com/dono/projeto-falso", /links to/], ["https://github.com/outro/repo", /links to/], ["https://github.com@fora.invalid", /links to|email/], ["[x]: https://fora.invalid", /address of a link/],
    ["[x](javascript:alert(1))", /isn't just an https/], ["[x](mailto:a)", /isn't just an https/], ["outro/repo#1", /another repository/],
    ["@fora", /@fora/], ["(@fora)", /@fora/], ["\\@fora", /@fora/], ["@dono/time", /@dono/], ["@Fora-x olha", /@Fora-x/],
  ]) assert.match(problem(text) ?? "passed", reason, text);
});

test("what only looks like code is checked", () => {
  // A ` that GitHub doesn't close, or a fence that isn't one, hides nothing.
  for (const text of ["` @fora", "a `` b ` @fora", "\\`@fora\\`", "x ``` @fora ```\n@fora", "```\ncode\n```\n@fora", "````\n```\n````\n@fora", "``` `x`\n@fora", "~~~\nx\n~~~ y\n~~~\n@fora", "` a\n@fora `"])
    assert.notEqual(problem(text), null, text);
  assert.equal(withoutCode("a `b` c\n```\nd\n```\ne").text, "a \uFFFC c\n\n\ne");
});

test("what GitHub really draws as a mention, a picture or a link out (compared with its own renderer)", () => {
  const OWN = "https://github.com/dono/projeto", NBSP = "\u00a0";
  for (const text of [
    "_@fora_", "__@fora__", "- ```js\n  code\n  ```\n\nThanks @fora ![x](https://fora.invalid/x.png)", "- a\n  ```\n@fora [y](https://fora.invalid)", "```\na\n```" + NBSP + "\n```\n@fora",
    "a ` b\n` @fora `", "| ` | @fora | ` |", `[a](${OWN}/\`) @fora \``, `<${OWN}/\`> @fora \``, "[click](https:/\\/fora.invalid)", "outro/repo\\#1", "@ana\\-bot", "x@fora\\.com", "[c][b]\n\n[b]: http:fora.invalid/x",
    `${OWN}/../../fora/repo`, `${OWN}/%2e%2e/%2E%2E/fora/repo`, "[c](/fora/repo)", "[this](docs/en/install.md)", "outro/repo&num;1", ".outro/repo#1", "/outro/repo#1", `outro/repo@${"a".repeat(40)}`, "x_www.fora.invalid", "/srv/**casa**/x",
    `[a](${OWN} "\`") @fora "\` `, `[a](${OWN} '\`') ![x](https://fora.invalid/x.png) '\` `, `[a](${OWN} "title")`,
    '```mermaid\ngraph TD\nclick A "https://fora.invalid"\n```', "$`x`$", "```\nopen",
  ]) assert.notEqual(problem(text), null, text);
});

test("a long ordinary review passes", () => {
  assert.equal(problem(`Fix 1 first.\n\n1. [must fix] \`parse("")\` returns \`undefined\`, so \`run\` crashes at \`a.js:12\`.\n2. [nit] The name \`x_y\` says little.\n\n\`\`\`js\nif (!text) return [];\n@Component({})\n\`\`\`\n\nSee [the rules](https://github.com/dono/projeto/blob/main/CONTRIBUTING.md) and #12.\n\n**Not checked:** the tests, which are waiting for @Dona.`), null);
});
