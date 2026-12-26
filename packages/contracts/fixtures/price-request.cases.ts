// Schema cases of S1 R11 and R17: PriceRequest over the page door's requests and PriceRefusal over its errors, each with the reason R17 gives it.
// A page request names its item text by `itemTextFixture` (a file of the old pricer's tests): asPriceRequest stands a text in for it and adds game.
import { parseWith } from '../src/common/parse.ts';
import type { PriceRefusalReason } from '../src/price/refusal.ts';
import { PriceRefusalSchema } from '../src/price/refusal.ts';
import { PriceRequestSchema } from '../src/price/request.ts';
import type { MutationRow, SchemaCase } from './mutate.ts';

export const PAGE_PRICE_FILE = 'packages/contracts/fixtures/price/page-price-item-poe2.json';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A page request as a PriceRequest body: itemTextFixture becomes an itemText, game poe2 is added unless the value names one. */
export const asPriceRequest = (raw: unknown): unknown => {
  if (!isRecord(raw)) {
    return raw;
  }
  const { itemTextFixture, ...rest } = raw;
  const text =
    typeof itemTextFixture === 'string' ? { itemText: `item text of ${itemTextFixture}` } : {};
  return { game: 'poe2', ...text, ...rest };
};

const request = (label: string): { readonly file: string; readonly label: string } => ({
  file: `${PAGE_PRICE_FILE}#/cases/${label}/request`,
  label,
});

export const priceRequestCases: readonly SchemaCase[] = [
  {
    name: 'PriceRequest',
    schema: PriceRequestSchema,
    parse: (raw) => parseWith(PriceRequestSchema, 'PriceRequest', asPriceRequest(raw)),
    fixtures: [
      request('ringExalted'),
      request('ringChaos'),
      { file: `${PAGE_PRICE_FILE}#/errors/notAdvanced/request`, label: 'notAdvanced' },
    ],
    mutations: [
      { fixture: 'ringExalted', label: 'unit deleted', path: ['unit'], op: 'delete' },
      { fixture: 'ringExalted', label: 'unit divine', path: ['unit'], op: 'set', value: 'divine' },
      {
        fixture: 'ringExalted',
        label: 'a league member',
        path: ['league'],
        op: 'set',
        value: 'Standard',
      },
      // S25 R10: poe1 is a game of the union now, so M1's `game poe1` row became a poe2 body with unit `poe1`, refused at the unit.
      {
        fixture: 'ringExalted',
        label: 'unit poe1',
        path: ['unit'],
        op: 'set',
        value: 'poe1',
      },
      {
        fixture: 'ringExalted',
        label: 'refresh a string',
        path: ['refresh'],
        op: 'set',
        value: 'yes',
      },
      {
        fixture: 'ringExalted',
        label: 'unidUnique empty',
        path: ['unidUnique'],
        op: 'set',
        value: '',
      },
      {
        fixture: 'ringExalted',
        label: 'unidUnique 201 characters',
        path: ['unidUnique'],
        op: 'set',
        value: 'u'.repeat(201),
      },
      { fixture: 'notAdvanced', label: 'itemText empty', path: ['itemText'], op: 'set', value: '' },
      { fixture: 'notAdvanced', label: 'itemText deleted', path: ['itemText'], op: 'delete' },
    ],
  },
] as const;

/** The R17 reason of each `errors` case of the page door's test file (AC17). */
export const PAGE_ERROR_REASONS: Readonly<Record<string, PriceRefusalReason>> = {
  unitAbsent: 'bad-request',
  unitUnknown: 'bad-request',
  unknownField: 'bad-request',
  notAdvanced: 'not-advanced',
  kindNotPorted: 'not-ported',
  noMods: 'no-searchable-stat',
  noLeague: 'no-league',
  noRates: 'no-rates',
  storeUnavailable: 'store-unavailable',
} as const;

const refusalMutations: readonly MutationRow[] = [
  { fixture: 'response', label: 'reason unknown', path: ['reason'], op: 'set', value: 'paused' },
  { fixture: 'response', label: 'ok true', path: ['ok'], op: 'set', value: true },
  { fixture: 'response', label: 'error deleted', path: ['error'], op: 'delete' },
  { fixture: 'response', label: 'retryAfterSec 0', path: ['retryAfterSec'], op: 'set', value: 0 },
  {
    fixture: 'response',
    label: 'retryAfterSec 1.5',
    path: ['retryAfterSec'],
    op: 'set',
    value: 1.5,
  },
  { fixture: 'response', label: 'spend an array', path: ['spend'], op: 'set', value: [] },
  { fixture: 'response', label: 'an unknown member', path: ['status'], op: 'set', value: 503 },
] as const;

// One case per errors entry: its response with the R17 reason added (a reason the value names wins, so a mutation reaches it).
const refusalCase = ([label, reason]: readonly [string, PriceRefusalReason]): SchemaCase => ({
  name: `PriceRefusal ${label}`,
  schema: PriceRefusalSchema,
  parse: (raw) =>
    parseWith(PriceRefusalSchema, 'PriceRefusal', isRecord(raw) ? { reason, ...raw } : raw),
  fixtures: [{ file: `${PAGE_PRICE_FILE}#/errors/${label}/response`, label: 'response' }],
  mutations: label === 'noLeague' ? refusalMutations : [],
});

export const priceRefusalCases: readonly SchemaCase[] =
  Object.entries(PAGE_ERROR_REASONS).map(refusalCase);
