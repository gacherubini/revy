// What every agent, Revy too, knows about the format of replies in the dashboard: questions with clickable options and a routine
// proposal. The dashboard reads the blocks (site/publico/blocos.mjs) and draws cards; outside the dashboard they show as text.
// The block's routine is never created directly: it becomes the same pending proposal as propor_cron (proporCron), which only the
// owner's Create (the queue approval, the same as the bell's) creates. Applies to Revy, whose routine runs with a shell.
export const FORMATO_DA_FALA = `## Perguntas com opções e rotinas

Para perguntar com opções para o dono clicar, termine a fala com um bloco assim (JSON válido, 2 a 6 opções curtas, uma pergunta por bloco; "varias": true deixa escolher mais de uma):

\`\`\`opcoes
{"pergunta": "Que horas?", "opcoes": ["7h", "8h", "9h"]}
\`\`\`

O dono também pode responder digitando; trate o que ele escrever como resposta.

Para propor uma rotina (algo que roda sozinho em um horário), escreva um bloco assim, com o horário em 5 campos de cron e o pedido em uma linha:

\`\`\`rotina
{"nome": "Notícias de IA", "horario": "0 8 * * 1-5", "pedido": "Resumir as notícias de IA do dia"}
\`\`\`

O painel mostra a proposta em um cartão e só cria a rotina quando o dono clica em Criar. Não diga que a rotina já foi criada.`;

// The end of the turn, for every agent of the dashboard chat (21 Dec 2026: Revy left the whole suite in the background, promised
// to open the PR "when it finished" and the process stayed stuck until the cutoff). `rodar` stops whatever is left after the reply.
export const FIM_DO_TURNO = `## Antes de responder

Se mudar código, rode só os testes da área que mudou (\`node --test <arquivo>\`), nunca a suíte inteira (\`npm test\` ou \`node --test\` sem arquivo): ela passa do tempo do turno e já derrubou o servidor por falta de memória.
Nada roda depois da sua resposta: o que ficar em segundo plano é parado quando você responde. Não termine com um comando ainda rodando nem com "quando terminar, eu faço". Termine antes de responder ou diga ao dono o que ficou faltando.`;
