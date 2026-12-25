// An install on the person's computer is born without password. When something asks one to confirm (Acts on its own, Google, My profile), it is
// created right there, and the server only accepts right after a ticket sign-in (site/servidor/bilhete.mjs).
import { tx } from './idioma.mjs';

// The "your password" field becomes the create one, with another to repeat. `falta()`: what is not yet right, or ''.
export function campoDeSenha(campo) {
  const rotulo = campo.previousElementSibling, dizia = rotulo.textContent, rotulo2 = rotulo.cloneNode(), campo2 = campo.cloneNode();
  campo2.id = rotulo2.htmlFor = `${campo.id}-2`; rotulo2.textContent = tx('Repita a senha'); campo2.autocomplete = 'new-password';
  let criando = false;
  return {
    pintar(semSenha) {
      criando = Boolean(semSenha);
      rotulo.textContent = criando ? tx('Crie uma senha') : dizia;
      campo.autocomplete = criando ? 'new-password' : 'current-password';
      campo.placeholder = criando ? tx('10 caracteres ou mais') : '';
      if (criando) campo.after(rotulo2, campo2); else { rotulo2.remove(); campo2.remove(); }
    },
    falta: () => (criando && campo.value !== campo2.value ? tx('As duas senhas não são iguais.') : ''),
    limpar: () => { campo.value = campo2.value = ''; },
  };
}

// Too late: in the app it signs in again itself and the request goes on. In the browser the server message stays, saying how.
export async function comEntradaNova(pedido) {
  try { return await pedido(); } catch (e) {
    if (e.codigo !== 'entre-de-novo' || !(await window.revyApp?.entrar?.().catch(() => false))) throw e;
    return pedido();
  }
}
