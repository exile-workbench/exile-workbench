// @layer unit. S8 Task 8 (R19, AC21): the refusal texts of a missing view, against S1's page fixture.
import { readFixture } from '@exile-workbench/config/testing';
import { LeagueIdSchema, parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { refusalOfMissingView } from './refusal.ts';
import type { NinjaView } from './types.ts';
import { buildNinjaView } from './view.ts';

const LEAGUE = LeagueIdSchema.parse('Forbidden Rites');
const WALL_MS = 1_800_000_000_000;

const errorCase = z.object({ response: z.object({ error: z.string() }) });
const PageErrorsSchema = z.object({
  errors: z.object({ noRates: errorCase, storeUnavailable: errorCase }),
});

const pageErrors = (): { noRates: string; storeUnavailable: string } => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/price/page-price-item-poe2.json'),
    PageErrorsSchema,
    'page-price-item-poe2',
  );
  if (!parsed.ok) {
    throw new Error(
      `page-price-item-poe2.json does not parse: ${JSON.stringify(parsed.error.issues)}`,
    );
  }
  const { noRates, storeUnavailable } = parsed.value.errors;
  return { noRates: noRates.response.error, storeUnavailable: storeUnavailable.response.error };
};

const view = (over: Partial<Parameters<typeof buildNinjaView>[0]>): NinjaView =>
  buildNinjaView({
    league: LEAGUE,
    newestRow: null,
    heldCurrency: null,
    enabled: true,
    storeReason: null,
    fill: { state: 'idle', waitMs: null },
    wallMs: WALL_MS,
    ...over,
  });

const refusalOf = (v: NinjaView): ReturnType<typeof refusalOfMissingView> => {
  if (v.kind !== 'missing') {
    throw new Error('the view is ready');
  }
  return refusalOfMissingView(v);
};

const textOf = (v: NinjaView): string => {
  const refusal = refusalOf(v);
  return 'text' in refusal ? refusal.text : '';
};

describe('refusal', () => {
  it('no-pass ends with the errors.noRates text of page-price-item-poe2.json, a fill with 20000 ms left says ready in about 50 s, store-unavailable keeps the storeReason', () => {
    const errors = pageErrors();
    const noPass = refusalOf(view({}));
    expect(noPass).toMatchObject({ reason: 'no-rates', missing: ['divine', 'exalted'] });
    expect(errors.noRates.endsWith(textOf(view({})))).toBe(true);
    expect(textOf(view({}))).toMatch(/^no fresh poe2 rates/);

    expect(textOf(view({ fill: { state: 'under-way', waitMs: 20_000 } }))).toBe(
      'no fresh poe2 rates (divine, exalted): PoE2 rates are downloading, ready in about 50 s',
    );
    // A hold already over still waits the 30 s download, rounded up.
    expect(textOf(view({ fill: { state: 'under-way', waitMs: -5000 } }))).toMatch(/about 30 s$/);
    expect(textOf(view({ fill: { state: 'under-way', waitMs: 20_001 } }))).toMatch(/about 51 s$/);

    // Review W1 (amendment 11.12.2026): a league poe.ninja does not list yet says so, not "downloading".
    expect(textOf(view({ fill: { state: 'unlisted', waitMs: 120_000 } }))).toBe(
      'no fresh poe2 rates (divine, exalted): poe.ninja does not list the league yet, asked again every 5 min',
    );

    const unavailable = refusalOf(view({ storeReason: 'connection refused' }));
    expect(unavailable.reason).toBe('store-unavailable');
    const unavailableText = 'text' in unavailable ? unavailable.text : '';
    expect(unavailableText).toBe('the poe2 archive is unavailable: connection refused');
    expect(errors.storeUnavailable.endsWith(unavailableText)).toBe(true);

    // The other reasons' words (R19), and no-league stays S1's own refusal.
    const why = (v: NinjaView): string =>
      textOf(v).replace(/^no fresh poe2 rates \(divine, exalted\): /, '');
    expect(why(view({ newestRow: { id: 1, firstDownloadMs: WALL_MS, table: null } }))).toBe(
      'the newest PoE2 pass does not read',
    );
    expect(why(view({ enabled: false }))).toBe('poe.ninja downloads are off');
    expect(refusalOf(view({ league: null }))).toEqual({ reason: 'no-league' });
  });
});
