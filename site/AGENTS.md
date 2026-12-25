# site

O painel web: `site/server/` (Node, sem framework) serve `site/public/` (HTML, CSS e JS puros).

## Entradas

- `server/server.mjs`: `criarServidor(...)`, as rotas e o `listen`; em produção roda como `brain-painel` (`npm run painel`, porta 8787 local).
- Um módulo por área em `server/` (`agent.mjs`, `claude-code.mjs`, `pipeline.mjs`, `telegram.mjs`, `skills.mjs`...); o `server.mjs` só liga.
- `public/`: uma tela = `<tela>.html` + `<tela>.js` + `<tela>.css`; a casca comum é `shell.css`, os tokens da marca `revy-tokens.css`.
- Design: `DESIGN.md` (fonte da verdade visual). Produto e restrições: `PRODUCT.md`.

## Invariantes

- Toda rota exige sessão; POST leva CSRF e checagem de origem. Rota nova segue o padrão das vizinhas no `server.mjs`.
- CSP estrita (`script-src 'self'`): nada de script inline nem CDN. Fontes e bibliotecas ficam locais.
- Tela escondida por `ocultar` ou módulo desligado responde 404 (`ops/common/client.mjs`).
- `public/` é lido do disco a cada pedido: mudar só ali não reinicia o painel (`planejar` em `ops/operations/deploy.mjs`).
- Cache do navegador: JS, CSS e imagem citados saem com `?v=` por arquivo (`server/static-version.mjs`) e ficam guardados; o service worker (`public/sw.js` + `sw-cache.js`) abre a página do guardado e atualiza por trás, mas só enquanto a versão dela (`data-versao`) é a que o servidor confirmou há pouco (a barra pergunta a cada 10 s e avisa o worker); depois de um deploy ele busca por trás as telas da barra, para o clique abrir uma vez só (`single-load-layout.test.mjs`). Leitura de `/api` só abre do guardado se estiver em `LEITURAS` (`public/quick-fetch.mjs`), e o guardado nunca leva o `csrf`. Página nova em `PAGINAS` entra também na lista do `sw-cache.js` (o teste confere).
- Primeira abertura: `server/page-preload.mjs` põe no `<head>` o `modulepreload` de todos os módulos da página (o grafo sai do `static-version.mjs`, nada escrito à mão) e o `preload` das leituras de `/api` em `LEITURAS_CEDO`. Entra ali só o que a página lê SEMPRE ao abrir, com o mesmo endereço, letra por letra; `page-preload-layout.test.mjs` abre cada página e falha se um link sobra ou um módulo falta.
- Texto de tela em português; monocromático, cor só para estado; nunca mostrar configuração como se fosse acesso verificado.
- Nada do nome do dono em tela ou rota (`ops/common/sem-gustavo.test.mjs`).

## Testar

`node --test site/server/agent.test.mjs` e `node --test site/public/card.test.mjs`. Os `*-layout.test.mjs` abrem o Chrome local
(Playwright) e pulam sem ele; rode-os no PC, nunca na VPS. Regras gerais: `AGENTS.md` da raiz.
