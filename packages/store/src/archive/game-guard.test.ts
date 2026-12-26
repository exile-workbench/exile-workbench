// @layer module. S25 R12 (fix-round W2): each store of the real pair refuses a record of the other game and writes nothing, its own game's record lands.
// eslint-disable-next-line no-restricted-imports -- the test owns a temp data dir and lists the archive files back
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Game } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { openTestStorePair } from '../../testing/create-test-store.ts';
import { filesUnder } from '../../testing/files-under.ts';
import { M1_FOLDERS } from '../../testing/migrated-db.ts';
import type { ArchiveAnswer } from './types.ts';

const answerOf = (game: Game): ArchiveAnswer => ({
  v: 1,
  id: `a-${game}`,
  ts: 1_793_016_000_000,
  durationMs: 3,
  game,
  origin: 'test',
  method: 'GET',
  url: 'https://poe.ninja/test',
  status: 200,
  responseHeaders: {},
  body: '{}',
  bodyBase64: null,
  bodyBytes: 2,
  outcome: 'ok',
});

describe('archive game guard', () => {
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

  it("the poe1 store refuses a poe2 answer and the poe2 store a poe1 answer, neither writing a file, while each store's own answer lands under its own root", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-archive-game-'));
    made.push(dataDir);
    const pair = await openTestStorePair(dataDir, { folders: M1_FOLDERS });
    closers.push(pair.close);
    const signal = new AbortController().signal;

    const crossToPoe1 = await pair.poe1.archive.appendAnswer('ninja', answerOf('poe2'), signal);
    const crossToPoe2 = await pair.poe2.archive.appendAnswer('ninja', answerOf('poe1'), signal);
    const beforeOwn = [
      filesUnder(join(dataDir, 'archive', 'poe1')),
      filesUnder(join(dataDir, 'archive', 'poe2')),
    ];
    const ownPoe1 = await pair.poe1.archive.appendAnswer('ninja', answerOf('poe1'), signal);

    expect([crossToPoe1, crossToPoe2]).toEqual([
      {
        ok: false,
        error: {
          kind: 'archive',
          cause: 'corrupt',
          detail: 'a poe2 record is not written to the poe1 archive (S25 R12)',
        },
      },
      {
        ok: false,
        error: {
          kind: 'archive',
          cause: 'corrupt',
          detail: 'a poe1 record is not written to the poe2 archive (S25 R12)',
        },
      },
    ]);
    expect(beforeOwn).toEqual([[], []]);
    expect(ownPoe1.ok).toBe(true);
    expect(filesUnder(join(dataDir, 'archive', 'poe1'))).toHaveLength(1);
    expect(filesUnder(join(dataDir, 'archive', 'poe2'))).toEqual([]);
  });
});
