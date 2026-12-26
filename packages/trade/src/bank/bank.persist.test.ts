// @layer unit. Bank persistence (R6, R22, R24, R33) through createBank over the fake store: AC39 save points, AC40 round trip, AC45 unread start.
import { parseJson } from '@exile-workbench/contracts';
import { flush } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  fetchHeaders,
  makeBank,
  request,
  WALL_START_MS,
  type Harness,
} from '../testing/fake-bank.ts';
import { createFakeClock } from '../testing/fake-clock.ts';
import type { FakeStore } from '../testing/fake-store.ts';
import { DESYNC_PAD_MS, SELF_RULE, SNAPSHOT_UNREAD_RETRY_MS } from './constants.ts';
import type { BankRequest, Grant, RawRows } from './types.ts';
type Pending = { grant: Grant | null; at: number | null; durableCalls: number | null };

const durable = (store: FakeStore): FakeStore['calls'] =>
  store.calls.filter((c) => c.kind === 'putDurable');

// Starts an acquire and notes its answer, the instant and how many putDurable calls the store had then.
const start = (h: Harness, req: BankRequest): Pending => {
  const pending: Pending = { grant: null, at: null, durableCalls: null };
  h.bank.acquire(req, new AbortController().signal).then(
    (grant) => {
      pending.grant = grant;
      pending.at = h.clock.mono.now();
      pending.durableCalls = durable(h.store).length;
    },
    (error: unknown) => {
      throw new Error(`acquire rejected: ${String(error)}`, { cause: error });
    },
  );
  return pending;
};

const acquireNow = async (h: Harness, req: BankRequest): Promise<Pending> => {
  const pending = start(h, req);
  await flush();
  return pending;
};

const advance = async (h: Harness, ms: number): Promise<void> => {
  h.clock.advance(ms);
  await flush();
};

// The newest row per key, as the store would answer the next start.
const rowsOf = (store: FakeStore): RawRows => {
  const snapshots: Record<string, string> = {};
  const histories: Record<string, string> = {};
  const incidents: Record<string, string> = {};
  for (const call of store.calls) {
    const table = { snapshot: snapshots, history: histories, incidents, rejected: null }[
      call.row.kind
    ];
    if (table !== null) {
      table[call.row.id] = call.json;
    }
  }
  return { snapshots, histories, incidents };
};

const lastJson = (store: FakeStore, kind: 'snapshot' | 'history' | 'incidents'): string =>
  (store.calls.filter((c) => c.row.kind === kind).at(-1)?.json ?? '').replace(
    /"savedAtMs":\d+/u,
    '"savedAtMs":0',
  );

describe('bank persistence', () => {
  it('a grant resolves only after putDurable resolved, an unchanged pass saves nothing, a gate saves even with equal bytes, an observe that burned 5 saves and stop saves once after releasing the queue', async () => {
    const h = await makeBank({
      script: (store) => {
        store.scriptPutDurable([{ delayMs: 100 }]);
      },
    });

    // The pass's save takes 100 ms: the grant waits for it.
    const first = start(h, request('search'));
    await flush();
    expect(durable(h.store).map((c) => c.row.kind)).toEqual(['snapshot']);
    expect(first.grant).toBeNull();
    await advance(h, 100);
    expect(first.grant).toEqual({ kind: 'granted' });
    expect(first.at).toBe(100);

    // Nothing changed since: neither a pass nor a burn save writes.
    // The pass saved its held slot at the latest resolution (R6): once settled, the real release is one save.
    await h.persistence.settle([]);
    const before = durable(h.store).length;
    expect(before).toBe(2);
    await h.persistence.settle([]);
    await h.persistence.saveOn('burn');
    expect(durable(h.store)).toHaveLength(before);

    // A gate saves, and a second gate save with equal bytes writes again.
    h.bank.observe({
      identity: 'own',
      family: 'search',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 429,
      headers: {},
    });
    await flush();
    expect(durable(h.store)).toHaveLength(before + 1);
    await h.persistence.saveOn('gate');
    expect(durable(h.store)).toHaveLength(before + 2);

    // An outside answer that burned 5 on the cold fetch family saves.
    const burned = h.bank.observe(
      {
        identity: 'own',
        family: 'fetch',
        spender: 'outside',
        status: 200,
        headers: fetchHeaders(5),
      },
      { origin: 'other-tool' },
    );
    await flush();
    expect(burned).toEqual({ observed: true, burned: 5 });
    expect(durable(h.store)).toHaveLength(before + 3);

    // stop: the queued click (behind the gate) answers stopped first, then one save.
    const queued = await acquireNow(h, request('search'));
    expect(queued.grant).toBeNull();
    await h.bank.stop();
    expect(queued.grant).toEqual({ kind: 'stopped' });
    expect(durable(h.store)).toHaveLength(before + 4);
    expect(durable(h.store).at(-1)?.row).toEqual({ kind: 'snapshot', id: 'own' });
  });

  it('a bank that saves and stops and a new bank that restores hold equal windows, gate, foreign burns, background searches, history row and incidents at the new instant', async () => {
    const clock = createFakeClock({ wallMs: 1_800_000_000_000 });
    const a = await makeBank({ clock });
    expect((await acquireNow(a, request('search', 'background'))).grant).toEqual({
      kind: 'granted',
    });
    expect((await acquireNow(a, request('history'))).grant).toEqual({ kind: 'granted' });
    a.bank.observe({
      identity: 'own',
      family: 'search',
      spender: 'own',
      origin: 'test',
      priority: 'click',
      status: 429,
      headers: {},
    });
    a.bank.observe(
      {
        identity: 'own',
        family: 'fetch',
        spender: 'outside',
        status: 200,
        headers: fetchHeaders(5),
      },
      { origin: 'other-tool' },
    );
    await flush();
    const savedStatus = a.bank.status();
    await a.bank.stop();

    await advance(a, 1000);
    const rows = rowsOf(a.store);
    const b = await makeBank({
      clock,
      script: (store) => {
        store.scriptRead([{ ok: true, value: rows }]);
      },
    });
    const restored = b.bank.status();
    await b.bank.stop();

    // The new bank's stop save writes the saved rows back byte for byte (wall instants, R33).
    for (const kind of ['snapshot', 'history', 'incidents'] as const) {
      expect(lastJson(b.store, kind)).not.toBe('');
      expect(lastJson(b.store, kind)).toBe(lastJson(a.store, kind));
    }
    expect(restored.families.search?.gatedMs).toBe(
      (savedStatus.families.search?.gatedMs ?? 0) - 1000,
    );
    expect(restored.families.fetch?.windows).toEqual(savedStatus.families.fetch?.windows);
    expect(restored.families.history?.windows).toEqual(savedStatus.families.history?.windows);
    expect(restored.backgroundSearches.used).toBe(1);
    expect(restored.incidents).toEqual(savedStatus.incidents);
  });

  it('a store read failing at start and succeeding 12000 ms later refuses acquires snapshot-unread until the read at 15000 ms, saves nothing before it and serves acquires after it', async () => {
    const down = { ok: false, error: { code: 'store.read', detail: 'disk busy' } } as const;
    const h = await makeBank({
      script: (store) => {
        store.scriptRead([
          down,
          down,
          down,
          { ok: true, value: { snapshots: {}, histories: {}, incidents: {} } },
        ]);
      },
    });
    const refused = { kind: 'refused', reason: 'snapshot-unread', retryAfterMs: 5000 };
    expect((await acquireNow(h, request('search'))).grant).toEqual(refused);
    // A burn observed while unread is a save point: it saves nothing yet.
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
    await advance(h, 12000);
    expect((await acquireNow(h, request('search'))).grant).toEqual(refused);
    await advance(h, 2999);
    expect((await acquireNow(h, request('search'))).grant).toEqual(refused);
    expect(h.store.calls).toEqual([]);
    expect(h.persistence.unread()).toBe(true);

    await advance(h, 1);
    expect(h.persistence.unread()).toBe(false);
    const served = await acquireNow(h, request('search'));
    expect(served.grant).toEqual({ kind: 'granted' });
    expect(durable(h.store)).toHaveLength(1);
  });

  it('a rejected-row copy that failed is written again with a save one retry period later and the snapshot row is not written until a copy stored', async () => {
    const h = await makeBank({
      script: (store) => {
        store.scriptRead([
          { ok: true, value: { snapshots: { own: '{not json' }, histories: {}, incidents: {} } },
        ]);
        store.scriptPutDurable(['reject', 'reject']);
      },
    });
    await flush();
    // The copy at load failed twice. A pass at once does not retry it and keeps the original row.
    const first = await acquireNow(h, request('search'));
    await flush();
    expect(first.grant).toEqual({ kind: 'granted' });
    expect(durable(h.store).map((c) => c.row.kind)).toEqual(['rejected', 'rejected']);
    // One retry period later a save carries the copy. The snapshot row follows in the save after it.
    await advance(h, SNAPSHOT_UNREAD_RETRY_MS);
    await h.persistence.saveOn('gate');
    expect(durable(h.store).map((c) => c.row.kind)).toEqual(['rejected', 'rejected', 'rejected']);
    expect(durable(h.store)[2]?.json).toBe('{not json');
    await h.persistence.saveOn('gate');
    expect(durable(h.store).at(-1)?.row).toEqual({ kind: 'snapshot', id: 'own' });
  });

  it('under a dead store with a rejected history row, a pass one retry period after the read resolves 500 ms after it starts', async () => {
    const h = await makeBank({
      script: (store) => {
        store.scriptRead([
          { ok: true, value: { snapshots: {}, histories: { acc: '{not json' }, incidents: {} } },
        ]);
        store.scriptPutDurable(Array.from({ length: 20 }, () => 'never' as const));
      },
    });
    for (let t = 0; t < 6000; t += 5) {
      await advance(h, 5);
    }
    const click = start(h, request('search'));
    for (let t = 0; t < 1500; t += 5) {
      await advance(h, 5);
    }
    expect(click.grant).toEqual({ kind: 'granted' });
    // Resolved at 6500, seen at the end of that 5 ms step.
    expect(click.at).toBe(6505);
  });

  it('a pass whose save waits behind a stalled forced save saves its held slot at or after the instant the grant resolves plus period and pad', async () => {
    const h = await makeBank({
      script: (store) => {
        // The forced save fails at 500 ms. The pass save then times out once at 750 and stores at 800.
        store.scriptPutDurable([
          { delayMs: 2000 },
          { delayMs: 2000 },
          { delayMs: 2000 },
          { delayMs: 50 },
        ]);
      },
    });
    const forced = h.persistence.saveOn('gate');
    await flush();
    await advance(h, 100);
    const click = start(h, request('search'));
    for (let t = 0; t < 1000; t += 5) {
      await advance(h, 5);
    }
    expect(click.grant).toEqual({ kind: 'granted' });
    expect(click.at).toBe(800);
    const saved = durable(h.store).at(-1);
    expect(saved?.row).toEqual({ kind: 'snapshot', id: 'own' });
    const SavedSchema = z.object({
      families: z.array(
        z.object({
          name: z.string(),
          windows: z.array(
            z.object({ rule: z.string(), periodMs: z.number(), releasesMs: z.array(z.number()) }),
          ),
        }),
      ),
    });
    const parsed = parseJson(saved?.json ?? '', SavedSchema, 'saved snapshot');
    const search = parsed.ok ? parsed.value.families.find((f) => f.name === 'search') : undefined;
    const window = search?.windows[0];
    const pad = window?.rule === SELF_RULE ? 0 : DESYNC_PAD_MS;
    expect(window?.releasesMs).toHaveLength(1);
    expect(window?.releasesMs[0]).toBeGreaterThanOrEqual(
      WALL_START_MS + 800 + (window?.periodMs ?? 0) + pad,
    );
    await forced;
  });

  it('a pass save failing twice still grants and the status counts one consecutive failure', async () => {
    const h = await makeBank({
      script: (store) => {
        store.scriptPutDurable(['reject', 'reject']);
      },
    });
    expect((await acquireNow(h, request('search'))).grant).toEqual({ kind: 'granted' });
    expect(h.bank.status().persisted.consecutiveFailures).toBe(1);
  });
});
