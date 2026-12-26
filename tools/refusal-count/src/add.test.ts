// @layer module. S19 R15, AC16: --add copies a row's text into a temp corpus byte for byte and appends its SOURCE.md row.
import { createHash } from 'node:crypto';
// eslint-disable-next-line no-restricted-imports -- the test builds and reads a temp corpus folder (S19 R15), never the committed one
import { appendFile, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCE_ROW } from '@exile-workbench/game-data/refusals-source';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addToCorpus } from './add.ts';

const HEADER =
  '# sources\n\n| File | Source | Row id | Time (epoch ms) | Error | sha256 |\n|---|---|---|---|---|---|\n';
const TEXT = 'Item Class: Rings\r\nRarity: Unique\r\nGrasping Ring ö ✓\r\n';
const CHECK = {
  id: 42,
  ts: 1_800_000_000_123,
  refusal: 'not priced | Grasping Ring',
  itemText: TEXT,
} as const;

const fs = { writeFile, appendFile, readFile, unlink } as const;

describe('add', () => {
  let corpus = '';
  beforeEach(async () => {
    corpus = await mkdtemp(join(tmpdir(), 'refusal-count-'));
    await writeFile(join(corpus, 'SOURCE.md'), HEADER);
  });
  afterEach(async () => {
    await rm(corpus, { recursive: true, force: true });
  });

  it("a row's text lands as price-checks-<id>.txt byte for byte in a temp corpus and SOURCE.md gains one row with source price_checks, the id, ts, reason and the sha256, an existing file is refused unchanged", async () => {
    const added = await addToCorpus(CHECK, { corpus, fs });
    expect(added).toEqual({ ok: true, file: 'price-checks-42.txt' });

    const bytes = await readFile(join(corpus, 'price-checks-42.txt'));
    expect(bytes.equals(Buffer.from(TEXT, 'utf8'))).toBe(true);
    const sha = createHash('sha256').update(bytes).digest('hex');

    const source = await readFile(join(corpus, 'SOURCE.md'), 'utf8');
    expect(source.startsWith(HEADER)).toBe(true);
    const row = source.slice(HEADER.length);
    expect(row).toBe(
      `| \`price-checks-42.txt\` | \`price_checks\` | 42 | 1800000000123 | \`not priced \\| Grasping Ring\` | \`${sha}\` |\n`,
    );
    const m = SOURCE_ROW.exec(row.trimEnd());
    expect(m?.slice(1)).toEqual([
      'price-checks-42.txt',
      'price_checks',
      '42',
      '1800000000123',
      'not priced \\| Grasping Ring',
      sha,
    ]);

    const again = await addToCorpus({ ...CHECK, itemText: 'other' }, { corpus, fs });
    expect(again.ok).toBe(false);
    expect((await readFile(join(corpus, 'price-checks-42.txt'))).equals(bytes)).toBe(true);
    expect(await readFile(join(corpus, 'SOURCE.md'), 'utf8')).toBe(source);
  });

  it('a SOURCE.md without a final line break gets one before the row, a reason SOURCE_ROW cannot hold is refused', async () => {
    await writeFile(join(corpus, 'SOURCE.md'), HEADER.trimEnd());
    expect((await addToCorpus({ ...CHECK, refusal: null }, { corpus, fs })).ok).toBe(true);
    const lines = (await readFile(join(corpus, 'SOURCE.md'), 'utf8')).split('\n');
    expect(lines.at(-1)).toBe('');
    expect(lines.at(-2)).toMatch(SOURCE_ROW);
    expect(lines.at(-2)).toContain('`(no reason)`');

    const bad = await addToCorpus({ ...CHECK, id: 43, refusal: 'a `tick`' }, { corpus, fs });
    expect(bad.ok).toBe(false);
    await expect(readFile(join(corpus, 'price-checks-43.txt'))).rejects.toThrow();
  });

  it('a SOURCE.md append that fails removes the written text file and rethrows, so a second --add of the row succeeds', async () => {
    const broken = new Error('disk full');
    const failing = {
      ...fs,
      appendFile: async () => {
        await Promise.resolve();
        throw broken;
      },
    };
    await expect(addToCorpus(CHECK, { corpus, fs: failing })).rejects.toBe(broken);
    await expect(readFile(join(corpus, 'price-checks-42.txt'))).rejects.toThrow();
    expect(await readFile(join(corpus, 'SOURCE.md'), 'utf8')).toBe(HEADER);
    expect(await addToCorpus(CHECK, { corpus, fs })).toEqual({
      ok: true,
      file: 'price-checks-42.txt',
    });
  });

  it('when the removal fails too, the rejection is an AggregateError with the append error first and the removal error second', async () => {
    const broken = new Error('disk full');
    const stuck = new Error('file locked');
    const failing = {
      ...fs,
      appendFile: async () => {
        await Promise.resolve();
        throw broken;
      },
      unlink: async () => {
        await Promise.resolve();
        throw stuck;
      },
    };
    const thrown: unknown = await addToCorpus(CHECK, { corpus, fs: failing }).catch(
      (e: unknown) => e,
    );
    expect(thrown).toBeInstanceOf(AggregateError);
    expect(thrown instanceof AggregateError ? thrown.errors : null).toEqual([broken, stuck]);
  });

  it('a write that fails after creating the file removes the partial text and rethrows, a write that fails before creating it rethrows its own error', async () => {
    const full = Object.assign(new Error('no space'), { code: 'ENOSPC' });
    const partial = {
      ...fs,
      writeFile: async (path: string, data: Uint8Array, opts: { flag: 'wx' }) => {
        await writeFile(path, data.subarray(0, 3), opts);
        throw full;
      },
    };
    await expect(addToCorpus(CHECK, { corpus, fs: partial })).rejects.toBe(full);
    await expect(readFile(join(corpus, 'price-checks-42.txt'))).rejects.toThrow();
    expect(await readFile(join(corpus, 'SOURCE.md'), 'utf8')).toBe(HEADER);

    const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
    const refused = {
      ...fs,
      writeFile: async () => {
        await Promise.resolve();
        throw denied;
      },
    };
    await expect(addToCorpus(CHECK, { corpus, fs: refused })).rejects.toBe(denied);
  });

  it('a corpus without SOURCE.md is refused and nothing is written', async () => {
    await rm(join(corpus, 'SOURCE.md'));
    expect((await addToCorpus(CHECK, { corpus, fs })).ok).toBe(false);
    await expect(readFile(join(corpus, 'price-checks-42.txt'))).rejects.toThrow();
  });
});
