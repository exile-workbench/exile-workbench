// @layer unit. S1 R23: the bank route bodies read the old record defaults and refuse bad members at their paths, the answers are strict.
import { describe, expect, it } from 'vitest';
import {
  bankGrantAnswerCase,
  bankGrantRequestCase,
  bankObserveAnswerCase,
  bankObserveRequestCase,
  bankRouteRefusalCase,
} from '../../fixtures/bank.cases.ts';
import { runCase, type SchemaCase } from '../../fixtures/mutate.ts';
import { parseBankGrantRequest, parseBankObserveRequest } from './routes.ts';

const verdicts = (schemaCase: SchemaCase): Record<string, boolean> =>
  Object.fromEntries(runCase(schemaCase).map((row) => [`${row.row}:${row.label}`, row.passed]));

describe('bank routes', () => {
  it('observe-429 and grant-click pass, a bare family search reads origin empty, status 0 and headers empty, and headers null, family trade and priority agent fail at their paths', () => {
    expect({
      observe: verdicts(bankObserveRequestCase),
      grant: verdicts(bankGrantRequestCase),
      bare: parseBankObserveRequest({ family: 'search' }),
    }).toEqual({
      observe: {
        'fixture:observe-429': true,
        'mutation:headers null': true,
        'mutation:family trade': true,
        'mutation:status 429.5': true,
        'mutation:unknown member': true,
      },
      grant: {
        'fixture:grant-click': true,
        'mutation:priority agent': true,
        'mutation:family trade': true,
        'mutation:unknown member': true,
      },
      bare: { ok: true, value: { family: 'search', origin: '', status: 0, headers: {} } },
    });
  });

  it('a priority word in any case parses lower-cased, an absent one reads click', () => {
    expect([
      parseBankGrantRequest({ family: 'fetch', priority: 'Interactive' }),
      parseBankGrantRequest({ family: 'fetch' }),
    ]).toEqual([
      { ok: true, value: { family: 'fetch', origin: '', priority: 'interactive' } },
      { ok: true, value: { family: 'fetch', origin: '', priority: 'click' } },
    ]);
  });

  it('an unknown member of either request body is refused', () => {
    expect([
      parseBankGrantRequest({ family: 'fetch', extra: 1 }).ok,
      parseBankObserveRequest({ family: 'search', extra: 1 }).ok,
    ]).toEqual([false, false]);
  });

  it('the observe and grant answers and the refusal pass and their mutations fail at their paths', () => {
    expect({
      ...verdicts(bankObserveAnswerCase),
      ...verdicts(bankGrantAnswerCase),
      ...verdicts(bankRouteRefusalCase),
    }).toEqual({
      'fixture:observe-429 answer': true,
      'mutation:burned -1': true,
      'mutation:observed unknown member': true,
      'fixture:grant-click answer': true,
      'mutation:waitMs -1': true,
      'mutation:granted unknown member': true,
      'fixture:grant-click refusal': true,
      'mutation:error other': true,
      'mutation:ok true': true,
    });
  });
});
