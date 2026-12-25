// Runs before the home's first paint (classic script in <head>, without defer). Coming from another page with
// /mapa#rotinas, /mapa#conexoes etc., marks the section on <html> so CSS already lights the right item and shows the side
// panel. Without this the menu painted Dashboard lit and only switched when app.js (module) finished loading.
if (/^#(saude|consumo|pessoas|rotinas|skills|conexoes|erros|atividade)$/.test(location.hash))
  document.documentElement.dataset.secao = location.hash.slice(1);
