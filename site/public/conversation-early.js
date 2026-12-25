// First paint of Conversation with what the last visit kept (stored-conversation.mjs). Plain script, no module, at the end of
// <body>: runs before the first screen, so the agent's conversation list, header and opening face are already in the
// first frame. conversation.js swaps everything when the network answers. ?abrir= stays out: the agent is only known by reading the conversation.
(() => {
  try {
    const m = /(?:^|;\s*)painel_vista=([A-Za-z0-9_-]+)/.exec(document.cookie)?.[1]; if (!m) return;
    const chave = 'revy:conversa:' + m;
    // A copy kept by another session does not stay on the device.
    for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith('revy:conversa:') && k !== chave) localStorage.removeItem(k); }
    const q = new URLSearchParams(location.search); if (q.has('abrir')) return;
    const g = JSON.parse(localStorage.getItem(chave) || 'null'); if (g?.v !== 1) return;
    const id = q.get('agente') || 'revy', c = g.agentes?.[id]; if (!c || typeof c !== 'object') return;
    const $ = (x) => document.getElementById(x);
    const tamanhos = (raiz) => { for (const e of raiz.querySelectorAll('.ag-av[data-t]')) e.style.setProperty('--t', e.dataset.t + 'px'); };
    // Conversation list, already below the agent in the bar (rail-early.js painted the agents), as rail.js fits it.
    const lista = $('historico'), caixa = $('cv-hist');
    if (lista && caixa && typeof c.hist === 'string') {
      lista.innerHTML = c.hist;
      const mais = $('hist-mais');
      if (mais && typeof c.mais === 'string' && c.mais) { mais.hidden = false; mais.textContent = c.mais; }
      const li = [...document.querySelectorAll('#sb-lista > .sb-ag')].find((x) => x.dataset.id === id);
      if (li) {
        const recolhida = localStorage.getItem('sb-convs-recolhida') === '1', link = li.querySelector('.sb-ag-link');
        li.append(caixa); caixa.hidden = recolhida;
        link?.setAttribute('aria-current', 'true'); link?.setAttribute('aria-expanded', String(!recolhida));
      }
    }
    if (id !== 'revy') {
      const cab = $('cabeca-agente');
      if (cab && typeof c.cabeca === 'string' && c.cabeca) { cab.innerHTML = c.cabeca; cab.hidden = false; tamanhos(cab); }
      const inicio = $('chat-inicio');
      if (inicio && typeof c.inicioAv === 'string' && c.inicioAv) {
        const av = document.createElement('span'); av.id = 'inicio-av'; av.innerHTML = c.inicioAv;
        inicio.querySelector('.cv-marca-grande')?.replaceWith(av); tamanhos(av);
        const h2 = inicio.querySelector('h2'); if (h2 && typeof c.inicioNome === 'string') h2.textContent = c.inicioNome;
        inicio.querySelector('.cv-sugestoes')?.replaceChildren(); // the suggestions are Revy's
      }
      // Developer with the chat on (chat-tasks.mjs): its top and examples, in place of the big header.
      if (c.chat && typeof c.chat === 'object') {
        const novo = (tag, props) => Object.assign(document.createElement(tag), props);
        $('painel-chat').classList.add('com-tarefas');
        const rosto = novo('span', { id: 'tarefas-rosto', className: 'ag-av deco' }); rosto.append(novo('img', { src: String(c.chat.rosto), alt: '', width: 36, height: 36 })); rosto.style.setProperty('--t', '36px');
        $('chat-titulo').textContent = String(c.chat.nome); $('chat-titulo').before(rosto);
        $('tamanho').before(novo('a', { id: 'tarefas-quadro', className: 'ch-quadro', href: '/quadro?agente=' + encodeURIComponent(id), textContent: String(c.chat.quadro) }));
        const lugar = inicio?.querySelector('.cv-sugestoes');
        for (const [traco, frase] of Array.isArray(c.chat.exemplos) ? c.chat.exemplos : []) {
          const b = novo('button', { type: 'button' }), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', String(traco)); svg.append(p);
          b.append(svg, novo('span', { textContent: String(frase) })); lugar?.append(b);
        }
      }
    }
    // Revy: the example requests of last time (the server's), in place of the fixed ones in HTML.
    else if (typeof c.sugestoes === 'string' && c.sugestoes) { const sug = document.querySelector('#chat-inicio .cv-sugestoes'); if (sug) sug.innerHTML = c.sugestoes; }
    if (typeof c.titulo === 'string' && c.titulo) document.title = c.titulo;
    const nome = $('nome-agente'); if (nome && typeof c.nome === 'string' && c.nome) nome.textContent = c.nome;
    // New conversation (New conversation, or the one open last time is not in the list): the opening appears at once, without waiting for the network.
    // With something else in the address (project, create, screen) conversation.js decides, and the middle stays hidden until then, as before.
    if (typeof c.dono === 'string' && [...q.keys()].every((k) => k === 'agente' || k === 'nova')) {
      const aberta = localStorage.getItem(`vb:conversa-atual:${c.dono}${id === 'revy' ? '' : ':' + id}`);
      const nova = q.has('nova') || !aberta || !lista?.querySelector(`[data-id="${CSS.escape(aberta)}"]`);
      if (nova) $('workspace')?.setAttribute('data-cedo', 'nova');
    }
  } catch { /* crooked stored value: wait for the network */ }
})();
