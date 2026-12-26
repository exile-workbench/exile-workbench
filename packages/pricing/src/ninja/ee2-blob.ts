// ee2Blob (S17 R19, R25, R29, D-S17-6): EE2's `overviewData.json` written from a stored pass payload and its price table.
// The page never parses the whole text, it cuts it by substring (`EP:264-282`, `EP:471-522`), so three spellings are the
// contract: the rates run from the first `{"rates":` to the first `"}`, a block starts at `{"type":"`, and a line starts
// at `{"name":<n>,"variant":<v>,"primaryValue":` and ends at its first `}}`: `sparkline` is always its last member and no
// other object sits inside a line. Every value is written by `JSON.stringify`, member order is the wire order.
import {
  NinjaPassSchema,
  isUniqueType,
  parseJson,
  type NinjaExchangeOverview,
  type NinjaExchangeType,
  type NinjaPass,
  type NinjaPriceTable,
  type NinjaStashOverview,
  type NinjaUniqueType,
  type Result,
} from '@exile-workbench/contracts';
import { exchangeInDivines, isExaltedQuoted, passInDivines } from './rebase.ts';
import { isThinLine, isThinUniqueLine } from './thin.ts';

/** `no-rate`: the payload holds an exalted-quoted body but the table names no re-base rate to read it at. */
export type Ee2BlobFailure = { readonly reason: 'not-a-pass' | 'no-currency' | 'no-rate' };

type Entry = NinjaPass['overviews'][number];
type ExchangeEntry = { readonly type: NinjaExchangeType; readonly overview: NinjaExchangeOverview };
type UniqueEntry = { readonly type: NinjaUniqueType; readonly overview: NinjaStashOverview };
type ExchangeLine = NinjaExchangeOverview['lines'][number];
type StashLine = NinjaStashOverview['lines'][number];

// Members a line writes itself, never copied from poe.ninja's line.
const OWN_MEMBERS: readonly string[] = [
  'name',
  'primaryValue',
  'detailsId',
  'thin',
  'sparkline',
] as const;

const member = (key: string, value: unknown): string =>
  `${JSON.stringify(key)}:${JSON.stringify(value)}`;

const isScalar = (value: unknown): boolean =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Always last: `totalChange` the number or null, each `data` point a number or null, `[]` with no trend. */
const sparklineOf = (trend: unknown): string => {
  const change = isRecord(trend) ? trend['totalChange'] : undefined;
  const data: unknown = isRecord(trend) ? trend['data'] : undefined;
  const points: readonly unknown[] = Array.isArray(data) ? data : [];
  const values = points.map((p) => (typeof p === 'number' ? p : null));
  return `"sparkline":{${member('totalChange', typeof change === 'number' ? change : null)},${member('data', values)}}`;
};

const lineText = ({
  parts,
  thin,
  trend,
}: {
  readonly parts: readonly string[];
  readonly thin: boolean;
  readonly trend: unknown;
}): string => `{${[...parts, ...(thin ? ['"thin":true'] : []), sparklineOf(trend)].join(',')}}`;

/** An exchange line whose id names an item with a string name, and whose value is a number. */
const exchangeLines = ({ type, overview }: ExchangeEntry): string[] => {
  const items = new Map((overview.items ?? []).map((item) => [item.id, item]));
  return overview.lines.flatMap((line: ExchangeLine) => {
    const item = items.get(line.id);
    const value = line.primaryValue;
    if (item === undefined || typeof item.name !== 'string' || typeof value !== 'number') {
      return [];
    }
    const others = Object.entries(line)
      .filter(([key, v]) => !OWN_MEMBERS.includes(key) && isScalar(v))
      .map(([key, v]) => member(key, v));
    const parts = [
      member('name', item.name),
      member('primaryValue', value),
      member('detailsId', typeof item.detailsId === 'string' ? item.detailsId : ''),
      ...others,
    ];
    return [lineText({ parts, thin: isThinLine(type, line), trend: line.sparkline })];
  });
};

const listingCountOf = (count: number | undefined): number | null =>
  count !== undefined && Number.isInteger(count) && count >= 0 ? count : null;

/** A unique line R7 keeps by name and base, with any number value: the identified item's price (R29). */
const uniqueLines = ({ type, overview }: UniqueEntry): string[] => {
  const byBase = type !== 'UniqueFlasks';
  return overview.lines.flatMap((line: StashLine) => {
    const { name, baseType, primaryValue: value, listingCount } = line;
    if (name === undefined || typeof value !== 'number' || (byBase && baseType === undefined)) {
      return [];
    }
    const parts = [
      member('name', name),
      ...(byBase ? [member('variant', baseType)] : []),
      member('primaryValue', value),
      member('detailsId', typeof line.detailsId === 'string' ? line.detailsId : ''),
      ...(typeof listingCount === 'number' ? [member('listingCount', listingCount)] : []),
    ];
    return [
      lineText({
        parts,
        thin: isThinUniqueLine(listingCountOf(listingCount)),
        trend: line.sparkLine,
      }),
    ];
  });
};

const isUniqueEntry = (entry: Entry): entry is UniqueEntry => isUniqueType(entry.type);

const blockOf = (entry: Entry): string => {
  const lines = isUniqueEntry(entry) ? uniqueLines(entry) : exchangeLines(entry);
  return `{${member('type', entry.type)},"lines":[${lines.join(',')}]}`;
};

/** Currency's number rates in their order, chaos and exalted at the table's guarded value when it holds one. */
const coreOf = (currency: NinjaExchangeOverview, table: NinjaPriceTable): string => {
  const guarded = new Map<string, number>([
    ...(table.core?.chaos === undefined ? [] : [['chaos', table.divineChaos] as const]),
    ...(table.core?.exalted === undefined ? [] : [['exalted', table.exaltedPerDivine] as const]),
  ]);
  const rates = Object.entries(currency.core?.rates ?? {})
    .filter(([, rate]) => typeof rate === 'number')
    .map(([name, rate]) => member(name, guarded.get(name) ?? rate));
  const secondary = currency.core?.secondary ?? '';
  return `{"rates":{${rates.join(',')}},"primary":"divine",${member('secondary', secondary)}}`;
};

export const ee2Blob = (input: {
  readonly payload: string;
  readonly table: NinjaPriceTable;
}): Result<string, Ee2BlobFailure> => {
  const pass = parseJson(input.payload, NinjaPassSchema, 'NinjaPass');
  if (!pass.ok) {
    return { ok: false, error: { reason: 'not-a-pass' } };
  }
  const overviews: readonly Entry[] = pass.value.overviews;
  const currency = overviews.find(
    (entry): entry is ExchangeEntry => entry.type === 'Currency' && !isUniqueEntry(entry),
  );
  if (currency === undefined) {
    return { ok: false, error: { reason: 'no-currency' } };
  }
  // S37 R11, review C1: the blob says divines, so an exalted-quoted body is re-based at the rate the table was derived
  // at (its guarded `rebased.exaltedPerDivine`), never at a rate re-read from the payload, and never written raw.
  const exaltedPerDivine = input.table.rebased?.exaltedPerDivine;
  if (exaltedPerDivine === undefined) {
    if (overviews.some((entry) => isExaltedQuoted(entry.overview))) {
      return { ok: false, error: { reason: 'no-rate' } };
    }
  }
  const read =
    exaltedPerDivine === undefined ? overviews : passInDivines(overviews, exaltedPerDivine);
  const blocks = read.map(blockOf);
  const core =
    exaltedPerDivine === undefined
      ? currency.overview
      : exchangeInDivines(currency.overview, exaltedPerDivine);
  return {
    ok: true,
    value: `{"core":${coreOf(core, input.table)},"overviews":[${blocks.join(',')}]}`,
  };
};
