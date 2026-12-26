// @layer unit. S8 Task 3: an answer joins a pass only as a valid overview of its type (R7, AC6, AC7).
import { readFixture } from '@exile-workbench/config/testing';
import { NinjaExchangeTypeSchema, parseJson, type NinjaType } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { checkAnswer, type AnswerFailure } from './check-answer.ts';

const CURRENCY = 'packages/pricing/src/ninja/fixtures/poe2-exchange-currency.json';
const CURRENCY_EXALTED = 'packages/pricing/src/ninja/fixtures/poe2-exchange-currency-exalted.json';
const KINDS = 'packages/pricing/src/ninja/fixtures/poe2-exchange-kinds.json';
const FLASKS = 'packages/pricing/src/ninja/fixtures/poe2-stash-unique-flasks.json';
const WEAPONS = 'packages/pricing/src/ninja/fixtures/poe2-stash-unique-weapons.json';

type Json = { [member: string]: unknown };

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The same object, never a copy: the tests mutate a recorded overview in place. */
const asJson = (value: unknown): Json => {
  if (!isJson(value)) {
    throw new Error('not a JSON object');
  }
  return value;
};

const readJson = (path: string): Json => {
  const parsed = parseJson(readFixture(path), z.unknown(), 'fixture');
  if (!parsed.ok) {
    throw new Error(`${path} is no JSON`);
  }
  return asJson(parsed.value);
};

const currency = (): Json => readJson(CURRENCY);
const currencyExalted = (): Json => readJson(CURRENCY_EXALTED);
const breach = (): Json => asJson(readJson(KINDS)['Breach']);
const core = (overview: Json): Json => asJson(overview['core']);
const rates = (overview: Json): Json => asJson(core(overview)['rates']);

const ok200 = (body: Json | string): { status: number; body: string } => ({
  status: 200,
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const failureKind = (
  type: NinjaType,
  answer: { status: number; body: string },
): AnswerFailure['kind'] | 'joined' => {
  const checked = checkAnswer(type, answer);
  return checked.ok ? 'joined' : checked.error.kind;
};

describe('check answer', () => {
  it('a non-Currency type with lines [] and no core joins, lines with core.primary chaos or with no items array fail, and the Currency cases of AC6 (primary chaos, no lines, no exalted, chaos 0, a 404) each fail', () => {
    const empty = checkAnswer('Breach', ok200({ lines: [] }));
    expect(empty).toEqual({ ok: true, value: { lines: [] } });

    // S37 R11: a non-Currency type quoted in exalted joins, the pass re-bases it at its Currency's rate.
    const exalted = breach();
    core(exalted)['primary'] = 'exalted';
    expect(failureKind('Breach', ok200(exalted))).toBe('joined');
    const chaosQuoted = breach();
    core(chaosQuoted)['primary'] = 'chaos';
    expect(checkAnswer('Breach', ok200(chaosQuoted))).toEqual({
      ok: false,
      error: { kind: 'not-divine', primary: 'chaos' },
    });

    const noItems = breach();
    delete noItems['items'];
    expect(failureKind('Breach', ok200(noItems))).toBe('no-items');

    const noCore = breach();
    delete noCore['core'];
    expect(failureKind('Breach', ok200(noCore))).toBe('not-divine');

    const chaos = currency();
    core(chaos)['primary'] = 'chaos';
    expect(failureKind('Currency', ok200(chaos))).toBe('not-divine');

    const noLines = currency();
    noLines['lines'] = [];
    expect(failureKind('Currency', ok200(noLines))).toBe('no-lines');

    const noExalted = currency();
    delete rates(noExalted)['exalted'];
    expect(checkAnswer('Currency', ok200(noExalted))).toEqual({
      ok: false,
      error: { kind: 'no-rate', rate: 'exalted' },
    });

    const chaosZero = currency();
    rates(chaosZero)['chaos'] = 0;
    expect(checkAnswer('Currency', ok200(chaosZero))).toEqual({
      ok: false,
      error: { kind: 'no-rate', rate: 'chaos' },
    });

    expect(checkAnswer('Currency', { status: 404, body: readFixture(CURRENCY) })).toEqual({
      ok: false,
      error: { kind: 'status', status: 404 },
    });
  });

  it('the recorded Currency and every recorded kind join as parsed, Currency needs no items array', () => {
    const recorded = checkAnswer('Currency', ok200(readFixture(CURRENCY)));
    expect(recorded.ok).toBe(true);
    for (const [type, overview] of Object.entries(readJson(KINDS))) {
      expect(failureKind(NinjaExchangeTypeSchema.parse(type), ok200(asJson(overview)))).toBe(
        'joined',
      );
    }
    const bare = currency();
    delete bare['items'];
    expect(failureKind('Currency', ok200(bare))).toBe('joined');
  });

  it('a 200 that is HTML or no overview, any status but 200, and a non-finite or negative rate fail by name', () => {
    expect(failureKind('Currency', ok200('<html>Making sure</html>'))).toBe('not-overview');
    expect(failureKind('Breach', ok200({ core: { primary: 'divine' } }))).toBe('not-overview');
    for (const status of [201, 204, 304, 429, 500]) {
      expect(failureKind('Breach', { status, body: '{"lines":[]}' })).toBe('status');
    }
    const negative = currency();
    rates(negative)['exalted'] = -1;
    expect(failureKind('Currency', ok200(negative))).toBe('no-rate');
    const noRates = currency();
    delete core(noRates)['rates'];
    // Chaos first, as the base did, when a divine-quoted Currency lacks both rates.
    expect(checkAnswer('Currency', ok200(noRates))).toEqual({
      ok: false,
      error: { kind: 'no-rate', rate: 'chaos' },
    });
    const noCore = currency();
    delete noCore['core'];
    expect(failureKind('Currency', ok200(noCore))).toBe('not-divine');
  });

  it('S37 R11: a Currency quoted in exalted joins with a divine row > 0 and a chaos rate > 0, else it fails naming the missing rate', () => {
    expect(failureKind('Currency', ok200(readFixture(CURRENCY_EXALTED)))).toBe('joined');

    const divineLines = (overview: Json): Json[] => {
      const lines = overview['lines'];
      if (!Array.isArray(lines)) {
        throw new Error('no lines');
      }
      return lines.map(asJson);
    };
    const divineRow = (overview: Json): Json => {
      const row = divineLines(overview).find((line) => line['id'] === 'divine');
      if (row === undefined) {
        throw new Error('no divine row');
      }
      return row;
    };
    const noDivineRow = currencyExalted();
    noDivineRow['lines'] = divineLines(noDivineRow).filter((line) => line['id'] !== 'divine');
    const noDivineValue = currencyExalted();
    delete divineRow(noDivineValue)['primaryValue'];
    const divineZero = currencyExalted();
    divineRow(divineZero)['primaryValue'] = 0;
    const divineNegative = currencyExalted();
    divineRow(divineNegative)['primaryValue'] = -400;
    for (const refused of [noDivineRow, noDivineValue, divineZero, divineNegative]) {
      expect(checkAnswer('Currency', ok200(refused))).toEqual({
        ok: false,
        error: { kind: 'no-rate', rate: 'divine' },
      });
    }
    // An infinite divine row cannot be written in JSON: 1e999 reads as Infinity and the schema refuses it.
    expect(
      failureKind('Currency', ok200(readFixture(CURRENCY_EXALTED).replace('400', '1e999'))),
    ).toBe('not-overview');

    const noChaos = currencyExalted();
    delete rates(noChaos)['chaos'];
    expect(checkAnswer('Currency', ok200(noChaos))).toEqual({
      ok: false,
      error: { kind: 'no-rate', rate: 'chaos' },
    });
    // The re-based chaos per divine (chaos per exalted x exalted per divine) must stay finite.
    const chaosOverflow = currencyExalted();
    rates(chaosOverflow)['chaos'] = 1e308;
    expect(checkAnswer('Currency', ok200(chaosOverflow))).toEqual({
      ok: false,
      error: { kind: 'no-rate', rate: 'chaos' },
    });
  });

  it('a non-Currency type with lines [] and any core joins, its own core is never checked', () => {
    expect(failureKind('Verisium', ok200({ core: { primary: 'exalted' }, lines: [] }))).toBe(
      'joined',
    );
  });
});

describe('checkAnswer', () => {
  it('UniqueFlasks answering poe2-stash-unique-flasks.json joins, a unique type with lines quoted in chaos fails not-divine, lines [] joins and a line without name never fails the answer', () => {
    const flasks = checkAnswer('UniqueFlasks', ok200(readFixture(FLASKS)));
    expect(flasks.ok).toBe(true);
    expect(flasks.ok ? flasks.value.lines.length : null).toBe(2);
    expect(failureKind('UniqueWeapons', ok200(readFixture(WEAPONS)))).toBe('joined');

    const chaos = readJson(FLASKS);
    core(chaos)['primary'] = 'chaos';
    expect(checkAnswer('UniqueFlasks', ok200(chaos))).toEqual({
      ok: false,
      error: { kind: 'not-divine', primary: 'chaos' },
    });
    const noCore = readJson(FLASKS);
    delete noCore['core'];
    expect(failureKind('UniqueFlasks', ok200(noCore))).toBe('not-divine');
    // S37 R11: quoted in exalted it joins, the pass re-bases it at its Currency's rate.
    const exalted = readJson(FLASKS);
    core(exalted)['primary'] = 'exalted';
    expect(failureKind('UniqueFlasks', ok200(exalted))).toBe('joined');

    expect(failureKind('UniqueJewels', ok200({ lines: [] }))).toBe('joined');
    expect(failureKind('UniqueJewels', ok200({ core: { primary: 'chaos' }, lines: [] }))).toBe(
      'joined',
    );

    const nameless = readJson(FLASKS);
    const lines = nameless['lines'];
    if (!Array.isArray(lines)) {
      throw new Error('no lines');
    }
    delete asJson(lines[0])['name'];
    delete asJson(lines[1])['primaryValue'];
    expect(failureKind('UniqueFlasks', ok200(nameless))).toBe('joined');
    // A unique answer never needs an items array, and never fails no-items.
    expect(failureKind('UniqueFlasks', ok200(readFixture(FLASKS)))).toBe('joined');
    expect(failureKind('UniqueFlasks', ok200('<html></html>'))).toBe('not-overview');
  });
});
