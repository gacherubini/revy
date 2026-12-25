// Taking a card out of "Waiting for you" on the Team page only hides it: the task stays as it is, on the board. It uses the
// store of the bell's ×, under a key of its own so that clearing one never hides from the other. The mark holds for the
// version of the card the person saw, so the card returns when it changes.
export const teamKey = (numero) => `team:card-${numero}`;
export const teamVersion = (updated) => (updated instanceof Date ? updated.toISOString() : String(updated ?? '')) || '0';
export const cardId = (card) => `${teamKey(card.numero)}|${teamVersion(card.atualizado)}`;
