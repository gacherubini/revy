// Text the owner confirms on screen has to be the text that applies: nothing in it may be hidden from the reader.
// Controls, odd line breaks, text direction, unassigned and invisible format characters (tags and zero width go here).
export const SUJEIRA = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu;

// The rest of what the screen does not draw: variation selectors, hangul fillers, blank braille, null musical note, lone surrogate.
const NAO_APARECE = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u{1D159}]/gu;
// A composed emoji uses the same marks, and it shows: a flag with tags (the three that exist), a keycap, and pictograms joined by ZWJ.
const PICTO = "\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?\\p{Emoji_Modifier}?";
const EMOJI = new RegExp(`\\u{1F3F4}(?:\\u{E0067}\\u{E0062}(?:\\u{E0065}\\u{E006E}\\u{E0067}|\\u{E0073}\\u{E0063}\\u{E0074}|\\u{E0077}\\u{E006C}\\u{E0073}))\\u{E007F}|[0-9#*]\\uFE0F?\\u20E3|${PICTO}(?:\\u200D${PICTO})*`, "gu");

export const INVISIVEL = "Este texto tem caracteres que a tela não mostra. Escreva de novo sem eles.";

const separar = (texto, noResto) => {
  let saida = "", fim = 0;
  for (const m of texto.matchAll(EMOJI)) { saida += noResto(texto.slice(fim, m.index)) + m[0]; fim = m.index + m[0].length; }
  return saida + noResto(texto.slice(fim));
};

/** The text without what the screen does not show. Line breaks and tabs stay. */
export const soVisivel = (texto) => separar(String(texto ?? "").replace(/\r\n?/g, "\n"), (t) => t.replace(NAO_APARECE, (c) => (c === "\n" || c === "\t" ? c : "")));

export const temInvisivel = (texto) => { const t = String(texto ?? "").replace(/\r\n?/g, "\n"); return soVisivel(t) !== t; };

/** A large gap would push the rest of the text out of view: two line breaks, or one space, are enough. */
export const semVao = (texto) => String(texto ?? "").replace(/\r\n?/g, "\n").replace(/\n(?:[^\S\n]*\n){2,}/g, "\n\n").replace(/[^\S\n]{40,}/g, " ");

/** Text from outside (a stage's question) as the owner reads it: without the invisible and without gaps. */
export const limpo = (texto) => semVao(soVisivel(texto));
