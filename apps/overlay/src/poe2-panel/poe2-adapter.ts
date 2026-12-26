// The PoE2 adapter (S21 "The adapter seam", R3; Adapter pattern): EE2's host and price-check settings as the price
// panel's PriceGameAdapter. The body is the old door's: game poe2, the item text, EE2's coreCurrency read at each ask
// (so a switch asks again), the resolved unique when there is one; the unit words are PoE2's own.
import {
  progressEventOf,
  type DoorFetch,
  type PriceGameAdapter,
} from '@exile-workbench/price-panel/adapter';
import type { Ee2PanelHost } from './quick/quick-config.ts';

/** The renderer's `fetch` on main's own origin, which adds the token: the price window's and the bank popup's fetch. */
export const mainOriginFetch: DoorFetch = async (path, init) => fetch(path, init);

/** No host registered (a test, or a load before 0003's registration): asks in exalted, copies nothing, no progress. */
export const hostless = (): Ee2PanelHost => ({
  setClipboard: () => undefined,
  settings: () => ({ unit: 'exalted', suggestAutoCopy: false }),
  onProgress: () => () => undefined,
});

/** PoE2's adapter over the host 0003 registers and the fetch the mount asks through. */
export const poe2Adapter = (host: Ee2PanelHost, fetchImpl: DoorFetch): PriceGameAdapter => ({
  requestOf: (item) => ({
    game: 'poe2',
    itemText: item.itemText,
    unit: host.settings().unit,
    ...(item.unidUnique === undefined ? {} : { unidUnique: item.unidUnique }),
  }),
  unitName: (unit) => unit,
  converts: true,
  host: {
    fetch: fetchImpl,
    setClipboard: host.setClipboard,
    autoCopy: () => host.settings().suggestAutoCopy,
    onProgress: (listener) =>
      host.onProgress((payload) => {
        const event = progressEventOf(payload);
        if (event !== null) {
          listener(event);
        }
      }),
  },
});
