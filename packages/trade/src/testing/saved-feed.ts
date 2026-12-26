// A plugin family's saved row and the bank processes started over it (S48 R23), for the redeclaration tests. Test code only.
import { parseJson } from '@exile-workbench/contracts';
import { expect } from 'vitest';
import { z } from 'zod';
import { createFamilyTable, type FamilyTable } from '../bank/families.ts';
import type { RawRows, TransportIdentity } from '../bank/types.ts';
import type { WindowSpec } from '../bank/window.ts';
import { acquireNow, makeBank, request, WALL_START_MS, type Harness } from './fake-bank.ts';
import { createFakeClock } from './fake-clock.ts';

export const FEED = 'plugin.demo.feed';
const DOWN = { ok: false, error: { code: 'store.read', detail: 'disk busy' } } as const;

export const perSpan = (max: number, periodMs: number, rule = ''): WindowSpec => ({
  rule,
  max,
  periodMs,
  timeoutMs: 1000,
});

const declaring = (window: WindowSpec): FamilyTable => {
  const families = createFamilyTable();
  expect(families.declare(FEED, window)).toBeNull();
  return families;
};

type SavedWindow = WindowSpec & { readonly releasesMs: readonly number[] };

type SavedFamily = {
  readonly name: string;
  readonly gateUntilMs: number;
  readonly windows: readonly SavedWindow[];
  readonly foreignBurns: readonly { readonly atMs: number; readonly requests: number }[];
};

export const rowsOf = (own: string): RawRows => ({
  snapshots: { own },
  histories: {},
  incidents: {},
});

export const rowsWith = (family: Partial<SavedFamily>): RawRows =>
  rowsOf(
    JSON.stringify({
      v: 1,
      savedAtMs: WALL_START_MS,
      families: [{ name: FEED, gateUntilMs: 0, windows: [], foreignBurns: [], ...family }],
      backgroundSearchesMs: [],
    }),
  );

type Start = {
  readonly afterMs?: number;
  readonly unreadFirst?: true;
  /** `own` alone when absent. */
  readonly identities?: readonly TransportIdentity[];
};

// One daemon process over the rows the last one left, `afterMs` after the start of the test.
export const startWith = async (
  families: FamilyTable,
  rows: RawRows,
  opts: Start = {},
): Promise<Harness> =>
  makeBank({
    clock: createFakeClock({ wallMs: WALL_START_MS + (opts.afterMs ?? 0) }),
    families,
    ...(opts.identities === undefined ? {} : { identities: opts.identities }),
    script: (store) => {
      store.scriptRead([...(opts.unreadFirst === true ? [DOWN] : []), { ok: true, value: rows }]);
    },
  });

export const startOver = async (
  window: WindowSpec,
  rows: RawRows,
  opts: Start = {},
): Promise<Harness> => startWith(declaring(window), rows, opts);

// As the daemon starts: the bank reads its rows, then the plugin declares.
export const startUndeclared = async (
  rows: RawRows,
  opts: Start = {},
): Promise<{ readonly h: Harness; readonly declare: (window: WindowSpec) => void }> => {
  const families = createFamilyTable();
  const h = await startWith(families, rows, opts);
  const declare = (window: WindowSpec): void => {
    expect(families.declare(FEED, window)).toBeNull();
  };
  return { h, declare };
};

export const warnings = (h: Harness): readonly unknown[] =>
  h.log.lines.filter((l) => l.level === 'warn').map((l) => l.fields);

// Stops the process and answers the rows it leaves.
export const stopped = async (h: Harness): Promise<RawRows> => {
  await h.bank.stop();
  const own = h.store.calls.findLast((c) => c.row.kind === 'snapshot')?.json;
  if (own === undefined) {
    throw new Error('the bank saved no snapshot');
  }
  return rowsOf(own);
};

export const savedRow = (rows: RawRows): unknown => {
  const row = parseJson(rows.snapshots['own'] ?? '', z.unknown(), 'saved row');
  return row.ok ? row.value : null;
};

// What a process that granted `count` requests at the start of the test under `window` leaves behind.
export const rowsAfterGrants = async (window: WindowSpec, count: number): Promise<RawRows> => {
  const h = await startOver(window, rowsWith({ windows: [{ ...window, releasesMs: [] }] }));
  for (let i = 0; i < count; i += 1) {
    expect((await acquireNow(h, request(FEED))).grant).toEqual({ kind: 'granted' });
  }
  return stopped(h);
};

export const feedOf = (h: Harness, identity = 'own'): readonly string[] =>
  (h.bank.statusOf(identity)?.families[FEED]?.windows ?? []).map(
    (w) => `${w.rule}:${String(w.max)}:${String(w.periodSec)} used ${String(w.used)}`,
  );

export const waitMs = (h: Harness): number | null => h.bank.estimate('own', FEED, 'click');
