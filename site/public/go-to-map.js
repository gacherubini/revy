// Old map links (/#skills, /#conexoes, /?fila): the hash does not reach the server, so redirects here.
// A file script because CSP does not allow script on the page. First in <head>, before any CSS.
if (location.hash === '#conexoes') location.replace('/conexoes');
else if (/^#(skills|rotinas|consumo|saude|erros|atividade|pessoas)$/.test(location.hash) || location.search.startsWith('?fila')) location.replace('/mapa' + location.search + location.hash);
