// What a message has to pass before it is accepted as the end of a round. The model wrote it after reading strangers, so the engine
// checks, and not the model: no secret, nothing about the server, no picture or HTML, no link out of the project and no mention of
// someone who isn't in the thread. The reason goes back to the model, which can write it again.
import { mascarar } from "../comum/mascara.mjs";

const NOT_A_PERSON = /^git@github\.com$|@(?:users\.noreply\.github\.com|(?:[\w-]+\.)*(?:example\.(?:com|org|net)|invalid|test|localhost))$/i;

/** The text without what GitHub shows as code, where nothing is a link, a mention or HTML. In doubt, it stays and is checked. */
export function withoutCode(text) {
  const out = [];
  let fence = null;
  for (const line of String(text).split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) { if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null; continue; }
    if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) { fence = mark[1]; out.push(""); continue; }
    // Inline code only inside one line, closed by the same number of `. After a backslash, a ` doesn't open anything.
    out.push(line.replace(/(?<![`\\])(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, " "));
  }
  return out.join("\n");
}

const literal = (text) => String(text ?? "").replace(/[\s*~`\\_]+/g, "");

/**
 * Why `texts` can't be published, in English for the model, or null. `people`: the logins of the thread. `secrets`: values that never go out.
 * `isPrivatePath(text)`: whether it quotes a folder of the server.
 */
export function problemOf({ texts, people, repo, secrets = [], isPrivatePath = () => false }) {
  const known = new Set(people.map((p) => String(p).toLowerCase())), own = `https://github.com/${repo}`.toLowerCase();
  const all = literal(texts.join("")), hidden = secrets.map(literal).filter((s) => s.length >= 8);
  if (texts.some((t) => mascarar(t, secrets) !== t) || hidden.some((s) => all.includes(s))) return "it has something that looks like a password or a key: take it out";
  for (const whole of texts) {
    if (isPrivatePath(whole)) return "it has a path of a computer: use paths of the repository";
    for (const [mail] of whole.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) if (!NOT_A_PERSON.test(mail)) return "it has an email address: take it out";
    if (/\+\d[\d ().-]{9,}\d|\(\d{2}\) ?\d{4,5}-?\d{4}/.test(whole)) return "it has a phone number: take it out";
    const text = withoutCode(whole);
    if (/\\`/.test(text)) return "write code between ` without a backslash before it";
    if (/&(?:#|commat;|colon;|sol;|period;|lt;)/i.test(text)) return "it has an HTML entity: write the character itself";
    if (/!\[/.test(text)) return "it has a picture: use only text";
    if (/<(?![a-z][\w+.-]*:\/\/)[a-z/!?]/i.test(text)) return "it has HTML, or a < next to a letter: put code between `";
    for (const [link] of text.matchAll(/(?:[a-z][\w+.-]*:)?\/\/[^\s<>)\]"']+|\bwww\.[^\s<>)\]"']+/gi)) {
      const to = link.toLowerCase();
      if (!(to.startsWith(own) && /^$|^[/#?.,;:!]/.test(to.slice(own.length))) && !to.startsWith("https://docs.github.com/")) return `it links to ${JSON.stringify(link.slice(0, 80))}: only links to this repository are allowed`;
    }
    if (/\]\(\s*<?(?!https:|#|[\w./-]*(?:[)#?\s]|$))/i.test(text)) return "it has a link that isn't an https address of this repository";
    for (const [, slug] of text.matchAll(/(?<![\w/.-])([\w-]+\/[\w.-]+)#\d/g)) if (slug.toLowerCase() !== repo.toLowerCase()) return "it points to an issue of another repository";
    for (const [, name, team] of text.matchAll(/(?<![\w`])@([a-z\d](?:[a-z\d-]{0,38}))(\/[\w-]+)?/gi)) if (team || !known.has(name.toLowerCase().replace(/-+$/, ""))) return `it mentions @${name}, who isn't in this thread: take the @ out, or put code between \``;
  }
  return null;
}
