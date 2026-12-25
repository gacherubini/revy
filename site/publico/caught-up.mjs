// The "all caught up" picture of the Team page: a sky with the sun or the moon and two hills, by the clock of this device,
// and the team in front of it. Colours and sizes are in equipe.css (.sky).
import { tx } from './idioma.mjs';

const BORDERS = [5, 12, 18];

export function partOfDay(date) {
  const hour = date.getHours();
  return hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 18 ? 'afternoon' : 'night';
}

export function msUntilNextPart(date) {
  const next = new Date(date);
  // 29 is 5:00 of the following day.
  next.setHours(BORDERS.find((hour) => hour > date.getHours()) ?? 24 + BORDERS[0], 0, 0, 0);
  return next - date;
}

// Built once, when there is first nothing to decide, so the picture is only downloaded then.
export function caughtUpScene() {
  const element = document.createElement('div');
  element.className = 'vazio sky';
  element.innerHTML = '<div class="sky-stars"></div><div class="sky-hill back"></div><div class="sky-hill front"></div>'
    + '<div class="sky-team" aria-hidden="true"><span class="sky-orb"></span><img src="/personagens/team-all-caught-up.webp" width="800" height="289" alt=""></div><p class="nada"></p>';
  element.querySelector('p').textContent = tx('Tudo em dia');
  // One timer to the next border; a computer that slept is caught when the page is seen again.
  let timer;
  const paint = () => {
    clearTimeout(timer);
    const now = new Date();
    element.dataset.part = partOfDay(now);
    timer = setTimeout(paint, msUntilNextPart(now));
  };
  paint();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(); });
  // The sun or moon takes longest: when it arrives the entrance is over.
  element.addEventListener('animationend', (event) => { if (event.target.matches('.sky-orb')) element.classList.remove('rise'); });
  return { element, rise: () => element.classList.add('rise') };
}
