// The Hub screens' numbers, units and missing value. The bodies are the contracts' number-text, which the overlay's My Market widget reads too.
import * as numbers from '@exile-workbench/contracts/number-text';

export const MISSING = numbers.MISSING;
export const MINUS = numbers.MINUS;
export const numberText = numbers.numberText;
export const placesOf = numbers.placesOf;
export const groupedAmount = numbers.groupedAmount;
export const priceAmount = numbers.priceAmount;
export const countText = numbers.countText;

/** A revision's first nine characters, as git prints it; the whole one is the copy's. */
export const shortRevision = (revision: string): string => revision.slice(0, 9);
