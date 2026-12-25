// A person's WhatsApp session: connects, shows the QR, stores what arrives and comes back when the network drops. The socket comes in through
// `abrirSocket` (the real one is in baileys.mjs; tests use a fake).
//
// States: conectando, qr, ligada, esperando (dropped, comes back by itself) and those that stop until the person acts:
//   qr-venceu    nobody read the QR
//   deslogada    the device was disconnected on the phone
//   recusada     WhatsApp refused the number (block)
//   substituida  the same session was opened elsewhere
import { conteudoDe, ehGrupo, ehLid, idLimpo, limparNome, mensagemDe, mudancaDe, numeroDe, par, temporariaDe } from "./mensagens.mjs";

// After each consecutive drop, how long to wait. The last one applies from then on.
export const ESPERAS_MS = [2_000, 5_000, 15_000, 30_000, 60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000];
// Connected for this long, the next drop restarts from the shortest wait.
const FIRME_MS = 60_000;
const RECOMECE = 515;
const PARA = { 401: "deslogada", 419: "deslogada", 411: "deslogada", 403: "recusada", 440: "substituida" };
// Database down: what arrived waits in the queue, up to this much.
const FILA_MAXIMA = 2_000, ESPERA_DO_BANCO_MS = 5_000, TENTATIVAS_DO_BANCO = 60;

export function criarSessao({ pessoa, guarda, abrirSocket, apagarSessao, aoMudar = () => {}, aoFalhar = () => {}, aoAck = () => {}, agendar = (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return () => clearTimeout(t); }, agora = Date.now, sorte = Math.random }) {
  let estado = "parada", qr = null, numero = null, socket = null, tentativa = 0, ligadaEm = 0, cancelarEspera = null, pareando = false, vez = 0, aviso = 0, naFila = 0;
  let fila = Promise.resolve();

  const mudar = async (novo, extra = {}) => { estado = novo; qr = extra.qr ?? null; await aoMudar({ pessoa, estado, numero }); };

  // One write at a time, in arrival order: delete after storing, never before. A failure never carries the content.
  function enfileirar(fazer) {
    if (naFila >= FILA_MAXIMA) { aoFalhar("fila"); return; }
    naFila++;
    fila = fila.then(async () => {
      for (let i = 0; ; i++) {
        try { return await fazer(); } catch (e) {
          if (e?.status !== 503 || i >= TENTATIVAS_DO_BANCO) { aoFalhar(e?.status === 503 ? "banco" : "guardar"); return; }
          await new Promise((ok) => agendar(ok, ESPERA_DO_BANCO_MS));
        }
      }
    }).finally(() => { naFila--; });
  }

  // WhatsApp sends the number and lid in differently named fields; the pair wants the one missing from the id.
  const doPar = (c) => par(c.id, ehLid(idLimpo(c.id)) ? c.phoneNumber ?? c.pnJid : c.lid ?? c.lidJid);
  const contatoDe = (c, { agenda = true } = {}) => ({ par: doPar(c), nome: agenda ? limparNome(c.name) : null, apelido: limparNome(c.notify ?? c.verifiedName) });
  const conversaDe = (c) => ({ par: doPar(c), nome: limparNome(c.name ?? c.subject), temporaria: temporariaDe(c) ?? (c.ephemeralDuration !== undefined ? Number(c.ephemeralDuration) || 0 : undefined) });
  const mensagens = (lista) => lista.map((m) => { try { return mensagemDe(m); } catch { return null; } }).filter(Boolean);

  function ouvir(ev, minha) {
    const quando = (nome, fazer) => ev.on(nome, (dado) => { if (minha === vez && numero) { const num = numero; enfileirar(() => fazer(num, dado)); } });
    const conversas = async (num, lista) => {
      for (const c of lista) { const x = conversaDe(c); if (x.par && (x.temporaria !== undefined || (x.nome && ehGrupo(x.par.id)))) await guarda.guardarConversa(num, x); }
    };
    quando("messaging-history.set", async (num, { chats = [], contacts = [], messages = [], lidPnMappings = [] }) => {
      for (const m of lidPnMappings) { const p = par(m.lid, m.pn); if (p?.lid) await guarda.juntar(num, p.id, p.lid); }
      await conversas(num, chats);
      // The name in history may be what the other person chose: only the conversation `name` is the contact list's.
      await guarda.guardarContatos(num, [...contacts.map((c) => contatoDe(c, { agenda: false })), ...chats.map((c) => contatoDe({ id: c.id, pnJid: c.pnJid, lidJid: c.lidJid, name: c.name }))]);
      await guarda.guardarMensagens(num, mensagens(messages), { aoVivo: false });
    });
    quando("messages.upsert", (num, { messages = [] }) => guarda.guardarMensagens(num, mensagens(messages), { aoVivo: true }));
    // The receipt (delivered, read) of my own: does not touch storage nor wait for the write queue. No text, only id and state.
    ev.on("messages.update", (lista) => {
      if (minha !== vez || !Array.isArray(lista)) return;
      for (const u of lista) if (u?.key?.fromMe === true && u.key.id && typeof u.update?.status === "number") { try { aoAck({ id: String(u.key.id).slice(0, 128), status: u.update.status }); } catch { /* the notice does not drop the session */ } }
    });
    quando("messages.update", async (num, lista) => { for (const u of lista) { const m = mudancaDe(u); if (m) await guarda.mudarMensagem(num, m); } });
    quando("messages.delete", async (num, d) => {
      if (d.all) return guarda.apagarMensagens(num, par(d.jid), null);
      for (const k of d.keys ?? []) await guarda.apagarMensagens(num, par(k.remoteJid, k.remoteJidAlt), [k.id]);
    });
    quando("chats.delete", async (num, ids) => { for (const id of ids) await guarda.apagarMensagens(num, par(id), null); });
    for (const nome of ["chats.upsert", "chats.update", "groups.upsert", "groups.update"]) quando(nome, conversas);
    for (const nome of ["contacts.upsert", "contacts.update"]) quando(nome, (num, lista) => guarda.guardarContatos(num, lista.map((c) => contatoDe(c))));
    quando("lid-mapping.update", async (num, dado) => { for (const m of [dado].flat()) { const p = par(m.lid, m.pn); if (p?.lid) await guarda.juntar(num, p.id, p.lid); } });
  }

  async function abrir() {
    const minha = ++vez;
    cancelarEspera = null;
    await mudar("conectando");
    let s;
    try { s = await abrirSocket({ pessoa }); } catch { if (minha === vez) await esperar(); return; }
    if (minha !== vez) { s.end?.(); return; }
    socket = s;
    // A session that already existed knows the number before connecting: nothing arriving right on return is lost.
    if (!pareando) numero ??= numeroDe(idLimpo(s.user?.id));
    ouvir(s.ev, minha);
    s.ev.on("connection.update", (u) => { if (minha === vez) conexao(u).catch(() => aoFalhar("conexao")); });
  }

  async function conexao({ connection, qr: novoQr, lastDisconnect }) {
    if (novoQr && pareando) await mudar("qr", { qr: novoQr });
    // Asked for a QR on an already existing session: the credentials are no longer valid.
    else if (novoQr) return parar("deslogada", { apagar: true });
    if (!connection) return;
    const minha = vez, este = ++aviso;
    if (connection === "open") {
      numero = numeroDe(idLimpo(socket.user?.id));
      if (!numero) return parar("recusada", { apagar: true });
      pareando = false;
      ligadaEm = agora();
      await guarda.ligar(numero);
      // Caiu ou foi desligada enquanto o banco gravava: "ligada" agora passaria por cima do que veio depois.
      if (minha !== vez || este !== aviso) return;
      await mudar("ligada");
    }
    if (connection !== "close") return;
    const codigo = lastDisconnect?.error?.output?.statusCode;
    if (codigo === RECOMECE) return abrir();
    if (PARA[codigo]) return parar(PARA[codigo], { apagar: PARA[codigo] !== "substituida" });
    if (pareando) return parar("qr-venceu", { apagar: true });
    await esperar();
  }

  async function esperar() {
    if (ligadaEm && agora() - ligadaEm > FIRME_MS) tentativa = 0;
    ligadaEm = 0;
    if (pareando) return parar("qr-venceu", { apagar: true });
    const ms = ESPERAS_MS[Math.min(tentativa++, ESPERAS_MS.length - 1)];
    await mudar("esperando");
    const minha = vez;
    cancelarEspera = agendar(() => { if (minha === vez) abrir().catch(() => aoFalhar("conexao")); }, Math.round(ms * (1 + sorte() * 0.2)));
  }

  // End of the line: nothing tries again on its own.
  async function parar(novo, { apagar }) {
    vez++;
    cancelarEspera?.();
    cancelarEspera = null;
    pareando = false;
    const s = socket;
    socket = null;
    try { s?.end?.(); } catch { /* already down */ }
    if (apagar) { await guarda.desligar().catch(() => aoFalhar("banco")); await apagarSessao(); }
    await mudar(novo);
  }

  return {
    pessoa,
    estado: () => ({ estado, qr, numero }),
    ligar: () => { tentativa = 0; return abrir(); },
    // New connection, from the screen: the QR only exists from here until someone reads it or it expires.
    parear: async () => { vez++; cancelarEspera?.(); try { socket?.end?.(); } catch { /* already down */ } socket = null; numero = null; await apagarSessao(); pareando = true; tentativa = 0; return abrir(); },
    // Disconnects the device on WhatsApp (vanishes from the list on the phone) and deletes the session, even if telling WhatsApp fails.
    async desconectar() {
      const s = socket;
      vez++;
      socket = null;
      let avisou = false;
      try { if (s && estado === "ligada") { await s.logout(); avisou = true; } } catch { /* no network: the session is deleted here anyway */ }
      await parar("parada", { apagar: true });
      try { s?.end?.(); } catch { /* already down */ }
      return { avisou };
    },
    fechar: () => { vez++; cancelarEspera?.(); try { socket?.end?.(); } catch { /* already down */ } socket = null; },
    async enviar({ conversa, texto, temporaria, imagem }) {
      if (estado !== "ligada" || !socket) throw Object.assign(new Error("O WhatsApp está sem conexão agora. Não mandei."), { status: 503 });
      const conteudo = Buffer.isBuffer(imagem) ? { image: imagem, caption: texto } : { text: texto, linkPreview: null };
      const info = await socket.sendMessage(conversa, conteudo, temporaria > 0 ? { ephemeralExpiration: temporaria } : {});
      // The echo of our own send arrives through messages.upsert; storing here too does not duplicate (same id).
      const m = temporaria > 0 || !info || !conteudoDe(info.message) ? null : mensagemDe(info);
      if (m && numero) { const num = numero; enfileirar(() => guarda.guardarMensagens(num, [m], { aoVivo: true })); }
      return Buffer.isBuffer(imagem) ? { id: info?.key?.id ?? null, jid: info?.key?.remoteJid ?? conversa } : { id: info?.key?.id ?? null };
    },
    // "typing…" (on) or nothing (off) in the conversation. Without connection does nothing; a network error rises (the caller ignores).
    async digitando(conversa, ligado = true) {
      if (estado !== "ligada" || !socket?.sendPresenceUpdate) return;
      await socket.sendPresenceUpdate(ligado ? "composing" : "paused", conversa);
    },
    // Does the number have an account? The right jid, or null. Only with the session connected; a network error rises (the caller decides).
    async existe(numero) {
      if (estado !== "ligada" || !socket) throw Object.assign(new Error("Sem conexão agora."), { status: 503 });
      const [r] = (await socket.onWhatsApp(String(numero).replace(/\D/g, ""))) ?? [];
      return r?.exists ? r.jid : null;
    },
    assentar: () => fila,
  };
}
