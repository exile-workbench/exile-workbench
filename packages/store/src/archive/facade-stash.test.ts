// @layer module. S29 R7: a poe1 stash record appended through the test store pair lands in archive\poe1\trade-stash and submits no ingest op.
// eslint-disable-next-line no-restricted-imports -- the test owns a temp data dir and reads the archive files back
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LeagueIdSchema } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openTestStorePair } from '../../testing/create-test-store.ts';
import { filesUnder } from '../../testing/files-under.ts';
import { M1_FOLDERS } from '../../testing/migrated-db.ts';
import { ingestOp } from '../trade/ingest.ts';
import type { TradeArchiveRecord } from './types.ts';

const RECORD: TradeArchiveRecord = {
  v: 1,
  id: 's1',
  ts: 1_793_016_000_000,
  durationMs: 12,
  game: 'poe1',
  kind: 'stash',
  identity: 'own',
  priority: 'background',
  origin: 'stash-watch-poe1',
  league: LeagueIdSchema.parse('Mercenaries'),
  queryId: null,
  parentId: null,
  chunk: null,
  method: 'GET',
  url: '/character-window/get-stash-items?accountName=Seller1%230001&realm=pc&league=Mercenaries&tabIndex=0',
  requestHeaders: { accept: 'application/json', 'user-agent': 'test' },
  requestBody: null,
  status: 200,
  responseHeaders: {},
  body: '{"numTabs":1,"items":[]}',
  bodyBase64: null,
  bodyBytes: 24,
  outcome: 'ok',
} as const;

describe('the stash archive stream', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a poe1 stash record appends to trade-stash and submits no ingest op', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-archive-stash-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: M1_FOLDERS });

    const appended = await pair.poe1.archive.append(RECORD, new AbortController().signal);
    await pair.close();

    expect(appended.ok).toBe(true);
    expect(
      filesUnder(join(dataDir, 'archive', 'poe1')).map((file) => file.split(/[\\/]/)[0]),
    ).toEqual(['trade-stash']);
    expect(ingestOp(RECORD, { file: 'f', offset: 0, length: 1 })).toEqual([]);
  });
});
