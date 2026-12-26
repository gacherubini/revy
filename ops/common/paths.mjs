// Where each piece of brain data lives. All code reads and writes through here, never building "ops/..." by hand.
// config/ is versioned; estado/ is entirely outside git.
// Every function takes `raiz` so tests can use a temporary folder.
import { join } from "node:path";

// Paths relative to the root, with forward slashes: used for git add, messages and readers that already receive `raiz`.
export const relativo = {
  pessoas: "config/pessoas.json",
  crons: "config/crons.json",
  integracoes: "config/integracoes.json",
  composioContas: "config/composio-contas.json",
  agentes: "config/agentes.json",
  coletaFontes: "config/coleta-fontes.json",
  modelo: "config/modelo.json",
  tetos: "config/tetos.json",
  perfis: "config/perfis",
  conexoes: "estado/conexoes",
  quedas: "estado/quedas",
  cronsLog: "estado/crons.log",
  leituras: "estado/leituras.json",
  scriptsSim: "estado/scripts-sim.json",
  colheitaEstado: "estado/colheita-estado.json",
  sessoesGuarda: "estado/sessoes-guarda.json",
  backups: "estado/backups",
  claudeCode: "estado/claude-code",
  esteira: "estado/esteira",
  apps: "estado/apps",
  turnosImportados: "estado/turnos-importados.json",
};
export const relErros = (mes) => `estado/erros-${mes}.log`;
export const relConexao = (nome) => `${relativo.conexoes}/${nome}.json`;

// Root folders that belong to the system: the agent never reads, lists, searches or proposes in them, and cleanup ignores them.
export const PASTAS_INTERNAS = ["ops", "config", "estado"];

const em = (chave) => (raiz) => join(raiz, relativo[chave]);

export const arquivoPessoas = em("pessoas");
export const arquivoCrons = em("crons");
export const arquivoIntegracoes = em("integracoes");
export const arquivoComposioContas = em("composioContas");
export const arquivoAgentes = em("agentes");
export const arquivoModelo = em("modelo");
export const arquivoTetos = em("tetos");
export const pastaPerfis = em("perfis");
export const pastaConexoes = em("conexoes");
export const pastaQuedas = em("quedas");
export const arquivoCronsLog = em("cronsLog");
export const arquivoLeituras = em("leituras");
export const arquivoTurnosImportados = em("turnosImportados");
export const arquivoScriptsSim = em("scriptsSim");
export const arquivoColheitaEstado = em("colheitaEstado");
export const arquivoSessoesGuarda = em("sessoesGuarda");
export const pastaBackups = em("backups");
export const pastaClaudeCode = em("claudeCode");
export const pastaEsteira = em("esteira");
export const pastaApps = em("apps");
export const arquivoErros = (raiz, mes) => join(raiz, relErros(mes));
// Connection tokens and caches: <pastaConexoes>/<name>.json (composio-contas, senhas, vapid, navegador, OAuth tokens...).
export const arquivoConexao = (raiz, nome) => join(pastaConexoes(raiz), nome + ".json");
// Dashboard files in this folder that would pass for an app id: no connected app uses these names. With a hyphen it does not need to be listed here.
export const NOMES_DO_PAINEL = new Set(["senhas", "conta", "vapid", "aparelhos", "navegador"]);
