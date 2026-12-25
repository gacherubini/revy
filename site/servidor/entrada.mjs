// The dashboard door: the sign-in page, the forgotten password page, the Google round trip, the ticket (the installation without password, on
// the person's computer) and account creation: with a code (the server) or on the first opening (the person's computer). Everything here
// answers whoever has not yet proven who they are, so nothing says whether a user exists, who the owner is or where the dashboard is installed.
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { criarConta, criarContaComGoogle, deixarParaDepois, perfilDoUsuario } from '../../ops/pessoas/conta.mjs';
import { lerGoogle, ligarGoogle, quemEntraComGoogle } from '../../ops/pessoas/google.mjs';
import { COMANDO as COMANDO_ENTRAR } from '../../ops/docker/entrar.mjs';
import { lerPessoas } from '../../ops/pessoas/pessoa.mjs';
import { erro } from '../../ops/comum/util.mjs';
import { CAMINHO_GOOGLE, COOKIE_GOOGLE, PELO_APP, RETORNO_GOOGLE, VALIDADE_MS } from './google-login.mjs';
import { cookieDoIdioma, idiomaValido, traduzirHtml } from './idioma.mjs';

export const COOKIE_APARELHO = 'painel_aparelho';
// The first opening on the person's computer (entrar-comecar.html), and the page it wanted to open when the screen appeared.
export const COMECAR = '/entrar/comecar', PRONTO = `${CAMINHO_GOOGLE}/pronto`;
const COOKIE_DESTINO = 'painel_destino', DESTINO_S = 3600;
export const cookieDoDestino = (caminho, publico) => `${COOKIE_DESTINO}=${caminho}; HttpOnly; SameSite=Lax; Path=/entrar; Max-Age=${caminho ? DESTINO_S : 0}${publico ? '; Secure' : ''}`;
const MUITAS = 'Muitas tentativas. Aguarde um minuto e tente de novo.', SEM_DONO = 'Nenhum dono cadastrado em config/pessoas.json.', SEM_GOOGLE = 'O login com Google não está ligado neste painel.';
const UM_ANO_S = 365 * 86400;
const G = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.600-.2-2.300H12v4.500h6.500a5.500 5.500 0 0 1-2.400 3.600v3h3.900c2.300-2.100 3.500-5.200 3.500-8.800z"/><path fill="#34A853" d="M12 24c3.200 0 6-1.100 8-2.900l-3.900-3c-1.100.7-2.500 1.200-4.100 1.200-3.100 0-5.800-2.100-6.700-5H1.300v3.100A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.300 14.300a7.200 7.200 0 0 1 0-4.600V6.600h-4a12 12 0 0 0 0 10.800l4-3.100z"/><path fill="#EA4335" d="M12 4.800c1.800 0 3.300.6 4.600 1.800L20 3.100A12 12 0 0 0 1.300 6.600l4 3.100c.9-2.900 3.600-4.900 6.700-4.900z"/></svg>';
// Changing the password belongs to whoever runs the machine: the command changes with the install method.
const COMANDOS = { docker: 'docker compose exec revy revy senha', servidor: 'node ops/pessoas/senha.mjs definir USUARIO' };
const atributo = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
// In the browser, where to click in the app. Inside the app, the button (entrar.js).
const ENTRAR_PELO_APP = '<p class="pelo-app">Clique no ícone do Revy Agents perto do relógio e em Abrir no navegador.</p><button type="button" class="acao" id="pelo-app" hidden><span>Entrar</span><span hidden>Entrando…</span></button>';
// The second text is the one inside the app, while the person is in the browser (entrar.js).
const BOTAO_GOOGLE = `${G}<span>Continuar com Google</span><span hidden>Continue no navegador</span>`;
// What the desktop app sends along when the trip is through the computer's browser (desktop/google.mjs): the port where it awaits the return and the
// hash of the secret that stayed with it.
export function pedidoDoApp({ porta, prova } = {}) {
  const n = Number(porta);
  return Number.isInteger(n) && n >= 1024 && n <= 65535 && typeof prova === 'string' && /^[0-9a-f]{64}$/.test(prova) ? { porta: n, prova } : null;
}
const caixaDoComando = (comando) => `<div class="codigo"><code>${comando}</code></div>`;

// `semConta()`: the installation has no password or Google. `bilhetes` and `codigos`: bilhete.mjs (without `codigos`, no account is created with
// a code). `primeiraVez()`: the installation is on the person's computer, has no account, and they have not yet said whether they want one.
// `exigirRecente(sessao, pessoa)`: throws if the session did not sign in recently. `paginas`: the screens one can go to afterwards.
export function criarEntrada({ raiz, publica, env, google, limites, aparelhos, entrar, abrirSessao, versao, semConta, bilhetes, codigos = null, dono, marcaDe = () => null, derrubar = () => {}, primeiraVez = () => false, noComputador = false, exigirRecente = () => {}, paginas = {} }) {
  const noApp = env.BRAIN_SUPERVISOR === 'desktop';
  const contasLigadas = () => { try { return lerGoogle(raiz).contas; } catch (e) { console.error(`Painel: ${e.message}`); return {}; } };
  // The button only appears if it leads somewhere. To create the account Google and an address for it to return to are enough; to sign in,
  // also some linked owner account.
  const podeGoogle = (origem) => Boolean(origem && google.config());
  const temGoogle = (origem) => {
    if (!podeGoogle(origem)) return false;
    const pessoas = lerPessoas(raiz);
    return Object.keys(contasLigadas()).some((p) => pessoas[p]?.dono === true);
  };

  // Without an account there is nothing to type: the page says where to sign in from.
  const porta = () => (semConta() ? 'entrar-sem-senha.html' : 'entrar.html');
  const comoEntrar = (c) => (noApp
    ? `<h1>Entrar no Revy Agents</h1>${c.deFora ? '<p class="pelo-app">No computador do Revy Agents, crie uma senha em Meu perfil.</p>' : ENTRAR_PELO_APP}`
    : `<h1>Para entrar, rode isto no terminal</h1>${caixaDoComando(COMANDO_ENTRAR)}`);

  // `campos`: what the person already typed, by id, so they do not type again.
  // `indo`: where the page takes the browser. `outros`: cookies going out along with the language one.
  async function mostrar(c, arquivo, status, aviso, campos = {}, indo = null, outros = [c.resposta.getHeader('Set-Cookie') ?? []].flat()) {
    c.resposta.setHeader('Content-Type', 'text/html; charset=utf-8');
    const escolhido = new URLSearchParams(c.consulta).get('idioma'), id = idiomaValido(escolhido) ? escolhido : c.idioma();
    if (id === escolhido) c.resposta.setHeader('Set-Cookie', [...outros, cookieDoIdioma(id, c.publico())]);
    const criando = ['entrar-criar.html', 'entrar-comecar.html'].includes(arquivo), comGoogle = (criando ? podeGoogle : temGoogle)(c.origem()), comando = noApp ? null : COMANDOS[env.BRAIN_SUPERVISOR] ?? COMANDOS.servidor;
    const html = (await readFile(resolve(publica, arquivo), 'utf8'))
      .replace('<!--erro-->', () => (aviso ? `<p class="erro" role="alert">${aviso}</p>` : ''))
      // On creating the account the trip is a POST of a separate form: Enter in a field creates with the password, and does not open Google.
      .replace('<!--google-->', () => (!comGoogle ? '' : criando ? `<button type="submit" class="google" form="ida">${BOTAO_GOOGLE}</button>` : `<a class="google" href="${CAMINHO_GOOGLE}">${BOTAO_GOOGLE}</a>`))
      .replace('<!--ida-->', () => (comGoogle ? `<form id="ida" method="post" action="${CAMINHO_GOOGLE}" hidden>${arquivo === 'entrar-criar.html' ? '<input type="hidden" name="codigo">' : ''}</form>` : ''))
      .replace('<!--ou-->', () => (comGoogle ? '<div class="ou">ou</div>' : ''))
      .replace('<!--comando-->', () => (comando ? caixaDoComando(comando) : '<p class="pelo-app">Abra o Revy Agents pelo aplicativo neste computador.</p>'))
      .replace('<!--como-entrar-->', () => comoEntrar(c))
      .replace('<!--indo-->', () => (indo ? `<meta http-equiv="refresh" content="0;url=${atributo(indo)}">` : ''));
    const preenchida = Object.entries(campos).reduce((h, [campo, valor]) => h.replace(`<input id="${campo}"`, () => `<input id="${campo}" value="${atributo(valor)}"`), traduzirHtml(id, html));
    const pronta = preenchida.replace(`href="${c.caminho}?idioma=${id}"`, '$& aria-current="true"');
    return c.terminar(status, versao.marcar(pronta, c.caminho));
  }

  const cookieGoogle = (c, valor) => `${COOKIE_GOOGLE}=${valor}; HttpOnly; SameSite=Lax; Path=${CAMINHO_GOOGLE}; Max-Age=${valor ? VALIDADE_MS / 1000 : 0}${c.publico() ? '; Secure' : ''}`;
  // Signed in: the session, and the mark that this browser is known (limite-entrada.mjs). `provou`: signed in with a ticket or with Google.
  function entrou(c, pessoa, { outros = [], provou = false, para = '/' } = {}) {
    const nova = randomBytes(32).toString('base64url');
    const cookies = [...abrirSessao(nova, pessoa, c.publico(), { provou }), ...outros];
    if (pessoa) cookies.push(`${COOKIE_APARELHO}=${aparelhos.valorDe(pessoa)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${UM_ANO_S}${c.publico() ? '; Secure' : ''}`);
    c.resposta.setHeader('Set-Cookie', cookies);
    return c.ir(303, para);
  }
  // Where the person was going when the first opening appeared. Only dashboard screens.
  const destino = (c) => { const d = c.cookie(COOKIE_DESTINO); return Object.hasOwn(paginas, d) ? d : '/'; };
  const semDestino = (c) => cookieDoDestino('', c.publico());

  async function comSenha(c) {
    if (!c.permitida()) return c.terminar(403, 'Origem não permitida.');
    const campos = new URLSearchParams(await c.corpo(4096));
    const usuario = perfilDoUsuario(raiz, campos.get('usuario'));
    const regra = limites.entrar(usuario, c.ip(), aparelhos.conhecido(usuario, c.cookie(COOKIE_APARELHO)));
    if (limites.cheio(regra)) return mostrar(c, porta(), 429, MUITAS);
    let quem;
    try { quem = entrar(usuario, campos.get('senha') ?? ''); } catch { return mostrar(c, 'entrar.html', 500, 'O arquivo de senhas do painel está ilegível. Avise quem cuida do painel.'); }
    if (!quem.pessoa && !quem.ok) {
      limites.errou(regra);
      return mostrar(c, porta(), 401, 'Usuário ou senha incorretos.');
    }
    limites.acertou(regra);
    return entrou(c, quem.pessoa);
  }

  // Ticket and code only travel in a POST from our page: the browser always says where the form came from, and without that line one does not get in.
  const daNossaPagina = (c) => Boolean(c.pedido.headers.origin) && c.permitida();

  async function comBilhete(c) {
    if (!daNossaPagina(c)) return c.terminar(403, 'Origem não permitida.');
    const bilhete = new URLSearchParams(await c.corpo(4096)).get('bilhete');
    // From outside, without an account, not even the right ticket opens: first the account.
    if (c.deFora && semConta()) return c.ir(303, '/entrar');
    const doApp = bilhetes.usarDoApp(bilhete), pessoa = doApp?.pessoa ?? bilhetes.usar(bilhete);
    if (!pessoa) return mostrar({ ...c, caminho: '/entrar', consulta: '' }, porta(), 401, 'Este endereço venceu ou já foi usado. Peça outro.');
    c.fecharSessao();
    return entrou(c, pessoa, { provou: true, para: doApp?.para ?? '/' });
  }

  // Only while there is no account. From the end of reading the body to the password on disk nothing waits: two requests together do not create two.
  const podeCriar = () => Boolean(codigos) && semConta();
  // The right code, or the reason it does not count. The attempt count is the same for password and Google.
  function conferirCodigo(c, codigo) {
    const regra = limites.codigo(c.ip());
    if (limites.cheio(regra)) throw erro(429, MUITAS);
    if (!codigos.confere(codigo)) { limites.errou(regra); throw erro(401, 'Este código não vale. Confira ou peça outro.'); }
    return regra;
  }
  async function comCodigo(c) {
    if (!daNossaPagina(c)) return c.terminar(403, 'Origem não permitida.');
    const campos = new URLSearchParams(await c.corpo(4096));
    if (!podeCriar()) return c.terminar(404, 'Página não encontrada.');
    const digitado = { codigo: (campos.get('codigo') ?? '').slice(0, 64), usuario: (campos.get('usuario') ?? '').slice(0, 254) };
    const recusar = (status, texto) => mostrar(c, 'entrar-criar.html', status, texto, digitado);
    try {
      const regra = conferirCodigo(c, campos.get('codigo')), pessoa = dono();
      if (!pessoa) throw erro(503, SEM_DONO);
      criarConta(raiz, pessoa, { usuario: digitado.usuario, senha: campos.get('senha') ?? '' });
      limites.acertou(regra);
      return entrou(c, pessoa);
    } catch (e) { if (!e.status) throw e; return recusar(e.status, e.message); }
  }

  // The first opening on the person's computer: whoever is here already signed in with a ticket. Creates the account, or leaves for later.
  async function naPrimeiraVez(c) {
    if (!daNossaPagina(c)) return c.terminar(403, 'Origem não permitida.');
    const campos = new URLSearchParams(await c.corpo(4096)), usuario = (campos.get('usuario') ?? '').slice(0, 254);
    if (!c.aberta) return c.ir(303, '/entrar');
    if (!noComputador || !semConta()) return c.ir(303, '/');
    if (campos.has('depois')) {
      deixarParaDepois(raiz);
      c.resposta.setHeader('Set-Cookie', semDestino(c));
      return c.ir(303, destino(c));
    }
    const pessoa = c.pessoaDaSessao();
    try {
      exigirRecente(c.sessao, pessoa);
      criarConta(raiz, pessoa, { usuario, senha: campos.get('senha') ?? '' });
    } catch (e) { if (!e.status) throw e; return mostrar(c, 'entrar-comecar.html', e.status, e.message, { usuario }); }
    c.fecharSessao();
    return entrou(c, pessoa, { outros: [semDestino(c)], para: destino(c) });
  }

  // ---- Google ----
  // A page of ours that takes the browser out. A 303 does not serve: the form's CSP (form-action) applies to where it redirects.
  const levar = (c, url) => mostrar({ ...c, caminho: '/entrar', consulta: '' }, 'entrar-indo.html', 200, null, {}, url);
  function partir(c, ida) {
    const { url, cookie } = google.comecar({ ...ida, volta: c.origem() + RETORNO_GOOGLE, idioma: c.idioma() });
    c.resposta.setHeader('Set-Cookie', cookieGoogle(c, cookie));
    return url;
  }
  // The button POST: on creating the account (with the code, or on the first opening) and, inside the desktop app, also on signing in.
  async function irAoGoogle(c) {
    const campos = new URLSearchParams(await c.corpo(4096)), app = pedidoDoApp({ porta: campos.get('app_porta'), prova: campos.get('app_prova') });
    const recusar = ({ status, message: texto, codigo }, arquivo) => (app ? c.json(status, { erro: texto, ...(codigo && { codigo }) }) : mostrar({ ...c, caminho: arquivo === 'entrar-criar.html' ? '/entrar/criar' : COMECAR, consulta: '' }, arquivo, status, texto));
    if (!daNossaPagina(c)) return c.terminar(403, 'Origem não permitida.');
    let ida;
    if (campos.has('codigo') && podeGoogle(c.origem()) && podeCriar()) {
      try { limites.acertou(conferirCodigo(c, campos.get('codigo'))); } catch (e) { if (!e.status) throw e; return recusar(e, 'entrar-criar.html'); }
      ida = { intencao: 'criar' };
    } else if (c.aberta && podeGoogle(c.origem()) && noComputador && semConta()) {
      const pessoa = c.pessoaDaSessao();
      try { exigirRecente(c.sessao, pessoa); } catch (e) { if (!e.status) throw e; return recusar(e, 'entrar-comecar.html'); }
      ida = { intencao: 'comecar', pessoa, marca: marcaDe(pessoa), para: destino(c) };
    } else if (temGoogle(c.origem())) ida = { intencao: 'entrar' };
    else return app ? c.json(400, { erro: SEM_GOOGLE }) : c.ir(303, '/entrar');
    if (app) return c.json(200, { ir: enderecoDoPasse(google, c.origem(), { ...ida, app }) });
    return levar(c, partir(c, ida));
  }
  // The computer's browser, opened by the app: swaps the pass for the trip cookie and goes on to Google.
  async function pelaIdaDoApp(c) {
    if (!daNossaPagina(c)) return c.terminar(403, 'Origem não permitida.');
    const ida = podeGoogle(c.origem()) ? google.abrirPasse(new URLSearchParams(await c.corpo(4096)).get('passe')) : null;
    if (!ida) return mostrar({ ...c, caminho: '/entrar', consulta: '' }, 'entrar-pronto.html', 400, 'Essa entrada venceu. Clique no botão do Google de novo.');
    return levar(c, partir(c, ida));
  }

  // The Google return. Linking the account and creating the first only count for the same person who asked, still with the session open. Through the app there is no
  // session in this browser: what said it was them was the pass, which came on the trip.
  const TELA_DE = { entrar: ['entrar.html', '/entrar'], criar: ['entrar-criar.html', '/entrar/criar'], comecar: ['entrar-comecar.html', COMECAR] };
  async function volta(c) {
    const limpar = cookieGoogle(c, '');
    c.resposta.setHeader('Set-Cookie', limpar);
    if (!daNossaPagina(c)) return c.terminar(403, 'Origem não permitida.');
    const campos = new URLSearchParams(await c.corpo(16384)), regra = limites.google(c.ip());
    // `ida`: when it is known which one it was. Expired, or from before the dashboard restarted, what the person has open counts: the screen they left from.
    const recusar = (status, texto, ida = {}) => {
      const de = { ...ida, intencao: ida.intencao ?? (c.aberta ? (semConta() ? 'comecar' : 'ligar') : podeCriar() ? 'criar' : 'entrar') };
      const [arquivo, caminho] = de.app ? ['entrar-pronto.html', '/entrar'] : (de.intencao === 'criar' && !podeCriar()) || (de.intencao === 'comecar' && !(c.aberta && semConta())) ? TELA_DE.entrar : TELA_DE[de.intencao] ?? TELA_DE.entrar;
      if (de.intencao === 'ligar' && !de.app) return c.ir(303, `/perfil?google=${status === 409 ? 'ocupada' : de.relogio ? 'relogio' : 'falhou'}`);
      return mostrar({ ...c, caminho, consulta: '' }, arquivo === 'entrar.html' ? porta() : arquivo, status, texto);
    };
    if (!podeGoogle(c.origem())) return recusar(400, SEM_GOOGLE);
    if (limites.cheio(regra)) return recusar(429, MUITAS);
    let r;
    try { r = await google.terminar({ volta: c.origem() + RETORNO_GOOGLE, cookie: c.cookie(COOKIE_GOOGLE), estado: campos.get('estado'), idToken: campos.get('id_token'), falha: campos.get('erro') }); }
    catch (e) {
      if (!e.status) throw e;
      if (e.motivo) { limites.errou(regra); console.error(`Painel: a volta do Google falhou: ${e.motivo}`); }
      return recusar(e.status, e.message, e);
    }
    const { intencao, app, conta } = r;
    const noApp = (resto) => levar(c, `http://127.0.0.1:${app.porta}/${app.prova}?${new URLSearchParams(resto)}`);
    if (!conta) return app ? noApp({ erro: 'cancelou' }) : c.ir(303, intencao === 'ligar' ? '/perfil' : TELA_DE[intencao][1]);
    let pessoa, para = '/';
    // From the check to the disk nothing waits: of two returns together, only one creates the account.
    try {
      // Through the app there is no session here to check: the mark says whether the password is still the same as when the person asked.
      if (['ligar', 'comecar'].includes(intencao) && (app ? r.marca !== marcaDe(r.pessoa) : !c.aberta || c.pessoaDaSessao() !== r.pessoa)) throw erro(403, 'Entre de novo e tente outra vez.');
      if (intencao === 'ligar') { pessoa = r.pessoa; ligarGoogle(raiz, pessoa, conta); para = '/perfil?google=ligado'; }
      else if (intencao === 'comecar') { pessoa = r.pessoa; criarContaComGoogle(raiz, pessoa, conta); para = r.para; }
      else if (intencao === 'criar') { pessoa = dono(); if (!pessoa) throw erro(503, SEM_DONO); criarContaComGoogle(raiz, pessoa, conta); }
      else { pessoa = quemEntraComGoogle(raiz, conta.sub); if (!pessoa) throw erro(403, 'Essa conta do Google não abre este painel.'); }
    } catch (e) { if (!e.status) throw e; return recusar(e.status, e.message, r); }
    // As in the password account: what was open before there was an account does not keep counting.
    if (['criar', 'comecar'].includes(intencao)) derrubar(pessoa);
    if (app) return noApp({ bilhete: bilhetes.novoDoApp({ pessoa, prova: app.prova, para }) });
    if (intencao === 'ligar') return c.ir(303, para);
    c.fecharSessao();
    return entrou(c, pessoa, { outros: [limpar, semDestino(c)], provou: true, para });
  }
  const soAceita = (c, metodos) => { c.resposta.setHeader('Allow', metodos); c.terminar(405, 'Método não permitido.'); };
  // true: it was from here and already answered.
  return async function tratar(c) {
    if (c.caminho === '/entrar') {
      if (c.leitura) await (c.aberta ? c.ir(302, '/') : c.deFora && c.nomeNosso && podeCriar() ? c.ir(302, '/entrar/criar') : mostrar(c, porta(), 200));
      else if (c.pedido.method === 'POST') await comSenha(c);
      else soAceita(c, 'GET, HEAD, POST');
      return true;
    }
    // With the session open too: that is how one signs in again. The ticket comes after the #, and the page is what swaps it (entrar.js).
    if (c.caminho === '/entrar/bilhete') {
      if (c.leitura) await mostrar({ ...c, caminho: '/entrar', consulta: '' }, 'entrar-bilhete.html', 200);
      else if (c.pedido.method === 'POST') await comBilhete(c);
      else soAceita(c, 'GET, HEAD, POST');
      return true;
    }
    if (c.caminho === '/entrar/criar') {
      if (!podeCriar()) c.terminar(404, 'Página não encontrada.');
      else if (c.leitura) await mostrar(c, 'entrar-criar.html', 200);
      else if (c.pedido.method === 'POST') await comCodigo(c);
      else soAceita(c, 'GET, HEAD, POST');
      return true;
    }
    if (c.caminho === COMECAR) {
      if (c.leitura) await (!c.aberta ? c.ir(302, '/entrar') : primeiraVez() ? mostrar(c, 'entrar-comecar.html', 200) : c.ir(302, '/'));
      else if (c.pedido.method === 'POST') await naPrimeiraVez(c);
      else soAceita(c, 'GET, HEAD, POST');
      return true;
    }
    // The return and the trip through the app arrive with what matters after the #: the page (entrar.js) reads it, cleans the address and sends it by POST.
    if (c.caminho === RETORNO_GOOGLE || c.caminho === PELO_APP) {
      if (c.leitura) await mostrar({ ...c, caminho: '/entrar', consulta: '' }, 'entrar-google.html', 200);
      else if (c.pedido.method === 'POST') await (c.caminho === PELO_APP ? pelaIdaDoApp : volta)(c);
      else soAceita(c, 'GET, HEAD, POST');
      return true;
    }
    if (c.caminho === CAMINHO_GOOGLE && c.pedido.method === 'POST') { await irAoGoogle(c); return true; }
    if (![CAMINHO_GOOGLE, PRONTO, '/entrar/esqueci'].includes(c.caminho)) return false;
    if (!c.leitura) { soAceita(c, c.caminho === CAMINHO_GOOGLE ? 'GET, HEAD, POST' : 'GET, HEAD'); return true; }
    if (c.caminho === PRONTO) { await mostrar({ ...c, caminho: '/entrar', consulta: '' }, 'entrar-pronto.html', 200); return true; }
    if (c.aberta) { c.ir(302, '/'); return true; }
    if (c.caminho === '/entrar/esqueci') { await mostrar(c, 'entrar-esqueci.html', 200); return true; }
    if (!temGoogle(c.origem())) { c.ir(302, '/entrar'); return true; }
    c.ir(302, partir(c, { intencao: 'entrar' }));
    return true;
  };
}
// The address the app opens in the computer's browser. The pass goes after the #: it reaches no record.
const enderecoDoPasse = (google, origem, ida) => `${origem}${PELO_APP}#passe=${google.passe(ida)}`;
// Start linking the account, from inside the dashboard (My profile): the Google address and the return cookie. Through the app, the pass address.
export function comecarALigar({ google, origem, pessoa, marca, publico, idioma, app = null }) {
  if (app) return { ir: enderecoDoPasse(google, origem, { intencao: 'ligar', pessoa, marca, app }) };
  const { url, cookie } = google.comecar({ volta: origem + RETORNO_GOOGLE, idioma, intencao: 'ligar', pessoa });
  return { url, cookie: `${COOKIE_GOOGLE}=${cookie}; HttpOnly; SameSite=Lax; Path=${CAMINHO_GOOGLE}; Max-Age=${VALIDADE_MS / 1000}${publico ? '; Secure' : ''}` };
}
