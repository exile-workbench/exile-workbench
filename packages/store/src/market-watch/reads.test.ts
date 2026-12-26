// @layer unit (in-memory SQLite migrated with every module's folders). S12b R2, R21: the queue view joins the newest run and the deferral per listing.
import { describe, expect, it, vi } from 'vitest';
import { LeagueIdSchema, ListingIdSchema } from '@exile-workbench/contracts';
import { fullSchemaFolders } from '../../testing/full-schema.ts';
import { migratedMemoryDb } from '../../testing/migrated-db.ts';
import type { StoreLogger } from '../deps.ts';
import { MUTABLE_TABLES } from '../mutable-tables.ts';
import { guardWriterDb } from '../writer/guarded-db.ts';
import { deferOp } from './deferrals.ts';
import { queueView } from './reads.ts';
import { runRowStep } from './runs.ts';

const NOW = Date.UTC(2026, 9, 31, 12, 0, 0);
const LEAGUE = LeagueIdSchema.parse('Rise of the Abyssal');
const A = ListingIdSchema.parse('listingA');
const B = ListingIdSchema.parse('listingB');
const C = ListingIdSchema.parse('listingC');
const silent = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as const satisfies StoreLogger;

describe('market-watch reads', () => {
  it('queueView answers per listing the newest run ts (0 when never asked), the newest run row and the deferral, and a read error answers Err store.read, never an empty map', () => {
    const raw = migratedMemoryDb(fullSchemaFolders());
    const db = guardWriterDb(raw, MUTABLE_TABLES);
    const run = (checkId: number, ts: number, listingId: typeof A): void => {
      runRowStep({
        ts,
        league: LEAGUE,
        listingId,
        kind: 'replay',
        status: 'ok',
        verdict: 'ok',
      }).run(db, checkId);
    };
    run(1, NOW, A);
    run(4, NOW + 30, A);
    run(2, NOW + 10, B);
    deferOp({ league: LEAGUE, listingId: B, untilMs: NOW + 99, reason: 'thrown', nowMs: NOW }).run(
      db,
    );

    const read = queueView(raw, LEAGUE, silent);
    expect(read.ok).toBe(true);
    if (!read.ok) {
      return;
    }
    const view = read.value;
    expect([A, B, C].map((id) => view.lastAskedAt(id))).toEqual([NOW + 30, NOW + 10, 0]);
    expect(view.newestRun(A)).toEqual({
      checkId: 4,
      ts: NOW + 30,
      kind: 'replay',
      status: 'ok',
      verdict: 'ok',
    });
    expect(view.newestRun(C)).toBeNull();
    expect(view.runs(A).map((r) => r.checkId)).toEqual([4, 1]);
    expect(view.runs(C)).toEqual([]);
    expect(view.deferral(B)).toEqual({ misses: 1, deferredUntil: NOW + 99, reason: 'thrown' });
    expect(view.deferral(A)).toBeNull();

    raw.close();
    expect(queueView(raw, LEAGUE, silent)).toMatchObject({
      ok: false,
      error: { code: 'store.read' },
    });
  });
});
