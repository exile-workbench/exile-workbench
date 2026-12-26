// @layer module. S25 R12, AC8: a trade record carries its game and lands under its own game's archive root, through the real store pair on a temp folder.
// eslint-disable-next-line no-restricted-imports -- the test owns a temp data dir and reads the archive files back
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import type { TradeArchiveRecord } from '@exile-workbench/store';
import { filesUnder, fullSchemaFolders, openTestStorePair } from '@exile-workbench/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

/** S3's record as the store takes it, for a poe1 call (buildRecord's own game mapping: packages/trade's record-game.test.ts). */
const poe1Record = (): TradeArchiveRecord => ({
  v: 1,
  id: 'r1',
  ts: 1_793_016_000_000,
  durationMs: 12,
  game: 'poe1',
  kind: 'leagues',
  identity: 'own-1',
  priority: 'click',
  origin: 'test',
  league: LeagueIdSchema.parse('Mercenaries'),
  queryId: null,
  parentId: null,
  chunk: null,
  method: 'GET',
  url: '/api/leagues',
  requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
  requestBody: null,
  status: 200,
  responseHeaders: {},
  body: '{}',
  bodyBase64: null,
  bodyBytes: 2,
  outcome: 'ok',
});

describe('trade record per game', () => {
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

  it('a poe1 record appended through the test store pair lands under archive\\poe1\\ with game poe1, and no file is created or changed under archive\\poe2\\', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-trade-record-game-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: fullSchemaFolders() });
    closers.push(pair.close);
    const record = poe1Record();

    const appended = await pair.poe1.archive.append(record, new AbortController().signal);
    await pair.close();

    expect(appended.ok).toBe(true);
    const poe1Root = join(dataDir, 'archive', 'poe1');
    const poe1Files = filesUnder(poe1Root);
    expect(poe1Files).toHaveLength(1);
    const line = readFileSync(join(poe1Root, poe1Files[0] ?? ''), 'utf8');
    expect(line).toContain('"game":"poe1"');
    expect(filesUnder(join(dataDir, 'archive', 'poe2'))).toEqual([]);
  });
});
