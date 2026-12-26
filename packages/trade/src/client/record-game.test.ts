// @layer unit. S25 R12: the archive record carries the call's game, poe2 when the caller names none (every M2 caller).
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { buildRecord, type RecordInput } from './record.ts';

const inputFor = (game: RecordInput['game']): RecordInput => ({
  ...(game === undefined ? {} : { game }),
  id: 'r1',
  ts: 1_793_016_000_000,
  durationMs: 12,
  kind: 'leagues',
  identity: 'own-1',
  priority: 'click',
  origin: 'test',
  league: LeagueIdSchema.parse('Mercenaries'),
  queryId: null,
  parentId: null,
  chunk: null,
  request: { method: 'GET', path: '/api/leagues', body: null },
  requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
  answer: { read: 'body', status: 200, headers: {}, body: new TextEncoder().encode('{}') },
  outcome: 'ok',
});

describe('trade record game', () => {
  it('a poe1 call builds a poe1 record, a poe2 call a poe2 record, and a call naming no game a poe2 record', () => {
    expect(
      [inputFor('poe1'), inputFor('poe2'), inputFor(undefined)].map(
        (input) => buildRecord(input).game,
      ),
    ).toEqual(['poe1', 'poe2', 'poe2']);
  });
});
