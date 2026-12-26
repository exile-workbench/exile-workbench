// @layer unit. S15b AC20, AC21, AC22, AC24, R20, R21: the Sales loader's paging, poll merge, newest-request rule, unmount rule, banner rule and off Badge, over a fake read of hubRead's type.
import { readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only: the contracts' own status fixture, as the shell's tests read it
import { join } from 'node:path';
import { parseJsonText } from '@exile-workbench/contracts';
import type { HubRead } from '../../shell/api.ts';
import { readErrorText } from '../../shell/api.ts';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { createSalesLoader, type SalesState } from './sales-load.ts';
import { salesTotals } from './sales-view.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = 1_793_440_800_000;
const D7 = 7 * DAY;

const STATUS_FIXTURE = join(
  import.meta.dirname,
  '../../../../../../packages/contracts/fixtures/status/m1.json',
);

type Worker = { readonly name: string; readonly enabled: boolean };

// The fixture's status with the league and the workers rows replaced.
const statusBody = (league: string, workers: readonly Worker[]): unknown => {
  const read = parseJsonText(readFileSync(STATUS_FIXTURE, 'utf8'));
  if (!read.ok) {
    throw new Error(`the status fixture is not JSON: ${read.error}`);
  }
  const parsed = read.value;
  const status =
    typeof parsed === 'object' && parsed !== null && 'status' in parsed ? parsed.status : {};
  const base = typeof status === 'object' && status !== null ? status : {};
  const config = 'config' in base && typeof base.config === 'object' ? base.config : {};
  const rows = 'workers' in base && Array.isArray(base.workers) ? base.workers : [];
  const template: unknown = rows[0];
  const templateRow = typeof template === 'object' && template !== null ? template : {};
  return {
    ...base,
    config: { ...config, poe2League: league },
    workers: workers.map((w) => ({ ...templateRow, ...w })),
  };
};

const SALES_ON = [{ name: 'sales-watch-poe2', enabled: true }] as const satisfies readonly Worker[];

const saleRow = (id: string, soldAt: number): unknown => ({
  listingId: id,
  soldAt,
  price: { amount: 3, currency: 'divine' },
  chaosValue: 450,
  rates: { divine: 150, exalted: 3 },
  item: { typeLine: 'Sapphire Ring' },
  stamped: false,
  ask: null,
});

const page = (rows: readonly unknown[], next: string | null): unknown => ({
  ok: true,
  league: 'Standard',
  rows,
  next,
});

// n rows `<prefix><i>`, the first soldAt `from`, each `step` ms older.
const rowsOf = (prefix: string, n: number, [from, step]: readonly [number, number]): unknown[] =>
  Array.from({ length: n }, (_, i) => saleRow(`${prefix}${String(i)}`, from - i * step));

type Answer =
  | { readonly kind: 'ok'; readonly body: unknown }
  | Exclude<HubRead<never>, { readonly kind: 'ok' }>;

// A fake of hubRead's type: the handler answers a raw body, parsed here by the caller's schema.
const fakeRead = (
  handler: (path: string) => Answer | Promise<Answer>,
): {
  readonly read: <T>(path: string, schema: z.ZodType<T>) => Promise<HubRead<T>>;
  readonly paths: string[];
} => {
  const paths: string[] = [];
  const read = async <T>(path: string, schema: z.ZodType<T>): Promise<HubRead<T>> => {
    paths.push(path);
    const answer = await handler(path);
    if (answer.kind !== 'ok') {
      return answer;
    }
    const parsed = schema.safeParse(answer.body);
    return parsed.success
      ? { kind: 'ok', status: 200, value: parsed.data }
      : { kind: 'unparsed', detail: parsed.error.message };
  };
  return { read, paths };
};

const ok = (body: unknown): Answer => ({ kind: 'ok', body });

const beforeOf = (path: string): string | null =>
  new URLSearchParams(path.split('?')[1] ?? '').get('before');

const deferred = (): {
  readonly promise: Promise<Answer>;
  readonly resolve: (a: Answer) => void;
} => {
  let resolve: (a: Answer) => void = () => undefined;
  const promise = new Promise<Answer>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const settle = async (): Promise<void> => {
  // Enough microtask turns for 20 chained page reads.
  for (let i = 0; i < 1000; i += 1) {
    await Promise.resolve();
  }
};

const loaderOver = (read: ReturnType<typeof fakeRead>['read']) =>
  createSalesLoader({ read, readErrorText, nowMs: () => NOW });

const ready = (state: SalesState): Extract<SalesState, { kind: 'ready' }> => {
  if (state.kind !== 'ready') {
    throw new Error(`expected ready, got ${state.kind}`);
  }
  return state;
};

const ids = (state: SalesState): string[] => ready(state).rows.map((r) => r.listingId);

describe('sales loader', () => {
  it('at 30 d a page of 500 ending inside the window reads the next page before its cursor, a page ending outside stops, and All stops capped at page 20 with a next', async () => {
    const cursor = `${String(NOW - 499 * 1000)}:p1x499`;
    const fake = fakeRead((path) => {
      if (path === '/status') {
        return ok(statusBody('Standard', SALES_ON));
      }
      const before = beforeOf(path);
      if (before === null) {
        return ok(page(rowsOf('p1x', 500, [NOW, 1000]), cursor));
      }
      if (before === cursor) {
        return ok(page(rowsOf('p2x', 500, [NOW - DAY, 2 * 3_600_000]), 'second'));
      }
      // All: every page has a next.
      return ok(
        page(rowsOf(`q${String(before.length)}x`, 25, [NOW - 40 * DAY, 1000]), `${before}n`),
      );
    });
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    expect(fake.paths).toEqual([
      '/status',
      '/sales?league=Standard&limit=500',
      `/sales?league=Standard&limit=500&before=${encodeURIComponent(cursor)}`,
    ]);
    const first = ready(loader.state());
    expect(first.rows).toHaveLength(1000);
    expect(first.windowMs).toBe(30 * DAY);
    expect(first.capped).toBe(false);

    fake.paths.length = 0;
    loader.setWindow(null);
    await settle();
    expect(fake.paths).toHaveLength(20);
    expect(fake.paths.includes('/status')).toBe(false);
    const all = ready(loader.state());
    expect(all.capped).toBe(true);
    expect(all.windowMs).toBeNull();
    // Pages after the second hold 25 rows: the loader caps on the page count, not the row count.
    expect(all.rows).toHaveLength(1000 + 18 * 25);
  });

  it('B-C1: at 7 d a page ending at day 10 with a next reads page 2, a page ending past 30 d stops, and the 30 d cell counts both pages', async () => {
    const fake = fakeRead((path) => {
      if (path === '/status') {
        return ok(statusBody('Standard', SALES_ON));
      }
      const before = beforeOf(path);
      if (before === null) {
        return ok(page(rowsOf('a', 10, [NOW - DAY, DAY]), 'p2'));
      }
      return before === 'p2'
        ? ok(page(rowsOf('b', 21, [NOW - 11 * DAY, DAY]), 'p3'))
        : ok(page(rowsOf('c', 5, [NOW - 40 * DAY, DAY]), null));
    });
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    fake.paths.length = 0;
    loader.setWindow(D7);
    await settle();
    expect(fake.paths).toEqual([
      '/sales?league=Standard&limit=500',
      '/sales?league=Standard&limit=500&before=p2',
    ]);
    const state = ready(loader.state());
    expect(state.windowMs).toBe(D7);
    expect(state.capped).toBe(false);
    // Page 1: days 1 to 10, page 2: days 11 to 31; the 30 d cell holds 10 + 20 (day 30 is inside).
    expect(salesTotals(state.rows, NOW).d30.count).toBe(30);
  });

  it('a poll page with 2 new and 498 held rows puts the 2 on top with no duplicate, and a page sharing no key re-reads from the newest page', async () => {
    const held = rowsOf('h', 500, [NOW - HOUR, 1000]);
    let pollPage: unknown = page(held, null);
    const fake = fakeRead((path) => {
      if (path === '/status') {
        return ok(statusBody('Standard', SALES_ON));
      }
      return beforeOf(path) === 'zc'
        ? ok(page(rowsOf('y', 3, [NOW - 2 * DAY, 1000]), null))
        : ok(pollPage);
    });
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    expect(ids(loader.state())).toHaveLength(500);

    let changes = 0;
    loader.onChange(() => {
      changes += 1;
    });
    pollPage = page([saleRow('n0', NOW), saleRow('n1', NOW - 1), ...held.slice(0, 498)], 'x');
    fake.paths.length = 0;
    loader.poll();
    await settle();
    expect(fake.paths).toEqual(['/sales?league=Standard&limit=500']);
    const merged = ids(loader.state());
    expect(merged.slice(0, 2)).toEqual(['n0', 'n1']);
    expect(merged).toHaveLength(502);
    expect(new Set(merged).size).toBe(502);
    expect(changes).toBe(1);

    // The same head again: nothing changes, no paint.
    loader.poll();
    await settle();
    expect(changes).toBe(1);

    pollPage = page(rowsOf('z', 500, [NOW, 1000]), 'zc');
    fake.paths.length = 0;
    loader.poll();
    await settle();
    expect(fake.paths).toEqual([
      '/sales?league=Standard&limit=500',
      '/sales?league=Standard&limit=500&before=zc',
    ]);
    const reread = ids(loader.state());
    expect(reread).toHaveLength(503);
    expect(reread[0]).toBe('z0');
    expect(reread.some((id) => id.startsWith('h') || id.startsWith('n'))).toBe(false);
  });

  it("a window change while a poll is in flight paints only the window's answer, and a read settled after dispose writes no state", async () => {
    // Each read takes the next queued answer: a deferred one stays in flight until resolved.
    const queue: (Answer | Promise<Answer>)[] = [];
    const fake = fakeRead(async () => queue.shift() ?? ok(page([], null)));
    const loader = loaderOver(fake.read);
    queue.push(
      ok(statusBody('Standard', SALES_ON)),
      ok(page(rowsOf('a', 2, [NOW - HOUR, 1000]), null)),
    );
    loader.start();
    await settle();
    expect(ids(loader.state())).toEqual(['a0', 'a1']);

    const pollGate = deferred();
    queue.push(pollGate.promise);
    loader.poll();
    await settle();
    queue.push(ok(page(rowsOf('w', 2, [NOW - HOUR, 1000]), null)));
    loader.setWindow(D7);
    await settle();
    pollGate.resolve(ok(page([saleRow('late', NOW), ...rowsOf('w', 2, [NOW - HOUR, 1000])], null)));
    await settle();
    const state = ready(loader.state());
    expect(state.windowMs).toBe(D7);
    expect(state.rows.map((r) => r.listingId)).toEqual(['w0', 'w1']);

    const shown = loader.state();
    let changes = 0;
    loader.onChange(() => {
      changes += 1;
    });
    const resyncGate = deferred();
    queue.push(resyncGate.promise);
    loader.resync();
    await settle();
    loader.dispose();
    resyncGate.resolve(ok(statusBody('Standard', SALES_ON)));
    await settle();
    expect(loader.state()).toBe(shown);
    expect(changes).toBe(0);
    expect(fake.paths.at(-1)).toBe('/status');
  });

  it('status with sales-watch-poe2 disabled yields the sales-watch off Badge and a capped read sets capped', async () => {
    const offWith = async (workers: readonly Worker[]): Promise<readonly string[]> => {
      const fake = fakeRead((path) =>
        path === '/status' ? ok(statusBody('Standard', workers)) : ok(page([], null)),
      );
      const loader = loaderOver(fake.read);
      loader.start();
      await settle();
      return ready(loader.state()).off;
    };
    expect(await offWith([{ name: 'sales-watch-poe2', enabled: false }])).toEqual(['sales-watch']);
    expect(await offWith([])).toEqual(['sales-watch']);
    expect(await offWith(SALES_ON)).toEqual([]);

    const fake = fakeRead((path) =>
      path === '/status'
        ? ok(statusBody('Standard', SALES_ON))
        : ok(
            page(
              rowsOf(`c${String(beforeOf(path)?.length ?? 0)}x`, 5, [NOW, 10 * DAY]),
              `${beforeOf(path) ?? ''}n`,
            ),
          ),
    );
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    expect(ready(loader.state()).capped).toBe(false);
    loader.setWindow(null);
    await settle();
    expect(ready(loader.state()).capped).toBe(true);
  });

  it('an empty poe2League is no-league after one request, a refused page sets error with readErrorText and no rows, and the next good poll sets ready', async () => {
    const empty = fakeRead(() => ok(statusBody('', SALES_ON)));
    const none = loaderOver(empty.read);
    none.start();
    await settle();
    expect(none.state()).toEqual({ kind: 'no-league' });
    expect(empty.paths).toEqual(['/status']);

    const refused: HubRead<never> = {
      kind: 'refused',
      status: 503,
      error: { code: 'internal_error', message: 'the store is not readable' },
    };
    let fail = true;
    const fake = fakeRead((path) => {
      if (path === '/status') {
        return ok(statusBody('Standard', SALES_ON));
      }
      return fail ? refused : ok(page(rowsOf('g', 2, [NOW, 1000]), null));
    });
    const loader = loaderOver(fake.read);
    loader.start();
    await settle();
    expect(loader.state()).toEqual({ kind: 'error', text: readErrorText(refused), off: [] });
    fail = false;
    loader.poll();
    await settle();
    expect(ids(loader.state())).toEqual(['g0', 'g1']);
  });
});
