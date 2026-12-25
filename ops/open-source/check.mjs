// What a message must pass before it can go to GitHub: nothing private, nobody called who isn't in the thread, and no way out of the
// project. GitHub's Markdown has many corners, so what is ambiguous is refused, with the reason, and the model writes it again.
import { mascarar } from "../comum/mascara.mjs";

const NOT_A_PERSON = /^git@github\.com$|@(?:users\.noreply\.github\.com|(?:[\w-]+\.)*(?:example\.(?:com|org|net)|invalid|test|localhost))$/i;
const CODE = "\uFFFC";
// Blocks that GitHub draws instead of showing as code: they can carry links.
const DRAWN = /^(?:mermaid|math|geojson|topojson|stl)\b/i;

/** The text with its code replaced by CODE, or { problem }. Only code that every reader of Markdown sees the same way counts. */
export function withoutCode(text) {
  const out = [];
  let fence = null;
  for (const line of String(text).split("\n")) {
    if (fence) { if (/^(?:`{3,}|~{3,})[ \t]*$/.test(line) && line[0] === fence[0] && line.trim().length >= fence.length) { fence = null; out.push(""); } continue; }
    const open = /^(`{3,}|~{3,})[ \t]*([^`]*)$/.exec(line);
    if (open) { if (!/^[\w+#.-]*$/.test(open[2].trim()) || DRAWN.test(open[2])) return { problem: "a code block has only the name of its language after the marks, and no drawing (mermaid, math, maps)" }; fence = open[1]; out.push(""); continue; }
    // A | splits the cell of a table even inside code.
    const left = line.replace(/(?<![`\\])(`+)(?!`)([^|]+?)(?<!`)\1(?!`)/g, CODE);
    if (left.includes("`") || left.includes("~~~")) return { problem: "code must be clear: ` opened and closed in the same line, without a | or a backslash, and a code block that starts at the beginning of the line, outside lists" };
    if (new RegExp(`(?:\\]\\(|<|//|www\\.)[^\\s]*${CODE}`, "i").test(left)) return { problem: "it has code inside a link: separate them" };
    if (left.includes(`$${CODE}`)) return { problem: "it has a formula: use text or plain code" };
    out.push(left);
  }
  return fence ? { problem: "a code block isn't closed" } : { text: out.join("\n") };
}

const literal = (text) => String(text ?? "").replace(/[\s*~`\\_]+/g, "");
const unescape = (text) => text.replace(/\\([!-/:-@[-`{-~])/g, "$1");

/** Why `texts` (the parts of one message) can't go out, or null. `people`: who is in the thread. */
export function problemOf({ texts, people, repo, secrets = [], isPrivatePath = () => false }) {
  const known = new Set(people.map((p) => String(p).toLowerCase())), own = `https://github.com/${repo}`.toLowerCase();
  const all = literal(texts.join("")), hidden = secrets.map(literal).filter((s) => s.length >= 8);
  if (texts.some((t) => mascarar(t, secrets) !== t) || hidden.some((s) => all.includes(s))) return "it has something that looks like a password or a key: take it out";
  for (const raw of texts) {
    const whole = unescape(raw);
    if ([raw, whole, whole.replace(/[*~`]/g, "")].some(isPrivatePath)) return "it has a path of a computer: use paths of the repository";
    for (const [mail] of whole.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) if (!NOT_A_PERSON.test(mail)) return "it has an email address: take it out";
    if (/\+\d[\d ().-]{9,}\d|\(\d{2}\) ?\d{4,5}-?\d{4}/.test(whole)) return "it has a phone number: take it out";
    const shown = withoutCode(raw);
    if (shown.problem) return shown.problem;
    const text = unescape(shown.text);
    if (/&(?:#|[a-z][a-z\d]*;)/i.test(text)) return "it has an HTML entity: write the character itself";
    if (/!\[/.test(text)) return "it has a picture: use only text";
    if (/<[a-z/!?]/i.test(text)) return "it has HTML, or a < next to a letter: put code between `, and write links without < >";
    if (/\]:/.test(text)) return "it has ]: , which GitHub reads as the address of a link: write links as [text](address), and no : after a ]";
    if (/\/(?:\.|%2e){1,2}(?:\/|$)/im.test(text)) return "it has a link with . or .. in the path: write the whole address";
    for (const [link] of text.matchAll(/(?:[a-z][\w+.-]*:)?\/\/[^\s<>)\]"']+|(?<![a-z\d])www\.[^\s<>)\]"']+/gi)) {
      const to = link.toLowerCase();
      if (!(to.startsWith(own) && /^$|^[/#?,;:!]|^\.(?:$|[^\w])/.test(to.slice(own.length))) && !to.startsWith("https://docs.github.com/")) return `it links to ${JSON.stringify(link.slice(0, 80))}: only links to this repository are allowed`;
    }
    if (/\]\((?!(?:https:\/\/[^\s()<>"']+|#[\w-]*)\))/i.test(text)) return "it has a link that isn't just an https address of this repository, without a title";
    for (const [, slug] of text.matchAll(/([a-z\d][a-z\d-]*\/[\w.-]+)(?:#\d|@[\da-f]{7})/gi)) if (slug.toLowerCase() !== repo.toLowerCase()) return "it points to an issue or a commit of another repository";
    for (const [, name, team] of text.matchAll(/(?<![a-z\d])@([a-z\d](?:[a-z\d-]{0,38}))(\/[\w-]+)?/gi)) if (team || !known.has(name.toLowerCase())) return `it mentions @${name}, who isn't in this thread: take the @ out, or put code between \``;
  }
  return null;
}
