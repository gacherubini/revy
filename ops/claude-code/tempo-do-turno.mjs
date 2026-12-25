// Clock cap of a `claude` process outside the pipeline (the dashboard chat turn). Owner's request, 21 Dec 2026: 30 min
// cut long work; it went to 2 hours. Module without dependencies: ajudantes-hook and the prospecting runs read from here.
export const TEMPO_MAX_DO_TURNO_MS = 2 * 60 * 60_000;
