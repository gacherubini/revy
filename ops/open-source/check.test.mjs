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
    "O teste `npm test -- a.test.mjs` falhou na linha 51745545071.", "See [this](docs/en/install.md) and [that](#usage).", "dono/projeto#12",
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
    ["https://fora.invalid", /links to/], ["[x](https://fora.invalid)", /links to/], ["<https://fora.invalid>", /links to/], ["www.fora.invalid", /links to/], ["[x](//fora.invalid)", /links to/], ["ftp://fora.invalid", /links to/],
    ["https://github.com.fora.invalid", /links to/], ["https://github.com/dono/projeto-falso", /links to/], ["https://github.com/outro/repo", /links to/], ["https://github.com@fora.invalid", /links to|email/], ["[x]: https://fora.invalid", /links to/],
    ["[x](javascript:alert(1))", /isn't an https/], ["[x](mailto:a)", /isn't an https/], ["outro/repo#1", /another repository/],
    ["@fora", /@fora/], ["(@fora)", /@fora/], ["\\@fora", /@fora/], ["@dono/time", /@dono/], ["@Fora-x olha", /@Fora-x/],
  ]) assert.match(problem(text) ?? "passed", reason, text);
});

test("what only looks like code is checked", () => {
  // A ` that GitHub doesn't close, or a fence that isn't one, hides nothing.
  for (const text of ["` @fora", "a `` b ` @fora", "\\`@fora\\`", "x ``` @fora ```\n@fora", "```\ncode\n```\n@fora", "````\n```\n````\n@fora", "``` `x`\n@fora", "~~~\nx\n~~~ y\n~~~\n@fora", "` a\n@fora `"])
    assert.notEqual(problem(text), null, text);
  assert.equal(withoutCode("a `b` c\n```\nd\n```\ne"), "a   c\n\ne");
});
