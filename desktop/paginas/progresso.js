// The "preparing" screen bar calculation: 0 to 100%, forward only, 100% only when the dashboard answers.
// Without DOM: the page (preparando.js) calls `receber` on each app notice and `andar` each frame; tests
// (desktop/progresso.test.mjs) load this file in a separate context and call the same functions.
//
// Each step has a weight (bar slice) and a tau (typical seconds, to advance alone when there is no measure).
// The app notice brings, when possible, `fracao` (how much of the step really walked, 0 to 1) and `teto` (how far the bar may
// advance alone before next milestone). Without them the bar walks slowly to the step's TETO_PADRAO, slower and slower,
// and never reaches its end. A finishing step jumps to the slice end.
//
// A step "already here" (its first notice comes with fracao 1) or the app did not even announce spends no bar: its slice
// is split among those missing. So on everyday opening (only database and dashboard really) the bar does not
// jump from 2% to 85% then crawl: goes 0 to 100% in the time of what runs.
(function (raiz) {
  "use strict";

  // Weights by first installation time on a home connection (~50 Mbit/s): OpenClaw comes in installer and is only extracted
  // (~8 s; without the package, the backup npm takes ~80 s and the bar follows its real progress), Claude Code downloads ~160 MB
  // (~30 s), new database and migrations ~10 s, dashboard ~10 s, folder ~3 s.
  const PASSOS = [
    { id: "workspace", peso: 0.02, tau: 2 },
    { id: "openclaw", peso: 0.2, tau: 8 },
    { id: "claude", peso: 0.6, tau: 30 },
    { id: "banco", peso: 0.08, tau: 5 },
    { id: "servicos", peso: 0.1, tau: 3 },
  ];
  const TETO_PADRAO = 0.92;
  const TETO_MAXIMO = 0.99;
  const ANTES_DO_FIM = 0.995;

  const numero = (x) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : null);

  // `inicio`: seconds (the clock the page uses). Returns { receber(notice, t), andar(t) }; `andar` returns the snapshot.
  function criarProgresso({ passos = PASSOS, inicio = 0 } = {}) {
    const n = passos.length;
    const estados = passos.map((_, i) => (i === 0 ? "agora" : "falta"));
    const textos = passos.map(() => "");
    let atual = 0;
    let base = 0; // the bar when the current step started
    let restante = passos.reduce((s, p) => s + p.peso, 0); // weights from current on
    let f = 0, fracao = 0, teto = TETO_PADRAO, visto = false, jaEstava = false;
    let t0 = inicio, ultimoT = inicio, fim = false, erro = null, voltar = false;
    let estimativa = null;

    const fatia = () => (atual < n ? passos[atual].peso / restante : 0);
    // Before "ready" the bar does not touch the end, not even with the last step saying it finished.
    const valor = () => (fim ? 1 : Math.min(ANTES_DO_FIM, base + (1 - base) * fatia() * f));

    // Closes the current step. A step that ran jumps to slice end; a skipped step stays where it is and its slice vanishes.
    function fechar() {
      if (visto && !jaEstava) f = 1;
      base = valor();
      estados[atual] = "feito";
      restante -= passos[atual].peso;
      atual++;
      f = 0; fracao = 0; teto = TETO_PADRAO; visto = false; jaEstava = false;
      if (atual < n) estados[atual] = "agora";
    }

    function receber(aviso, t) {
      if (t !== undefined) andar(t);
      if (!aviso || fim || erro) return;
      if (aviso.erro) {
        erro = String(aviso.erro);
        voltar = Boolean(aviso.voltar);
        if (atual < n) estados[atual] = "erro";
        return;
      }
      if (aviso.passo === "pronto") {
        while (atual < n) { if (!visto) jaEstava = true; fechar(); }
        fim = true;
        estimativa = null;
        return;
      }
      const i = passos.findIndex((p) => p.id === aviso.passo);
      if (i < atual) return; // unknown or earlier: the bar does not go back
      while (atual < i) fechar();
      const fr = numero(aviso.fracao);
      if (!visto) { visto = true; jaEstava = fr === 1; }
      if (typeof aviso.texto === "string") textos[atual] = aviso.texto;
      if (jaEstava) return; // spends no bar: the slice vanishes when next step arrives
      if (fr !== null) { fracao = Math.max(fracao, fr); f = Math.max(f, fracao); }
      const te = numero(aviso.teto);
      if (te !== null) teto = Math.max(fracao, fracao >= 1 ? 1 : Math.min(te, TETO_MAXIMO));
      else teto = Math.max(teto, Math.min(fracao, TETO_MAXIMO));
    }

    function andar(t) {
      const dt = Math.max(0, (t ?? ultimoT) - ultimoT);
      ultimoT = Math.max(ultimoT, t ?? ultimoT);
      if (!fim && !erro && atual < n && !jaEstava && f < teto && dt > 0) {
        f += (teto - f) * (1 - Math.exp(-dt / passos[atual].tau));
      }
      const v = valor();
      // Time left: time so far by what walked, smoothed. Only when there is something to measure and not the quick opening.
      const passou = ultimoT - t0;
      if (!fim && !erro && passou >= 8 && v >= 0.08 && v <= 0.97) {
        const agora = (passou * (1 - v)) / v;
        estimativa = estimativa === null ? agora : estimativa + (agora - estimativa) * (1 - Math.exp(-dt / 6));
      } else if (fim || erro || v > 0.97) estimativa = null;
      return {
        valor: v,
        fim,
        erro,
        voltar,
        atual: atual < n ? passos[atual].id : null,
        passos: passos.map((p, i) => ({ id: p.id, estado: fim ? "feito" : estados[i], texto: textos[i] })),
        faltaS: estimativa === null ? null : Math.max(0, estimativa),
      };
    }

    return { receber, andar };
  }

  // What the bar shows chases the calculated value without ever going back: jumps become a short slide.
  function suavizar(mostrado, alvo, dt, { tau = 0.18 } = {}) {
    if (alvo <= mostrado) return mostrado;
    const proximo = mostrado + (alvo - mostrado) * (1 - Math.exp(-Math.max(0, dt) / tau));
    return alvo - proximo < 0.0005 ? alvo : proximo;
  }

  // The number beside the bar: integer, rounded down, and 100 only at end.
  function porcento(mostrado, fim) {
    if (fim && mostrado >= 0.995) return 100;
    return Math.min(99, Math.floor(mostrado * 100));
  }

  // "About 3 min left": rounded, without seconds (it is an estimate).
  function textoDaFalta(segundos) {
    if (segundos === null || segundos === undefined || !Number.isFinite(segundos)) return "";
    if (segundos < 45) return "Falta menos de 1 min";
    if (segundos < 90) return "Falta cerca de 1 min";
    return `Faltam cerca de ${Math.round(segundos / 60)} min`;
  }

  raiz.RevyProgresso = { PASSOS, TETO_PADRAO, criarProgresso, suavizar, porcento, textoDaFalta };
})(globalThis);
