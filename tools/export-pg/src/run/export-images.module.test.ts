// @layer module. S11 R9, R21 (M2 review A-C1): the export loop's images through the node adapter over a real temp folder.
import { createHash } from 'node:crypto';
// lift-verified 2026-11-01 no-restricted-imports fires on node:fs/promises without it
// eslint-disable-next-line no-restricted-imports -- A-C1: the node image adapter runs over a real temp folder
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// lift-verified 2026-11-01 no-restricted-imports fires on node:timers/promises without it
// eslint-disable-next-line no-restricted-imports -- the store's durable writer hops one real macrotask (S5 AC54), the loop yields one per page (R23)
import { setImmediate as nextMacrotask } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { createTestStore, exportPgFolders, type TestStore } from '@exile-workbench/store/testing';
import { createFakePg, type FakeTables } from '../../test/fake-pg.ts';
import { createFakeMono } from '../../test/fake-mono.ts';
import { createNodeImageFs } from '../images/png.ts';
import { checkCatalog } from '../map/catalog.ts';
import { openPgPort } from '../pg/client.ts';
import { exportTables, type ExportResult } from './export.ts';

const NOON = Date.UTC(2026, 10, 1, 12, 0, 0);
const PNG = Buffer.from('png bytes');

const captures = (): FakeTables => ({
  tables: {
    voyage_captures: {
      columns: [
        { name: 'id', type: 'int8', dims: 0 },
        { name: 'ts', type: 'int8', dims: 0 },
        { name: 'png', type: 'bytea', dims: 0 },
      ],
      rows: [{ id: 1, ts: NOON, png: PNG.toString('base64') }],
    },
  },
});

/** Lets the store's writer run: its batch start and paced pauses on the fake clock, its real macrotask hop. */
const settle = async <T>(h: TestStore, pending: Promise<T>): Promise<T> => {
  const state = { done: false };
  const finish = (): void => {
    state.done = true;
  };
  pending.then(finish, finish);
  for (let i = 0; i < 2000 && !state.done; i += 1) {
    await h.mono.advanceAsync(100);
    await nextMacrotask();
  }
  return pending;
};

/** One export of captures() into a fresh test store, images through the node adapter under `dir`. */
const exportInto = async (dir: string): Promise<ExportResult> => {
  const h = createTestStore({ folders: exportPgFolders(), now: NOON });
  const opened = await openPgPort({
    client: createFakePg(captures()).factory,
    clocks: createFakeMono(),
    connectTimeoutMs: 10_000,
  });
  if (!opened.ok) {
    throw new Error(opened.error.detail);
  }
  const checked = checkCatalog(await opened.value.catalog());
  if (!checked.ok) {
    throw new Error(checked.reason);
  }
  const result = await settle(
    h,
    exportTables({
      pg: opened.value,
      store: h.store.exportPg,
      plan: checked.plan,
      game: 'poe2',
      images: { fs: createNodeImageFs(), dir },
      pacer: { take: async () => Promise.resolve() },
      clocks: { nowMs: () => h.wall.nowMs() },
      yieldMacrotask: async () => nextMacrotask(),
      signal: new AbortController().signal,
    }),
  );
  await opened.value.close();
  await h.store.close();
  return result;
};

describe('export loop images on disk', () => {
  it('M2 review A-C1: on a fresh data folder the node adapter creates vision/poe2 before the first png, and an image write the disk refuses stops the run archive instead of throwing', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ew-export-pg-'));
    try {
      const dir = join(root, 'data', 'vision', 'poe2');
      const written = await exportInto(dir);
      expect(written.stopped).toBeNull();
      expect(written.images).toStrictEqual({ referenced: 1, written: 1, failed: 0 });
      const name = createHash('sha256').update(PNG).digest('hex');
      expect(await readFile(join(dir, `${name}.png`))).toStrictEqual(PNG);

      // A file where the folder should be: the disk refuses, the run stops archive (exit 2).
      const blocked = join(root, 'blocked');
      await writeFile(blocked, 'not a folder');
      const stopped = await exportInto(join(blocked, 'vision', 'poe2'));
      expect(stopped.stopped).toBe('archive');
      expect(stopped.detail).toMatch(/^voyage_captures: E[A-Z]+/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
