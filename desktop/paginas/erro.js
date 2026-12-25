window.revy.endereco().then((endereco) => {
  document.getElementById("onde").textContent = endereco;
});
document.getElementById("form").addEventListener("submit", (e) => {
  e.preventDefault();
  window.revy.tentarDeNovo();
});
// Returns by itself when connection returns.
window.addEventListener("online", () => window.revy.tentarDeNovo());
