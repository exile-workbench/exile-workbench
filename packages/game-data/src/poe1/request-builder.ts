// The PoE1 search body: APT's own createTradeRequest from the bundle over the input's APT filters and the
// rung's active stats, the same builder rung 0 used, so a replay sends the same text. Pattern: Adapter (the pricing run's
// StatFilter and identified state onto APT's types): createPoe1RequestBuilder.
import { parseJson, Trade2SearchBodySchema } from '@exile-workbench/contracts';
import type { Poe1RequestBuilder, PricingInput } from '@exile-workbench/pricing';
import type { AptCore } from '../apt/core.ts';

type Built = ReturnType<Poe1RequestBuilder>;
type StatFilter = PricingInput['stats'][number];

const notPorted = (error: string): Built => ({ ok: false, error: { kind: 'not-ported', error } });

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * APT's `StatFilter` of one active stat of the pricing run: the walk's bounds, enabled. `roll.value` (read only by an
 * `{empty_if_100}` id) is the lower bound.
 * yagni: the pricing run's StatFilter carries no rolled value; carry APT's row beside it once an `{empty_if_100}` id is searched.
 */
const aptStatOf = (stat: StatFilter) => ({
  tradeId: [...stat.tradeIds],
  statRef: stat.statRef,
  text: stat.text,
  tag: stat.tag,
  sources: [],
  ...(stat.roll === null
    ? {}
    : {
        roll: {
          value: stat.roll.min ?? stat.roll.max ?? 0,
          min: stat.roll.min ?? '',
          max: stat.roll.max ?? '',
          default: { min: 0, max: 0 },
          dp: stat.roll.dp,
          tradeInvert: stat.roll.tradeInvert,
          isNegated: false,
        },
      }),
  ...(stat.option === null ? {} : { option: { value: stat.option } }),
  disabled: false,
});

/**
 * APT's filters with the pricing run's identified state (`searchFiltersOf`) and the securable status: an enabled
 * `unidentified` makes APT write `identified` where it writes it (`apt: pathofexile-trade.ts:416-418`), a
 * disabled one none.
 */
const aptFiltersOf = (
  raw: Record<string, unknown>,
  input: PricingInput,
): Record<string, unknown> => {
  const { unidentified } = input.filters;
  const trade = isRecord(raw['trade']) ? raw['trade'] : {};
  const rest = Object.fromEntries(Object.entries(raw).filter(([key]) => key !== 'unidentified'));
  return {
    ...rest,
    ...(unidentified.disabled ? {} : { unidentified: { value: true, disabled: false } }),
    trade: { ...trade, offline: false, merchantOnly: true },
  };
};

/**
 * APT at the pin writes `identified: "false"` for every enabled filter; the pricing run's identified copy (`value: false`) is
 * written `"true"` in that same position, as the old fork's `String(!filters.unidentified.value)` wrote it.
 */
const writeIdentified = (body: unknown, input: PricingInput): void => {
  const { unidentified } = input.filters;
  if (unidentified.disabled || !isRecord(body) || !isRecord(body['query'])) {
    return;
  }
  const misc: unknown = Reflect.get(Reflect.get(body['query'], 'filters') ?? {}, 'misc_filters');
  const identified: unknown =
    isRecord(misc) && isRecord(misc['filters']) ? misc['filters']['identified'] : null;
  if (isRecord(identified)) {
    identified['option'] = String(!unidentified.value);
  }
};

export const createPoe1RequestBuilder =
  (core: Pick<AptCore, 'createTradeRequest'>): Poe1RequestBuilder =>
  (input, activeStats) => {
    if (!isRecord(input.aptFilters)) {
      return notPorted('PoE1 input carries no APT filters');
    }
    let built: unknown;
    try {
      built = core.createTradeRequest(
        aptFiltersOf(input.aptFilters, input),
        activeStats.map(aptStatOf),
        undefined,
      );
    } catch (error: unknown) {
      return notPorted(
        `APT createTradeRequest refused: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    writeIdentified(built, input);
    const text = JSON.stringify(built);
    const body = parseJson(text, Trade2SearchBodySchema, 'Trade2SearchBody');
    return body.ok
      ? { ok: true, value: { body: body.value, text } }
      : notPorted(
          `APT body is not a trade2 search body: ${JSON.stringify(body.error.issues[0] ?? null)}`,
        );
  };
