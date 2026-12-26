// Joins the message list that arrived (from screen or server) with the one in the database, without deleting what the sender did not
// know. The screen only has the last MAX_MSGS and may be stale (another tab, phone, Telegram, routine): what is missing from its
// list is not removal. Only what is named in `tirar` leaves the database, and only a message the agent has not read (`naoLida`).
// There is no database here: lists go in and out; conversations.mjs reads and writes.

const PARADO = /^_Parado a pedido[. ]/, SO_COMECO = 40;
const chave = (m) => `${m.papel}\n${m.texto.trim()}`;
const finito = (v) => typeof v === "number" && Number.isFinite(v);

// Equal texts ("ok", "Feito.") are only told apart by the data: time, duration and the unread mark break ties. The weight of the pair is
// much greater than the sum of tie-breakers, so they never remove a pair from the list.
const PAR = 1000;
function peso(a, b) {
  let p = PAR;
  for (const k of ["quando", "duracao"]) if (finito(a[k]) && finito(b[k])) p += a[k] === b[k] ? 2 : -1;
  return p + ((a.naoLida === true) === (b.naoLida === true) ? 0 : -2);
}

// Without the final "_Parado a pedido._"; null when the speech was not stopped.
function antesDoParado(texto) {
  const i = PARADO.test(texto) ? 0 : texto.lastIndexOf("\n\n_Parado a pedido");
  return i < 0 ? null : texto.slice(0, i).replace(/\n```$/, "").trimEnd();
}
// The same agent speech with the text changed in a known way: returns the text that stays, or null if they are different speeches.
// Stopped: the screen puts what it had already written above the notice (comOQueDisse). A block cut by a midway message: the screen may
// have only the start of what the server wrote.
function mesmaFala(a, b) {
  const x = a.trim(), y = b.trim(), px = antesDoParado(x), py = antesDoParado(y), maior = x.length >= y.length ? a : b;
  if (px !== null && py !== null) return px.startsWith(py) || py.startsWith(px) ? maior : null;
  // Stopped just as it was finishing: the whole reply counts.
  if (px !== null) return px && y.startsWith(px) ? b : null;
  if (py !== null) return py && x.startsWith(py) ? a : null;
  const curto = x.length < y.length ? x : y;
  return curto.length >= SO_COMECO && (x.startsWith(y) || y.startsWith(x)) ? maior : null;
}

// For each message that arrived, the index of the same one in the database (or -1). `soltas`: those found out of order, which stay where the database has them.
function alinhar(banco, chegou) {
  const n = banco.length, m = chegou.length, ids = new Map();
  const id = (x) => { const k = chave(x); if (!ids.has(k)) ids.set(k, ids.size); return ids.get(k); };
  const a = banco.map(id), b = chegou.map(id), larg = m + 1, pontos = new Float64Array((n + 1) * larg);
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    let v = Math.max(pontos[(i - 1) * larg + j], pontos[i * larg + j - 1]);
    if (a[i - 1] === b[j - 1]) v = Math.max(v, pontos[(i - 1) * larg + j - 1] + peso(banco[i - 1].dados, chegou[j - 1].dados));
    pontos[i * larg + j] = v;
  }
  // From back to front. On a tie the newest in the database counts (the screen list is the end of the conversation) and the oldest on screen (the
  // one the database does not have yet is the last).
  const par = new Array(m).fill(-1), usada = new Array(n).fill(false), soltas = new Set();
  for (let i = n, j = m; i > 0 && j > 0;) {
    if (pontos[i * larg + j] === pontos[i * larg + j - 1]) j--;
    else if (a[i - 1] === b[j - 1] && pontos[i * larg + j] === pontos[(i - 1) * larg + j - 1] + peso(banco[i - 1].dados, chegou[j - 1].dados)) { par[j - 1] = i - 1; usada[i - 1] = true; i--; j--; }
    else i--;
  }
  // Between two pairs, the agent speech that only changed text is the same row.
  const texto = new Map();
  for (let j = 0, de = 0; j < m; j++) {
    if (par[j] >= 0) { de = par[j] + 1; continue; }
    if (chegou[j].papel !== "assistant") continue;
    const depois = par.findIndex((p, k) => k > j && p >= 0), ate = depois < 0 ? n : par[depois];
    for (let i = de; i < ate; i++) {
      const fica = usada[i] || banco[i].papel !== "assistant" ? null : mesmaFala(banco[i].texto, chegou[j].texto);
      if (fica === null) continue;
      par[j] = i; usada[i] = true; texto.set(j, fica); de = i + 1; break;
    }
  }
  // The midway message, the block it cut and the voice speech may be in another order on screen: the time, the voice or a long
  // agent text say it is the same.
  for (let j = 0; j < m; j++) if (par[j] < 0) {
    const s = chegou[j].dados, i = banco.findIndex((d, k) => !usada[k] && a[k] === b[j] && ((finito(s.quando) && d.dados.quando === s.quando) || (s.voz === true && d.dados.voz === true) || (d.papel === "assistant" && d.texto.length >= SO_COMECO)));
    if (i >= 0) { par[j] = i; usada[i] = true; soltas.add(j); }
  }
  return { par, usada, soltas, texto };
}

const tamanho = (v) => JSON.stringify(v)?.length ?? 0;
// The value that stays when both sides have it: the most complete. On a tie, the database's.
function maisCompleto(d, s) {
  if (Array.isArray(d) && Array.isArray(s) && d.length !== s.length) return s.length > d.length ? s : d;
  if (d && s && typeof d === "object" && typeof s === "object") return tamanho(s) > tamanho(d) ? s : d;
  return d === null || d === undefined || (s === true && d === false) ? s : d;
}
// An already decided approval does not go back to pending; the one only one side has stays.
function juntarAprovacoes(d, s) {
  const daTela = new Map(s.map((x) => [x?.id, x])), lista = d.map((x) => (x?.estado === "pendente" && daTela.get(x.id)?.estado && daTela.get(x.id).estado !== "pendente" ? daTela.get(x.id) : x));
  return [...lista, ...s.filter((x) => !d.some((y) => y?.id === x?.id))];
}
export function juntarDados(d, s) {
  const r = { ...d };
  for (const [k, v] of Object.entries(s)) {
    if (k === "naoLida" || k === "motivo" || v === undefined || v === null) continue;
    r[k] = !(k in d) ? v : k === "aprovacoes" && Array.isArray(d[k]) && Array.isArray(v) ? juntarAprovacoes(d[k], v)
      : k === "pensamento" && typeof v === "string" && v.length > String(d[k]).length ? v : maisCompleto(d[k], v);
  }
  return r;
}

// `banco`: rows { ordem, papel, texto, dados } in order; `chegou`: { papel, texto, dados }.
// Returns the final list, in order: { i, j, texto } with `i` the database row and `j` the one that arrived (one of the two may be missing),
// and `saem`, the indexes to delete. `servidor`: the exchange it records; what is new goes right after the previous pair.
export function planejar(banco, chegou, { tirar = [], servidor = false } = {}) {
  const { par, usada, soltas, texto } = alinhar(banco, chegou);
  const saem = new Set();
  for (const t of tirar) { const i = banco.findLastIndex((d, k) => !usada[k] && !saem.has(k) && d.papel === "user" && d.dados.naoLida === true && d.texto.trim() === t.trim()); if (i >= 0) saem.add(i); }
  // Where each new one goes: before the next pair (after what only the database has there); without a next one, at the end.
  const antesDe = Array.from({ length: banco.length + 1 }, () => []);
  const naOrdem = (k) => par[k] >= 0 && !soltas.has(k);
  chegou.forEach((_, j) => {
    if (par[j] >= 0) return;
    const antes = servidor ? par.findLastIndex((_p, x) => x < j && naOrdem(x)) : -1;
    if (antes >= 0) return antesDe[par[antes] + 1].push(j);
    const k = par.findIndex((_p, x) => x > j && naOrdem(x));
    antesDe[k < 0 ? banco.length : par[k]].push(j);
  });
  const lista = [], deQuem = new Map(par.map((i, j) => [i, j]));
  for (let i = 0; i <= banco.length; i++) {
    for (const j of antesDe[i]) lista.push({ j, papel: chegou[j].papel });
    if (i < banco.length && !saem.has(i)) { const j = deQuem.get(i); lista.push({ i, j, papel: banco[i].papel, ...(texto.has(j) && { texto: texto.get(j) }) }); }
  }
  return { lista, saem: [...saem], sozinhas: banco.filter((_, i) => !usada[i]), pares: par.filter((i) => i >= 0).length };
}
