// @layer module. S11 R18-R20, AC20, AC21: the verification over a fixture export into a test store, against the fake snapshot.
// lift-verified 2026-11-01 no-restricted-imports fires on node:timers/promises without it
// eslint-disable-next-line no-restricted-imports -- the store's durable writer hops one real macrotask (S5 AC54), the loop yields one per page (R23)
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { createFakePg, oldPoe2Tables, type FakeTables } from '../../test/fake-pg.ts';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createMemoryImageFs, type MemoryImageFs } from '../images/png.ts';
import { checkCatalog, type PlannedTable } from '../map/catalog.ts';
import { openPgPort } from '../pg/client.ts';
import type { PgPort } from '../pg/port.ts';
import { exportTables } from '../run/export.ts';
import { verdictOf, verifyAll, type VerifyResult } from './verify.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const DIR = 'vision/poe2';
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

/** Lets the store's writer run: its batch start and paced pauses on the fake clock, its real macrotask hop. */
const settle = async <T>(h: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  for (let i = 0; i < 2000 && !state.done; i += 1) {
    await h.mono.advanceAsync(100);
    await nextMacrotask();
  }
  return pending;
};

const openFake = async (
  tables: FakeTables,
): Promise<{ readonly pg: PgPort; readonly plan: readonly PlannedTable[] }> => {
  const opened = await openPgPort({
    client: createFakePg(tables).factory,
    clocks: createFakeMono(),
    connectTimeoutMs: 10_000,
  });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const checked = checkCatalog(await opened.value.catalog());
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  return { pg: opened.value, plan: checked.plan };
};

type World = {
  readonly h: TestStore;
  readonly images: MemoryImageFs;
  readonly stamps: Awaited<ReturnType<typeof exportTables>>['stamps'];
};

/** The fixture exported into a fresh test store. */
const exported = async (): Promise<World> => {
  const h = createTestStore({ folders: exportPgFolders(), now: NOON });
  const images = createMemoryImageFs();
  const { pg, plan } = await openFake(oldPoe2Tables());
  const result = await settle(
    h,
    exportTables({
      pg,
      store: h.store.exportPg,
      plan,
      game: 'poe2',
      images: { fs: images, dir: DIR },
      pacer: { take: async () => Promise.resolve() },
      clocks: { nowMs: () => h.wall.nowMs() },
      yieldMacrotask: async () => nextMacrotask(),
      signal: new AbortController().signal,
    }),
  );
  await pg.close();
  expect(result.stopped).toBeNull();
  return { h, images, stamps: result.stamps };
};

const verify = async (w: World, tables: FakeTables): Promise<VerifyResult> => {
  const { pg, plan } = await openFake(tables);
  const result = await settle(
    w.h,
    verifyAll({
      pg,
      store: w.h.store.exportPg,
      plan,
      game: 'poe2',
      images: { fs: w.images, dir: DIR },
      pacer: { take: async () => Promise.resolve() },
      yieldMacrotask: async () => nextMacrotask(),
      addedStamps: w.stamps,
    }),
  );
  await pg.close();
  return result;
};

const tableOf = (result: VerifyResult, table: string): VerifyResult['tables'][number] | undefined =>
  result.tables.find((t) => t.table === table);

const targetOf = (
  result: VerifyResult,
  target: string,
): VerifyResult['targets'][number] | undefined => result.targets.find((t) => t.target === target);

/** The fixture with one more row in a table, its other rows as they are. */
const withRow = (
  table: string,
  row: Readonly<Record<string, string | number | null>>,
): FakeTables => {
  const base = oldPoe2Tables();
  const held = base.tables[table];
  if (held === undefined) {
    throw new Error(`no ${table}`);
  }
  return { tables: { ...base.tables, [table]: { ...held, rows: [...held.rows, row] } } };
};

describe('verify', () => {
  it('after a fixture export every table is ok on count, min, max and keysSha256 against the fake snapshot, and one removed line makes that table differs naming count and keysSha256', async () => {
    const w = await exported();
    const clean = await verify(w, oldPoe2Tables());
    expect(clean.tables.filter((t) => t.state !== 'ok' && t.state !== 'absent')).toEqual([]);
    expect(tableOf(clean, 'agent_price_items')?.state).toBe('ok');
    expect(clean.targets.every((t) => t.state === 'ok')).toBe(true);
    expect(verdictOf(clean)).toBe(0);

    // Drop the line of agent_price_items id 5 (inside the time range) from its day file.
    const file = 'export-pg/agent_price_items/2026-11-01.jsonl';
    const bytes = w.h.archive.bytesOf(file);
    if (bytes === undefined) {
      throw new Error(`no ${file}`);
    }
    const kept = new TextDecoder()
      .decode(bytes)
      .split('\n')
      .filter((line) => !line.includes('"id":5,'))
      .join('\n');
    w.h.archive.remove(file);
    await w.h.archive.append(file, new TextEncoder().encode(kept));
    const broken = await verify(w, oldPoe2Tables());
    expect(tableOf(broken, 'agent_price_items')).toMatchObject({
      state: 'differs',
      members: ['count', 'keysSha256'],
    });
    expect(verdictOf(broken)).toBe(1);
    await w.h.store.close();
  });

  it('one exported price_checks row, my_listings row or listing_snapshots row missing from the state file makes its target differs and the verdict exit 1', async () => {
    const w = await exported();
    // A snapshot row the state file never got stands for a state row gone missing.
    const check = await verify(
      w,
      withRow('agent_price_items', {
        id: 10,
        created_at: 1_793_000_540_000,
        league: 'Rise of the Abyssal',
        purpose: 'panel',
        build: null,
        request: '',
        answer: '{"status":"ok"}',
        status: 200,
        answer_status: 'ok',
        rung0_hash: 'r0-10',
        searches: 0,
        fetches: 0,
        ladder: null,
        listing_ids: null,
        replay_of: null,
      }),
    );
    expect(targetOf(check, 'price_checks')).toMatchObject({ state: 'differs' });
    expect(verdictOf(check)).toBe(1);

    const base = oldPoe2Tables().tables['my_listings']?.rows[0];
    if (base === undefined) {
      throw new Error('no my_listings row');
    }
    const listing = await verify(w, withRow('my_listings', { ...base, listing_id: 'L-NEW' }));
    expect(targetOf(listing, 'my_listings')).toMatchObject({ state: 'differs' });
    expect(targetOf(listing, 'my_listings')?.detail).toContain('L-NEW');
    expect(verdictOf(listing)).toBe(1);
    await w.h.store.close();
  });

  it('an image file changed by one byte or removed is reported and the verdict exit 1', async () => {
    const w = await exported();
    const [first, second] = [...w.images.files.keys()].filter((path) => path.endsWith('.png'));
    if (first === undefined || second === undefined) {
      throw new Error('the fixture writes two images');
    }
    const bytes = w.images.files.get(first) ?? Buffer.alloc(0);
    const flipped = Buffer.from([(bytes.at(-1) ?? 0) ^ 1]);
    w.images.files.set(first, Buffer.concat([bytes.subarray(0, -1), flipped]));
    w.images.files.delete(second);

    const result = await verify(w, oldPoe2Tables());
    expect(result.images.checked).toBe(2);
    expect(result.images.failed.toSorted(byCodeUnit)).toEqual(
      [first, second]
        .map((path) => path.slice(DIR.length + 1, -'.png'.length))
        .map((sha256, i) => `${sha256}: ${i === 0 ? 'differs' : 'missing'}`)
        .toSorted(byCodeUnit),
    );
    expect(verdictOf(result)).toBe(1);
    await w.h.store.close();
  });
});
