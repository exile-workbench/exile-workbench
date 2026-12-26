// The PriceAnswer case table (S1 R13, R16, AC13, AC16): every page-price-item-poe2 case response, and the rows each refused at its path.
import { parsePriceAnswer, PriceAnswerSchema } from '../src/price/answer.ts';
import type { FixtureRef, MutationRow, SchemaCase } from './mutate.ts';
import { PAGE_PRICE_FILE } from './price-request.cases.ts';

/** The 13 cases of `page-price-item-poe2.json`, each answered 200. */
export const PAGE_ANSWER_CASES = [
  'ringExalted',
  'ringHeldRates',
  'ringChaos',
  'ringDivine',
  'ringTenthChaos',
  'ringSubStepChaos',
  'staleBand',
  'thinAnchor',
  'noMarket',
  'uncutGemExchange',
  'thinExchange',
  'currencyStack',
  'replayed',
] as const;

/** The `shape` members marked true: every answer carries each one. */
export const ANSWER_REQUIRED_MEMBERS = [
  'ok',
  'league',
  'game',
  'status',
  'price',
  'divine',
  'rates',
  'ratesFrom',
  'basis',
  'band',
  'floor',
  'comparables',
  'queryId',
  'rung',
  'spend',
  'cached',
  'ageMinutes',
  'form',
  'warnings',
  'shown',
] as const;

/** The repo path of one case's response, for readFixture's callers and the case table. */
export const answerFile = (label: string): string => `${PAGE_PRICE_FILE}#/cases/${label}/response`;

const answerRef = (label: string): FixtureRef => ({ file: answerFile(label), label });

const ring = (row: Omit<MutationRow, 'fixture'>): MutationRow => ({
  fixture: 'ringExalted',
  ...row,
});

/** The R16 rows of AC16: each breaks one cross-member rule of an otherwise valid answer. */
export const ANSWER_R16_ROWS: readonly MutationRow[] = [
  {
    fixture: 'replayed',
    label: 'replayed with spend.searches 1',
    path: ['spend', 'searches'],
    op: 'set',
    value: 1,
  },
  {
    fixture: 'ringChaos',
    label: 'ringChaos aged 5 uncached',
    path: ['ageMinutes'],
    op: 'set',
    value: 5,
  },
  ring({ label: 'ringExalted with thin', path: ['thin'], op: 'set', value: true }),
  {
    fixture: 'ringDivine',
    label: 'ringDivine with band.low above band.high',
    path: ['band', 'low'],
    op: 'set',
    value: 12,
  },
  ring({
    label: 'a partial ringExalted with trash',
    members: { partial: true },
    path: ['trash'],
    op: 'set',
    value: true,
  }),
] as const;

export const priceAnswerCases: readonly SchemaCase[] = [
  {
    name: 'PriceAnswer',
    schema: PriceAnswerSchema,
    parse: parsePriceAnswer,
    fixtures: PAGE_ANSWER_CASES.map(answerRef),
    mutations: [
      ...ANSWER_REQUIRED_MEMBERS.map((member) =>
        ring({ label: `delete ${member}`, path: [member], op: 'delete' }),
      ),
      ring({ label: 'spend.searches 15', path: ['spend', 'searches'], op: 'set', value: 15 }),
      ...ANSWER_R16_ROWS,
    ],
  },
] as const;
