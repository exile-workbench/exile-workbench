// @layer unit. The stamp judge against the copied old-pricer fixture (S12a AC20, AC25, AC26): every judge, anomaly and evidence case.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  anomaliesOf,
  COLLAPSE_REBASE_POLLS,
  evidenceOf,
  judgeShopPoll,
  STALE_BASELINE_MS,
} from './judge.ts';

const FIXTURE = 'apps/daemon/src/modules/shop-watch/fixtures/shop-stamp.json';

const CollapseSchema = z.object({ total: z.number(), polls: z.number() }).nullable();
const DecisionSchema = z.object({
  refusal: z.string().nullable(),
  baseline: z.boolean(),
  collapse: CollapseSchema,
  delist: z.boolean(),
});
const PreviousSchema = z.object({
  completeAt: z.number(),
  total: z.number(),
  prevCompleteAt: z.number().optional(),
});
const FixtureSchema = z.looseObject({
  collapseRebasePolls: z.number(),
  staleBaselineMs: z.number(),
  cases: z.array(
    z.object({
      name: z.string(),
      seen: z.number(),
      total: z.number().nullable(),
      previous: PreviousSchema.nullable(),
      lastObserved: z.number().nullable(),
      collapse: CollapseSchema,
      at: z.number(),
      decision: DecisionSchema,
    }),
  ),
  anomaly: z.array(
    z.object({
      name: z.string(),
      seen: z.number(),
      total: z.number().nullable(),
      sold: z.number(),
      lastObserved: z.number().nullable(),
      anomaly: z.string().nullable(),
    }),
  ),
  evidence: z.array(
    z.object({
      name: z.string(),
      seen: z.number(),
      total: z.number(),
      searched: z.number(),
      resolved: z.number(),
      baseline: PreviousSchema,
      evidence: z.string(),
    }),
  ),
});

const fixture = (): z.infer<typeof FixtureSchema> => {
  const parsed = parseJson(readFixture(FIXTURE), FixtureSchema, FIXTURE);
  if (!parsed.ok) {
    throw new Error(`${FIXTURE} does not parse`);
  }
  return parsed.value;
};

const RecordSchema = z.record(z.string(), z.unknown());
const objectOf = (text: string): Record<string, unknown> => {
  const parsed = parseJson(text, RecordSchema, 'evidence');
  if (!parsed.ok) {
    throw new Error('evidence is not a JSON object');
  }
  return parsed.value;
};

// The fold is the test's (R19): the old text has a long dash, ours an ASCII hyphen.
const folded = (text: string | null): string | null => text?.replaceAll('—', '-') ?? null;

describe('stamp judge contract', () => {
  it('each of the 26 cases of shop-stamp.json answers the case decision, the long dash of the collapse text folded to -', () => {
    const f = fixture();
    expect(f.cases).toHaveLength(26);
    expect(f.collapseRebasePolls).toBe(COLLAPSE_REBASE_POLLS);
    expect(f.staleBaselineMs).toBe(STALE_BASELINE_MS);
    for (const c of f.cases) {
      const decision = judgeShopPoll({
        seen: c.seen,
        total: c.total,
        baseline:
          c.previous === null ? null : { ts: c.previous.completeAt, total: c.previous.total },
        lastObserved: c.lastObserved,
        collapse: c.collapse,
        nowMs: c.at,
      });
      expect(decision, c.name).toEqual({ ...c.decision, refusal: folded(c.decision.refusal) });
    }
  });

  it('each of the 11 anomaly cases warns exactly when the case says, and a delist stamping 30 of 100 seen answers mass-delist', () => {
    const f = fixture();
    expect(f.anomaly).toHaveLength(11);
    for (const c of f.anomaly) {
      const kinds = anomaliesOf({
        seen: c.seen,
        total: c.total,
        stamped: c.sold,
        lastObserved: c.lastObserved,
        delist: false,
      });
      let expected: string | null = null;
      if (c.anomaly?.startsWith('mass stamp') === true) {
        expected = 'mass-stamp';
      } else if (c.anomaly?.startsWith('total collapsed') === true) {
        expected = 'collapsed-total';
      }
      expect(kinds[0] ?? null, c.name).toBe(expected);
    }
    expect(
      anomaliesOf({ seen: 100, total: 100, stamped: 30, lastObserved: 100, delist: true }),
    ).toEqual(['mass-stamp', 'mass-delist']);
    expect(
      anomaliesOf({ seen: 100, total: 100, stamped: 20, lastObserved: 100, delist: true }),
    ).toEqual([]);
  });

  it('each of the 4 evidence cases mapped completeAt to ts, prevCompleteAt to prevTs and a pollId added equals the fixture members, and a stamping poll evidence parses to R25 keys in order', () => {
    const f = fixture();
    expect(f.evidence).toHaveLength(4);
    for (const [index, c] of f.evidence.entries()) {
      const pollId = 100 + index;
      const text = evidenceOf({
        seen: c.seen,
        total: c.total,
        searched: c.searched,
        resolved: c.resolved,
        baseline: {
          pollId,
          ts: c.baseline.completeAt,
          total: c.baseline.total,
          prevTs: c.baseline.prevCompleteAt ?? null,
        },
      });
      const old = objectOf(c.evidence);
      const oldBaseline = z.record(z.string(), z.unknown()).parse(old['baseline']);
      const renamed = {
        ...old,
        baseline: {
          pollId,
          ts: oldBaseline['completeAt'],
          total: oldBaseline['total'],
          ...(oldBaseline['prevCompleteAt'] === undefined
            ? {}
            : { prevTs: oldBaseline['prevCompleteAt'] }),
        },
      };
      const parsed = objectOf(text);
      expect(parsed, c.name).toEqual(renamed);
      expect(Object.keys(parsed)).toEqual(['seen', 'total', 'searched', 'resolved', 'baseline']);
      expect(Object.keys(z.record(z.string(), z.unknown()).parse(parsed['baseline']))).toEqual(
        c.baseline.prevCompleteAt === undefined
          ? ['pollId', 'ts', 'total']
          : ['pollId', 'ts', 'total', 'prevTs'],
      );
    }
  });
});
