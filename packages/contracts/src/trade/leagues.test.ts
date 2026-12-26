// @layer unit. S22 R6, AC6: the trade2 answer schemas parse the PoE1 search, fetch and exchange answers, and PoeLeaguesAnswer the PoE1 leagues list.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '../common/parse.ts';
import { parseTrade2Exchange } from '../trade2/exchange.ts';
import { parseTrade2Fetch } from '../trade2/fetch.ts';
import { parseTrade2Search } from '../trade2/search.ts';
import { parsePoeLeagues } from './leagues.ts';

const FIXTURES = 'packages/contracts/fixtures/trade';

const TapeSchema = z.looseObject({ body: z.string() });

/** A tape's answer body as JSON. */
const bodyOf = (name: string): unknown => {
  const file = `${FIXTURES}/${name}`;
  const tape = parseJson(readFixture(file), TapeSchema, file);
  if (!tape.ok) {
    throw new Error(`${file} is not a tape`);
  }
  const body = parseJson(tape.value.body, z.unknown(), `${file} body`);
  if (!body.ok) {
    throw new Error(`${file} body is not JSON`);
  }
  return body.value;
};

const LeaguesBody = z.array(z.looseObject({ id: z.string(), category: z.unknown() }));

describe('PoE1 trade answers', () => {
  it('the trade2 search, fetch and exchange schemas accept the PoE1 answers and PoeLeaguesAnswer accepts the leagues answer with its order and unknown members kept, and a league without id or a number in rules[0].id is refused naming the path', () => {
    expect(parseTrade2Search(bodyOf('poe1-search.json')).ok).toBe(true);
    expect(parseTrade2Fetch(bodyOf('poe1-fetch.json')).ok).toBe(true);
    expect(parseTrade2Exchange(bodyOf('poe1-exchange.json')).ok).toBe(true);

    const raw = LeaguesBody.parse(bodyOf('poe1-leagues.json'));
    const parsed = parsePoeLeagues(raw);
    expect(parsed.ok && Array.isArray(parsed.value)).toBe(true);
    expect(parsed).toEqual({ ok: true, value: raw });
    expect(raw.map((league) => league.id)).toEqual([
      'Mercenaries',
      'Hardcore Mercenaries',
      'SSF Mercenaries',
      'Standard',
      'Hardcore',
      'Mercenaries Event',
    ]);

    const [first, second, ...rest] = raw;
    const noId = [
      Object.fromEntries(Object.entries(first ?? {}).filter(([k]) => k !== 'id')),
      second,
      ...rest,
    ];
    const numericRule = [first, { ...second, rules: [{ id: 7 }] }, ...rest];
    const pathsOf = (value: unknown): unknown => {
      const result = parsePoeLeagues(value);
      return result.ok ? 'ok' : result.error.issues.map((issue) => issue.path);
    };
    expect(pathsOf(noId)).toEqual([[0, 'id']]);
    expect(pathsOf(numericRule)).toEqual([[1, 'rules', 0, 'id']]);
  });
});
