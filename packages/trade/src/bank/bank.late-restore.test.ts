// @layer unit. The late restore (R12, R24, AC45): what the bank observed while the snapshot was unread merges into the rows it reads later.
import { describe, expect, it } from 'vitest';
import {
  acquireNow,
  advance,
  fetchHeaders,
  makeBank,
  request,
  WALL_START_MS,
} from '../testing/fake-bank.ts';

describe('bank late restore', () => {
  it('an outside 429 with Retry-After 600 and an outside burn of 5 observed while the snapshot is unread survive the read at 5000 ms: the gate, the burn and the incident stay and a click is refused', async () => {
    const down = { ok: false, error: { code: 'store.read', detail: 'disk busy' } } as const;
    const h = await makeBank({
      script: (store) => {
        // The saved row holds a shorter search gate, 65000 ms after start: the later one wins.
        const saved = JSON.stringify({
          v: 1,
          savedAtMs: WALL_START_MS,
          families: [
            {
              name: 'search',
              gateUntilMs: WALL_START_MS + 65000,
              windows: [{ rule: '', max: 1, periodMs: 5000, timeoutMs: 5000, releasesMs: [] }],
              foreignBurns: [],
            },
          ],
          backgroundSearchesMs: [],
        });
        store.scriptRead([
          down,
          { ok: true, value: { snapshots: { own: saved }, histories: {}, incidents: {} } },
        ]);
      },
    });
    await advance(h, 1000);
    h.bank.observe(
      {
        identity: 'own',
        family: 'search',
        spender: 'outside',
        status: 429,
        headers: { 'Retry-After': '600' },
      },
      { origin: 'other-tool' },
    );
    h.bank.observe(
      {
        identity: 'own',
        family: 'fetch',
        spender: 'outside',
        status: 200,
        headers: fetchHeaders(5),
      },
      { origin: 'other-tool' },
    );
    const before = h.bank.status();
    expect(before.families.search?.gatedMs).toBe(600000);

    await advance(h, 4000);
    expect(h.persistence.unread()).toBe(false);
    const after = h.bank.status();
    expect(after.families.search?.gatedMs).toBe(596000);
    expect(after.families.fetch?.windows.map((w) => w.used)).toEqual(
      before.families.fetch?.windows.map((w) => w.used),
    );
    expect(after.families.fetch?.foreignSpend).toBe(5);
    expect(after.incidents).toHaveLength(1);
    expect((await acquireNow(h, request('search'))).grant).toMatchObject({ kind: 'refused' });
  });

  it('a late restore of the search Account 3:5 window after a bare outside 429 while unread drops the untouched live seed window', async () => {
    const down = { ok: false, error: { code: 'store.read', detail: 'disk busy' } } as const;
    const saved = JSON.stringify({
      v: 1,
      savedAtMs: WALL_START_MS,
      families: [
        {
          name: 'search',
          gateUntilMs: 0,
          windows: [{ rule: 'Account', max: 3, periodMs: 5000, timeoutMs: 60000, releasesMs: [] }],
          foreignBurns: [],
        },
      ],
      backgroundSearchesMs: [],
    });
    const h = await makeBank({
      script: (store) => {
        store.scriptRead([
          down,
          { ok: true, value: { snapshots: { own: saved }, histories: {}, incidents: {} } },
        ]);
      },
    });
    await advance(h, 1000);
    h.bank.observe(
      { identity: 'own', family: 'search', spender: 'outside', status: 429, headers: {} },
      { origin: 'other-tool' },
    );
    await advance(h, 4000);
    expect(h.persistence.unread()).toBe(false);
    const search = h.bank.status().families.search;
    expect(search?.windows.map((w) => `${w.rule}:${String(w.max)}:${String(w.periodSec)}`)).toEqual(
      ['Account:3:5'],
    );
    expect(search?.gatedMs).toBeGreaterThan(0);
  });
});
