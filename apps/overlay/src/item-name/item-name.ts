// The item's name in the client's English copy text, for the quick widget's title and main's log. Exports itemName.

// The client writes this notice, and a separator, between the rarity and the name of an item the character cannot use.
const CANNOT_USE = 'You cannot use this item. Its stats will be ignored';

/** The line after `Rarity:`, past the client's notice; undefined when the text has none. */
export const itemName = (text: string): string | undefined => {
  const lines = text.split(/\r?\n/u);
  const rarity = lines.findIndex((line) => line.startsWith('Rarity: '));
  if (rarity === -1) {
    return undefined;
  }
  return lines[rarity + 1] === CANNOT_USE ? lines[rarity + 3] : lines[rarity + 1];
};
