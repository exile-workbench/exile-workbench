// The one currency-name map (S6 R6): every currency picture the patched EE2 draws reads its hover title from here.

/**
 * The currency's item name for an id EE2's pictures pass (`div`, `exa`, `chaos`, `annul`) or its price
 * data's long id, case-insensitive. An id the map does not know answers the id itself, never an empty title.
 */
export const currencyName = (id: string): string => {
  // A switch, not a table: module-level objects are refused here (common-s6 lint rules).
  switch (id.toLowerCase()) {
    case 'div':
    case 'divine':
      return 'Divine Orb';
    case 'exa':
    case 'exalted':
      return 'Exalted Orb';
    case 'chaos':
      return 'Chaos Orb';
    case 'annul':
      return 'Orb of Annulment';
    default:
      return id;
  }
};
