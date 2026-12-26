// @layer unit. S13 R28, R31, AC31: ladder-pure.json section countOracle, members stripped and bodies.
import { parseJsonText, Trade2SearchBodySchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadLadderPure } from '../testing/old-pricer/ladder-pure.ts';
import { countOracleBody, strippedTradeId } from './body.ts';

const SectionSchema = z.looseObject({
  stripped: z.array(z.looseObject({ name: z.string(), id: z.string(), expected: z.string() })),
  bodies: z.array(
    z.looseObject({
      name: z.string(),
      requestText: z.string(),
      fillIds: z.array(z.string()),
      expected: z.looseObject({ bodyText: z.string() }).nullable(),
    }),
  ),
});

const section = () =>
  SectionSchema.parse(loadLadderPure().sections.find((s) => s.section === 'countOracle'));

const json = (text: string): unknown => {
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    throw new Error(`not JSON: ${text.slice(0, 80)}`);
  }
  return parsed.value;
};

const RecordSchema = z.record(z.string(), z.unknown());

/** A case body as M1 sends it: the vectors leave out `status` and `sort` where the fold does not read them. */
const asSent = (value: unknown): unknown => {
  const body = RecordSchema.parse(value);
  const query = RecordSchema.parse(body['query'] ?? {});
  return {
    ...body,
    query: { status: { option: 'securable' }, ...query },
    sort: body['sort'] ?? { price: 'asc' },
  };
};

describe('count oracle body', () => {
  it('every ladder-pure.json countOracle stripped case answers its expected id, and every bodies case folds its requestText and fillIds into the expected body text or answers none, a disabled fill term staying in the core group and a trailing count group riding through', () => {
    const { stripped, bodies } = section();
    expect(stripped.length).toBeGreaterThan(0);
    for (const c of stripped) {
      expect(strippedTradeId(c.id), c.name).toBe(c.expected);
    }
    expect(bodies.length).toBeGreaterThan(0);
    for (const c of bodies) {
      const request = Trade2SearchBodySchema.parse(asSent(json(c.requestText)));
      const before = JSON.stringify(request);
      const answer = countOracleBody(request, new Set(c.fillIds));
      expect(answer === null ? null : json(answer.text), c.name).toEqual(
        c.expected === null ? null : asSent(json(c.expected.bodyText)),
      );
      expect(answer === null ? null : json(JSON.stringify(answer.body)), c.name).toEqual(
        answer === null ? null : json(answer.text),
      );
      // The caller's request is the one the walk goes on from: never touched.
      expect(JSON.stringify(request), c.name).toBe(before);
    }
  });
});
