// The "Situação agora" block that goes in every stage request: where the agent runs, where the card PR stands and, when the work has already
// entered the engine's main, the deploy state. With it the agent answers "did it deploy?" without guessing.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pastaDeEstado } from "../aprovacao/crons.mjs";
import { mascarar, segredosPadrao } from "../comum/mascara.mjs";
import { raizDoMotor } from "../comum/raizes.mjs";
import { aHora, dia, hora, horaOuDia } from "./voz.mjs";

// The brain-deploy.json of the engine checkout, or null where there is no deploy (local installation).
export function arquivoDoDeploy() {
  try {
    const arquivo = join(pastaDeEstado(raizDoMotor()), "brain-deploy.json");
    return existsSync(arquivo) ? arquivo : null;
  } catch { return null; }
}

const SO_O_BOTAO = 'Se o dono pedir para publicar já, o caminho é o botão "Publicar agora" no card; você não publica, não mexe no deploy e não muda código por isso: responda numa frase apontando o botão';

function emPalavras(s, agora) {
  switch (s?.fase) {
    case "no-ar": return s.quando ? `no ar desde ${horaOuDia(s.quando, agora)}` : "já está no ar";
    case "caido": return `subiu, mas não voltou: ${s.servicos.join(", ")}`;
    case "falhou": return `não subiu: ${mascarar(s.motivo, segredosPadrao())}. O que estava no ar continua`;
    case "subindo": return "subindo agora";
    case "esperando-conversa": return "esperando outra conversa terminar para subir";
    case "segurando": return `sobe ${aHora(s.sobeAs, agora)}. ${SO_O_BOTAO}`;
    case "esperando-testes": return `sobe quando os testes passarem no GitHub. ${SO_O_BOTAO}`;
    case "testes-falharam": return `não subiu: os testes falharam no GitHub. O que estava no ar continua. ${SO_O_BOTAO}`;
    case "testes-nao-rodaram": return `não subiu: o GitHub não rodou os testes. O que estava no ar continua. ${SO_O_BOTAO}`;
    case "voltou": return `subiu, mas derrubou o painel ou o gateway, e o servidor voltou para a versão anterior. Só commit novo sobe. ${SO_O_BOTAO}`;
    case "proxima-versao": return "sobe na próxima versão";
    case "na-main": return "ainda não subiu";
    default: return null;
  }
}

// `lidos`: the card events. `deploy`: the deploy reader ({ situacao(commit), repo() }), optional: without it, or if it fails, the
// deploy line disappears. `arquivo`: the brain-deploy.json, or null.
export async function situacaoAgora({ card, lidos, deploy = null, agora = Date.now(), arquivo = arquivoDoDeploy() }) {
  const linhas = [];
  if (arquivo) linhas.push("Você roda na VPS, no mesmo servidor do painel.");
  const ultimo = lidos.findLast((e) => ["pr", "entrou", "main", "feito"].includes(e.tipo));
  if (!ultimo) linhas.push("O card ainda não tem PR.");
  else if (ultimo.tipo === "pr") linhas.push(`PR aberta desde ${horaOuDia(ultimo.quando, agora)}: ${ultimo.dados?.pr ?? card.pr}`);
  else linhas.push(`O trabalho deste card já entrou na main ${aHora(ultimo.quando, agora)}.`);
  let doMotor = true;
  const entrou = lidos.findLast((e) => e.tipo === "entrou")?.dados;
  if (deploy) {
    try {
      const motor = await deploy.repo();
      doMotor = Boolean(motor) && motor.toLowerCase() === String(card.repo).toLowerCase();
      const estado = doMotor && entrou?.commit ? emPalavras(await deploy.situacao(entrou.commit), agora) : null;
      if (estado) linhas.push(`Deploy do que entrou na main: ${estado}.`);
    } catch { /* without the deploy, the rest of the situation applies */ }
  }
  if (arquivo && doMotor) linhas.push(`Estado do deploy, para consultar: ${arquivo}`);
  return `Situação agora (${dia(agora)} às ${hora(agora)}, escrita pelo servidor; vale mais do que o que você lembra):\n${linhas.map((l) => `- ${l}`).join("\n")}`;
}
