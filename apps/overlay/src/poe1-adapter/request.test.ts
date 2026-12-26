// @layer unit. S24 R11, R12, AC7: the PoE1 adapter's requestOf answers the poe1 branch of PriceRequest with APT's raw
// item text unchanged and the unit the panel holds, chaos when nothing is chosen.
import { PriceRequestSchema } from '@exile-workbench/contracts';
import type { PanelHost } from '@exile-workbench/price-panel/adapter';
import { describe, expect, it } from 'vitest';
import { createPoe1Adapter } from './adapter.ts';
import { panelItemOf } from './item-text.ts';
import type { Poe1Unit } from './request.ts';

// A rare as APT main hands it over: CRLF line ends and a trailing space kept, byte for byte.
const RARE =
  'Item Class: Rings\r\nRarity: Rare\r\nGale Loop\r\nRuby Ring\r\n--------\r\nItem Level: 84 \r\n';

const fakeHost = (): PanelHost => ({
  fetch: async () => Promise.resolve({ status: 200, text: async () => Promise.resolve('{}') }),
  setClipboard: () => undefined,
  autoCopy: () => true,
  onProgress: () => () => undefined,
});

describe('PoE1 request', () => {
  it('a parsed rare with unit divine asks game poe1 with its raw text byte-equal and unit divine, and with no unit chosen chaos', () => {
    const chosen: { unit: Poe1Unit | undefined } = { unit: 'divine' };
    const adapter = createPoe1Adapter(fakeHost(), () => chosen.unit);
    const item = panelItemOf({ rawText: RARE });

    const divine = adapter.requestOf(item);
    chosen.unit = undefined;
    const none = adapter.requestOf(item);

    expect(divine).toEqual({ game: 'poe1', itemText: RARE, unit: 'divine' });
    expect(divine.itemText).toBe(RARE);
    expect(none).toEqual({ game: 'poe1', itemText: RARE, unit: 'chaos' });
    expect(PriceRequestSchema.safeParse(divine).success).toBe(true);
    expect(PriceRequestSchema.safeParse(none).success).toBe(true);
  });

  it('a unique the panel picked rides along, and APT parse never adds one', () => {
    const adapter = createPoe1Adapter(fakeHost(), () => undefined);

    expect(panelItemOf({ rawText: RARE })).toEqual({ itemText: RARE });
    expect(adapter.requestOf({ itemText: RARE, unidUnique: 'Andvarius' })).toEqual({
      game: 'poe1',
      itemText: RARE,
      unit: 'chaos',
      unidUnique: 'Andvarius',
    });
  });
});
