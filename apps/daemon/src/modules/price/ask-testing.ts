// The paid-ask test doubles (S6 R23, S12a R31, S23): an in-memory price_checks with R14's filter, a counting trade2 facade, a store health, a reply status and a stored PoE1 pass.
import type { Result, StoreHealth } from '@exile-workbench/contracts';
import type { Pricing } from '@exile-workbench/store';
import type { Trade2Client } from '@exile-workbench/trade';
import { storeHealth } from '../../ladder-ask.testing.ts';

type Row = Parameters<Pricing['recordAsk']>[0];

const unused = (): never => {
  throw new Error('not used');
};

/** S5's price_checks in memory: R14's query over the rows recordAsk wrote. */
export const memoryStore = (opts: { readonly readFails: boolean; readonly nowMs: number }) => {
  const rows: Row[] = [];
  const pricing: Pick<Pricing, 'recordAsk' | 'cachedAnswer'> = {
    recordAsk: async (rec) => {
      rows.push(rec);
      return Promise.resolve({ ok: true, value: { rowId: rows.length } });
    },
    cachedAnswer: (q) => {
      if (opts.readFails) {
        return { ok: false, error: { code: 'store.read', detail: 'disk gone' } };
      }
      const hits = rows
        .map((row, index) => ({ row, rowId: index + 1 }))
        .filter(
          ({ row }) =>
            row.kind === 'run' &&
            row.league === q.league &&
            row.rung0Hash === q.rung0Hash &&
            // S12a R31: the rules version and the own-accounts key, as queryCached filters them.
            row.rulesV === q.rulesV &&
            row.ownKey === q.ownKey &&
            (row.status === 'ok' || row.status === 'insufficient_data') &&
            row.ts >= opts.nowMs - q.windowMs,
        );
      const newest = hits.at(-1);
      if (
        newest === undefined ||
        newest.row.answer === null ||
        newest.row.answerV === null ||
        newest.row.status === null
      ) {
        return { ok: true, value: null };
      }
      return {
        ok: true,
        value: {
          rowId: newest.rowId,
          ts: newest.row.ts,
          answer: newest.row.answer,
          answerV: newest.row.answerV,
          status: newest.row.status,
          fromMemory: false,
          origin: newest.row.origin,
        },
      };
    },
  };
  return { rows, pricing };
};

/** S3's facade: every search and fetch is a grant, counted. */
export const countingTrade2 = (): {
  readonly client: Trade2Client;
  readonly grants: () => number;
} => {
  const sent = { n: 0 };
  const client: Trade2Client = {
    search: async () => {
      sent.n += 1;
      return Promise.reject(new Error('a search grant was spent'));
    },
    fetch: async () => {
      sent.n += 1;
      return Promise.reject(new Error('a fetch grant was spent'));
    },
    exchange: unused,
    leagues: unused,
    tradeData: unused,
    status: unused,
    sessionSaved: unused,
    ownShopSearch: unused,
    history: unused,
    account: unused,
  };
  return { client, grants: () => sent.n };
};

export const health =
  ({ writable, nowMs }: { readonly writable: boolean; readonly nowMs: number }) =>
  (): StoreHealth =>
    storeHealth({
      writable,
      lastWriteError: writable ? null : 'disk full',
      checkedAtMs: nowMs,
    });

export const statusOf = (
  answer: Result<unknown, { readonly status: number; readonly body: unknown } | 'hung-up'>,
) => {
  if (answer.ok) {
    return { status: 200 };
  }
  return answer.error === 'hung-up'
    ? { status: null }
    : { status: answer.error.status, body: answer.error.body };
};
