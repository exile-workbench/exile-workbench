// @layer module. S5 R22, R23: loose sections, serialized updates, a bad settings.json refused untouched (AC45, AC53, AC46).
// eslint-disable-next-line no-restricted-imports -- AC46 runs against a real temp data dir (S5 constraints)
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeMonoClock, FakeWallClock, fakeStoreClocks } from '../../testing/fake-clocks.ts';
import type { StoreLogger } from '../deps.ts';
import { nodeSettingsFs, type SettingsFs } from './atomic-write.ts';
import { loadSettings } from './settings.ts';

const DATA_DIR = 'mem-data';
const FILE = join(DATA_DIR, 'settings.json');
const TMP = `${FILE}.tmp`;
const RETRY_MS = 50;

const schemas = {
  pricing: z.object({ minListings: z.number(), league: z.string() }),
  trade: z.object({ maxRequests: z.number() }),
} as const;

type MemoryFs = SettingsFs & {
  readonly files: Map<string, string>;
  readonly events: string[];
};

// A memory port; `failRenames` renames fail before the first one lands.
const memoryFs = (initial: string | null, failRenames = 0): MemoryFs => {
  const files = new Map<string, string>();
  if (initial !== null) {
    files.set(FILE, initial);
  }
  const events: string[] = [];
  const state = { failsLeft: failRenames };
  return {
    files,
    events,
    readText: (path) => files.get(path) ?? null,
    writeTmp: (path, text) => {
      events.push(`write ${text.includes('maxRequests') ? 'trade' : 'pricing'}`);
      files.set(path, text);
    },
    fsync: () => {
      events.push('fsync');
    },
    rename: (from, to) => {
      if (state.failsLeft > 0) {
        state.failsLeft -= 1;
        events.push('rename failed');
        throw new Error('EBUSY');
      }
      const text = files.get(from);
      if (text === undefined) {
        throw new Error(`ENOENT ${from}`);
      }
      files.set(to, text);
      files.delete(from);
      events.push('rename');
    },
  };
};

// Lets the update's microtasks run until it waits on a timer.
const untilTimer = async (mono: FakeMonoClock): Promise<void> => {
  for (let i = 0; i < 100 && mono.pending() === 0; i += 1) {
    await Promise.resolve();
  }
};

type Logged = { readonly obj: object; readonly msg: string };

const capturingLogger = (logged: Logged[]): StoreLogger => ({
  info: () => {},
  warn: () => {},
  error: (obj, msg) => {
    logged.push({ obj, msg });
  },
});

const parsed = (text: string | undefined): unknown => {
  const json = parseJson(text ?? '', z.unknown(), 'settings.json');
  return json.ok ? json.value : json.error;
};

describe('settings', () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('an update of pricing keeps the unknown section vision and the unknown field pricing.extra', async () => {
    const initial = {
      v: 1,
      pricing: { minListings: 3, league: 'Standard', extra: { keep: [1, 2] } },
      vision: { model: 'm1', threshold: 0.5 },
    };
    const fs = memoryFs(JSON.stringify(initial));
    const clocks = fakeStoreClocks(new FakeWallClock(), new FakeMonoClock());
    const loaded = loadSettings({
      dataDir: DATA_DIR,
      schemas,
      fs,
      clocks,
      logger: capturingLogger([]),
    });
    if (!loaded.ok) {
      throw new Error(loaded.error.detail);
    }

    const updated = await loaded.value.update('pricing', { minListings: 5, league: 'Hardcore' });

    const expected = {
      v: 1,
      pricing: { minListings: 5, league: 'Hardcore', extra: { keep: [1, 2] } },
      vision: { model: 'm1', threshold: 0.5 },
    };
    expect(updated.ok ? updated.value : updated.error).toEqual(expected);
    expect(parsed(fs.files.get(FILE))).toEqual(expected);
    expect(fs.files.get(FILE)).toBe(`${JSON.stringify(expected, null, 2)}\n`);
    expect(loaded.value.read()).toEqual(expected);
  });

  it('a file with no v loads as v 1 and a file with v 2 is refused at the zod path v', () => {
    const load = (text: string) =>
      loadSettings({
        dataDir: DATA_DIR,
        schemas,
        fs: memoryFs(text),
        clocks: fakeStoreClocks(new FakeWallClock(), new FakeMonoClock()),
        logger: capturingLogger([]),
      });

    const noVersion = load(JSON.stringify({ daemon: { port: 17841 } }));
    const newer = load(JSON.stringify({ v: 2 }));

    expect(noVersion.ok ? noVersion.value.read() : noVersion.error).toEqual({
      v: 1,
      daemon: { port: 17841 },
    });
    expect(newer.ok ? 'ok' : newer.error.code).toBe('store.settings');
    expect(newer.ok ? '' : newer.error.detail).toContain('v');
  });

  it('pricing and trade updates in one macrotask write both sections and the second write starts after the first rename returned', async () => {
    // The first rename fails once, so the first update waits 50 ms before its retry.
    const fs = memoryFs(null, 1);
    const mono = new FakeMonoClock();
    const clocks = fakeStoreClocks(new FakeWallClock(), mono);
    const loaded = loadSettings({
      dataDir: DATA_DIR,
      schemas,
      fs,
      clocks,
      logger: capturingLogger([]),
    });
    if (!loaded.ok) {
      throw new Error(loaded.error.detail);
    }

    const first = loaded.value.update('pricing', { minListings: 4, league: 'Standard' });
    const second = loaded.value.update('trade', { maxRequests: 7 });
    await untilTimer(mono);
    expect(fs.events).toEqual(['write pricing', 'fsync', 'rename failed']);
    await mono.advanceAsync(RETRY_MS);
    const results = await Promise.all([first, second]);

    const expected = {
      v: 1,
      pricing: { minListings: 4, league: 'Standard' },
      trade: { maxRequests: 7 },
    };
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(fs.events).toEqual([
      'write pricing',
      'fsync',
      'rename failed',
      'rename',
      'write trade',
      'fsync',
      'rename',
    ]);
    expect(parsed(fs.files.get(FILE))).toEqual(expected);
    expect(fs.files.has(TMP)).toBe(false);
    expect(loaded.value.read()).toEqual(expected);
  });

  it('a nested strict object parses loose and keeps its unknown member pricing.ui.newer', async () => {
    const nested = {
      pricing: z.object({
        ui: z.strictObject({ theme: z.string() }),
        tabs: z.array(z.strictObject({ name: z.string() })).exactOptional(),
      }),
    } as const;
    const initial = {
      v: 1,
      pricing: { ui: { theme: 'dark', newer: 1 }, tabs: [{ name: 'a', x: 2 }] },
    };
    const fs = memoryFs(JSON.stringify(initial));
    const loaded = loadSettings({
      dataDir: DATA_DIR,
      schemas: nested,
      fs,
      clocks: fakeStoreClocks(new FakeWallClock(), new FakeMonoClock()),
      logger: capturingLogger([]),
    });
    if (!loaded.ok) {
      throw new Error(loaded.error.detail);
    }

    const updated = await loaded.value.update('pricing', { ui: { theme: 'light', newer: 2 } });

    expect(loaded.value.read()).toEqual({ v: 1, pricing: { ui: { theme: 'light', newer: 2 } } });
    expect(updated.ok).toBe(true);
  });

  it('a nested strict object behind .default() starts with the newer key ui.newer kept in the file, a wrong known field under it refuses', () => {
    const withDefault = {
      pricing: z.strictObject({
        ui: z.strictObject({ theme: z.string().default('dark') }).default({ theme: 'dark' }),
      }),
    } as const;
    const load = (text: string) =>
      loadSettings({
        dataDir: DATA_DIR,
        schemas: withDefault,
        fs: memoryFs(text),
        clocks: fakeStoreClocks(new FakeWallClock(), new FakeMonoClock()),
        logger: capturingLogger([]),
      });

    const newer = load('{"v":1,"pricing":{"ui":{"theme":"x","newer":1}}}');
    const wrong = load('{"v":1,"pricing":{"ui":{"theme":5,"newer":1}}}');

    expect(newer.ok ? newer.value.read() : newer.error.detail).toEqual({
      v: 1,
      pricing: { ui: { theme: 'x', newer: 1 } },
    });
    expect(wrong.ok ? 'loaded' : wrong.error.detail).toContain('pricing.ui.theme');
  });

  it('an update that throws while it serializes is Err store.write and the next update still lands', async () => {
    const fs = memoryFs(null);
    const loaded = loadSettings({
      dataDir: DATA_DIR,
      schemas,
      fs,
      clocks: fakeStoreClocks(new FakeWallClock(), new FakeMonoClock()),
      logger: capturingLogger([]),
    });
    if (!loaded.ok) {
      throw new Error(loaded.error.detail);
    }

    // A BigInt member passes the loose schema and throws in JSON.stringify.
    const bad = await loaded.value.update('pricing', {
      minListings: 1,
      league: 'Standard',
      extra: 1n,
    });
    const good = await loaded.value.update('trade', { maxRequests: 2 });

    expect(bad.ok ? 'ok' : bad.error.code).toBe('store.write');
    expect(good.ok ? good.value : good.error).toEqual({ v: 1, trade: { maxRequests: 2 } });
    expect(parsed(fs.files.get(FILE))).toEqual({ v: 1, trade: { maxRequests: 2 } });
  });

  it('a file that is not JSON or a known field that fails its schema is refused naming the path and the zod path and the file stays byte-identical', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'ew-store-settings-'));
    made.push(dataDir);
    const file = join(dataDir, 'settings.json');
    const clocks = fakeStoreClocks(new FakeWallClock(), new FakeMonoClock());
    const writes: string[] = [];
    const watchedFs: SettingsFs = {
      ...nodeSettingsFs,
      writeTmp: (path, text) => {
        writes.push(path);
        nodeSettingsFs.writeTmp(path, text);
      },
      rename: (from, to) => {
        writes.push(to);
        nodeSettingsFs.rename(from, to);
      },
    };
    // Not UTF-8: `{"v":1,"vision":{"note":"caf<0xE9>"}}` must not decode lossily (R23).
    const latin1 = Buffer.concat([
      Buffer.from('{"v":1,"vision":{"note":"caf'),
      Buffer.from([0xe9]),
      Buffer.from('"}}'),
    ]);
    const cases: readonly { readonly text: string | Buffer; readonly zodPath: string }[] = [
      { text: '{ "v": 1, "pricing": { "minListings": 3, ', zodPath: '' },
      { text: latin1, zodPath: '' },
      {
        text: '{"v":1,"pricing":{"minListings":"three","league":"Standard"},"vision":{}}',
        zodPath: 'pricing.minListings',
      },
    ];

    for (const { text, zodPath } of cases) {
      writeFileSync(file, text);
      const before = readFileSync(file);
      const logged: Logged[] = [];

      const loaded = loadSettings({
        dataDir,
        schemas,
        fs: watchedFs,
        clocks,
        logger: capturingLogger(logged),
      });

      expect(loaded.ok ? 'loaded' : loaded.error.code).toBe('store.settings');
      const detail = loaded.ok ? '' : loaded.error.detail;
      expect(detail).toContain(file);
      expect(detail).toContain(zodPath);
      expect(logged).toHaveLength(1);
      expect(logged[0]?.obj).toMatchObject({ path: file, zodPath });
      expect(readFileSync(file).equals(before)).toBe(true);
    }
    expect(writes).toEqual([]);
  });
});
