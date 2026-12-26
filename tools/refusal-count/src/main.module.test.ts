// @layer module. S19 R15, AC16, AC17: main over a real store made by openStore on a temp data folder, read through the real openReadOnly.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- AC16, AC17 build temp data and corpus folders and hash the state file (S19 R15)
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
// eslint-disable-next-line no-restricted-imports -- main's real disk edge for --add (S19 R15)
import { appendFile, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line no-restricted-imports -- the test clock fires its timers on a real macrotask
import { setImmediate as onMacrotask } from 'node:timers';
import { fileURLToPath } from 'node:url';
import { ItemHashSchema } from '@exile-workbench/contracts';
import {
  CheckTextAnswerSchema,
  RefusedChecksAnswerSchema,
  openReadOnly,
  openStore,
  type AskRecord,
  type MigrationFolder,
  type Store,
  type StoreClocks,
  type StoreLogger,
} from '@exile-workbench/store';
import { afterEach, describe, expect, it } from 'vitest';
import { main, type MainDeps } from './main.ts';

const WALL_START_MS = 1_761_000_000_000;
// Timers this long (the 30000 ms size refresh) never fire here: the tests end long before.
const HELD_TIMER_MS = 1000;

const RING = 'Item Class: Rings\r\nRarity: Rare\r\nMórrigan Loop\r\nGold Ring\r\n';
const TABLET = 'Item Class: Tablet\nRarity: Unique\nThe Grand Project\n';

const silent = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as const satisfies StoreLogger;

// Monotonic time moves only when a timer is set, short timers fire on the next macrotask.
const fakeClocks = (): StoreClocks => {
  const state = { now: 0 };
  return {
    nowMs: () => WALL_START_MS + state.now,
    monoMs: () => state.now,
    yieldMacrotask: async () =>
      new Promise<void>((resolve) => {
        onMacrotask(resolve);
      }),
    setTimeout: (fn, ms) => {
      if (ms >= HELD_TIMER_MS) {
        return () => undefined;
      }
      const timer = { live: true };
      state.now += ms;
      onMacrotask(() => {
        if (timer.live) {
          fn();
        }
      });
      return () => {
        timer.live = false;
      };
    },
  };
};

const folder = (module: string, relative: string): MigrationFolder => ({
  module,
  dir: fileURLToPath(new URL(relative, import.meta.url)),
});

const FOLDERS: readonly MigrationFolder[] = [
  folder('store', '../../../packages/store/migrations/'),
  folder('price', '../../../apps/daemon/src/modules/price/migrations/'),
  folder('trade', '../../../apps/daemon/src/modules/trade/migrations/'),
] as const;

const SOURCE_MD = fileURLToPath(
  new URL('../../../packages/game-data/test/fixtures/poe2/refusals/SOURCE.md', import.meta.url),
);

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const refused = (o: {
  readonly ts: number;
  readonly refusal: string;
  readonly itemText: string;
}): AskRecord => ({
  kind: 'refused',
  ts: o.ts,
  runId: null,
  replayOf: null,
  league: null,
  origin: 'test',
  // A fixed hex hash per row: the tool never reads item_hash.
  itemHash: ItemHashSchema.parse(String(o.ts).padStart(40, '0')),
  itemText: o.itemText,
  rung0Hash: null,
  category: null,
  status: null,
  answer: null,
  answerV: null,
  refusal: o.refusal,
  searches: 0,
  fetches: 0,
  rulesV: null,
  ownKey: null,
});

type Run = { readonly code: number; readonly out: string; readonly err: string };

const run = async (argv: readonly string[]): Promise<Run> => {
  const out: string[] = [];
  const err: string[] = [];
  const deps: MainDeps = {
    openReadOnly,
    writeFile,
    appendFile,
    readFile,
    unlink,
    stdout: (text) => {
      out.push(text);
    },
    stderr: (text) => {
      err.push(text);
    },
  };
  const code = await main(argv, deps);
  return { code, out: out.join(''), err: err.join('') };
};

// SOURCE.md up to and with the table's separator line: the format every appended row follows.
const sourceHeader = (): string => {
  const lines = readFileSync(SOURCE_MD, 'utf8').split('\n');
  const separator = lines.findIndex((l) => l.startsWith('|---|'));
  return `${lines.slice(0, separator + 1).join('\n')}\n`;
};

const cellsOf = (row: string): number => row.trim().replaceAll('\\|', '').split('|').length - 2;

describe('refusal count', () => {
  const made: string[] = [];
  const opened: Store[] = [];

  const tempDir = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    made.push(dir);
    return dir;
  };

  const openFull = async (dataDir: string): Promise<Store> => {
    const store = await openStore({
      dataDir,
      game: 'poe2',
      migrations: FOLDERS,
      clocks: fakeClocks(),
      logger: silent,
      settingsSchemas: {},
    });
    if (!store.ok) {
      throw new Error(`open failed: ${store.error.code} ${store.error.detail}`);
    }
    opened.push(store.value);
    return store.value;
  };

  // Three refused rows of two reasons, the two ring rows newest; answers the newest ring row's id.
  const seed = async (store: Store): Promise<number> => {
    const ids: number[] = [];
    for (const rec of [
      refused({ ts: 1_000, refusal: 'unique tablet', itemText: TABLET }),
      refused({ ts: 2_000, refusal: 'not ported', itemText: RING }),
      refused({ ts: 3_000, refusal: 'not ported', itemText: RING }),
    ]) {
      const written = await store.pricing.recordAsk(rec);
      if (!written.ok) {
        throw new Error(`recordAsk failed: ${written.error.code} ${written.error.detail}`);
      }
      ids.push(written.value.rowId);
    }
    return ids[2] ?? 0;
  };

  afterEach(async () => {
    for (const store of opened.splice(0)) {
      await store.close();
    }
    for (const dir of made.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('over a temp store holding 3 refused rows of two reasons it prints two lines with counts 2 and 1 and exits 0, an absent file exits 2, and --add of a row writes its text byte for byte and one SOURCE.md row naming price_checks, its id and the sha256 of the written file', async () => {
    const dataDir = tempDir('ew-refusal-count-data-');
    const store = await openFull(dataDir);
    const ringId = await seed(store);

    const rows = await store.reads.run('price.refused-checks', { limit: 10 });
    expect(
      rows.ok ? RefusedChecksAnswerSchema.parse(rows.value).map((r) => r.ts) : rows.error,
    ).toEqual([3_000, 2_000, 1_000]);
    const text = await store.reads.run('price.check-text', { id: ringId });
    expect(text.ok ? CheckTextAnswerSchema.parse(text.value)?.itemText : text.error).toBe(RING);
    await store.close();
    opened.splice(opened.indexOf(store), 1);

    const counted = await run(['--data-dir', dataDir]);
    expect(counted.code, counted.err).toBe(0);
    expect(counted.out).toBe(
      '2  not ported  [Rings / Rare]\n1  unique tablet  [Tablet / Unique]\n',
    );

    const absent = await run(['--data-dir', tempDir('ew-refusal-count-absent-')]);
    expect(absent.code).toBe(2);
    expect(absent.err).toContain('state-poe2.db');

    const corpus = tempDir('ew-refusal-count-corpus-');
    const header = sourceHeader();
    writeFileSync(join(corpus, 'SOURCE.md'), header);
    const added = await run(['--data-dir', dataDir, '--add', String(ringId), '--corpus', corpus]);
    expect(added.code, added.err).toBe(0);

    const file = `price-checks-${String(ringId)}.txt`;
    const written = readFileSync(join(corpus, file));
    expect(written.equals(Buffer.from(RING, 'utf8'))).toBe(true);
    const row = `| \`${file}\` | \`price_checks\` | ${String(ringId)} | 3000 | \`not ported\` | \`${sha256(written)}\` |\n`;
    expect(readFileSync(join(corpus, 'SOURCE.md'), 'utf8')).toBe(`${header}${row}`);
    const columns = header.trimEnd().split('\n').at(-2) ?? '';
    expect(cellsOf(row)).toBe(cellsOf(columns));
  });

  it('while a store opened by openStore holds daemon.lock, a run leaves the state file and its -wal byte-equal by sha256', async () => {
    const dataDir = tempDir('ew-refusal-count-live-');
    const store = await openFull(dataDir);
    const ringId = await seed(store);
    const state = join(dataDir, 'state-poe2.db');
    const wal = `${state}-wal`;
    expect(existsSync(join(dataDir, 'daemon.lock'))).toBe(true);
    expect(existsSync(wal)).toBe(true);
    const before = [sha256(readFileSync(state)), sha256(readFileSync(wal))];

    const counted = await run(['--data-dir', dataDir]);
    expect(counted.code, counted.err).toBe(0);
    const corpus = tempDir('ew-refusal-count-corpus-');
    writeFileSync(join(corpus, 'SOURCE.md'), sourceHeader());
    const added = await run(['--data-dir', dataDir, '--add', String(ringId), '--corpus', corpus]);
    expect(added.code, added.err).toBe(0);

    expect([sha256(readFileSync(state)), sha256(readFileSync(wal))]).toEqual(before);
  });
});
