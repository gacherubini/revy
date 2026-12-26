// Number, money, size and list in the screen language: "12,4 mil" and "US$ 0,25" in Portuguese, "12.4k" and "US$ 0.25" in English.
// Every screen formats through here; a comma or 'pt-BR' written by hand is wrong for who reads in English.
import { locale, tx } from './language.mjs';

// Up to `casas` decimals, with at least `minimo` of them: 8,9 and 8; decimal(2, 1, 1) gives 2,0.
export const decimal = (v, casas = 1, minimo = 0) => Number(v).toLocaleString(locale, { minimumFractionDigits: minimo, maximumFractionDigits: casas });

// 940, "12 mil", "1,2 mi". `casas`: those of "mil"; "mi" always has one. 999,500 is already "1 mi", never "1.000 mil".
export function abreviado(n, casas = 0) {
  if (n < 1000) return decimal(n, 0);
  return n < 999_500 ? tx`${decimal(n / 1000, casas)} mil` : tx`${decimal(n / 1e6)} mi`;
}

// `centavosFinos`: how many places for a value below one cent (a cheap reply's cost does not become US$ 0,00).
export const dinheiro = (v, centavosFinos = 2) => { const casas = v > 0 && v < 0.01 ? centavosFinos : 2; return `US$ ${decimal(v, casas, casas)}`; };

// The number that opens in a typing field: with the person's comma or point and without thousands separator.
export const paraEditar = (v) => Number(v).toLocaleString(locale, { maximumFractionDigits: 2, useGrouping: false });

export const tamanho = (bytes) => (bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${decimal(bytes / 1024, 0)} KB` : `${decimal(bytes / 1048576)} MB`);

const emLista = new Intl.ListFormat(locale);
export const listaEmTexto = (nomes) => emLista.format(nomes);

// Sentences for screen readers only: singular when the number is 1.
export const rotuloDoDiff = (adicionadas, removidas) => (adicionadas === 1
  ? (removidas === 1 ? tx`${adicionadas} linha adicionada e ${removidas} removida` : tx`${adicionadas} linha adicionada e ${removidas} removidas`)
  : (removidas === 1 ? tx`${adicionadas} linhas adicionadas e ${removidas} removida` : tx`${adicionadas} linhas adicionadas e ${removidas} removidas`));
export const rotuloDasRotinas = (rodou, falhou) => (rodou === 1 ? tx`Rodou em ${rodou} dia, falhou em ${falhou}` : tx`Rodou em ${rodou} dias, falhou em ${falhou}`);
