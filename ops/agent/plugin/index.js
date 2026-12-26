// Gateway plugin that applies the caps of config/tetos.json. Runs inside the OpenClaw
// process, loaded by plugins.load.paths (ops/agent/config.mjs). Only the wiring to the
// hooks is here: the rule is in criarGuarda, in ops/operations/spending.mjs, and is tested there.
//
//   before_agent_reply   before calling the model: whoever blew the day's spend gets the fixed sentence
//   before_tool_call     before each tool: past the turn cap, the call is refused
//   before_prompt_build  puts RULES, WORKSPACE and SKILLS in the prompt (ops/agent/context.mjs)
//
// The same plugin also records the turn's steps for the dashboard (ops/agent/steps.mjs) and blocks actions
// with an effect until the requester approves (ops/approval/approval.mjs). They live here so as not to create another
// plugin in the config. In the Telegram conversation only the agent sends messages.
//
// OpenClaw loads this file with require(), which does not accept a module with top-level await
// (those in ops/ have it, in the command line section). So ops/operations/spending.mjs comes in through
// import() and by the full path (measured on 10 Oct 2026).
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { pastaDoEstado } from "./state.js";

// Code comes from the engine (BRAIN_MOTOR, otherwise this repo's folder); data comes from the workspace (BRAIN_WORKSPACE, otherwise the same).
// No ops/ import here: OpenClaw loads the plugin with require() (see ops/operations/spending.test.mjs).
const MOTOR = resolve(process.env.BRAIN_MOTOR || fileURLToPath(new URL("../../..", import.meta.url)));
const WORKSPACE = resolve(process.env.BRAIN_WORKSPACE || MOTOR);

const ESTADO = () => pastaDoEstado(process.env, homedir());
// The same name as in the patch (ops/agent/openclaw-patch.mjs): a global Set of functions (runId, raw text piece).
const TEXTO_CRU = "brain.texto-cru";

export default {
  id: "brain-tetos",
  name: "Tetos do brain",
  description: "Teto de chamadas de tool por turno e de gasto por pessoa por dia.",
  register(api) {
    const ultimoRun = new Map();
    // The gateway agentId is the entry: the person (their Revy) or person--agent. A person rule reads the person; the session keeps the raw id.
    // The gateway entry (`ana` or `ana--financas`): approval requests are saved and decided with it.
    const entradaDoCtx = (ctx) => ctx?.agentId;
    const pessoaDoCtx = (ag, ctx) => (typeof ctx?.agentId === "string" ? ag.pessoaDaEntrada(ctx.agentId) : ctx?.agentId);
    // OPENCLAW_STATE_DIR is the folder of the profile the gateway itself is using.
    const guarda = import(pathToFileURL(join(MOTOR, "ops", "operations", "spending.mjs")).href)
      .then((m) => m.criarGuarda({ raiz: WORKSPACE, estado: process.env.OPENCLAW_STATE_DIR || m.estadoDoOpenClaw() }));
    // If the guard does not load, the hooks let things through and the reason goes to the gateway log.
    guarda.catch((erro) => api.logger?.error?.(`brain-tetos: tetos desligados, ops/operations/spending.mjs não carregou: ${erro?.message}`));
    const com = (fn) => async (evento, ctx) => {
      let g;
      try { g = await guarda; } catch { return undefined; }
      return fn(g, evento, ctx);
    };
    api.on("before_agent_reply", com(async (g, evento, ctx) => {
      const r = await g.antesDaResposta({ agentId: ctx?.agentId, corpo: evento?.cleanedBody });
      if (r?.handled) turnos?.teto(sessao(ctx ?? {}), ctx ?? {}, evento, r.reply?.text);
      return r;
    }));

    // RULES, WORKSPACE and SKILLS in the prompt: OpenClaw does not inject these names (ops/agent/context.mjs).
    const contexto = import(pathToFileURL(join(MOTOR, "ops", "agent", "context.mjs")).href);
    contexto.catch((erro) => api.logger?.error?.(`brain-tetos: contexto extra desligado, ops/agent/context.mjs não carregou: ${erro?.message}`));
    // "Learns from you": the person's general memory (agent that is not Revy) and, with the switch on, the instruction (ops/company/preferences.mjs).
    const preferencias = import(pathToFileURL(join(MOTOR, "ops", "company", "preferences.mjs")).href);
    preferencias.catch((erro) => api.logger?.error?.(`brain-tetos: preferências desligadas, ops/company/preferences.mjs não carregou: ${erro?.message}`));
    // Which language to answer in (ops/agent/language.mjs): empty in Portuguese.
    const idiomas = import(pathToFileURL(join(MOTOR, "ops", "agent", "language.mjs")).href).catch(() => null);
    const idiomaDe = async (ctx) => { try { return (await idiomas).idiomaDaPessoa(WORKSPACE, pessoaDoCtx(await modulo("agent/agents.mjs"), ctx)); } catch { return "pt"; } };
    const idiomaDoTurno = async (ctx) => { try { return (await idiomas).regraDeIdioma(WORKSPACE, pessoaDoCtx(await modulo("agent/agents.mjs"), ctx)); } catch { return ""; } };
    const nomeDoTurno = async (ctx) => { try { return (await modulo("agent/agent-name.mjs")).notaDoNome(WORKSPACE, (await modulo("agent/agents.mjs")).agenteDaEntrada(String(entradaDoCtx(ctx) ?? ""))); } catch { return ""; } };
    const preferenciasDoTurno = async (ctx) => { try { return (await preferencias).contextoDePreferencias(WORKSPACE, entradaDoCtx(ctx)); } catch { return ""; } };
    // On WhatsApp the request to narrate the stages goes along (ops/agent/whatsapp-progress.mjs, notaDaNarracao).
    const notaNarracao = import(pathToFileURL(join(MOTOR, "ops", "agent", "whatsapp-progress.mjs")).href).then((m) => m.notaDaNarracao).catch(() => () => "");
    const quedas = import(pathToFileURL(join(MOTOR, "ops", "connections", "outages.mjs")).href).catch(() => null);
    const guia = import(pathToFileURL(join(MOTOR, "ops", "agent", "tools-guide.mjs")).href).catch(() => null);
    // Last, so the rest of the prompt stays cached. Any failure here: no notice.
    const avisoDeQuedaDoTurno = async (ctx) => {
      try {
        const q = await quedas;
        if (!q) return "";
        return (await contexto).avisoDeQueda(q.integracoesFora(WORKSPACE), (await contexto).permissoesDoPerfil(ESTADO(), entradaDoCtx(ctx)).allow);
      } catch { return ""; }
    };
    // Keep as skill (ops/agent/skill-offer.mjs): the on/delegated/routine/person calculation lives in one place, so the
    // prompt and the "yes" do not diverge. Returns { canal, pessoa } or null. The routine query goes to the database, so it only runs
    // after the cheap filters (module, key format, jobId/trigger, delegation). If it fails: "oferecer" treats it as a
    // conversation (offering is harmless); "ligar" treats it as a routine (never turn on the skill "yes" in a routine).
    const oferta = import(pathToFileURL(join(MOTOR, "ops", "agent", "skill-offer.mjs")).href).catch(() => null);
    const contextoDaConversa = async (ctx, { emDuvida = "oferecer" } = {}) => {
      try {
        if (!(await cliente).moduloLigado("guardarSkill", WORKSPACE)) return null;
        const o = await oferta, dl = await delegacao;
        if (!o || !dl) return null;
        if (!o.conversaComPessoa(ctx)) return null;
        const delegada = dl.sessaoDelegada(WORKSPACE, String(ctx.agentId ?? ""), sessao(ctx));
        let rotina;
        try { rotina = !!(await (await aprovacao).vinculos.daSessao(sessao(ctx))); } catch { rotina = emDuvida === "ligar"; }
        const canal = o.conversaComPessoa(ctx, { delegada, rotina });
        if (!canal) return null;
        const pessoa = pessoaDoCtx(await modulo("agent/agents.mjs"), ctx);
        // Reflection, promotion and skill test profiles (skills-*) are not a person: without a registered person, no offer.
        if (pessoa === (await modulo("people/person-base.mjs")).PERFIL_REFLEXAO) return null;
        if (!Object.hasOwn((await modulo("people/person.mjs")).lerPessoas(WORKSPACE), String(pessoa))) return null;
        return { canal, pessoa };
      } catch { return null; }
    };
    const regraDoTurno = async (ctx, ev) => {
      // Cron, reflection and promotion carry the PREAMBULO ("Do not ask questions or make offers"): even without a database, they stay out.
      if (String(ev?.prompt ?? "").startsWith((await modulo("approval/crons.mjs")).PREAMBULO)) return "";
      const c = await contextoDaConversa(ctx);
      return c ? (await oferta).regraDaOferta(c.pessoa, await idiomaDe(ctx)) : "";
    };
    // Who uses each skill (Settings): the line disappears from the prompt and reading is blocked for an agent that does not have it.
    const semSkills = async (ctx) => { try { return (await modulo("skills/who-uses.mjs")).skillsForaDoAgente(WORKSPACE, (await modulo("agent/agents.mjs")).agenteDaEntrada(String(entradaDoCtx(ctx) ?? ""))); } catch { return []; } };
    api.on("before_tool_call", async (ev = {}, ctx = {}) => {
      try { return (await modulo("skills/who-uses.mjs")).barrarSkill(WORKSPACE, (await modulo("agent/agents.mjs")).agenteDaEntrada(String(ctx.agentId ?? "")), ev.toolName, ev.params); } catch {
        // Without being able to check, do not open the skill file.
        return /skills[\\/]/i.test(String(ev.params?.caminho ?? ev.params?.path ?? ev.params?.file_path ?? "")) ? { block: true, blockReason: "Não consegui conferir quem usa esta skill, então não abri." } : undefined;
      }
    });
    api.on("before_prompt_build", async (ev, ctx) => {
      try {
        const doZap = /^agent:[^:]+:whatsapp:/.test(String(ctx?.sessionKey ?? "")) && !ctx?.jobId;
        const texto = [(await contexto).contextoExtra(ctx?.workspaceDir, { semSkills: await semSkills(ctx) }), await nomeDoTurno(ctx), await regraDoTurno(ctx, ev), (await guia)?.guiaDoPerfil({ estado: ESTADO(), raiz: WORKSPACE, entrada: entradaDoCtx(ctx), chave: ctx?.sessionKey }) ?? "", doZap ? (await notaNarracao)(await idiomaDe(ctx)) : "", await preferenciasDoTurno(ctx), await idiomaDoTurno(ctx), await avisoDeQuedaDoTurno(ctx)].filter(Boolean).join("\n\n");
        return texto ? { appendSystemContext: texto } : undefined;
      } catch { return undefined; }
    });
    api.on("before_tool_call", com((g, evento, ctx) => g.antesDaTool({ agentId: ctx?.agentId, runId: ctx?.runId ?? evento?.runId, toolName: evento?.toolName })));
    api.on("agent_end", com((g, evento, ctx) => g.fimDoTurno({ runId: ctx?.runId ?? evento?.runId })));

    // Live steps for the dashboard. Observing can never break the turn.
    const passos = import(pathToFileURL(join(MOTOR, "ops", "agent", "steps.mjs")).href).then((m) => ({ m }));
    passos.catch((erro) => api.logger?.error?.(`brain-tetos: passos desligados, ops/agent/steps.mjs não carregou: ${erro?.message}`));
    // For the "Asked <name>" label: the delegation resolves the agent as the tool resolves it (registry name, or refusal).
    const moduloDelegacao = import(pathToFileURL(join(MOTOR, "ops", "agent", "delegation.mjs")).href).catch(() => null);
    // `quem`: this entry's agent (Revy in `ana`, the agent in `ana--x`), which does not ask itself.
    const opcoesDoPasso = async (ev, ctx, modelo) => {
      const d = await moduloDelegacao, pessoa = /^brain_([a-z0-9-]+)__perguntar_ao_agente$/.exec(String(ev?.toolName ?? ""))?.[1];
      const ent = String(ctx?.agentId ?? ""), quem = ent.includes("--") ? ent.slice(ent.indexOf("--") + 2) : "revy";
      return { modelo, ...(d && pessoa && { alvoDe: (pedido) => d.alvoDaDelegacao(WORKSPACE, pessoa, pedido, { quem }) }) };
    };
    const observa = (fn) => async (evento, ctx) => { try { const p = await passos; fn(p, evento ?? {}, ctx ?? {}); } catch { /* no steps */ } return undefined; };
    // The turn's session, for steps, live text, approvals and the rest of this plugin: the gateway session id. On the
    // dashboard key (`agent:<entrada>:explicit:<conversa>`) the conversation applies when the session has another id: voice (talk.client.create)
    // creates the key's session with its own id, and what it does has to land in the conversation. The CLI (--session-id), delegation,
    // routine and typed turn use their own id in the key, so nothing changes for them; Telegram and WhatsApp do not have this key.
    const sessao = (ctx) => {
      const id = ctx.sessionId, conversa = /^agent:[^:]+:explicit:([^:]+)$/i.exec(String(ctx.sessionKey ?? ""))?.[1];
      return conversa && (!id || String(id).toLowerCase() !== conversa.toLowerCase()) ? conversa : (id ?? ctx.sessionKey);
    };
    const chave = (ctx) => ctx.sessionKey ?? sessao(ctx);
    // `agora`: the time the event already used (the step end's `desde`); without it, the file's `t` reads the clock again.
    const gravar = (p, ctx, e, agora) => { turnos?.passo(sessao(ctx), e, agora); return p.m.registrarPasso(ESTADO(), sessao(ctx), e, agora === undefined ? {} : { agora }); };
    // One line per reply for the Monitor screen (ops/observability/gateway-turns.mjs). No hook waits for it, and
    // nothing of it throws: without the module or without the database, there is just no line.
    let turnos = null;
    import(pathToFileURL(join(MOTOR, "ops", "observability", "gateway-turns.mjs")).href)
      .then((m) => { turnos = m.criarTurnosDoGateway({ raiz: WORKSPACE, vinculoDaSessao: async (sess) => (await aprovacao).vinculos.daSessao(sess) }); })
      .catch((erro) => api.logger?.warn?.(`brain-tetos: registro de respostas desligado, ops/observability/gateway-turns.mjs não carregou: ${erro?.message}`));
    // Only the message time: it is what says whether the person cut the running turn on Telegram or WhatsApp.
    api.on("message_received", (_ev, ctx) => { turnos?.chegou(ctx?.sessionKey); });
    const medidores = new Map(); // session -> turn meter (ops/agent/steps.mjs, criarMedidor)
    // Calls blocked waiting for the "yes" (ops/agent/steps.mjs, criarEsperas): their end is not a failure.
    let esperas = null;
    const esperasDe = (p) => (esperas ??= p.m.criarEsperas());
    // Live text: the gateway's `assistant` events carry the runId, not the session; the hooks carry both (sessaoDoRun).
    // `ditos`: the text between steps already saved in the turn, so before_tool_call's and llm_output's do not go out twice.
    let parciais = null;
    const sessaoDoRun = new Map(), ditos = new Map();
    const chaveDoDito = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
    const gravarDito = (p, ctx, texto) => {
      const sess = sessao(ctx), k = chaveDoDito(texto);
      if (!k || ditos.get(sess)?.has(k)) return;
      if (!ditos.has(sess)) ditos.set(sess, new Set());
      ditos.get(sess).add(k);
      gravar(p, ctx, { tipo: "texto", texto });
    };
    passos.then((p) => { parciais = p.m.criarParciais?.({ gravar: (sess, e) => { turnos?.passo(sess, e); p.m.registrarPasso(ESTADO(), sess, e); } }) ?? null; }, () => {});
    // `thinking` (the reasoning, accumulated in `data.text`) arrives bit by bit on every model that thinks. `assistant` only arrives
    // bit by bit on a model that does not think: in openai-completions (DeepSeek, Ember) OpenClaw 2026.9.6 holds the text that comes after
    // reasoning until the end of the message. That text arrives through the patches in ops/agent/openclaw-patch.mjs: the model
    // stream calls the TEXTO_CRU functions with the runId and each raw piece, which only counts in the call where the model thought (in the
    // others `assistant` already arrives bit by bit, clean). `crus`: runId -> { texto, pensou } of the current model call.
    const crus = new Map();
    const sessaoDoEvento = (ev) => sessaoDoRun.get(ev.runId) ?? (typeof ev.sessionId === "string" && ev.sessionId ? sessao(ev) : null);
    const ouvirEventos = api.runtime?.events?.onAgentEvent;
    if (typeof ouvirEventos === "function") {
      try {
        ouvirEventos((ev) => {
          try {
            if (ev?.stream === "lifecycle") return turnos?.ciclo(ev);
            if (!parciais || (ev?.stream !== "assistant" && ev?.stream !== "thinking")) return;
            const sess = sessaoDoEvento(ev);
            if (!sess) return;
            if (ev.stream === "assistant") return parciais.escreveu(sess, ev.data?.text);
            const cru = crus.get(ev.runId);
            if (cru) cru.pensou = true;
            parciais.pensou(sess, ev.data?.text);
          } catch { /* live text never brings down the turn */ }
        });
      } catch (erro) { api.logger?.warn?.(`brain-tetos: sem texto ao vivo no painel: ${erro?.message}`); }
    }
    let textoCruVisivel = (t) => t;
    passos.then((p) => { if (p.m.textoCruVisivel) textoCruVisivel = p.m.textoCruVisivel; }, () => {});
    (globalThis[Symbol.for(TEXTO_CRU)] ??= new Set()).add((runId, pedaco) => {
      try {
        const cru = crus.get(runId), sess = sessaoDoRun.get(runId);
        if (!cru || !sess || !parciais || typeof pedaco !== "string") return;
        cru.texto += pedaco;
        if (cru.pensou) parciais.escreveu(sess, textoCruVisivel(cru.texto));
      } catch { /* idem */ }
    });
    const esquecerRuns = (sess) => { for (const [run, s] of sessaoDoRun) if (s === sess) { sessaoDoRun.delete(run); crus.delete(run); } };
    // End of turn: closes the call left open, writes the summary and `fim`. In OpenClaw 2026.9.6 agent_end comes BEFORE
    // the llm_output of the same attempt (attempt.ts fires agent_end; llm_output goes out later, at finalization), and both
    // without waiting. So agent_end only marks the end: what closes it is the llm_output still to come, or, if it does not come
    // (a failed attempt does not run llm_output), the clock, with the usage of the last reply agent_end brought.
    const ESPERA_DO_LLM_OUTPUT = 1500;
    const fecharTurno = (p, ctx, sess) => {
      const medidor = medidores.get(sess);
      if (!medidor?.acabou) return;
      clearTimeout(medidor.relogio);
      medidores.delete(sess);
      if (medidor.aberta()) { const e = medidor.modeloFim(p.m.ultimaResposta(medidor.acabou.mensagens)); if (e) gravar(p, ctx, e); }
      gravar(p, ctx, medidor.resumo());
      parciais?.encerrar(sess);
      gravar(p, ctx, { tipo: "fim", ok: medidor.acabou.ok });
      turnos?.fechar(sess);
      ultimoRun.delete(sess); ditos.delete(sess); esquecerRuns(sess);
    };
    api.on("llm_input", observa((p, ev, ctx) => {
      if (medidores.get(sessao(ctx))?.acabou) fecharTurno(p, ctx, sessao(ctx)); // the previous turn cannot be left without an end
      if (ctx.runId) { sessaoDoRun.set(ctx.runId, sessao(ctx)); crus.set(ctx.runId, { texto: "", pensou: false }); }
      parciais?.abrir(sessao(ctx)); // each model round writes from scratch
      if (ctx.runId && ctx.runId === ultimoRun.get(sessao(ctx))) return; // one model round per tool; the turn starts once
      ultimoRun.set(sessao(ctx), ctx.runId);
      ditos.delete(sessao(ctx));
      const quando = Date.now(); // the same time in the steps and in the reply line: the screen finds one through the other
      gravar(p, ctx, { tipo: "inicio", run: ctx.runId ?? null }, quando);
      turnos?.abrir(sessao(ctx), ctx, ev, quando);
      medidores.set(sessao(ctx), p.m.criarMedidor());
    }));
    // Dashboard Trace: each model round (llm_input to llm_output) becomes a `modelo` event with its time and tokens.
    api.on("llm_input", observa((p, ev, ctx) => { const m = medidores.get(sessao(ctx)); if (m) gravar(p, ctx, m.modeloInicio()); }));
    api.on("llm_output", observa((p, ev, ctx) => {
      const m = medidores.get(sessao(ctx)), e = m?.modeloFim(ev.lastAssistant, ev.usage);
      if (e) gravar(p, ctx, e);
      turnos?.saida(sessao(ctx), ev);
      // Thinking and text between steps before `fim`: the chat stops reading at `fim` (on the VPS agent_end has already arrived).
      const texto = p.m.pensamentoDe(ev.lastAssistant);
      if (texto) gravar(p, ctx, { tipo: "pensamento", texto });
      // Text before a tool is "text between steps"; the final reply (without a tool) is delivered by the runner.
      if (p.m.chamouTool(ev.lastAssistant)) { const falado = p.m.textoDe(ev.lastAssistant); if (falado) gravarDito(p, ctx, falado); }
      if (m?.acabou) fecharTurno(p, ctx, sessao(ctx));
    }));
    // The before_tool_call ctx does not carry the model; before_agent_reply's does (card 4 probe). It goes in the helper's step.
    const modeloDaSessao = new Map();
    api.on("before_agent_reply", observa((p, ev, ctx) => { if (ctx.modelId) modeloDaSessao.set(sessao(ctx), ctx.modelId); }));
    // The text the model wrote before the tool becomes "text between steps" before the step (its partial leaves the screen).
    api.on("before_tool_call", async (ev, ctx) => {
      try {
        const p = await passos, c = ctx ?? {};
        if (c.runId) sessaoDoRun.set(c.runId, sessao(c));
        // The model call ended at the tool: the raw text of the next one starts from zero (llm_input does not come on every call).
        const cru = crus.get(c.runId);
        if (cru) { cru.texto = ""; cru.pensou = false; }
        const falado = parciais?.fechar(sessao(c));
        if (falado) gravarDito(p, c, falado);
        esperasDe(p).comecou(c.runId, ev?.toolName);
        gravar(p, c, p.m.eventoDeTool("inicio", ev ?? {}, await opcoesDoPasso(ev, ctx, modeloDaSessao.get(sessao(c)))));
      } catch { /* no steps */ }
      return undefined;
    });
    // Browser screenshot/PDF name without a folder: returns params that OpenClaw merges with the call's.
    api.on("before_tool_call", async (ev) => { try { return (await passos).m.arquivoDoNavegador(ev ?? {}); } catch { return undefined; } });
    // Every brain tool carries the caller's seal (ops/agent/caller.mjs): it is what decides which projects it shows. OpenClaw
    // keeps the last hook's params, whole, so every hook here that returns params of a brain tool goes through comSelo.
    // If it cannot seal, the call goes on without a seal, and the MCP closes whatever depends on it.
    const comSelo = (gancho) => async (ev, ctx) => {
      const r = await gancho(ev, ctx);
      if (!r?.params) return r;
      try {
        const q = await modulo("agent/caller.mjs"), tool = q.toolDoBrain(ev?.toolName);
        return tool ? { ...r, params: q.selar(WORKSPACE, r.params, { entrada: ctx?.agentId, sessao: sessao(ctx ?? {}), tool }) } : r;
      } catch (erro) { api.logger?.warn?.(`brain-tetos: tool do brain sem selo de quem chamou: ${erro?.message}`); return r; }
    };
    api.on("before_tool_call", comSelo(async (ev) => (/^brain(_[a-z0-9-]+)?__/.test(String(ev?.toolName ?? "")) ? { params: ev.params ?? {} } : undefined)));
    // perguntar_ao_agente: the real key, session and turn go into the params, over whatever the model sends (the tool only
    // delivers to an agent of the same person and reads the chain from files). Returned params merge with the call's; the other
    // hooks return only block or undefined. Without the hook the tool is blocked: the key is never the model's.
    api.on("before_tool_call", comSelo(async (ev, ctx) => {
      try { return (await modulo("agent/delegation.mjs")).paramsComChave(ev ?? {}, ctx ?? {}); } catch {
        return /^brain_[a-z0-9-]+__perguntar_ao_agente$/.test(String(ev?.toolName ?? "")) ? { block: true, blockReason: "Não consegui identificar esta conversa, então não passei o pedido." } : undefined;
      }
    }));
    // tarefa_*: the conversation comes from the context, never from the model; the dashboard checks the owner's words in it. Without the hook the tool is blocked.
    api.on("before_tool_call", comSelo(async (ev, ctx) => {
      if (!/^brain_[a-z0-9-]+__tarefa_/.test(String(ev?.toolName ?? ""))) return undefined;
      try { return (await modulo("pipeline/tasks-tools.mjs")).paramsDaTarefa(ev, ctx ?? {}) ?? { block: true, blockReason: "Ferramenta desconhecida." }; } catch {
        return { block: true, blockReason: "Não consegui identificar esta conversa, então não mexi na tarefa." };
      }
    }));
    // aprender: the entry (which agent the note belongs to) comes from the context, never from the model. Without the hook the tool is blocked, not guessed.
    api.on("before_tool_call", comSelo(async (ev, ctx) => {
      try { return (await modulo("company/preferences.mjs")).paramsComEntrada(ev ?? {}, ctx ?? {}); } catch {
        return /^brain_[a-z0-9-]+__aprender$/.test(String(ev?.toolName ?? "")) ? { block: true, blockReason: "Não consegui identificar o agente desta conversa, então não anotei." } : undefined;
      }
    }));
    // propor_cron: the agent the routine runs in (the entry) comes from the context, never from the model. Without the hook the tool is blocked.
    api.on("before_tool_call", comSelo(async (ev, ctx) => {
      try { return (await modulo("routines/routine-owner.mjs")).paramsComEntradaDaRotina(ev ?? {}, ctx ?? {}); } catch {
        return /^brain_[a-z0-9-]+__propor_cron$/.test(String(ev?.toolName ?? "")) ? { block: true, blockReason: "Não consegui identificar o agente desta conversa, então não criei a rotina." } : undefined;
      }
    }));
    // propor_skill: the conversation where the proposal was born comes from the context, never from the model. Outside a conversation with the person
    // (module off, routine, delegation, job, other channel) it goes `conversa: null`, because omitted params do not erase the model's.
    // When in doubt about a routine the context does not turn it on (emDuvida: "ligar" treats it as a routine).
    // Who writes (the entry) goes along: OpenClaw keeps the last hook's params, whole, and the upper hook's are lost.
    api.on("before_tool_call", comSelo(async (ev, ctx) => {
      // Same name as PROPOR_SKILL_RE in skill-in-conversation.mjs (propor_skill and recusou_skill). It stays here, before the import,
      // so that a broken import never puts nulls in the params of other tools.
      if (!/^brain_[a-z0-9-]+__(?:propor_skill|recusou_skill)$/.test(String(ev?.toolName ?? ""))) return undefined;
      try {
        const sk = await modulo("company/skill-in-conversation.mjs");
        const c = await contextoDaConversa(ctx ?? {}, { emDuvida: "ligar" });
        const params = (await modulo("routines/routine-owner.mjs")).paramsComEntradaDaRotina(ev, ctx ?? {})?.params ?? ev.params;
        return sk.paramsComConversa({ ...ev, params }, ctx ?? {}, { ligado: !!c, delegada: false, rotina: false });
      } catch { return { params: { ...(ev?.params ?? {}), entrada: null, conversa: null, sessao: null } }; }
    }));
    // GitHub in a request passed on: the connection belongs to the one called, but whoever waits for the reply may not see all projects
    // (semGithub, ops/connections/entry-connections.mjs).
    api.on("before_tool_call", async (ev = {}, ctx = {}) => {
      if (!/^(composio[a-z0-9_-]*__github|github__)/i.test(String(ev?.toolName ?? ""))) return undefined;
      try {
        const m = await modulo("connections/entry-connections.mjs"), entrada = String(ctx?.agentId ?? ""), esperando = (await modulo("agent/delegation.mjs")).quemEspera(WORKSPACE, entrada, sessao(ctx ?? {}));
        return m.semGithub(WORKSPACE, esperando ? [...esperando, (await modulo("agent/agents.mjs")).agenteDaEntrada(entrada)] : []) ? { block: true, blockReason: m.SEM_GITHUB } : undefined;
      } catch { return { block: true, blockReason: "Não consegui conferir quem pediu, então não usei o GitHub." }; }
    });
    api.on("after_tool_call", async (ev, ctx) => {
      try {
        const p = await passos, c = ctx ?? {};
        const opcoes = await opcoesDoPasso(ev, c, modeloDaSessao.get(sessao(c))), agora = Date.now();
        const sim = ev?.error ? esperasDe(p).doFim(c.runId, ev) : null;
        const fim = p.m.eventoDeTool("fim", ev ?? {}, { ...opcoes, agora, ...(sim && { sim }) });
        gravar(p, c, fim, agora);
        medidores.get(sessao(c))?.tool(fim.ok || Boolean(fim.sim)); // waiting for the yes is not an error
        const print = p.m.eventoDePrint(ev ?? {});
        if (print) gravar(p, c, print);
      } catch { /* no steps */ }
      return undefined;
    });

    // Approval before an action with an effect (rule in ops/approval/approval.mjs). The tool with an effect is blocked until
    // the requester accepts in the dashboard or answers "yes" on Telegram; then the agent redoes it and it passes once.
    // Requests live in the brain database (ops/common/database.mjs, which brings `pg` from the repository's node_modules).
    // Routine (ops/approval/routines.mjs): the timer marks the session before running; here the approved list decides.
    const modulo = (nome) => import(pathToFileURL(join(MOTOR, "ops", nome)).href);
    // Per-person permission (rule in ops/approval/permissions.mjs): blocks integration without a grant, writes on
    // a read grant and expired grants, before the "yes" request. Every tool called goes into the
    // usage log (ops/operations/usage-log.mjs). The approval hook marks here the tool it blocked.
    const barrados = new Set();
    // How the action with an effect went through ("sozinho", "sempre", "aprovado") and which account it came from, for the usage log. Same key as barrados.
    const passadas = new Map();
    // The same computation as chaveDaChamada (permissions.mjs): the hook marks even when the rule does not load.
    const daChamada = (ctx, ev) => (ev?.toolCallId ? `id:${ev.toolCallId}` : ctx?.runId ? `${ctx.runId}:${ev?.toolName ?? ""}` : null);
    const marcarPassada = (ctx, ev, r) => { const c = daChamada(ctx, ev), passou = r.modo ?? (r.id ? "aprovado" : null); if (!c || !passou) return; barrados.delete(c); if (passadas.size > 500) passadas.delete(passadas.keys().next().value); passadas.set(c, { passou, conta: r.conta?.apelido || r.conta?.id }); };
    const marcarBarrado = (ctx, ev) => { const c = daChamada(ctx, ev); if (c) barrados.add(c); turnos?.barrou(sessao(ctx ?? {}), ev?.toolCallId); };
    const porteiro = Promise.all([modulo("approval/permissions.mjs"), modulo("people/person.mjs"), modulo("operations/usage-log.mjs"), modulo("common/database.mjs"), modulo("agent/agents.mjs")])
      .then(([perm, p, u, b, ag]) => ({ ...perm.criarPorteiro({ pessoas: () => p.lerPessoas(WORKSPACE), uso: u.usoNoBanco(b.bancoPreguicoso({ raiz: WORKSPACE, motor: MOTOR })), barrados, passadas }), pessoaDe: (ctx) => pessoaDoCtx(ag, ctx), agenteDe: (ctx) => (typeof ctx?.agentId === "string" ? ag.agenteDaEntrada(ctx.agentId) : undefined) }));
    porteiro.catch((erro) => api.logger?.error?.(`brain-tetos: permissões desligadas, ops/approval/permissions.mjs não carregou (integração fica barrada): ${erro?.message}`));
    api.on("before_tool_call", async (ev = {}, ctx = {}) => {
      let p;
      try { p = await porteiro; } catch {
        const nome = String(ev.toolName ?? "");
        return /__/.test(nome) && !/^brain(_[a-z0-9-]+)?__/i.test(nome) ? { block: true, blockReason: "Não consegui conferir as permissões desta pessoa, então a ação não foi feita." } : undefined;
      }
      return p.antes({ agente: p.pessoaDe(ctx), toolName: ev.toolName, params: ev.params, doAgente: p.agenteDe(ctx) });
    });
    api.on("after_tool_call", async (ev = {}, ctx = {}) => {
      try { await (await porteiro).depois({ agente: (await porteiro).pessoaDe(ctx), toolName: ev.toolName, params: ev.params, error: ev.error, runId: ctx.runId, toolCallId: ev.toolCallId, doAgente: (await porteiro).agenteDe(ctx) }); } catch { /* the usage log is best effort */ }
      return undefined;
    });

    // For the delegated agent: where Revy's conversation came from (ops/agent/delegation.mjs). Without the module, the request goes on as dashboard.
    const delegacao = modulo("agent/delegation.mjs").catch(() => null);
    const aprovacao = Promise.all([modulo("approval/approval.mjs"), modulo("common/database.mjs"), modulo("approval/routines.mjs"), modulo("approval/crons.mjs"), modulo("people/person.mjs"), modulo("operations/push.mjs"), modulo("company/signals.mjs"), modulo("company/learning.mjs"), modulo("company/brain.mjs"), modulo("skills/scripts-execution.mjs"), modulo("agent/agents.mjs"), modulo("agent/helpers.mjs"), modulo("approval/autonomy.mjs"), modulo("approval/autonomy-database.mjs")])
      .then(([a, b, r, c, p, push, s, ap, br, se, ag, aj, au, aub]) => {
        const abrir = b.bancoPreguicoso({ raiz: WORKSPACE, motor: MOTOR });
        const bancoDaAutonomia = aub.naTabela(abrir);
        return { ...a, liberarSempre: (por, pedido) => aub.liberarSempre({ raiz: WORKSPACE, banco: bancoDaAutonomia, por, pedido, acao: au.nomeDaAcao(pedido.tool), frase: a.fraseDaTool(pedido.tool) }), autonomia: au.autonomiaDe({ raiz: WORKSPACE, banco: bancoDaAutonomia }), ajudantes: aj, rotinas: r, lerCrons: c.lerCrons, lerPessoas: p.lerPessoas, lerAgentes: ag.lerAgentes, registro: a.registroNoBanco(abrir), vinculos: r.vinculosNoBanco(abrir), push: push.criarPush({ raiz: WORKSPACE, abrirBanco: abrir }), sinais: s.sinaisNoBanco(abrir), aprendizado: ap, brain: br, scripts: se, pessoaDe: (ctx) => pessoaDoCtx(ag, ctx), entradaDe: entradaDoCtx };
      });
    // A new request also goes by push to whoever does not have the dashboard open (ops/operations/push.mjs). Failing here does not change the decision.
    // A request from a team member or a delegated agent: the owner does not open its conversation, so the notice leads to Team (the home page), where they decide.
    const avisarPorPush = (a, pessoa, pedido) => a.push.avisar(pessoa, { ...a.avisoDoPedido(pedido), url: pedido.aprovador || pedido.conversa ? "/" : pedido.sessao ? `/conversa?abrir=${encodeURIComponent(pedido.sessao)}` : "/conversa", tag: `aprov-${pedido.id}` })
      .catch((e) => api.logger?.warn?.(`brain-tetos: push do pedido falhou: ${e?.message}`));
    aprovacao.catch((erro) => api.logger?.error?.(`brain-tetos: aprovação desligada, ops/approval/approval.mjs ou ops/common/database.mjs não carregou (ação com efeito fica barrada): ${erro?.message}`));
    // In the tool hook OpenClaw may not send `channel`: the channel comes in `requester.channel`, and `channelId` may
    // arrive with the speaker's id, which is why it comes last.
    // The session key ("agent:<person>:telegram:direct:<id>") always arrives and brings the channel and chat id.
    const daChave = (ctx) => String(ctx.sessionKey ?? "").match(/^agent:[^:]+:([^:]+):direct:(.+)$/);
    const canalDe = (ctx) => ctx.channel ?? ctx.messageProvider ?? ctx.requester?.channel ?? ctx.turnSourceChannel ?? daChave(ctx)?.[1] ?? ctx.channelId ?? null;
    const semPessoa = (ctx) => !!ctx.jobId || /^(cron|heartbeat)$/.test(String(ctx.trigger ?? ""));
    // The Dev's card proposals in a loose Telegram conversation, per conversation: { pedido, em }. One per process, like the offers.
    const propostasDeCard = (globalThis[Symbol.for("brain.proposta-de-card")] ??= new Map());
    // The owner writes to the Developer or Prospecting bot: the message goes to the dashboard before the model, and the dashboard creates and drives the
    // card (or runs the Prospecting turn) through the same functions as the screen (ops/channel/telegram-dashboard.mjs). A team member, another agent,
    // another channel or the dashboard down: the gateway goes on, as before.
    api.on("before_agent_reply", async (ev = {}, ctx = {}) => {
      try {
        if (canalDe(ctx) !== "telegram" || semPessoa(ctx)) return undefined;
        const ponte = await modulo("channel/telegram-dashboard.mjs");
        const entrada = entradaDoCtx(ctx);
        if (!ponte.entradaDoPainel(WORKSPACE, entrada)) return undefined;
        // The card proposal from the Dev's previous reply applies to this message only (ops/channel/card-proposal.mjs).
        const guardada = propostasDeCard.get(chave(ctx));
        propostasDeCard.delete(chave(ctx));
        const { propostaViva } = await modulo("channel/card-proposal.mjs");
        const proposta = propostaViva(guardada) ? { pedido: guardada.pedido } : null;
        const r = await ponte.entregarAoPainel({ raiz: WORKSPACE, entrada, texto: ev.cleanedBody, proposta });
        // The "yes" became ambiguous (a card is also waiting for the owner): the dashboard asked which one, and the proposal moves on to the next message.
        if (r?.manterProposta && proposta) propostasDeCard.set(chave(ctx), guardada);
        if (!r) return undefined;
        return r.resposta ? { handled: true, reply: { text: r.resposta } } : { handled: true };
      } catch (erro) { api.logger?.warn?.(`brain-tetos: a mensagem do Telegram não foi ao painel: ${erro?.message}`); return undefined; }
    }, { priority: 100, eligibleTriggers: ["user"] });
    // A message outside the conversation goes to the owner's private chat through the Bot API or, with telegramMultipessoa, to the private chat of whoever
    // was talking (ops/approval/outside-conversation.mjs). The token comes from the gateway environment (TELEGRAM_BOT_TOKEN).
    const telegram = Promise.all([modulo("channel/telegram.mjs"), modulo("people/person.mjs")]);
    telegram.catch((erro) => api.logger?.error?.(`brain-tetos: envio pelo Telegram desligado: ${erro?.message}`));
    const enviarAoDono = async (texto) => {
      const [t, p] = await telegram;
      const cfg = t.configDoTelegram(process.env, p.lerPessoas(WORKSPACE));
      if (!cfg) throw new Error("Telegram não configurado");
      await t.enviarTelegram(cfg, { para: "dono", texto });
    };
    // Send over WhatsApp (ops/channel/whatsapp.mjs): routine question, "I did not do it" and narration.
    const zap = modulo("channel/whatsapp.mjs");
    zap.catch((erro) => api.logger?.error?.(`brain-tetos: envio pelo WhatsApp desligado: ${erro?.message}`));
    const enviarPeloZap = async (destino, texto) => (await zap).enviarWhatsapp(destino, texto, { raiz: WORKSPACE });
    // Who the out-of-conversation message goes to. If the module does not load, the previous path applies (owner or number).
    const fora = modulo("approval/outside-conversation.mjs");
    fora.catch((erro) => api.logger?.error?.(`brain-tetos: fora da conversa só pelo caminho antigo: ${erro?.message}`));
    // In the Telegram conversation only the agent sends messages: the approval question replaces the text of its final
    // reply (ops/approval/reply-swap.mjs, one list per process). Without a swap, the agent's text goes out as it came.
    // The swap goes in reply_payload_sending: message_sending does not run on the agent's reply (test of 24 Oct).
    const troca = modulo("approval/reply-swap.mjs").then((m) => m.troca);
    troca.catch((erro) => api.logger?.error?.(`brain-tetos: troca da pergunta desligada, ops/approval/reply-swap.mjs não carregou: ${erro?.message}`));
    // One per process, like the swap: the hook that sees the offer and the one that reads the "yes" may fall in different registrations.
    const ofertasVistas = (globalThis[Symbol.for("brain.oferta-vista")] ??= new Map());
    // Skills whose summary reached the person (or was shown by the "yes") and the summaries waiting for the swap. Also one per process.
    const skillsVistas = (globalThis[Symbol.for("brain.skills-vistas")] ??= new Set());
    const resumosEmTroca = (globalThis[Symbol.for("brain.resumos-em-troca")] ??= new Map());
    api.on("reply_payload_sending", async (ev = {}, ctx = {}) => {
      try {
        const saiu = (await troca).retirar({ sessao: ev.sessionKey ?? ctx.sessionKey, numeros: [ctx.conversationId, ctx.senderId], kind: ev.kind }), texto = saiu?.texto ?? null;
        // The written "yes" decides the question that went out. Without the mark (database down), it goes to the agent and the question goes out again.
        if (saiu?.id) try { const a = await aprovacao; await a.marcarPerguntado(a.registro, saiu.id); } catch (e) { api.logger?.warn?.(`brain-tetos: a pergunta saiu sem a marca: ${e?.message}`); }
        // The bot's last message was the offer to keep as a skill (and not an approval question): the next "yes" belongs to it.
        // Only on direct Telegram: the dashboard does not go through before_agent_reply and the mark would never leave the map.
        const sessaoDaOferta = ev.sessionKey ?? ctx.sessionKey;
        if (!texto && ev.kind === "final" && sessaoDaOferta && /^agent:[^:]+:telegram:direct:/.test(String(sessaoDaOferta)) && (await guardarSkillLigado())) {
          if ((await modulo("agent/skill-offer.mjs")).OFERTA_RE.test(String(ev.payload?.text ?? ""))) ofertasVistas.set(sessaoDaOferta, Date.now());
        }
        // A skill summary only counts as seen when the swap carried it in the reply.
        if (texto && ev.kind === "final") for (const [id, r] of resumosEmTroca) {
          if (texto.includes(r.resumo)) { skillsVistas.add(id); resumosEmTroca.delete(id); }
          else if (Date.now() - r.em > 5 * 60 * 1000) resumosEmTroca.delete(id);
        }
        if (texto) return { payload: { ...ev.payload, text: texto } };
        return await comPropostaDeCard(ev, ctx);
      } catch { return undefined; }
    });
    // The ```card block of the Dev's reply to the owner on Telegram: it leaves the text, becomes the fixed question and is kept until their next
    // message (ops/channel/card-proposal.mjs). The card is only born with the "yes", in the dashboard.
    async function comPropostaDeCard(ev, ctx) {
      const sessaoDaResposta = ev.sessionKey ?? ctx.sessionKey;
      const doTelegram = /^agent:([^:]+):telegram:direct:/.exec(String(sessaoDaResposta ?? ""));
      const fala = ev.payload?.text;
      if (!doTelegram || typeof fala !== "string" || !fala.includes("```card")) return undefined;
      const [ponte, pc] = await Promise.all([modulo("channel/telegram-dashboard.mjs"), modulo("channel/card-proposal.mjs")]);
      if (ponte.entradaDoPainel(WORKSPACE, ctx.agentId ?? doTelegram[1])?.tipo !== "desenvolvedor") return undefined;
      const { texto, pedido } = pc.lerPropostaDeCard(fala);
      if (pedido) propostasDeCard.set(sessaoDaResposta, { pedido, em: Date.now() });
      return { payload: { ...ev.payload, text: pedido ? pc.textoComProposta(texto, pedido) : texto } };
    }
    api.on("before_tool_call", async (ev = {}, ctx = {}) => {
      let a;
      try { a = await aprovacao; } catch {
        // Without the rule, fail closed for whatever may have an effect: browser and outside MCPs.
        const nome = String(ev.toolName ?? "");
        if (/^playwright__/.test(nome) || (/__/.test(nome) && !/^brain(_[a-z0-9-]+)?__/i.test(nome))) {
          marcarBarrado(ctx, ev);
          return { block: true, blockReason: "Não consegui conferir a aprovação desta ação, então ela não foi feita." };
        }
        return undefined;
      }
      try {
        const semNome = a.cliqueSemNome(ev.toolName, ev.params);
        if (semNome) { marcarBarrado(ctx, ev); return { block: true, blockReason: semNome }; }
        // brain__rodar with a level 3 script not yet approved asks for "yes"; levels 1 and 2 pass.
        const simRodar = a.ehRodar(ev.toolName) ? a.scripts.simDoScript(WORKSPACE, ev.params?.skill, ev.params?.acao, ev.params?.entrada) : null;
        const dl = await delegacao, quemEspera = dl?.quemEspera ?? (() => null);
        // The task chat, and the agent it calls, only read: there "Acts alone" and "Always allow" do not apply.
        const autonomia = dl?.turnoSoLe(WORKSPACE, a.entradaDe(ctx), sessao(ctx)) ? a.autonomia.soLendo() : a.autonomia;
        // The agent that acts alone also asks for a tool without a card that spends, deletes or changes access. Could not tell: as before.
        const simPronto = simRodar ?? await a.simDoTema({ entrada: a.entradaDe(ctx), raiz: WORKSPACE, quemEspera, autonomia, toolName: ev.toolName, params: ev.params, sessao: sessao(ctx) }).catch(() => null);
        const sim = simPronto ?? a.precisaDeSim(ev.toolName, ev.params);
        if (!sim) return undefined;
        // A helper has no conversation for the card: block before registering, with no request or notice; the caller asks for the "yes".
        const doAjudante = a.ajudantes.decidir({ tool: ev.toolName, sessao: { chave: ctx.sessionKey }, sim: { titulo: a.acaoDoTitulo(sim.titulo) } });
        if (!doAjudante.ok) { marcarBarrado(ctx, ev); return { block: true, blockReason: doAjudante.motivo }; }
        const vinculo = await a.vinculos.daSessao(sessao(ctx));
        const cron = vinculo ? a.lerCrons(WORKSPACE).find((c) => c.id === vinculo.cron) : null;
        const regra = { entrada: a.entradaDe(ctx), pessoas: a.lerPessoas(WORKSPACE), raiz: WORKSPACE, quemEspera, autonomia: cron?.soLe === true ? a.autonomia.soLendo() : autonomia };
        // The agent that acts alone also acts in the routine (ops/approval/autonomy.mjs); the others follow the approved list.
        // Routine deleted mid-turn: it stops acting for it.
        if (vinculo ? cron : semPessoa(ctx)) {
          const livre = await a.semPerguntar(a.registro, { ...regra, daRotina: true, chamada: { chave: chave(ctx), sessao: sessao(ctx), toolName: ev.toolName, params: ev.params, sim: simPronto } });
          if (livre.recusa) { marcarBarrado(ctx, ev); return { block: true, blockReason: livre.recusa }; }
          if (livre.passa) { marcarPassada(ctx, ev, livre); return undefined; }
        }
        if (vinculo) return await naRotina(a, vinculo, ev, ctx, simPronto);
        if (semPessoa(ctx)) { marcarBarrado(ctx, ev); return { block: true, blockReason: "Rotina automática não faz ação com efeito (enviar, clicar em confirmar, criar, apagar): não há quem aprove. Registre o que faria e pare." }; }
        const canal = canalDe(ctx);
        const destino = canal === "telegram" ? { chat: ctx.chatId ?? daChave(ctx)?.[2] ?? ctx.senderId ?? ctx.requester?.senderId, conta: ctx.accountId ?? ctx.requester?.accountId }
          : canal === "whatsapp" ? { chat: ctx.chatId ?? ctx.senderId ?? ctx.requester?.senderId ?? daChave(ctx)?.[2], conta: ctx.accountId ?? ctx.requester?.accountId } : null;
        // A non-owner asks the owner: the request follows the entry and the call, and only the owner's dashboard decides (ops/approval/resume-request.mjs resumes the conversation).
        // `lerAgentes` is only read when the notice to the owner needs the agent name: a broken file does not block the request.
        const r = await a.avaliarChamada(a.registro, { ...regra, lerAgentes: () => a.lerAgentes(WORKSPACE), chaveDaSessao: dl?.chaveDaSessao, viaDaSessao: dl?.viaDaSessao, destinoDaChave: dl?.destinoDaChave, chamada: { chave: chave(ctx), sessao: sessao(ctx), toolName: ev.toolName, params: ev.params, canal, destino, sim: simPronto } });
        if (r.recusa) { marcarBarrado(ctx, ev); return { block: true, blockReason: r.recusa }; }
        const aprovador = r.aprovador;
        if (r.passa) { marcarPassada(ctx, ev, r); if (simRodar && r.id) a.scripts.contarScript(WORKSPACE, ev.params.skill, ev.params.acao); return undefined; }
        // The dashboard card comes along with the turn's steps; on each new block it appears again.
        // `passo`: the call the request holds, so the dashboard shows "waiting for your yes" on it and not "failed".
        try { const p = await passos; gravar(p, ctx, { ...a.eventoDaAprovacao(r.aprovacao), passo: String(ev.toolCallId ?? "") }); esperasDe(p).barrou(ctx.runId, ev.toolName, r.aprovacao.id); } catch { /* no steps: the request goes on in the registry */ }
        // Request from an agent called by another: the card also goes to the dashboard conversation where the person is (the origin of the chain).
        try {
          const origem = /^agent:[^:]+:explicit:([0-9a-f-]+)$/i.exec(String(r.aprovacao.conversa ?? ""))?.[1];
          if (origem && origem !== String(sessao(ctx))) (await passos).m.registrarPasso(ESTADO(), origem, a.eventoDaAprovacao(r.aprovacao));
        } catch { /* without the card at the origin: the bell and Team still show the request */ }
        if (aprovador) {
          if (r.nova) {
            avisarPorPush(a, aprovador, r.aprovacao);
            enviarAoDono(r.avisoAoDono).catch((e) => api.logger?.warn?.(`brain-tetos: aviso ao dono falhou: ${e?.message}`));
          }
          marcarBarrado(ctx, ev);
          return { block: true, blockReason: r.motivo };
        }
        if (r.nova) avisarPorPush(a, a.pessoaDe(ctx), r.aprovacao);
        // A new or still open request: the agent's message becomes the question in both cases.
        // Called by another agent, the reply that carries the question is that of the conversation of whoever started the chain.
        const { conversa: origem, canal: canalDaOrigem, destino: chatDaOrigem } = r.aprovacao;
        const onde = destino?.chat ? { chave: chave(ctx), canal, chat: destino.chat } : origem && chatDaOrigem?.chat ? { chave: origem, canal: canalDaOrigem, chat: chatDaOrigem.chat } : null;
        if (onde) try { (await troca).guardar(onde.chave, onde.chat, onde.canal === "whatsapp" ? a.perguntaDoWhatsApp(r.aprovacao) : a.perguntaDoTelegram(r.aprovacao), { id: r.aprovacao.id }); } catch { /* no swap: the agent's text goes out */ }
        // "I did not do it" goes to the conversation where the person answers: in a session opened by another agent, the one of the chain's origin
        // (r.aprovacao.conversa, with its channel and destination), through that conversation's bot.
        const aviso30 = a.avisoDoNaoFiz(r.aprovacao, { chave: ctx.sessionKey, canal, destino });
        if (r.nova && aviso30) {
          const id = r.aprovacao.id, minutos = a.minutosDoPedido(r.aprovacao);
          setTimeout(async () => {
            try { if ((await a.lerAprovacao(a.registro, id))?.estado !== "pendente") return; } catch { return; }
            const aviso = await modulo("common/text.mjs").then((t) => t.noIdiomaDe(a.pessoaDe(ctx), () => t.tx`Não fiz: ${t.txFrase(r.aprovacao.titulo)}. Não houve resposta em ${minutos} min.`)).catch(() => `Não fiz: ${r.aprovacao.titulo}. Não houve resposta em ${minutos} min.`);
            const antigo = () => (aviso30.canal === "whatsapp" ? enviarPeloZap(aviso30.destino, aviso) : enviarAoDono(aviso));
            // Conversation with an agent's bot: the notice goes out through the same bot (outside-conversation.mjs) and never falls into the owner's private chat.
            const doBotDoAgente = /^agent:[^:]+--[^:]+:telegram:direct:/.test(aviso30.chave);
            let envio;
            try {
              const f = await fora;
              envio = f.enviarForaDaConversa(WORKSPACE, { canal: aviso30.canal, pessoa: a.pessoaDe(ctx), destino: aviso30.destino, entrada: f.entradaDoBotDaChave(aviso30.chave) }, aviso, { enviarAoDono, enviarPeloZap });
            } catch { envio = doBotDoAgente ? Promise.reject(new Error("outside-conversation.mjs não carregou")) : antigo(); }
            envio.catch((e) => api.logger?.warn?.(`brain-tetos: "Não fiz" não saiu: ${e?.message}`));
          }, r.aprovacao.expira - r.aprovacao.criado + 1000).unref?.();
        }
        marcarBarrado(ctx, ev);
        return { block: true, blockReason: a.motivoDoBloqueio(r) };
      } catch (erro) {
        api.logger?.error?.(`brain-tetos: aprovação falhou: ${erro?.message}${erro?.cause ? ` (causa: ${erro.cause.code ?? ""} ${String(erro.cause.message ?? erro.cause).slice(0, 200)})` : ""}`);
        marcarBarrado(ctx, ev);
        return { block: true, blockReason: "Não consegui registrar o pedido de aprovação, então a ação não foi feita." };
      }
    });
    // propor_skill on Telegram: the summary of the newly created proposal becomes the agent's final reply (same swap as the approval
    // question), so the person sees the steps and says "yes" there. Only a proposal from this conversation, less than 2 min old, with the module on.
    api.on("after_tool_call", async (ev = {}, ctx = {}) => {
      try {
        if (!/^brain_[a-z0-9-]+__propor_skill$/.test(String(ev.toolName ?? "")) || ev.error) return undefined;
        if (canalDe(ctx) !== "telegram" || semPessoa(ctx) || !(await guardarSkillLigado())) return undefined;
        const chat = daChave(ctx)?.[2];
        if (!chat) return undefined;
        const a = await aprovacao, sk = await modulo("company/skill-in-conversation.mjs"), br = await modulo("company/brain.mjs");
        const pessoa = a.pessoaDe(ctx);
        const p = (await br.filaDe(WORKSPACE).daConversa({ conversa: chave(ctx) }))
          .filter((x) => x.tipo === "skill" && x.estado === "pendente" && x.conversa === chave(ctx) && x.pessoa === pessoa && Date.now() - Date.parse(x.criadaEm) < 2 * 60 * 1000).at(-1);
        if (!p) return undefined;
        const resumo = sk.resumoDaSkill(p, { podeAprovar: br.ehDono(WORKSPACE, pessoa) });
        (await troca).guardar(chave(ctx), chat, resumo, { resumo: true });
        // The swap keeps one summary per conversation: the earlier one (from another skill) will no longer go out.
        for (const [id, r] of resumosEmTroca) if (r.chave === chave(ctx)) resumosEmTroca.delete(id);
        resumosEmTroca.set(p.id, { chave: chave(ctx), resumo, em: Date.now() });
      } catch { /* without the summary, the agent's text goes out */ }
      return undefined;
    });
    // Helpers (rule in ops/agent/helpers.mjs): open and wait only in the dashboard conversation, with modulos.subagentes.
    // Dashboard, timer routine and delegation have the same key shape: the routine link (database) and the delegation
    // file tell them apart. Unable to check, block.
    const cliente = modulo("common/client.mjs");
    api.on("before_tool_call", async (ev = {}, ctx = {}) => {
      // The names live here (and not in TOOLS_DE_AJUDANTE) so as to block even when the rule does not load.
      if (!/^(sessions_spawn|agents_wait)$/.test(String(ev.toolName ?? ""))) return undefined;
      const barrar = (motivo) => { marcarBarrado(ctx, ev); return { block: true, blockReason: motivo }; };
      try {
        const a = await aprovacao, dl = await delegacao;
        if (!dl) throw new Error("ops/agent/delegation.mjs não carregou");
        const base = { ligado: (await cliente).moduloLigado("subagentes", WORKSPACE), tool: ev.toolName, params: ev.params };
        const s = { chave: ctx.sessionKey, jobId: ctx.jobId, gatilho: ctx.trigger, delegada: dl.sessaoDelegada(WORKSPACE, String(ctx.agentId ?? ""), sessao(ctx)) };
        const antes = a.ajudantes.decidir({ ...base, sessao: s });
        if (!antes.ok) return barrar(antes.motivo);
        // The database is only queried when everything else has already allowed.
        const d = a.ajudantes.decidir({ ...base, sessao: { ...s, rotina: !!(await a.vinculos.daSessao(sessao(ctx))) } });
        return d.ok ? undefined : barrar(d.motivo);
      } catch (erro) {
        api.logger?.warn?.(`brain-tetos: ajudante barrado, não deu para conferir a conversa: ${erro?.message}`);
        return barrar("Não consegui conferir se esta conversa é do painel, então não abri o ajudante.");
      }
    });
    // Session opened by another agent (perguntar_ao_agente): machine command, script and prospecting, which have an outside effect without
    // going through the "yes", are blocked. Second layer: the config already denies this to agent entries, the called Revy
    // (person--revy) included. The pattern is here too: without the rule loaded, block.
    api.on("before_tool_call", async (ev = {}, ctx = {}) => {
      if (!/^(exec|process|code_execution|bash|wait|tool_search_code)$|^brain_[a-z0-9-]+__(rodar|prospeccao_.+)$/i.test(String(ev.toolName ?? ""))) return undefined;
      try {
        const dl = await delegacao;
        if (!dl) throw new Error("ops/agent/delegation.mjs não carregou");
        if (!dl.sessaoDelegada(WORKSPACE, String(ctx.agentId ?? ""), sessao(ctx))) return undefined;
        const motivo = dl.barradoNaDelegacao(ev.toolName);
        if (!motivo) return undefined;
        marcarBarrado(ctx, ev);
        return { block: true, blockReason: motivo };
      } catch (erro) {
        api.logger?.warn?.(`brain-tetos: ${ev.toolName} barrado, não deu para conferir se o pedido veio de outro agente: ${erro?.message}`);
        marcarBarrado(ctx, ev);
        return { block: true, blockReason: "Não consegui conferir se este pedido veio de outro agente, então não fiz." };
      }
    });
    // The agent the task chat asks does not write (barradoPeloChat): that chat only reads, and the request does not get around through here.
    api.on("before_tool_call", async (ev = {}, ctx = {}) => {
      if (!/^(write|edit|apply_patch)$|^brain_/i.test(String(ev.toolName ?? ""))) return undefined;
      const motivo = (await delegacao.catch(() => null))?.barradoPeloChat(WORKSPACE, String(ctx.agentId ?? ""), sessao(ctx), ev.toolName);
      if (!motivo) return undefined;
      marcarBarrado(ctx, ev);
      return { block: true, blockReason: motivo };
    });
    // Action with an effect in a routine. On the approved list it passes; outside it is skipped without opening a request (the timer
    // asks at the end whether the person wants to allow it); a risky one in the first runs asks for the "yes" of the person
    // who owns the routine, through Telegram and the bell, and the timer resumes the routine after the "yes".
    async function naRotina(a, vinculo, ev, ctx, sim = null) {
      const cron = a.lerCrons(WORKSPACE).find((c) => c.id === vinculo.cron);
      const d = cron ? a.rotinas.decidirNaRotina(cron, ev.toolName, ev.params) : "pular";
      if (d === "passa") return undefined;
      if (d === "pular") {
        await a.vinculos.pular(vinculo.sessao, ev.toolName);
        marcarBarrado(ctx, ev);
        return { block: true, blockReason: "Esta rotina não tem aprovação para esta ação. Pule esta ação e continue o resto da rotina. No fim, a pessoa dona da rotina recebe a pergunta se quer liberar." };
      }
      const dona = a.lerPessoas(WORKSPACE)[cron.pessoa];
      let destino = dona?.dono && dona.telegram ? { chat: String(dona.telegram.id) } : null, canal = destino ? "telegram" : null;
      let enviar = null;
      try {
        // Each person on their own Telegram (with the module); without Telegram, an owner with a number receives it on WhatsApp.
        enviar = await fora;
        ({ canal, destino } = enviar.destinoDaRotina(WORKSPACE, cron.pessoa, { estado: ESTADO() }));
      } catch {
        enviar = null;
        // Without the new module, the previous path.
        if (!destino && dona?.numero) {
          try { const z = await zap; if (z.whatsappAtivo(WORKSPACE)) { destino = { chat: z.numeroParaEnvio(ESTADO(), dona.numero) }; canal = "whatsapp"; } } catch { /* without the channel, as today */ }
        }
      }
      const r = await a.conferir(a.registro, { agente: a.entradaDe(ctx), chave: chave(ctx), sessao: sessao(ctx), toolName: ev.toolName, params: ev.params, canal, destino, cron: cron.id, sim });
      if (r.recusa) { marcarBarrado(ctx, ev); return { block: true, blockReason: r.recusa }; }
      if (r.passa) { marcarPassada(ctx, ev, r); a.rotinas.contarArriscada(WORKSPACE, cron.id, ev.toolName, ev.params); return undefined; }
      await a.vinculos.aguardar(vinculo.sessao, r.aprovacao.id);
      if (r.nova) avisarPorPush(a, cron.pessoa, r.aprovacao);
      if (r.nova && canal && destino) {
        const texto = canal === "whatsapp" ? a.perguntaDoWhatsApp(r.aprovacao) : a.perguntaDoTelegram(r.aprovacao);
        const envio = enviar ? enviar.enviarForaDaConversa(WORKSPACE, { canal, pessoa: cron.pessoa, destino }, texto, { enviarAoDono, enviarPeloZap }) : canal === "whatsapp" ? enviarPeloZap(destino, texto) : enviarAoDono(texto);
        envio.catch((e) => api.logger?.warn?.(`brain-tetos: pergunta da rotina no ${canal === "whatsapp" ? "WhatsApp" : "Telegram"} falhou: ${e?.message}`));
      }
      marcarBarrado(ctx, ev);
      return { block: true, blockReason: `Ação arriscada desta rotina espera o "sim" de @${cron.pessoa} (pedido ${r.aprovacao.id}). Pare aqui e diga em uma linha o que ia fazer; depois do "sim" a rotina continua.` };
    }
    const doMensageiro = (canal) => canal === "telegram" || canal === "whatsapp";
    // The routine question reaches the person outside the session: without this note, a "why?" after it has no context.
    api.on("before_prompt_build", async (ev = {}, ctx = {}) => {
      const canal = canalDe(ctx);
      if (!doMensageiro(canal) || ctx.jobId || !ctx.agentId) return undefined;
      const partes = [];
      try {
        const a = await aprovacao, nota = await a.notaDosPedidosDeRotina(a.registro, a.entradaDe(ctx));
        // An agent request the person received straight on the channel: Revy needs to know what to do with the "yes" (ops/approval/approval.mjs).
        let agentes = {};
        try { agentes = a.lerAgentes(WORKSPACE); } catch { /* without names: the id will do */ }
        partes.push(nota, await a.notaDosPedidosDelegados(a.registro, a.entradaDe(ctx), chave(ctx), Date.now(), agentes));
      } catch { /* without the request notes, the channel one still applies */ }
      // On Telegram: choice by number made in the "Which?" (the note applies once), the Developer note and the skill proposal waiting for this conversation's "yes".
      if (canal === "telegram") {
        try { partes.push((await modulo("approval/approval-choice.mjs")).escolhas().nota(chave(ctx))); } catch { /* without the choice note */ }
        // Whoever talks to the Developer on Telegram: card, spec and PR are done in the dashboard (ops/agent/channel-note.mjs).
        try {
          const entrada = String(entradaDoCtx(ctx) ?? ""), id = entrada.includes("--") ? entrada.slice(entrada.indexOf("--") + 2) : "";
          const [{ lerAgentes }, { notaDoDesenvolvedor, notaDaProspeccao }] = await Promise.all([modulo("agent/agents.mjs"), modulo("agent/channel-note.mjs")]);
          const ponte = await modulo("channel/telegram-dashboard.mjs");
          if (id && ponte.entradaDoPainel(WORKSPACE, entrada)?.tipo === "desenvolvedor") {
            // The owner with the Dev: loose conversation, and a work request becomes a card proposal (ops/channel/card-proposal.mjs).
            // With the task chat on, it creates and looks after them with the tarefa_* tools (ops/pipeline/tasks-tools.mjs).
            const { REGRA_DA_PROPOSTA } = await modulo("channel/card-proposal.mjs"), { REGRA_DO_CHAT, chatLigado } = await modulo("pipeline/tasks-tools.mjs");
            partes.push(chatLigado(WORKSPACE, id) ? REGRA_DO_CHAT : REGRA_DA_PROPOSTA, await ponte.contextoDoPainel({ raiz: WORKSPACE, entrada }));
          } else if (id) {
            const agente = lerAgentes(WORKSPACE)[id], dominio = process.env.PAINEL_DOMINIO;
            partes.push(notaDoDesenvolvedor({ agente, id, dominio }), notaDaProspeccao({ agente, id, dominio }));
          }
        } catch { /* without the note, the rest goes on */ }
        try {
          if (await guardarSkillLigado()) partes.push((await modulo("company/skill-in-conversation.mjs")).notaDasSkills(await skillsPendentes(await aprovacao, ctx), { vista: (id) => skillsVistas.has(id) }));
        } catch { /* without the skills note */ }
      }
      const texto = partes.filter(Boolean).join("\n\n");
      return texto ? { appendSystemContext: texto } : undefined;
    });
    // "yes"/"no" from the requester, on Telegram: decides the most recent request of this conversation before the
    // model reads the message. The model sees the "yes" and redoes the call; the "no", and asks what to change.
    // With no request in the conversation, it applies to the person's most recent routine request (the first "yes" counts).
    // The flow lives in ops/approval/channel-approval.mjs (the same as the keep-as-skill branch); here only the sources are
    // built, on every message (approval.mjs decidirPeloTexto). On Telegram, with the rotinasEvento module on, the
    // review source comes in: "send" decides it and, with more than one request, the bot asks which (ops/approval/approval-choice.mjs).
    // With the guardarSkill module on the same "yes" also decides the conversation's skill proposal. Module off:
    // only the approvals source, which decides the conversation's most recent request as always.
    const rotinasEventoLigado = async () => { try { return (await cliente).moduloLigado("rotinasEvento", WORKSPACE) === true; } catch { return false; } };
    const guardarSkillLigado = async () => { try { return (await cliente).moduloLigado("guardarSkill", WORKSPACE) === true; } catch { return false; } };
    // Pending skill proposals of this conversation for the owner (the same ones the "yes" source would list).
    const skillsPendentes = async (a, ctx) => {
      const [sk, br] = await Promise.all([modulo("company/skill-in-conversation.mjs"), modulo("company/brain.mjs")]);
      const ids = new Set((await sk.fonteDeSkills({ raiz: WORKSPACE, entrada: a.entradaDe(ctx), chave: chave(ctx) }).candidatos()).map((c) => c.id));
      if (!ids.size) return [];
      return (await br.filaDe(WORKSPACE).daConversa({ conversa: chave(ctx) })).filter((p) => ids.has(p.id));
    };
    api.on("before_agent_reply", async (ev = {}, ctx = {}) => {
      try {
        const canal = canalDe(ctx);
        if (!doMensageiro(canal) || semPessoa(ctx)) return undefined;
        const a = await aprovacao;
        const telegramComSkill = canal === "telegram" && await guardarSkillLigado();
        const [esc, sim, sk] = await Promise.all([modulo("approval/approval-choice.mjs"), modulo("approval/channel-approval.mjs"), telegramComSkill ? modulo("company/skill-in-conversation.mjs") : null]);
        // The "yes" via the source has the same effect as the earlier "yes": records the refusal and releases the routine action.
        const aoDecidir = async (d) => {
          if (d.erro) return; // race: already decided another way
          if (d.aprovacao?.estado === "recusado") a.sinais.registrar({ pessoa: a.pessoaDe(ctx), tipo: "recusa_sim", conversa: d.aprovacao.sessao ?? null, detalhe: { titulo: d.aprovacao.titulo, onde: d.aprovacao.onde, tool: d.aprovacao.tool, canal } }).catch(() => {});
          if (d.sempre && a.lerPessoas(WORKSPACE)[a.pessoaDe(ctx)]?.dono === true) await a.liberarSempre(a.pessoaDe(ctx), d.aprovacao).catch((e) => api.logger?.warn?.(`brain-tetos: "sempre deixar" não foi guardado: ${e?.message}`));
          if (d.aprovacao?.estado === "aceito" && d.aprovacao.tipo === "liberar") a.rotinas.liberarAcao(WORKSPACE, d.aprovacao.cron, d.aprovacao.tool);
        };
        const review = canal === "telegram" && await rotinasEventoLigado();
        const { decisao, fontes, responder } = a.decidirPeloTexto(a.registro, { agente: a.entradaDe(ctx), chave: chave(ctx), texto: ev.cleanedBody, escolhas: esc.escolhas(), aoDecidir, review });
        // With the module on, the "yes" right after the skill offer does not approve a request that was already waiting before it
        // (the offer is the most recent question). The mark applies to one message only and for 30 min.
        const vista = ofertasVistas.get(chave(ctx));
        ofertasVistas.delete(chave(ctx));
        const daOferta = telegramComSkill && vista && Date.now() - vista < 30 * 60 * 1000 ? vista : null;
        // "send" (the review word) cannot by itself accept the skill offer: the skill source only sees candidates on "yes"/"no".
        if (telegramComSkill) {
          const f = sk.fonteDeSkills({ raiz: WORKSPACE, entrada: a.entradaDe(ctx), chave: chave(ctx), vista: (id) => skillsVistas.has(id), marcarVista: (id) => skillsVistas.add(id) });
          fontes.push({ ...f, candidatos: async () => (a.respostaDeTexto(ev.cleanedBody) ? f.candidatos() : []) });
        }
        return await sim.tratarMensagem({
          quem: a.entradaDe(ctx), canal, texto: ev.cleanedBody, decisao, chave: chave(ctx), fontes, escolhas: esc.escolhas(), responder, desde: daOferta,
          pedeTextoInteiro: telegramComSkill ? sk.pedeTextoInteiro : undefined,
          textoDaSkill: telegramComSkill ? async () => { const p = (await skillsPendentes(a, ctx)).at(-1); return p ? sk.textoInteiro(p) : null; } : null,
          colheita: () => respostaDaColheita(a, ev, ctx),
        });
      } catch (erro) { api.logger?.warn?.(`brain-tetos: resposta de aprovação não foi lida: ${erro?.message}`); }
      return undefined;
    });
    // "1, 3" from the owner on Telegram: approves the proposals with those numbers from the last delivered harvest
    // (ops/company/learning.mjs). It answers by itself, without the model; the commit goes out in the timer's next run.
    async function respostaDaColheita(a, ev, ctx) {
      const numeros = a.aprendizado.numerosDaResposta(ev.cleanedBody);
      if (!numeros || a.lerPessoas(WORKSPACE)[a.pessoaDe(ctx)]?.dono !== true) return undefined;
      const alvos = a.aprendizado.propostasDosNumeros(WORKSPACE, numeros);
      if (!alvos) return undefined;
      const { tx, txFrase } = await modulo("common/text.mjs"), feitas = [], fora = [];
      for (const { n, id } of alvos) {
        if (!id) { fora.push(`${n} (${tx("não é proposta")})`); continue; }
        try { await a.brain.aprovar(WORKSPACE, id, { por: a.pessoaDe(ctx) }); feitas.push(String(n)); }
        catch (e) { fora.push(`${n} (${txFrase(e.message)})`); }
      }
      const texto = [feitas.length ? tx`Aprovei: ${feitas.join(", ")}.` : "", fora.length ? tx`Não aprovei: ${fora.join("; ")}.` : ""].filter(Boolean).join(" ");
      return { handled: true, reply: { text: texto } };
    }
    // WhatsApp: notes the form of the number that arrived (the routine send uses that one) and narrates the stages
    // (ops/agent/whatsapp-progress.mjs). One narrator per process, like the swap: the hooks may fall in different registrations.
    const formas = Promise.all([zap, modulo("people/person.mjs")]);
    formas.catch((erro) => api.logger?.error?.(`brain-tetos: anotação de número desligada: ${erro?.message}`));
    const narrador = Promise.all([modulo("agent/whatsapp-progress.mjs"), zap]).then(([m, z]) => ({ m, n: (globalThis[Symbol.for("brain.narrador-zap")] ??= m.criarNarrador({ enviar: (d, t) => z.enviarWhatsapp(d, t, { raiz: WORKSPACE }) })) }));
    narrador.catch((erro) => api.logger?.error?.(`brain-tetos: narração no WhatsApp desligada: ${erro?.message}`));
    api.on("llm_input", async (ev = {}, ctx = {}) => {
      try {
        if (canalDe(ctx) !== "whatsapp") return undefined;
        const [z, p] = await formas;
        z.anotarNumero(ESTADO(), p.lerPessoas(WORKSPACE), ctx.senderId ?? ctx.requester?.senderId);
      } catch { /* without a note, the send uses the registered number */ }
      try {
        if (canalDe(ctx) !== "whatsapp" || semPessoa(ctx)) return undefined;
        const chat = ctx.chatId ?? ctx.senderId ?? ctx.requester?.senderId ?? daChave(ctx)?.[2];
        (await narrador).n.comecar(chave(ctx), { chat, conta: ctx.accountId ?? ctx.requester?.accountId });
      } catch { /* best effort */ }
      return undefined;
    });
    api.on("llm_output", async (ev = {}, ctx = {}) => {
      try {
        if (canalDe(ctx) !== "whatsapp") return undefined;
        const { m, n } = await narrador;
        if (n.ativo(chave(ctx))) n.narrar(chave(ctx), m.narracaoDe(ev.lastAssistant)).catch(() => {});
      } catch { /* best effort */ }
      return undefined;
    });
    api.on("agent_end", async (ev = {}, ctx = {}) => {
      try { if (canalDe(ctx) === "whatsapp") (await narrador).n.fim(chave(ctx)); } catch { /* best effort */ }
      return undefined;
    });
    api.on("agent_end", observa((p, ev, ctx) => {
      const sess = sessao(ctx), medidor = medidores.get(sess);
      parciais?.encerrar(sess); // text still arriving from this turn does not go out after `fim`
      turnos?.acabou(sess, ctx, ev);
      if (!medidor) { gravar(p, ctx, { tipo: "fim", ok: ev.success !== false }); turnos?.fechar(sess); ultimoRun.delete(sess); ditos.delete(sess); esquecerRuns(sess); return; }
      medidor.acabou = { ok: ev.success !== false, mensagens: ev.messages };
      // Call already closed (llm_output before agent_end): close now. Open: wait for the llm_output still to come.
      if (!medidor.aberta()) return fecharTurno(p, ctx, sess);
      medidor.relogio = setTimeout(() => fecharTurno(p, ctx, sess), ESPERA_DO_LLM_OUTPUT);
      medidor.relogio.unref?.();
    }));
  },
};
