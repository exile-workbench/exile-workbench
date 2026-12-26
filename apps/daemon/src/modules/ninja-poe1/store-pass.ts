// The PoE1 pass store (S23 R26, D-S23P-3): one ninja_passes row per stored dense overview in the PoE1 file only, PoE2's
// NOT NULL columns filled neutral, and the newest row per league kept in memory: poe1PassRow, createPoe1PassStore.
import { CurrencyIdSchema, type LeagueId } from '@exile-workbench/contracts';
import { poe1RatesOf, splitDense } from '@exile-workbench/pricing';
import type { NinjaPassRow, NinjaStore } from '@exile-workbench/store';
import type { StoredDense } from '../../define-module.ts';

type NinjaPassInsert = Omit<NinjaPassRow, 'id'>;

type Log = { readonly warn: (fields: Readonly<Record<string, unknown>>) => void };

/** D-S23P-3: the dense body as payload, R27's divine or 0, every PoE2-only column neutral. */
export const poe1PassRow = (o: {
  readonly league: LeagueId;
  readonly body: string;
  readonly bodySha256: string;
  readonly wallMs: number;
}): NinjaPassInsert => {
  const split = splitDense(o.body);
  const from = { source: 'archived', downloadedMs: o.wallMs, bodySha256: o.bodySha256 } as const;
  const divine = poe1RatesOf(split, from)?.rateOf(CurrencyIdSchema.parse('divine')) ?? 0;
  return {
    league: o.league,
    ts: o.wallMs,
    first_download_ms: o.wallMs,
    currency_sha256: o.bodySha256,
    divine_chaos: divine,
    exalted_per_divine: 0,
    types: JSON.stringify(split.types),
    missing: '[]',
    parts: '{}',
    prices_v: 0,
    prices: '{}',
    payload: o.body,
  };
};

type RowPart = Pick<NinjaPassRow, 'id' | 'payload' | 'ts' | 'currency_sha256'> & {
  readonly league: LeagueId;
};

const storedOf = (row: RowPart): StoredDense => {
  const split = splitDense(row.payload);
  const from = {
    source: 'archived',
    downloadedMs: row.ts,
    bodySha256: row.currency_sha256,
  } as const;
  return {
    id: row.id,
    league: row.league,
    body: row.payload,
    ts: row.ts,
    pass: {
      split,
      rates: poe1RatesOf(split, from),
      downloadedMs: row.ts,
    },
  };
};

/**
 * The newest stored pass per league: read from the PoE1 file once per league, then replaced by each stored row.
 * A read error answers null and is logged.
 */
export const createPoe1PassStore = (deps: {
  readonly store: Pick<NinjaStore, 'insertPass' | 'newest'>;
  readonly logger: Log;
}) => {
  const latest = new Map<LeagueId, StoredDense | null>();
  const read = (league: LeagueId): StoredDense | null => {
    if (latest.has(league)) {
      return latest.get(league) ?? null;
    }
    const rows = deps.store.newest(league, 1);
    if (!rows.ok) {
      deps.logger.warn({ event: 'ninja-poe1.read-failed', league, detail: rows.error.detail });
      return null;
    }
    const [row] = rows.value;
    const stored = row === undefined ? null : storedOf({ ...row, league });
    latest.set(league, stored);
    return stored;
  };
  const insert = async (row: NinjaPassInsert & { readonly league: LeagueId }): Promise<boolean> => {
    const inserted = await deps.store.insertPass(row);
    if (!inserted.ok) {
      deps.logger.warn({
        event: 'ninja-poe1.store-failed',
        league: row.league,
        detail: inserted.error.detail,
      });
      return false;
    }
    latest.set(row.league, storedOf({ ...row, id: inserted.value.id }));
    return true;
  };
  // S34 R23: the bodies of the `n` passes before the newest, newest first, for the agent index's spike guard; a pruned
  // payload (`''` past the newest 7, S17 R15) is no prior.
  const priors = (league: LeagueId, n: number): readonly string[] => {
    const rows = deps.store.newest(league, n + 1);
    if (!rows.ok) {
      deps.logger.warn({ event: 'ninja-poe1.read-failed', league, detail: rows.error.detail });
      return [];
    }
    return rows.value
      .slice(1)
      .map((row) => row.payload)
      .filter((body) => body !== '');
  };
  return { latest: read, priors, insert };
};
