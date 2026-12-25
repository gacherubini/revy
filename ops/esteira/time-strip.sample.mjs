// The event log of a real task (one day, from the request to the PR), for the tests of the time strip.
export const at = (time) => Date.parse(`2026-12-20T${time}Z`);
export const ev = (time, tipo, dados = {}) => ({ quando: new Date(at(time)).toISOString(), tipo, dados });
export const CARD = { numero: 32, estado: "pr-pronta", criado: "2026-12-20T13:34:54Z" };

const stage = (etapa, from, to, extra = []) => [ev(from, "etapa", { etapa }), ev(to, "gasto", { etapa }), ...extra];
const planned = (etapa, from, to) => stage(etapa, from, to, [ev(to, "concluida", { etapa })]);
const dev = (from, written, tested, part) => [...stage("dev", from, written), ev(tested, "checagem", { ok: true }), ...(part === undefined ? [] : [ev(tested, "entregas", { de: part, ate: part + 1, total: 6 })])];
const review = (from, to) => [ev(from, "etapa", { etapa: "review" }), ev(from, "etapa", { etapa: "seguranca" }), ev(to, "gasto", { etapa: "review" })];

export const EVENTS = [
  ...planned("grill", "13:34:54", "13:36:15"), ...planned("produto", "13:36:15", "13:38:39"), ...planned("design", "13:38:39", "13:50:14"), ev("14:33:16", "aprovado"),
  ...dev("14:33:16", "14:38:07", "14:41:42", 0), ...dev("14:41:42", "14:43:55", "14:47:34", 1), ...dev("14:47:34", "14:50:16", "14:53:53", 2),
  ...dev("14:53:53", "14:59:35", "15:03:17", 3), ...dev("15:03:17", "15:07:25", "15:11:06", 4), ...dev("15:11:06", "15:19:17", "15:22:55", 5),
  ev("15:22:55", "etapa", { etapa: "review" }), ev("15:22:55", "etapa", { etapa: "seguranca" }), ev("15:23:20", "gasto", { etapa: "seguranca", ms: 24301 }),
  ev("15:25:27", "gasto", { etapa: "review" }), ev("15:25:27", "volta", { origem: "review" }),
  ...dev("15:25:27", "15:28:01", "15:31:40", 5), ...review("15:31:40", "15:32:22"),
  ...stage("qa", "15:32:22", "15:46:10", [ev("15:46:10", "volta", { origem: "qa" })]),
  ...dev("15:46:10", "15:48:22", "15:51:58", 5), ...review("15:51:58", "15:52:23"), ...stage("qa", "15:52:23", "15:54:35"),
  ev("15:54:41", "pr"),
];
