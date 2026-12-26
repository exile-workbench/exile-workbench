// @layer unit. S1 R9 / AC9: the recorded exchange and leagues answers pass, and a bad stock or an array result fails at its path.
import { describe, expect, it } from 'vitest';
import { trade2DataAnswerCase } from '../../fixtures/trade2-data.cases.ts';
import {
  trade2ExchangeAnswerCase,
  trade2LeaguesAnswerCase,
} from '../../fixtures/trade2-exchange.cases.ts';
import { runCase } from '../../fixtures/mutate.ts';
import { parseTrade2Data } from './data.ts';
import { parseTrade2Exchange } from './exchange.ts';
import { parseTrade2Leagues } from './leagues.ts';

const offer = (stock: unknown): Readonly<Record<string, unknown>> => ({
  exchange: { currency: 'divine', amount: 1 },
  item: { currency: 'exalted', amount: 100, stock, id: 'a1' },
});

const answer = (stock: unknown): Readonly<Record<string, unknown>> => ({
  id: 'q1',
  result: {
    a1: {
      id: 'a1',
      item: null,
      listing: { indexed: '2026-10-16T14:08:57+00:00', offers: [offer(stock)] },
    },
  },
  total: 1,
  complexity: null,
});

describe('exchange and leagues', () => {
  it('the scrubbed r9-E2 body and r1 pass, and a stock of "1" or an array result fails at that path', () => {
    const exchange = runCase(trade2ExchangeAnswerCase);
    expect(exchange.filter((row) => !row.passed)).toEqual([]);
    expect(exchange.map((row) => row.label)).toEqual([
      'r9-E2',
      'stock "1"',
      'result an array',
      'delete id',
      'indexed without an offset',
      'offer currency upper-case',
      'item a string',
      'total 1.5',
      'complexity a string',
      'key of 129 characters',
    ]);
    const leagues = runCase(trade2LeaguesAnswerCase);
    expect(leagues.filter((row) => !row.passed)).toEqual([]);
    expect(leagues.map((row) => row.label)).toEqual([
      'r1',
      'result an object',
      'delete id',
      'id with a slash',
      'realm a number',
    ]);

    expect(parseTrade2Exchange(answer(1950))).toEqual({ ok: true, value: answer(1950) });
    const stock = parseTrade2Exchange(answer('1'));
    expect(stock.ok ? 'parsed' : stock.error.issues[0]?.path).toEqual([
      'result',
      'a1',
      'listing',
      'offers',
      0,
      'item',
      'stock',
    ]);
    const array = parseTrade2Exchange({ ...answer(1), result: [answer(1)] });
    expect(array.ok ? 'parsed' : array.error.issues[0]?.path).toEqual(['result']);
  });

  it('an empty result written as [] (the live 1.0 answer for a pair nobody lists, 11.12.2026) is an empty market', () => {
    expect(parseTrade2Exchange({ id: 'q1', complexity: null, result: [], total: 0 })).toEqual({
      ok: true,
      value: { id: 'q1', complexity: null, result: {}, total: 0 },
    });
  });

  it('an exchange without total and complexity passes, and every answer reads an error body first', () => {
    expect(parseTrade2Exchange({ id: 'q1', result: {} })).toEqual({
      ok: true,
      value: { id: 'q1', result: {} },
    });
    const error = { error: { code: 1, message: 'Resource not found' } };
    const body = {
      ok: true,
      value: { kind: 'trade-error-body', code: 1, message: 'Resource not found' },
    };
    expect(parseTrade2Exchange(error)).toEqual(body);
    expect(parseTrade2Leagues(error)).toEqual(body);
    expect(parseTrade2Data(error)).toEqual(body);
  });

  it('the hand-written data/stats answer passes loose, and a missing or object result fails (X35)', () => {
    expect(runCase(trade2DataAnswerCase).filter((row) => !row.passed)).toEqual([]);
    const raw = { result: [{ id: 'pseudo', entries: [{ id: 'x' }] }], extra: 1 };
    expect(parseTrade2Data(raw)).toEqual({ ok: true, value: raw });
  });
});
