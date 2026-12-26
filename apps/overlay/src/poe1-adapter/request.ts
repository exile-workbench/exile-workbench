// The PoE1 request body (S24 R12): game poe1, the item text unchanged, the unit the panel holds (chaos by default), the
// unique the panel picked. Exports poe1Request and the Poe1Unit type.
import type { PriceRequest } from '@exile-workbench/contracts';
import type { PanelItem } from '@exile-workbench/price-panel/adapter';

/** The units a PoE1 ask may name (S25 R10). */
export type Poe1Unit = 'chaos' | 'divine';

/** The poe1 branch of PriceRequest; `unit` undefined (nothing chosen) asks in chaos. */
export const poe1Request = (item: PanelItem, unit: Poe1Unit | undefined): PriceRequest => ({
  game: 'poe1',
  itemText: item.itemText,
  unit: unit ?? 'chaos',
  ...(item.unidUnique === undefined ? {} : { unidUnique: item.unidUnique }),
});
