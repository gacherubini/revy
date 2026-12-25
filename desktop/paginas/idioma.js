// The language choice of the first-opening screens (modo.html, primeira.html, local.html). The screen switches at once, without losing what
// was typed, and the main process keeps it (main.mjs, revy:trocar-idioma). The address switches too, so Reload does not undo.
for (const opcao of document.querySelectorAll('input[name="idioma"]')) {
  opcao.checked = opcao.value === RevyTextos.atual();
  opcao.addEventListener("change", () => {
    RevyTextos.usar(opcao.value);
    RevyTextos.traduzirPagina(document);
    history.replaceState(null, "", `?idioma=${opcao.value}`);
    window.revy.trocarIdioma(opcao.value);
  });
}
