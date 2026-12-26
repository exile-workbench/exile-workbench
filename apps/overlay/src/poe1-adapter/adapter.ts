// The PoE1 adapter (S24 R11, S21 "The adapter seam"; Adapter pattern): a PanelHost (APT's IPC through register.ts) as
// the price panel's PriceGameAdapter for poe1. No panel logic: the body is request.ts's, the unit words are the one
// currency-name map's (R15), the door is main's own /ew/price. Exports createPoe1Adapter.
import type { PanelHost, PriceGameAdapter } from '@exile-workbench/price-panel/adapter';
import { currencyName } from '../currency-name/names.ts';
import { poe1Request, type Poe1Unit } from './request.ts';

/** PoE1's adapter: `unit` is the panel's choice, read at each ask (undefined asks in chaos). */
export const createPoe1Adapter = (
  host: PanelHost,
  unit: () => Poe1Unit | undefined,
): PriceGameAdapter => ({
  requestOf: (item) => poe1Request(item, unit()),
  unitName: currencyName,
  host,
});
