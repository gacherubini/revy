// The right column of Configure for the open source agent: state, repository, model, Claude account and GitHub key. It replaces
// accounts and settings, which this kind doesn't have. State, model and account save on click; repository and key have a button.
import { tx, txHtml } from './idioma.mjs';
import { escapar } from '/personagens.mjs';
import { criarJanela, ICONE, ligarOpcoes, marcarOpcao, opcaoHtml } from '/agente-janelas.mjs';
import { NOMES_DO_ESFORCO } from '/seletor-modelo.mjs';
import { maiuscula } from '/chat-forma.mjs';

const STATES = [['stopped', tx('Parado')], ['rehearsal', tx('Ensaio')], ['working', tx('Trabalhando')]];
export const NEEDS_KEY = tx('Salve a chave do GitHub antes de pôr o agente para trabalhar.');
const effortName = (e) => maiuscula(NOMES_DO_ESFORCO[e] ?? e);

/** The Claude versions and thinking levels this kind can run, from the same list as the chat's selector. */
export function claudeOf(selector) {
  const m = selector?.modelos?.find((x) => x.ref === 'claude-code');
  return { versions: (m?.versoes ?? []).map((v) => ({ id: v.ref.split(':')[1], name: v.nome })), efforts: m?.esforcos ?? [] };
}

export const openSourceHtml = () => txHtml`<section class="cf-col cf-aberto" id="os" aria-label="GitHub">
<div><h2 class="cf-rot" id="os-t-state">Estado</h2><div class="cf-esf" id="os-state" role="radiogroup" aria-labelledby="os-t-state">${STATES.map(([id, name]) => opcaoHtml(id, name)).join('')}</div></div>
<form id="os-repo-form"><label class="cf-rot" for="os-repo">Repositório no GitHub</label><div class="ai-outra"><input id="os-repo" maxlength="140" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="dono/projeto" aria-describedby="os-repo-error"><button class="cf-bt cheio" hidden>Salvar</button></div><p class="cf-erro" id="os-repo-error" role="alert" hidden></p></form>
<button type="button" class="cf-lin" id="os-open-model"><span>Modelo</span><small></small>${ICONE.seta}</button>
<div id="os-account-box" hidden><label class="cf-rot" for="os-account">Conta do Claude</label><select id="os-account"></select></div>
<div><form id="os-key-form" hidden><label class="cf-rot" for="os-key">Chave do GitHub</label><div class="ai-outra"><input id="os-key" type="password" autocomplete="new-password" spellcheck="false" aria-describedby="os-key-error"><button class="cf-bt cheio">Salvar</button></div></form>
<div id="os-connected" hidden><h2 class="cf-rot">Chave do GitHub</h2><div class="cf-lin"><span><i aria-hidden="true"></i>Conectada</span><button type="button" class="cf-bt" id="os-remove">Tirar</button></div></div>
<p class="cf-erro" id="os-key-error" role="alert" hidden></p></div></section>`;

/**
 * `value(field)` and `change(field, value)` are the screen's saver; `saveRepo`, `saveKey` and `removeKey` ask the server and
 * resolve once the block they changed is in `value`.
 */
export function mountOpenSource({ section, options, value, change, saveRepo, saveKey, removeKey, connected, warn }) {
  const $ = (id) => section.querySelector(`#${id}`);
  const claude = claudeOf(options.seletores?.['open-source']), accounts = options.openSourceAccounts?.names ?? [];
  const repo = $('os-repo'), key = $('os-key');
  const dialog = criarJanela({ id: 'dlg-os-model', titulo: tx('Modelo') });
  dialog.meio.innerHTML = txHtml`<div class="cf-esf" id="os-versions" role="radiogroup" aria-label="Versão">${claude.versions.map((v) => opcaoHtml(escapar(v.id), escapar(v.name))).join('')}</div><h3 class="cf-rot" id="os-t-effort">Esforço</h3><div class="cf-esf" id="os-efforts" role="radiogroup" aria-labelledby="os-t-effort">${claude.efforts.map((x) => opcaoHtml(escapar(x), escapar(effortName(x)))).join('')}</div>`;
  const inDialog = (id) => dialog.el.querySelector(`#${id}`);

  function paint() {
    const has = connected();
    marcarOpcao($('os-state'), value('state'));
    const working = $('os-state').querySelector('[data-v=working]');
    if (has) { working.removeAttribute('aria-disabled'); working.removeAttribute('title'); } else { working.setAttribute('aria-disabled', 'true'); working.title = NEEDS_KEY; }
    const saved = value('repo') ?? '';
    // What the person is typing stays; `defaultValue` tells the page whether there is something unsaved (atualizar.mjs).
    if (repo.value === repo.defaultValue) repo.value = saved;
    repo.defaultValue = saved; $('os-repo-form').querySelector('button').hidden = repo.value.trim() === saved;
    const version = claude.versions.find((v) => v.id === value('model'));
    $('os-open-model').querySelector('small').textContent = [`Claude ${version?.name ?? value('model')}`, effortName(value('effort')).toLowerCase()].join(', ');
    marcarOpcao(inDialog('os-versions'), value('model')); marcarOpcao(inDialog('os-efforts'), value('effort'));
    const names = [...new Set([...accounts, value('account')].filter(Boolean))];
    $('os-account-box').hidden = names.length < 2;
    $('os-account').innerHTML = names.map((n) => `<option value="${escapar(n)}">${escapar(n)}</option>`).join('');
    $('os-account').value = value('account') ?? '';
    $('os-key-form').hidden = has; $('os-connected').hidden = !has;
  }
  const fail = (id, text) => { const p = $(id); p.textContent = text ?? ''; p.hidden = !text; };
  // One request at a time per form; the refusal shows under its own field.
  async function send(button, error, ask, then) {
    if (button.disabled) return;
    button.disabled = true; fail(error);
    try { await ask(); then?.(); } catch (e) { fail(error, e.message); }
    button.disabled = false; paint();
  }

  ligarOpcoes($('os-state'), (v) => change('state', v), () => warn(NEEDS_KEY));
  ligarOpcoes(inDialog('os-versions'), (v) => change('model', v));
  ligarOpcoes(inDialog('os-efforts'), (v) => change('effort', v));
  $('os-open-model').addEventListener('click', () => dialog.abrir('#os-versions [aria-checked=true]'));
  $('os-account').addEventListener('change', (ev) => change('account', ev.target.value));
  repo.addEventListener('input', () => { fail('os-repo-error'); $('os-repo-form').querySelector('button').hidden = repo.value.trim() === repo.defaultValue; });
  $('os-repo-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const typed = repo.value.trim();
    if (typed !== repo.defaultValue) send($('os-repo-form').querySelector('button'), 'os-repo-error', () => saveRepo(typed), () => { repo.value = repo.defaultValue = value('repo') ?? ''; });
  });
  $('os-key-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const token = key.value.trim(); if (!token) { key.focus(); return; }
    // The field empties as soon as the key is saved: it never stays on the screen.
    send($('os-key-form').querySelector('button'), 'os-key-error', () => saveKey(token), () => { key.value = ''; queueMicrotask(() => $('os-remove').focus()); });
  });
  $('os-remove').addEventListener('click', () => send($('os-remove'), 'os-key-error', removeKey, () => queueMicrotask(() => key.focus())));
  return { paint, pending: () => repo.value.trim() !== repo.defaultValue || key.value !== '' };
}
