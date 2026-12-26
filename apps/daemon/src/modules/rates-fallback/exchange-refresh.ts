// One live exchange refresh (S37 R7-R9, R7a): two bulk-exchange reads through the trade2 client at the caller's priority
// (the tick's background, an ask's click or agent), exalted per divine then chaos per exalted, each read off its offers
// by S37 R8.
import { createHash } from 'node:crypto';
import {
  CurrencyIdSchema,
  type CurrencyId,
  type LeagueId,
  type Priority,
} from '@exile-workbench/contracts';
import { exchangeRateOf, type ExchangeRate, type HeldExchange } from '@exile-workbench/pricing';
import type { ClientError, Trade2Client } from '@exile-workbench/trade';

const ORIGIN = 'rates-fallback';

/** R7: the body of one read, `securable` as the client demands (`validate.ts:25-27`). */
export const exchangeBody = (have: string, want: string): string =>
  JSON.stringify({
    query: { status: { option: 'securable' }, have: [have], want: [want] },
    sort: { have: 'asc' },
    engine: 'new',
  });

const causeOf = (error: ClientError): string => {
  if ('reason' in error) {
    return error.reason;
  }
  return 'cause' in error ? error.cause : error.kind;
};

type Read = { readonly rate: ExchangeRate; readonly text: string } | { readonly cause: string };

const readPair = async (
  client: Pick<Trade2Client, 'exchange'>,
  o: {
    readonly league: LeagueId;
    readonly have: CurrencyId;
    readonly want: CurrencyId;
    readonly priority: Priority;
    readonly signal: AbortSignal;
  },
): Promise<Read> => {
  const answered = await client.exchange({
    league: o.league,
    body: exchangeBody(o.have, o.want),
    priority: o.priority,
    origin: ORIGIN,
    signal: o.signal,
  });
  if (!answered.ok) {
    return { cause: causeOf(answered.error) };
  }
  const { answer } = answered.value;
  return {
    rate: exchangeRateOf(answer, { want: o.want, have: o.have }),
    text: JSON.stringify(answer),
  };
};

export const refreshExchange = async (
  client: Pick<Trade2Client, 'exchange'>,
  o: {
    readonly league: LeagueId;
    readonly wallMs: () => number;
    readonly priority: Priority;
    readonly signal: AbortSignal;
  },
): Promise<HeldExchange> => {
  const downloadedMs = o.wallMs();
  const divine = CurrencyIdSchema.parse('divine');
  const exalted = CurrencyIdSchema.parse('exalted');
  const chaos = CurrencyIdSchema.parse('chaos');
  const first = await readPair(client, { ...o, have: exalted, want: divine });
  if ('cause' in first) {
    return { kind: 'failed', league: o.league, cause: first.cause };
  }
  const second = await readPair(client, { ...o, have: chaos, want: exalted });
  if ('cause' in second) {
    return { kind: 'failed', league: o.league, cause: second.cause };
  }
  return {
    kind: 'read',
    league: o.league,
    downloadedMs,
    bodySha256: createHash('sha256').update(`${first.text}\n${second.text}`).digest('hex'),
    exaltedPerDivine: first.rate,
    chaosPerExalted: second.rate,
  };
};
