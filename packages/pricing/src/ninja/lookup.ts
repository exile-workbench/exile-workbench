// lookupExchangeLine (S8 R21-R24): the exchange line of a record in a view, a no-market warning, or S1's refusal;
// passLineState (S19 D18): what the view holds for the name of a copy with no exchange tag.
import type { CurrencyId, NinjaPriceTable, Result } from '@exile-workbench/contracts';
import { noRatesRefusal, refusalOfMissingView } from './refusal.ts';
import type { ExchangeRefusal, NinjaView } from './types.ts';

type Ready = Extract<NinjaView, { kind: 'ready' }>;

/** S4's exchange record (X25), the members the lookup reads. */
type ExchangeRecord = { readonly refName: string; readonly tradeTag: CurrencyId | null };

/** Chaos per unit of the found line, its thin flag and, when the spike guard fired, its stored spike (R13). */
type LineHit = {
  readonly chaos: number;
  readonly thin: boolean;
  readonly spike?: NinjaPriceTable['lines'][string]['spike'];
};

type Lookup = { readonly hit: LineHit } | { readonly hit: null; readonly warning: string };

const isPositive = (n: number): boolean => Number.isFinite(n) && n > 0;

const missingRates = ({ table }: Ready): ('divine' | 'exalted')[] => [
  ...(isPositive(table.divineChaos) ? [] : ['divine' as const]),
  ...(isPositive(table.exaltedChaos) ? [] : ['exalted' as const]),
];

/** The name without its accents: the game writes `Oisín's Oath`, a feed may write it plain. */
const unaccented = (name: string): string => name.normalize('NFD').replace(/\p{M}/gu, '');

/** The name's line, as written or else without its accents; a Map, so an inherited name is never a line. */
const namedLine = (
  table: NinjaPriceTable,
  refName: string,
): NinjaPriceTable['lines'][string] | undefined => {
  const lines = new Map(Object.entries(table.lines));
  return lines.get(refName) ?? lines.get(unaccented(refName));
};

/**
 * `line` and `thin` = a priced line; `none` = every type read and no line; `downloading` = the pass that may hold it is
 * under way; `incomplete` = no servable pass, or one that gave up a type: it cannot say the name has no line.
 */
export type PassLine = 'line' | 'thin' | 'none' | 'downloading' | 'incomplete';

export const passLineState = (view: NinjaView, refName: string): PassLine => {
  if (view.kind === 'missing') {
    return view.fill === 'under-way' ? 'downloading' : 'incomplete';
  }
  const line = namedLine(view.table, refName);
  if (line !== undefined) {
    return line.thin ? 'thin' : 'line';
  }
  if (view.missingTypes.length === 0) {
    return 'none';
  }
  return view.from.source === 'held' ? 'downloading' : 'incomplete';
};

/** R22: a core id, else the line of refName, else byTradeId of the tag; Maps, so an inherited name is never a line. */
const findLine = (
  { refName, tradeTag }: ExchangeRecord,
  table: NinjaPriceTable,
): LineHit | null => {
  const core = new Map<string | null, number>([
    ['chaos', 1],
    ['divine', table.divineChaos],
    ['exalted', table.exaltedChaos],
  ]).get(tradeTag);
  if (core !== undefined) {
    return { chaos: core, thin: false };
  }
  const line = namedLine(table, refName);
  if (line !== undefined) {
    return line.spike === undefined
      ? { chaos: line.chaos, thin: line.thin }
      : { chaos: line.chaos, thin: line.thin, spike: line.spike };
  }
  const byTradeId =
    tradeTag === null ? undefined : new Map(Object.entries(table.byTradeId)).get(tradeTag);
  return byTradeId === undefined ? null : { chaos: byTradeId, thin: false };
};

export const lookupExchangeLine = (
  record: ExchangeRecord,
  view: NinjaView,
): Result<Lookup, ExchangeRefusal> => {
  if (view.kind === 'missing') {
    const refusal = refusalOfMissingView(view);
    // no-league is S1's own refusal, answered before any price (S4 R2): here it reads as no overview.
    return {
      ok: false,
      error: 'text' in refusal ? refusal : noRatesRefusal(['divine', 'exalted']),
    };
  }
  const missing = missingRates(view);
  if (missing.length > 0) {
    return { ok: false, error: noRatesRefusal(missing) };
  }
  const hit = findLine(record, view.table);
  if (hit !== null) {
    return { ok: true, value: { hit } };
  }
  if (view.missingTypes.length > 0) {
    const downloading = view.from.source === 'held';
    const types = view.missingTypes.join(', ');
    return {
      ok: false,
      error: {
        reason: 'no-exchange-prices',
        types: view.missingTypes,
        downloading,
        text: `no poe.ninja ${types} overview in the newest poe2 pass${downloading ? ': the first PoE2 pass is still downloading' : ''}`,
      },
    };
  }
  return {
    ok: true,
    value: {
      hit: null,
      warning: `poe.ninja lists no ${record.refName} in its newest PoE2 prices`,
    },
  };
};
