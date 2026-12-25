// The rounds that only correct what a check found, which need less than the first writing: a small one goes to the lighter model, and
// whoever already checked the card reads only what changed. Pure functions over the card events; criarEsteira (pipeline.mjs) launches.

// The returns that ask to correct what is already there. The owner's request, their decision, the PR's CI and comments may ask for new work.
const CORRECTIONS = ["review", "qa", "checagem"];
// `later`: the events after a check closed. New work since then asks for the whole check again.
export const onlyCorrections = (later = []) => later.every((e) => e.tipo !== "subcard" && (e.tipo !== "volta" || CORRECTIONS.includes(e.dados?.origem)));

const MAX_BLOCKING = 3;
const fileOf = (item) => String(item?.local ?? "").replace(/:\d[\d,\s:-]*$/, "").toLowerCase();
const keyOf = (item) => (item?.id ? `${item.id}|${fileOf(item)}` : Number.isInteger(item?.numero) ? `C${item.numero}` : null);
const blocks = (item) => item?.bloqueante !== false;

/**
 * Does this return to Dev fit the lighter model? `events`: the card's; `back`: ultimoRetorno. Only minor findings: always. With blocking ones: up
 * to three, none from Security, and none that a round has already tried and failed to solve (the check repeats its number and place).
 */
export function isSmallFix(events, back) {
  if (!["review", "qa"].includes(back?.origem) || back.pendente || !Array.isArray(back.itens)) return false;
  const blocking = back.itens.filter(blocks);
  if (!back.itens.length || blocking.length > MAX_BLOCKING) return false;
  if (blocking.some((i) => typeof i !== "object" || i === null || /^S\d/i.test(i.id ?? ""))) return false;
  const rounds = events.filter((e) => e.tipo === "volta" && e.dados?.origem === back.origem);
  const before = new Set((rounds.at(-2)?.dados?.itens ?? []).map(keyOf).filter(Boolean));
  return !blocking.some((i) => before.has(keyOf(i)));
}

/**
 * Which model a Dev start takes: { light, resume }. `resume`: whether the card would go on in its last session. A session never changes model
 * midway (the whole conversation would be written to the cache again), so one that began light stays light, unless the owner asked for something
 * or the tests failed twice on it: then a new session starts on the card's model.
 */
export function modelForDev({ events, back, resume, conflicts = false }) {
  if (!resume) return { light: !conflicts && isSmallFix(events, back), resume: false };
  const start = events.findLastIndex((e) => e.tipo === "etapa" && e.dados?.etapa === "dev" && e.dados?.nova);
  if (events[start]?.dados?.light !== true) return { light: false, resume: true };
  const since = events.slice(start + 1).filter((e) => e.tipo === "volta");
  const hard = conflicts || since.some((e) => !CORRECTIONS.includes(e.dados?.origem)) || since.filter((e) => e.dados?.origem === "checagem").length > 1;
  return hard ? { light: false, resume: false } : { light: true, resume: true };
}
