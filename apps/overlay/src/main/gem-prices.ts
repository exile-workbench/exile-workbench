// The trade prices of the gems in a read list (S39 R26): each row that waits is one `POST /price` of the quick door, all sent at once, since the daemon's bank paces them and its cache answers a repeat; the list is told again with each price or its reason: priceGems.
import {
  parseJson,
  PriceAnswerSchema,
  PriceRefusalSchema,
  type Poe2PriceRequest,
  type PriceAnswer,
  type PriceRefusalReason,
} from '@exile-workbench/contracts';
import {
  listAnswerOf,
  rowWith,
  type VisionList,
  type VisionNamed,
} from '@exile-workbench/contracts/vision';
import type { DaemonClient } from './daemon-client/client.ts';

type Priced = Pick<VisionNamed, 'price' | 'why' | 'warnings'>;
type Reply = Awaited<ReturnType<DaemonClient['price']>>;

const OK = 200;
const BUSY = 'the trade site is busy';
const FAILED = 'the trade search failed';
/** A label's few words (R19) where the reason tells the player something: the price window has the sentences. */
const WHY: Partial<Record<PriceRefusalReason, string>> = {
  budget: BUSY,
  'rate-limited': BUSY,
  'one-sender': BUSY,
  'session-refused': 'no access to the trade site',
  // None is set, or the trade site no longer lists it.
  'no-league': 'no league to price in',
  'no-rates': 'no fresh poe.ninja prices',
} as const;

const NO_PRICE: Record<PriceAnswer['status'], string> = {
  'no-market': 'none for sale',
  insufficient_data: 'too few for sale',
  ok: 'no price known',
} as const;

const unpriced = (why: string): Priced => ({ price: null, why, warnings: [] });

const fromAnswer = ({ price, divine, rates, status }: PriceAnswer): Priced => {
  if (price === null || divine === null) {
    return unpriced(NO_PRICE[status]);
  }
  const { amount: chaos } = price;
  const exalted = rates.exalted === undefined ? {} : { exalted: chaos / rates.exalted };
  return { price: { chaos, divine, ...exalted }, why: null, warnings: [] };
};

const pricedOf = (reply: Reply): Priced => {
  if (reply.kind !== 'answer') {
    return unpriced('the daemon does not answer');
  }
  if (reply.status === OK) {
    const answer = parseJson(reply.body, PriceAnswerSchema, 'PriceAnswer');
    return answer.ok ? fromAnswer(answer.value) : unpriced(FAILED);
  }
  const refusal = parseJson(reply.body, PriceRefusalSchema, 'PriceRefusal');
  return unpriced((refusal.ok ? WHY[refusal.value.reason] : undefined) ?? FAILED);
};

/** Resolves once no row waits; `gone` ends the asks still under way, and nothing is told after it. */
export const priceGems = async (
  price: DaemonClient['price'],
  list: VisionList,
  told: { readonly gone: AbortSignal; readonly shown: (list: VisionList) => void },
): Promise<void> => {
  const { gone, shown } = told;
  const state = { rows: list.rows };
  await Promise.all(
    list.rows.map(async (row, i) => {
      const { item } = row;
      if (item?.ask === undefined) {
        return;
      }
      const { ask: itemText, ...known } = item;
      const request: Poe2PriceRequest = { game: 'poe2', itemText, unit: 'exalted' };
      const reply = await price(JSON.stringify(request), { caller: 'quick', gone });
      if (!gone.aborted) {
        state.rows = state.rows.with(i, rowWith(row, { ...known, ...pricedOf(reply) }));
        shown(listAnswerOf({ ...list, rows: state.rows }));
      }
    }),
  );
};
