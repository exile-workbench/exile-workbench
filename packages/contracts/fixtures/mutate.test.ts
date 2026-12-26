// @layer unit. The mutation kit (S1 R25): runCase passes a parsing fixture and a mutation refused at its path, and reports every other row as not passing.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { LeagueIdSchema } from '../src/common/ids.ts';
import { parseWith } from '../src/common/parse.ts';
import { runCase, type SchemaCase } from './mutate.ts';

const R1 = 'packages/contracts/fixtures/trade2/r1.json#/body';

// A tiny leagues schema over Task 1's r1.json: six leagues, each strict, the root loose.
const leaguesSchema = z.looseObject({
  result: z
    .array(z.strictObject({ id: LeagueIdSchema, realm: z.string(), text: z.string() }))
    .max(6),
});

const leaguesCase = (mutations: SchemaCase['mutations']): SchemaCase => ({
  name: 'Leagues',
  schema: leaguesSchema,
  parse: (raw) => parseWith(leaguesSchema, 'Leagues', raw),
  fixtures: [{ file: R1, label: 'r1' }],
  mutations,
});

const verdicts = (schemaCase: SchemaCase): Record<string, boolean> =>
  Object.fromEntries(runCase(schemaCase).map((row) => [`${row.row}:${row.label}`, row.passed]));

describe('runCase', () => {
  it('r1 parses, and delete id, a numeric realm, an unknown member and a seventh league fail at or above their path', () => {
    const schemaCase = leaguesCase([
      { fixture: 'r1', label: 'delete id', path: ['result', 0, 'id'], op: 'delete' },
      { fixture: 'r1', label: 'realm 1', path: ['result', 2, 'realm'], op: 'set', value: 1 },
      { fixture: 'r1', label: 'league ..', path: ['result', 5, 'id'], op: 'set', value: '..' },
      { fixture: 'r1', label: 'unknown member', path: ['result', 1, 'extra'], op: 'set', value: 0 },
      {
        fixture: 'r1',
        label: 'seventh league',
        path: ['result', 6],
        op: 'set',
        value: { id: 'Seven', realm: 'poe2', text: 'Seven' },
      },
    ]);
    expect(verdicts(schemaCase)).toEqual({
      'fixture:r1': true,
      'mutation:delete id': true,
      'mutation:realm 1': true,
      'mutation:league ..': true,
      'mutation:unknown member': true,
      'mutation:seventh league': true,
    });
  });

  it('a mutation the loose root accepts is reported as NOT failing', () => {
    const rows = runCase(
      leaguesCase([{ fixture: 'r1', label: 'root extra', path: ['extra'], op: 'set', value: 1 }]),
    );
    expect(rows.map((row) => [row.label, row.passed, row.detail])).toEqual([
      ['r1', true, 'parsed'],
      ['root extra', false, 'the mutated value parsed'],
    ]);
  });

  it('a refusal at another path does not count for the mutated path', () => {
    const elsewhere = leaguesSchema.superRefine((value, ctx) => {
      const first: string | undefined = value.result[0]?.id;
      if (first !== 'Forbidden Rites') {
        ctx.addIssue({ code: 'custom', message: 'first league moved', path: ['first'] });
      }
    });
    const rows = runCase({
      name: 'Elsewhere',
      schema: elsewhere,
      parse: (raw) => parseWith(elsewhere, 'Elsewhere', raw),
      fixtures: [{ file: R1, label: 'r1' }],
      mutations: [
        { fixture: 'r1', label: 'rename', path: ['result', 0, 'id'], op: 'set', value: 'X' },
      ],
    });
    expect(rows[1]?.passed).toBe(false);
    expect(rows[1]?.detail).toMatch(/^refused elsewhere: \["first"\] first league moved$/);
  });

  it('a refusal at the parent counts for a changed member but not for an added unknown member', () => {
    const atParent = runCase({
      name: 'AtParent',
      schema: leaguesSchema,
      parse: () => ({
        ok: false,
        error: {
          kind: 'contract',
          schema: 'AtParent',
          issues: [{ path: ['result', 1], message: 'p' }],
        },
      }),
      fixtures: [{ file: R1, label: 'r1' }],
      mutations: [
        { fixture: 'r1', label: 'realm 1', path: ['result', 1, 'realm'], op: 'set', value: 1 },
        { fixture: 'r1', label: 'unknown', path: ['result', 1, 'extra'], op: 'set', value: 0 },
      ],
    });
    expect(atParent.slice(1).map((row) => [row.label, row.passed])).toEqual([
      ['realm 1', true],
      ['unknown', false],
    ]);
  });

  it('a fixture the schema refuses is reported as NOT passing', () => {
    const strictRoot = z.strictObject({ other: z.string() });
    const rows = runCase({
      name: 'Wrong',
      schema: strictRoot,
      parse: (raw) => parseWith(strictRoot, 'Wrong', raw),
      fixtures: [{ file: R1, label: 'r1' }],
      mutations: [],
    });
    expect(rows.map((row) => row.passed)).toEqual([false]);
  });

  it('a broken table throws: an unknown fixture label, a missing member, a set without a value', () => {
    expect(() =>
      runCase(leaguesCase([{ fixture: 'r9', label: 'x', path: ['result'], op: 'delete' }])),
    ).toThrow(/unknown fixture r9/);
    expect(() =>
      runCase(leaguesCase([{ fixture: 'r1', label: 'x', path: ['nope', 'id'], op: 'delete' }])),
    ).toThrow(/no member nope/);
    expect(() =>
      runCase(leaguesCase([{ fixture: 'r1', label: 'x', path: ['result'], op: 'set' }])),
    ).toThrow(/sets no value/);
  });
});
