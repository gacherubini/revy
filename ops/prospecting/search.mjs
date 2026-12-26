// The Search: runs gosom (Docker) per city and, at the end of each, reads its out.csv and fills the Queue. Work of the dashboard
// process. Progress (current city, cities done, gosom that exited with 0) is in the database: a dashboard restarted midway
// resumes the search on start (`recuperar`), from the first city without stored leads.
// The command is the one of the old lib/maps.mjs, with fixed and validated arguments, without shell: a free `docker run` accepts
// `-v /:/host`, `--privileged` and any image. The Queue flow is that of the old queue.mjs:44-83, with the same
// reason texts; the niche's `alvo` cuts after the site classification ("off target").
// No log here prints a store name or phone.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { idValido, lerAgentes } from "../agent/agents.mjs";
import { lerCliente } from "../common/client.mjs";
import { erro } from "../common/util.mjs";
import { PROSPECCAO_PADRAO, pastaDaProspeccao } from "./config.mjs";
import { auditarHtml, avaliarLoja, buscarHtml as buscarHtmlPadrao, classificarSite, completarFila, lerCsvGosom, ordenarFila } from "./queue.mjs";
import { inserirLead, jaVistos, listarLeads, mudarLead } from "./leads.mjs";
import { lerListas, lerNicho } from "./niches.mjs";
import { iso, normalizar } from "./rules.mjs";

// Pinned by digest: the image reads the internet inside the server, and a swap on Docker Hub must not get in by itself.
const IMAGEM = "gosom/google-maps-scraper:v1.30.1@sha256:f77e7ca726750bf46dfad9a1e4713d52dcd7870afcec3e834f2859fa8eb8a05a";
const GEO = /^(-?\d{1,2}(?:\.\d{1,8})?),(-?\d{1,3}(?:\.\d{1,8})?)$/;
// `<projetoBanco>-busca-<id>`: the project separates the installations sharing a Docker (each database's ids repeat).
const NOME = /^[a-z0-9][a-z0-9_-]*-busca-\d+$/;
const TETO_POR_CIDADE = 20 * 60_000;
const TETO_RM = 60_000;
const SEM_DOCKER = "A Busca precisa do Docker no servidor.";
const AVISO_REGIAO = "as lojas de lá serão cortadas: mude a região no Configurar";

/**
 * The fixed gosom docker command, in separate arguments. `pasta` is absolute and without ":" (except the drive letter), `geo` is
 * `<lat>,<lon>` in decimal, `profundidade` an integer from 1 to 20 and `nome` is `<project>-busca-<id>`. Outside that, throws.
 */
export function comandoGosom({ pasta, geo, profundidade, nome }) {
  const semDisco = typeof pasta === "string" ? pasta.replace(/^[A-Za-z]:(?=[\\/])/, "") : "";
  if (typeof pasta !== "string" || !isAbsolute(pasta) || semDisco.includes(":") || /[\0\r\n]/.test(pasta)) {
    throw new Error(`pasta da busca inválida: ${pasta}`);
  }
  const g = typeof geo === "string" ? geo.match(GEO) : null;
  if (!g || Math.abs(Number(g[1])) > 90 || Math.abs(Number(g[2])) > 180) throw new Error(`geo da busca inválido: ${geo}`);
  if (!Number.isInteger(profundidade) || profundidade < 1 || profundidade > 20) throw new Error(`profundidade da busca inválida: ${profundidade}`);
  if (typeof nome !== "string" || !NOME.test(nome)) throw new Error(`nome do container inválido: ${nome}`);
  return {
    cmd: "docker",
    args: [
      "run", "--rm", "--name", nome, "-v", "gmaps-pw-cache:/opt", "-v", `${pasta}:/work`,
      IMAGEM, "-input", "/work/queries.txt", "-results", "/work/out.csv", "-lang", "pt",
      "-geo", geo, "-depth", String(profundidade),
    ],
  };
}

/** One queries.txt line per niche search: `"<search> <city>"`. */
export function consultasDaCidade(nicho, cidade) {
  return nicho.buscas.map((b) => `${b} ${cidade.nome}`);
}

// Up to 8 places, without trailing zeros and never in scientific notation (gosom's GEO does not accept it).
const decimal = (n) => n.toFixed(8).replace(/\.?0+$/, "");

/** The city's `lat,lon`, up to 8 places. Throws if lat/lon are not numbers within range. */
export function geoDe(cidade) {
  if (!cidade || typeof cidade !== "object") throw new Error("cidade sem latitude e longitude");
  const { lat, lon } = cidade;
  if (typeof lat !== "number" || !Number.isFinite(lat) || Math.abs(lat) > 90) throw new Error(`latitude inválida: ${lat}`);
  if (typeof lon !== "number" || !Number.isFinite(lon) || Math.abs(lon) > 180) throw new Error(`longitude inválida: ${lon}`);
  return `${decimal(lat)},${decimal(lon)}`;
}

/**
 * Runs `cmd` without shell, with stdout and stderr in the `log` file (or discarded). Returns `{ codigo }`. Past `tempo`,
 * or with `sinal` aborted, kills with SIGKILL and returns `{ codigo: null, esgotado: true }` at once, without waiting for
 * `close`: `docker run` without TTY passes SIGTERM to the container and waits for it to exit. Throws only if the process does not
 * start (ENOENT = no command).
 */
export function executarPadrao(cmd, args, { tempo = TETO_POR_CIDADE, log, sinal } = {}) {
  return new Promise((ok, falha) => {
    let fd = null;
    const fechar = () => { if (fd !== null) { try { closeSync(fd); } catch { /* already closed */ } fd = null; } };
    let filho;
    try {
      if (log) fd = openSync(log, "a");
      filho = spawn(cmd, args, { stdio: ["ignore", fd ?? "ignore", fd ?? "ignore"], windowsHide: true });
    } catch (e) { fechar(); return falha(e); }
    let pronto = false;
    const fim = (fazer) => {
      if (pronto) return;
      pronto = true;
      clearTimeout(relogio);
      sinal?.removeEventListener("abort", parar);
      fechar();
      fazer();
    };
    const parar = () => fim(() => { try { filho.kill("SIGKILL"); } catch { /* already exited */ } ok({ codigo: null, esgotado: true }); });
    const relogio = setTimeout(parar, tempo);
    if (sinal?.aborted) parar();
    else sinal?.addEventListener("abort", parar, { once: true });
    filho.on("error", (e) => fim(() => falha(e)));
    filho.on("close", (codigo) => fim(() => ok({ codigo })));
  });
}

const paraBusca = (r) => ({
  id: Number(r.id), agente: r.agente, nicho: r.nicho, cidades: r.cidades, estado: r.estado, contagens: r.contagens ?? null,
  erro: r.erro ?? null, rodada: r.rodada == null ? null : Number(r.rodada), criada: iso(r.criada), inicio: iso(r.inicio), fim: iso(r.fim),
  cidadeAtual: r.cidade_atual == null ? null : Number(r.cidade_atual), cidadesFeitas: Number(r.cidades_feitas ?? 0),
});

// A search that fell while running (the dashboard restarted midway) is resumed up to this many times; on the next, it becomes `falhou`.
export const MAX_RETOMADAS = 3;
const ABERTAS = ["na-fila", "rodando"];

/**
 * Progress of an agent search, for the ver_busca tool: the given `id` or, without it, the most recent. Read only.
 * null if the agent does not have this search (or any).
 */
export async function verBusca(banco, agente, id = null) {
  const { rows: [r] } = id == null
    ? await banco.consultar("select * from prospeccao_buscas where agente = $1 order by id desc limit 1", [agente])
    : await banco.consultar("select * from prospeccao_buscas where agente = $1 and id = $2", [agente, id]);
  if (!r) return null;
  const b = paraBusca(r);
  const cidades = Array.isArray(b.cidades) ? b.cidades : [];
  const atual = b.estado === "rodando" && b.cidadeAtual != null ? cidades[b.cidadeAtual]?.nome ?? null : null;
  return {
    busca: b.id, estado: b.estado, nicho: b.nicho, cidadeAtual: atual, cidadesFeitas: b.cidadesFeitas, cidadesTotal: cidades.length,
    leadsEntraram: b.contagens?.entraram ?? 0, erro: b.erro, inicio: b.inicio, fim: b.fim,
  };
}

// One city's counts added to the previous ones.
function somarContagens(a, b) {
  if (!a) return b;
  const sairam = { ...a.sairam };
  for (const [k, v] of Object.entries(b.sairam)) sairam[k] = (sairam[k] || 0) + v;
  return { lidas: a.lidas + b.lidas, entraram: a.entraram + b.entraram, semSite: a.semSite + b.semSite, siteFraco: a.siteFraco + b.siteFraco, sairam };
}

// Maps sometimes sends the city without accent: compares without case and accent.
const chaveCidade = (t) => normalizar(t).normalize("NFD").replace(/\p{M}/gu, "");

function cidadeAvulsa(c) {
  const ok = c && typeof c === "object" && !Array.isArray(c) && typeof c.nome === "string" && c.nome.trim() !== ""
    && c.nome.length <= 60 && !/[\0\r\n]/.test(c.nome);
  if (!ok) throw erro(400, "A cidade da busca deve ter nome (até 60 caracteres), latitude e longitude.");
  try { geoDe(c); } catch { throw erro(400, "A cidade da busca deve ter latitude de -90 a 90 e longitude de -180 a 180."); }
  return { nome: c.nome, lat: c.lat, lon: c.lon };
}

/** The cities of a search without a chosen city: the niche's or, if it has none, the agent's default ones (the lists). */
export const cidadesDoNicho = (nicho, listas) => (nicho.cidades?.length ? nicho.cidades : listas.cidades ?? []);

// Without `cidade`: those of cidadesDoNicho. Name: from the niche, then the lists. Object: validated `{ nome, lat, lon }`.
function cidadesDaBusca(nicho, listas, cidade) {
  if (cidade === undefined || cidade === null) {
    const cidades = cidadesDoNicho(nicho, listas);
    if (!cidades.length) throw erro(400, "Nenhuma cidade cadastrada para buscar, nem no nicho nem no agente: cadastre no Configurar.");
    return cidades.map(cidadeAvulsa);
  }
  if (typeof cidade === "string") {
    const k = chaveCidade(cidade);
    const achada = [...(nicho.cidades ?? []), ...(listas.cidades ?? [])].find((c) => chaveCidade(c.nome) === k);
    if (!achada) throw erro(400, `Cidade sem latitude e longitude cadastradas: ${cidade.slice(0, 60)}. Mande lat e lon, ou cadastre a cidade.`);
    return [cidadeAvulsa(achada)];
  }
  return [cidadeAvulsa(cidade)];
}

/**
 * @param {{ banco: { consultar: Function, transacao?: Function }, raiz: string, home?: string,
 *   executar?: Function, buscarHtml?: Function, agora?: () => number, cronometro?: () => number }} deps `cronometro`: ms, only for measuring intervals
 */
export function criarBuscas({
  banco, raiz, home = homedir(), executar = executarPadrao, buscarHtml = buscarHtmlPadrao, agora = () => Date.now(),
  tetoPorCidade = TETO_POR_CIDADE, cronometro = () => performance.now(),
}) {
  // One container at a time per installation: searches go into an in-memory queue.
  let cadeia = Promise.resolve();
  const agoraData = () => new Date(agora());

  // The name carries the database project: `recuperar` and the cap's `rm -f` only touch this installation's containers.
  const nomeDoContainer = (id) => `${lerCliente(raiz).projetoBanco}-busca-${id}`;
  // `docker rm -f` through the injected executar, with its own cap: not even a stuck rm holds the search.
  const removerContainer = (nome) => new Promise((ok) => {
    const relogio = setTimeout(ok, TETO_RM);
    executar("docker", ["rm", "-f", nome], { tempo: TETO_RM }).catch(() => {}).finally(() => { clearTimeout(relogio); ok(); });
  });

  const marcar = (id, campos) => {
    const chaves = Object.keys(campos);
    const sets = chaves.map((k, i) => `${k} = $${i + 2}`).join(", ");
    return banco.consultar(`update prospeccao_buscas set ${sets} where id = $1`, [id, ...chaves.map((k) => campos[k])]);
  };

  function pastaDaCidade(agente, id, n) {
    const base = resolve(pastaDaProspeccao(lerCliente(raiz), home, agente), "buscas");
    const pasta = resolve(base, String(id), String(n));
    const rel = relative(base, pasta);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("pasta da busca fora da pasta da prospecção");
    return pasta;
  }

  // gosom in one city. `{ colhida, nota }`: colhida when it exited with code 0 (its out.csv is complete);
  // nota when it passed the cap or exited with an error. The out.csv, even partial, stays in the folder for the city entry.
  async function colherCidade({ id, agente, nicho, profundidade }, cidade, n) {
    const nome = nomeDoContainer(id);
    const pasta = pastaDaCidade(agente, id, n);
    mkdirSync(pasta, { recursive: true });
    rmSync(join(pasta, "out.csv"), { force: true });
    writeFileSync(join(pasta, "queries.txt"), consultasDaCidade(nicho, cidade).join("\n") + "\n");
    const { cmd, args } = comandoGosom({ pasta, geo: geoDe(cidade), profundidade, nome });
    // The cap is the search's, not executar's: the city closes as exhausted even if the client `close` never comes.
    const ctrl = new AbortController();
    let relogio;
    const estouro = new Promise((ok) => { relogio = setTimeout(() => ok({ codigo: null, esgotado: true }), tetoPorCidade); });
    const rodando = executar(cmd, args, { tempo: tetoPorCidade, log: join(pasta, "gosom.log"), sinal: ctrl.signal });
    rodando.catch(() => {});
    let r;
    try {
      r = await Promise.race([rodando, estouro]);
    } catch (e) {
      if (e?.code === "ENOENT") throw Object.assign(new Error(SEM_DOCKER), { paraODono: true });
      throw e;
    } finally {
      clearTimeout(relogio);
    }
    if (r?.esgotado) {
      // SIGKILL on the client and, at once, the container leaves by name: killing `docker run` does not stop the container.
      ctrl.abort();
      await removerContainer(nome);
      return { colhida: false, nota: `${cidade.nome}: o gosom passou de 20 min e foi parado.` };
    }
    if (r?.codigo !== 0) return { colhida: false, nota: `${cidade.nome}: o gosom saiu com código ${r?.codigo}.` };
    return { colhida: true, nota: null };
  }

  // The stores of city `n`'s out.csv; without the file, none.
  function lojasDaCidade(agente, id, n) {
    const csv = join(pastaDaCidade(agente, id, n), "out.csv");
    return existsSync(csv) ? lerCsvGosom(readFileSync(csv, "utf8")) : [];
  }

  // The old queue.mjs:44-83, over the database, for one city's stores. `vistos` are the place_ids of the CSVs of previous
  // cities of this search (the "duplicate in CSV" applies across cities). `gravar(q, counts)` runs in the same transaction as the
  // inserts: the city goes in whole together with the search progress, or nothing of it goes in.
  async function encherFila({ agente, nicho, listas, limites, lojas, vistos, gravar }) {
    const opcoes = { nicho, limites };
    // The niche's `fila` leads that came back in the search get new rating, reviews and photo (the old `--completar`).
    const naFila = await listarLeads(banco, { agente, nicho: nicho.slug, etapas: ["fila"] });
    const { mudados } = completarFila(naFila, lojas, opcoes);
    for (const l of mudados) await mudarLead(banco, l.id, (lead) => { completarFila([lead], lojas, opcoes); });

    const { rows } = await banco.consultar("select place_id from prospeccao_leads where place_id is not null");
    const noEstado = new Set(rows.map((r) => r.place_id));
    const vistosNoBanco = await jaVistos(banco);
    const sairam = {};
    const sai = (motivo) => { sairam[motivo] = (sairam[motivo] || 0) + 1; };
    const candidatos = [];
    let devolvido = cronometro();
    for (const loja of lojas) {
      // Checking stores is direct work in the dashboard process: every 50 ms it goes back to serving.
      if (cronometro() - devolvido > 50) { await new Promise((ok) => setImmediate(ok)); devolvido = cronometro(); }
      if (vistos.has(loja.id)) { sai("duplicada no CSV"); continue; }
      vistos.add(loja.id);
      if (noEstado.has(loja.id)) { sai("já está no estado"); continue; }
      const r = avaliarLoja(loja, { nicho, listas, limites, jaVistos: vistosNoBanco });
      if (!r.entra) { sai(r.motivo); continue; }
      candidatos.push(loja);
    }

    const aceitas = [];
    const aceitar = (item) => {
      if (nicho.alvo && !nicho.alvo.includes(item.grupo)) sai("fora do alvo");
      else aceitas.push(item);
    };
    for (const loja of candidatos) {
      const tipo = classificarSite(loja.site);
      if (tipo === "sem-site") { aceitar({ loja, grupo: "sem-site", motivo: "sem site no Maps" }); continue; }
      if (tipo === "rede-social") { aceitar({ loja, grupo: "sem-site", motivo: "só rede social no Maps" }); continue; }
      const { status, html } = await buscarHtml(loja.site);
      const a = auditarHtml(status, html);
      if (a.fraco) aceitar({ loja, grupo: "site-fraco", motivo: motivoDoSite(a.sinais) });
      else sai("site bom");
    }

    const inserir = async (q) => {
      const tx = { consultar: q };
      const saidas = { ...sairam };
      let semSite = 0;
      let siteFraco = 0;
      for (const { loja, grupo, motivo } of ordenarFila(aceitas)) {
        const id = await inserirLead(tx, {
          agente, canal: nicho.canal, placeId: loja.id || null, telefone: loja.telefone, nicho: nicho.slug, nome: loja.nome,
          cidade: loja.cidade, categoria: loja.categoria, site: loja.site, endereco: loja.endereco, nota: loja.nota,
          avaliacoes: loja.avaliacoes, foto: loja.foto, grupo, motivo, etapa: "fila",
        });
        // The place_id was already checked above: what is left of conflict is another store of the same search with the same phone.
        if (id === null) { saidas["telefone repetido"] = (saidas["telefone repetido"] || 0) + 1; continue; }
        if (grupo === "sem-site") semSite++;
        else siteFraco++;
      }
      const contagens = { lidas: lojas.length, entraram: semSite + siteFraco, semSite, siteFraco, sairam: saidas };
      await gravar(q, contagens);
      return contagens;
    };
    return banco.transacao ? banco.transacao(inserir) : inserir((sql, valores) => banco.consultar(sql, valores));
  }

  async function rodar(trabalho) {
    const { id, agente, cidades } = trabalho;
    try {
      // Resume: progress comes from the database. `inicio` stays the first time's (the deploy's wait cap counts from it).
      const { rows: [atual] } = await banco.consultar(
        "update prospeccao_buscas set estado = 'rodando', inicio = coalesce(inicio, $2), fim = null where id = $1 returning cidades_feitas, colhidas, contagens, erro",
        [id, agoraData()]);
      let feitas = Number(atual?.cidades_feitas ?? 0);
      const colhidas = new Set((Array.isArray(atual?.colhidas) ? atual.colhidas : []).map(Number));
      let contagens = atual?.contagens ?? null;
      const notas = atual?.erro ? [atual.erro] : [];
      // "duplicate in CSV" across cities: the place_ids of already entered cities, reread from disk.
      const vistos = new Set();
      for (let n = 0; n < feitas; n++) for (const loja of lojasDaCidade(agente, id, n)) vistos.add(loja.id);

      for (let n = feitas; n < cidades.length; n++) {
        await marcar(id, { cidade_atual: n });
        if (!colhidas.has(n)) {
          const { colhida, nota } = await colherCidade(trabalho, cidades[n], n);
          if (nota) notas.push(nota);
          if (colhida) {
            colhidas.add(n);
            await marcar(id, { colhidas: JSON.stringify([...colhidas].sort((a, b) => a - b)) });
          }
        }
        const lojas = lojasDaCidade(agente, id, n);
        const erroAte = notas.length ? notas.join(" ") : null;
        const daCidade = await encherFila({
          ...trabalho, lojas, vistos,
          // Only writes if nobody wrote this city before: the same city never enters the counts twice.
          gravar: async (q, c) => {
            const r = await q("update prospeccao_buscas set cidades_feitas = $2, contagens = $3, erro = $4 where id = $1 and cidades_feitas = $5",
              [id, n + 1, JSON.stringify(somarContagens(contagens, c)), erroAte, n]);
            if (r.rowCount !== 1) throw new Error("o andamento da busca mudou no meio da cidade");
          },
        });
        contagens = somarContagens(contagens, daCidade);
        feitas = n + 1;
      }

      const algumCsv = cidades.some((_, n) => existsSync(join(pastaDaCidade(agente, id, n), "out.csv")));
      if (!algumCsv && notas.length) {
        await marcar(id, { estado: "falhou", erro: notas.join(" "), cidade_atual: null, fim: agoraData() });
        return;
      }
      await marcar(id, { estado: "pronta", contagens: JSON.stringify(contagens), erro: notas.length ? notas.join(" ") : null, cidade_atual: null, fim: agoraData() });
    } catch (e) {
      const texto = e?.paraODono ? e.message : `A Busca falhou: ${String(e?.message ?? e).slice(0, 300)}`;
      await marcar(id, { estado: "falhou", erro: texto, cidade_atual: null, fim: agoraData() }).catch(() => {});
    } finally {
      deste.delete(id);
    }
  }

  // The searches this process already queued: the start `recuperar` does not take them as leftovers of a previous dashboard.
  const deste = new Set();
  const enfileirar = (trabalho) => {
    deste.add(trabalho.id);
    cadeia = cadeia.then(() => rodar(trabalho));
  };

  // What the search needs from the niche and the agent sheet, read now.
  function montarTrabalho({ id, agente, nicho, listas, cidades }) {
    const bloco = lerAgentes(raiz)[agente]?.prospeccao ?? PROSPECCAO_PADRAO;
    const profundidade = nicho.profundidade ?? bloco.busca?.profundidade ?? PROSPECCAO_PADRAO.busca.profundidade;
    return { id, agente, nicho, listas, limites: bloco.fila, cidades, profundidade };
  }

  // A search the start found open: goes back to the queue from the first city without stored leads, or closes.
  async function retomar(r) {
    const id = Number(r.id);
    const cidades = Array.isArray(r.cidades) ? r.cidades : [];
    const feitas = Number(r.cidades_feitas ?? 0);
    const fechar = (estado, texto) => banco.consultar(
      "update prospeccao_buscas set estado = $2, erro = $3, cidade_atual = null, fim = $4 where id = $1", [id, estado, texto, agoraData()]);
    if (!idValido(r.agente) || !cidades.length) return fechar("interrompida", r.erro ?? null);
    // Only the one that fell while running counts as resumed: one only queued never started.
    const retomadas = Number(r.retomadas ?? 0) + (r.estado === "rodando" ? 1 : 0);
    if (retomadas > MAX_RETOMADAS) {
      const onde = cidades[r.cidade_atual ?? feitas]?.nome;
      return fechar("falhou", `A Busca caiu ${retomadas} vezes com o painel reiniciando${onde ? `, a última em ${onde}` : ""}, e não foi retomada de novo. `
        + `${feitas} de ${cidades.length} cidades terminaram, e os leads delas já estão na Fila.`);
    }
    const nicho = await lerNicho(banco, r.agente, r.nicho);
    if (!nicho || nicho.estado !== "ativo") return fechar("interrompida", "O nicho foi pausado ou apagado antes de a Busca terminar.");
    const listas = await lerListas(banco, r.agente);
    await banco.consultar("update prospeccao_buscas set estado = 'na-fila', retomadas = $2, cidade_atual = null where id = $1", [id, retomadas]);
    enfileirar(montarTrabalho({ id, agente: r.agente, nicho, listas, cidades }));
  }

  return {
    /** Puts the search in the queue and returns at once: `{ id, avisos }`. Only `ativo` niche. */
    async iniciar({ agente, nicho: slug, cidade, rodada = null }) {
      if (!idValido(agente)) throw erro(400, "Agente inválido.");
      const nicho = await lerNicho(banco, agente, slug);
      if (!nicho) throw erro(404, "Nicho não encontrado.");
      if (nicho.estado === "rascunho") throw erro(409, "Esse nicho ainda é um rascunho: o dono aprova no cartão do nicho, no chat do agente (botão Aprovar), antes de buscar.");
      if (nicho.estado !== "ativo") throw erro(409, "Esse nicho está pausado.");
      const listas = await lerListas(banco, agente);
      const cidades = cidadesDaBusca(nicho, listas, cidade);
      const regiao = listas.regiao ?? [];
      const avisos = regiao.length
        ? cidades.filter((c) => !regiao.some((r) => chaveCidade(r) === chaveCidade(c.nome))).map((c) => `${c.nome}: ${AVISO_REGIAO}`)
        : [];
      const { rows } = await banco.consultar(
        "insert into prospeccao_buscas (agente, nicho, cidades, rodada) values ($1, $2, $3, $4) returning id",
        [agente, nicho.slug, JSON.stringify(cidades), rodada]);
      const id = Number(rows[0].id);
      enfileirar(montarTrabalho({ id, agente, nicho, listas, cidades }));
      return { id, avisos };
    },

    /**
     * On start: what was queued or running goes back to this start's queue, from the first city without stored leads;
     * already harvested cities reuse out.csv. Without cities, or with the niche out of `ativo`, becomes `interrompida`;
     * fallen more than MAX_RETOMADAS times, `falhou`. The leftover container leaves first. Returns how many searches it handled.
     */
    async recuperar() {
      const { rows } = await banco.consultar("select * from prospeccao_buscas where estado = any($1) order by id", [ABERTAS]);
      const sobras = rows.filter((r) => !deste.has(Number(r.id)));
      for (const r of sobras) {
        await removerContainer(nomeDoContainer(Number(r.id)));
        await retomar(r);
      }
      return sobras.length;
    },

    /** The agent's `n` most recent searches, newest to oldest. */
    async ultimas(agente, n = 10) {
      const { rows } = await banco.consultar("select * from prospeccao_buscas where agente = $1 order by id desc limit $2", [agente, n]);
      return rows.map(paraBusca);
    },
  };
}

function motivoDoSite(sinais) {
  if (sinais.includes("inacessivel")) return "site inacessível daqui (não confirmado fora do ar)";
  return sinais.join(", ");
}
