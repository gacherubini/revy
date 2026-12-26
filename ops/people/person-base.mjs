// Leaf piece of the people domain: constants and pure functions that pessoa, config and projects
// share. No imports, so as not to close a cycle between them.

// Reserved profile of the nightly reflection; no person may have this name.
export const PERFIL_REFLEXAO = "reflexao";
// Author of source fact collection proposals; no person may have this name.
export const PESSOA_COLETA = "coleta";

// .env variable with the person's timesheet token: joao-pedro -> TS_TOKEN_JOAO_PEDRO.
export function variavelDoToken(pessoa) {
  return "TS_TOKEN_" + pessoa.toUpperCase().replaceAll("-", "_");
}

// A person's profile (slug) from the name: without accents, lowercase, `-` in place of the rest, starts with a letter,
// up to 30 characters. The dashboard creates people with it and the local installer takes the owner slug from it (R3).
export const slugDaPessoa = (nome) => String(nome ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^[0-9-]+/, "").slice(0, 30).replace(/-+$/, "");
