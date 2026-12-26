// @layer unit. S11 R9, R20, AC10: an image is fetched once into its content-hash name, and re-hashed in 1 MiB chunks.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Pacer } from '../pace.ts';
import { createMemoryImageFs, ensureImage, rehash } from './png.ts';

const DIR = join('data', 'vision', 'poe2');
const free = { take: async () => Promise.resolve() } as const satisfies Pacer;
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

describe('png files', () => {
  it('an absent file is fetched once and renamed from .tmp, a present file of the right size fetches nothing, and bytes that hash to another name leave no final file and answer mismatch', async () => {
    const fs = createMemoryImageFs();
    const bytes = Buffer.from('png bytes');
    const png = { sha256: sha(bytes), bytes: bytes.length };
    const target = join(DIR, `${png.sha256}.png`);
    const fetches: number[] = [];
    const fetch = async (): Promise<Buffer> => {
      fetches.push(1);
      return Promise.resolve(bytes);
    };

    expect(await ensureImage({ fs, dir: DIR, png, fetch, pacer: free })).toBe('written');
    expect(fetches).toHaveLength(1);
    expect(fs.ops).toStrictEqual([
      `stat ${target}`,
      `write ${target}.tmp`,
      `fsync ${target}.tmp`,
      `rename ${target}.tmp ${target}`,
    ]);
    expect(fs.files.get(target)).toStrictEqual(bytes);

    expect(await ensureImage({ fs, dir: DIR, png, fetch, pacer: free })).toBe('present');
    expect(fetches).toHaveLength(1);

    const torn = { sha256: sha(Buffer.from('other')), bytes: bytes.length };
    const tornTarget = join(DIR, `${torn.sha256}.png`);
    expect(await ensureImage({ fs, dir: DIR, png: torn, fetch, pacer: free })).toBe('mismatch');
    expect(fs.files.has(tornTarget)).toBe(false);
    expect(fs.files.has(`${tornTarget}.tmp`)).toBe(false);
  });

  it('rehash answers ok for an intact file and differs for a changed byte or a removed file, reading 1 MiB chunks', async () => {
    const fs = createMemoryImageFs();
    const bytes = Buffer.alloc(2_500_000, 7);
    const name = sha(bytes);
    const target = join(DIR, `${name}.png`);
    fs.files.set(target, Buffer.from(bytes));
    const taken: number[] = [];
    const pacer: Pacer = {
      take: async (n) => {
        taken.push(n);
        return Promise.resolve();
      },
    };
    expect(await rehash({ fs, dir: DIR, sha256: name, pacer })).toBe('ok');
    expect(fs.ops).toContain(`read ${target} 1048576`);
    expect(taken).toStrictEqual([1_048_576, 1_048_576, 402_848]);

    const changed = Buffer.from(bytes);
    changed[100] = 8;
    fs.files.set(target, changed);
    expect(await rehash({ fs, dir: DIR, sha256: name, pacer })).toBe('differs');
    fs.files.delete(target);
    expect(await rehash({ fs, dir: DIR, sha256: name, pacer })).toBe('missing');
  });
});
