// @layer module. S22 R7, AC7: a PoE1 trade record lands in its `trade-<kind>` stream under archive\poe1\, a PoE2 record keeps `trade2-<kind>`, through the real store pair on a temp folder.
// eslint-disable-next-line no-restricted-imports -- the test owns a temp data dir and reads the archive files back
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeagueIdSchema, type Game } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openTestStorePair } from '../../testing/create-test-store.ts';
import { filesUnder } from '../../testing/files-under.ts';
import { M1_FOLDERS } from '../../testing/migrated-db.ts';
import type { TradeArchiveRecord } from './types.ts';

const searchRecord = (game: Game, id: string): TradeArchiveRecord => ({
  v: 1,
  id,
  ts: 1_793_016_000_000,
  durationMs: 12,
  game,
  kind: 'search',
  identity: 'own',
  priority: 'click',
  origin: 'test',
  league: LeagueIdSchema.parse(game === 'poe1' ? 'Mercenaries' : 'Fate of the Vaal'),
  queryId: null,
  parentId: null,
  chunk: null,
  method: 'POST',
  url: game === 'poe1' ? '/api/trade/search/Mercenaries' : '/api/trade2/search/poe2/Fate',
  requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
  requestBody: '{"query":{"status":{"option":"securable"}}}',
  status: 200,
  responseHeaders: {},
  body: '{"id":"q1","result":[],"total":0}',
  bodyBase64: null,
  bodyBytes: 33,
  outcome: 'ok',
});

/** Each file under `dir` with its text. */
const contentsUnder = (dir: string): readonly (readonly [string, string])[] =>
  filesUnder(dir).map((file) => [file, readFileSync(join(dir, file), 'utf8')] as const);

describe('archive streams per game', () => {
  const made: string[] = [];
  const closers: (() => Promise<void>)[] = [];

  afterEach(async () => {
    for (const close of closers.splice(0)) {
      await close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a poe1 search record appended through the test store pair lands in archive\\poe1\\trade-search\\<day>.jsonl with game poe1 and no file under archive\\poe2\\ changes, and a poe2 record keeps trade2-search', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-archive-streams-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: M1_FOLDERS });
    closers.push(pair.close);
    const signal = new AbortController().signal;
    const poe1Root = join(dataDir, 'archive', 'poe1');
    const poe2Root = join(dataDir, 'archive', 'poe2');

    const poe2 = await pair.poe2.archive.append(searchRecord('poe2', 'r2'), signal);
    const poe2Before = contentsUnder(poe2Root);
    const poe1 = await pair.poe1.archive.append(searchRecord('poe1', 'r1'), signal);
    await pair.close();

    expect([poe1.ok, poe2.ok]).toEqual([true, true]);
    const poe1Files = filesUnder(poe1Root);
    expect(poe1Files).toEqual([expect.stringMatching(/^trade-search\/\d{4}-\d{2}-\d{2}\.jsonl$/)]);
    const line = readFileSync(join(poe1Root, poe1Files[0] ?? ''), 'utf8');
    expect(line).toContain('"game":"poe1"');
    expect(line).toContain('"id":"r1"');
    expect(poe2Before.map(([file]) => file)).toEqual([
      expect.stringMatching(/^trade2-search\/\d{4}-\d{2}-\d{2}\.jsonl$/),
    ]);
    expect(contentsUnder(poe2Root)).toEqual(poe2Before);
  });
});
