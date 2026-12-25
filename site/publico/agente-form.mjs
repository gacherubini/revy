// What Settings (agente.js) and New agent (agente-novo.js) share: account marks, templates and texts. Nothing here touches the DOM.
import { tx } from './idioma.mjs';
import { escapar } from './personagens.mjs';
import { marcaFonte } from './galaxia.mjs';

export const limiteInstrucoes = 4000;
export const NOMES_DOS_PERSONAGENS = {
  revy: tx('Preto com a luzinha'), carreira: tx('Azul de gravata'), trabalho: tx('Laranja com o notebook'), financas: tx('Verde com a moeda'), prospeccao: tx('Roxo com o binóculo'),
  ideias: tx('Preto com a lâmpada'), atendimento: tx('Azul com o balão de conversa'), agenda: tx('Laranja com o calendário'), vendas: tx('Verde com o gráfico'), divulgacao: tx('Roxo com o megafone'),
  saude: tx('Verde-limão com a maçã'), professor: tx('Vermelho com o livro'), advogado: tx('Vinho com a balança'), medico: tx('Branco com o estetoscópio'), chef: tx('Creme com a colher de pau'), viagem: tx('Turquesa com a mala'), designer: tx('Rosa com o pincel'), dados: tx('Amarelo com a lupa'), economias: tx('Azul com o cofrinho'),
};
// The templates of the two special agent types, only with the type module on; the others come from the server (modelos-de-agente/).
const MOLDES_DE_TIPO = [
  { id: 'desenvolvedor', tipo: 'desenvolvedor', personagem: 'trabalho', nome: tx('Desenvolvedor'), faz: tx('Leva um pedido de código até a PR: grill, spec, código e checagem.'), instrucoes: tx('Trabalhe por cards: cada pedido vira um card, com a conversa e os arquivos dele.\nSó pergunte com botões de resposta; nunca com texto solto.\nNunca empurre código nem faça merge: quem abre a PR é o servidor.\nOs arquivos do card ficam na pasta de trabalho, nunca no repo.'), contas: ['github', 'navegador'], aprende: true },
  { id: 'prospeccao', tipo: 'prospeccao', personagem: 'prospeccao', nome: tx('Prospecção'), faz: tx('Acha negócios no Google Maps, monta a fila e prepara a abordagem.'), instrucoes: '', contas: [], aprende: true },
  // The open source agent (ops/open-source): no accounts and no learning, because strangers write to it.
  { id: 'open-source', tipo: 'open-source', personagem: 'medico', nome: tx('Cuida do GitHub'), faz: tx('Responde issues e revisa pull requests de um repositório do GitHub.'), instrucoes: '', contas: [], aprende: false },
];
// First the special types, then what serves anyone day to day without connecting anything (or almost), and last what is work related.
export const PRIMEIROS = ['desenvolvedor', 'prospeccao', 'open-source', 'nutricionista', 'secretaria', 'lembretes', 'contas-do-mes', 'cardapio', 'pesquisador', 'professor', 'viagens', 'vagas', 'contratos',
  'atendimento', 'planilhas', 'tarefas', 'propostas', 'reunioes', 'apresentacoes', 'instagram', 'anuncios'];
// The Templates list of New agent, in the PRIMEIROS order; what is not in it goes to the end, in server order.
export function moldesDoNovo(opcoes) {
  const vez = (m) => { const i = PRIMEIROS.indexOf(m.id); return i < 0 ? PRIMEIROS.length : i; };
  return [...MOLDES_DE_TIPO.filter((m) => opcoes[m.tipo] === true), ...(opcoes.modelos ?? [])].sort((a, b) => vez(a) - vez(b));
}
// The block that makes the agent of a type: the server completes with its default.
const BLOCO_DO_TIPO = { desenvolvedor: 'esteira', prospeccao: 'prospeccao' };
// "What should it do?" is a single text; the Team card uses its first sentence (`faz`, up to 160 characters).
export function primeiraFrase(texto, max = 160) {
  const linha = String(texto).trim().split('\n')[0].trim(), frase = /^.*?[.!?](?=\s|$)/.exec(linha)?.[0] ?? linha;
  if (frase.length <= max) return frase;
  const corte = frase.slice(0, max - 1), espaco = corte.lastIndexOf(' ');
  return `${(espaco > max / 2 ? corte.slice(0, espaco) : corte).trimEnd()}…`;
}
export const textoDoMolde = (m) => m.instrucoes || m.faz;
// What New agent sends in `dados`. A template with untouched text takes its `faz` and instructions, without guessing.
export function dadosDoNovo(e) {
  const texto = e.texto.trim(), intacto = e.molde && texto === textoDoMolde(e.molde).trim();
  // The text the AI wrote, untouched after, carries the short sentence it gave along.
  const daIa = e.ia?.faz && texto === e.ia.texto.trim();
  const aberto = e.molde?.tipo === 'open-source';
  return { nome: e.nome.trim(), personagem: e.personagem, faz: intacto ? e.molde.faz : daIa ? e.ia.faz : primeiraFrase(texto), instrucoes: intacto ? e.molde.instrucoes : texto, contas: aberto ? [] : [...e.contas], aprende: aberto ? false : e.aprende,
    ...(e.molde?.tipo && !aberto && { [BLOCO_DO_TIPO[e.molde.tipo]]: {} }),
    // Its block goes whole, and it is born stopped: the key is saved on Configure.
    ...(aberto && { openSource: { repo: e.repo.trim(), account: e.account, model: e.versao.split(':')[1], effort: e.esforco, state: 'stopped' } }) };
}
export const REPOSITORIO = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+$/;

// Ready template -> New agent's `inicial`. The template's `contas` are types (gmail): marks the person's accounts of that type.
// `faltam` are the types the person has not connected yet, for the screen to warn.
const NOMES_DE_TIPO = { gmail: tx('Gmail'), googlecalendar: tx('Google Agenda'), instagram: tx('Instagram'), metaads: tx('Meta Ads'), excel: tx('Excel'), googlesheets: tx('Google Sheets'), notion: tx('Notion'), trello: tx('Trello'), asana: tx('Asana'), clickup: 'ClickUp', googledrive: tx('Google Drive'), googledocs: tx('Google Docs'), one_drive: 'OneDrive', googleads: tx('Google Ads'), custom_plaud: tx('Plaud'), timesheet: tx('Timesheet') };
// Accounts not connected in Connections: they only exist on some installations. Without them in `opcoes.contas`, the template does not even mention them.
const ESPECIAIS = ['timesheet', 'navegador'];
export const citaveis = (tipos, opcoes) => (tipos ?? []).filter((t) => !ESPECIAIS.includes(t) || opcoes.contas.some((c) => c.id === t));
export const nomeDoTipo = (t) => NOMES_DE_TIPO[t] ?? t;
// `algumaDas` are types where having one is enough: marks all the person's accounts of those types; it is only missing (`faltaAlguma`) if they have none.
export function inicialDoModelo(modelo, opcoes) {
  const contas = [], faltam = [], dos = (tipo) => opcoes.contas.filter((c) => c.toolkit === tipo || c.id === tipo);
  for (const tipo of citaveis(modelo.contas, opcoes)) {
    const dele = dos(tipo);
    if (dele.length) contas.push(...dele.map((c) => c.id)); else faltam.push(tipo);
  }
  const opcoesDele = citaveis(modelo.algumaDas, opcoes), alguma = opcoesDele.flatMap(dos);
  contas.push(...alguma.map((c) => c.id));
  const faltaAlguma = opcoesDele.length && !alguma.length ? opcoesDele : [];
  return { inicial: { nome: modelo.nome, faz: modelo.faz, instrucoes: modelo.instrucoes, personagem: modelo.personagem, aprende: modelo.aprende, contas: [...new Set(contas)] }, faltam, faltaAlguma };
}
const listaOu = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} ou ${l.at(-1)}` : l[0]);
// The missing accounts warning when applying a template ('' when nothing is missing).
export function avisoDoModelo(faltam, faltaAlguma = []) {
  const fixa = faltam.length ? tx`Este modelo usa ${faltam.map(nomeDoTipo).join(tx(' e '))}. Conecte em Conexões para ele poder usar.` : '';
  const uma = faltaAlguma.length ? tx`Este modelo usa ${listaOu(faltaAlguma.map(nomeDoTipo))}. ${faltaAlguma.length > 1 ? tx('Conecte um deles em Conexões.') : tx('Conecte em Conexões para ele poder usar.')}` : '';
  return [fixa, uma].filter(Boolean).join(' ');
}

const svgDe = (m) => `<svg viewBox="${m.vb}" aria-hidden="true">${m.miolo}</svg>`;
const pastilha = (conteudo, classe = '') => `<span class="brand-chip${classe}" aria-hidden="true">${conteudo}</span>`;
// Composio marks drawn in black: they ask for the light tablet, like those of galaxia.mjs.
const MARCAS_PRETAS = new Set(['github', 'notion']);
export function pastilhaDaConta(c) {
  if (c.marca) return pastilha(`<img src="${escapar(c.marca)}" alt="">`, MARCAS_PRETAS.has(c.toolkit) ? ' light' : '');
  const m = marcaFonte(c.toolkit);
  return m ? pastilha(svgDe(m), m.clara ? ' light' : '') : pastilha(escapar([...nomeDoTipo(c.toolkit)][0].toUpperCase()));
}
