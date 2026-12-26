// @layer module. R27: the session file store over a temp folder and a reversible fake DPAPI.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder (S3 R27)
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
// eslint-disable-next-line no-restricted-imports -- the fake DPAPI lists the folder inside its synchronous call, while the save's tmp file is there
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSessionStore } from './store.ts';
import type { Dpapi } from './types.ts';

const VALUE = 'fake0session0value';
const FILE = 'poesessid.dpapi';
const MARK = 0x5a;

/** Reversible fake: XOR with a mark plus a 1-byte checksum, so a changed byte reads null. */
const fakeDpapi = (): Dpapi => ({
  protect: (plain) => {
    const body = plain.map((b) => b ^ MARK);
    const sum = body.reduce((acc, b) => (acc + b) & 0xff, 0);
    return Uint8Array.from([...body, sum]);
  },
  unprotect: (blob) => {
    const body = blob.subarray(0, -1);
    const sum = body.reduce((acc, b) => (acc + b) & 0xff, 0);
    return blob.length === 0 || sum !== blob.at(-1) ? null : body.map((b) => b ^ MARK);
  },
});

const TMP = /^poesessid\.dpapi\.(\d+)-(\d+)\.tmp$/;

/** The fake over a folder: each read-back notes the tmp files lying there, so a test reads the names the saves used. */
const listing = (dir: string, seen: Set<string>): Dpapi => {
  const inner = fakeDpapi();
  return {
    protect: inner.protect,
    unprotect: (blob) => {
      for (const name of readdirSync(dir).filter((n) => TMP.test(n))) {
        seen.add(name);
      }
      return inner.unprotect(blob);
    },
  };
};

/** The tmp name this process's next save takes: one counter per process. */
const nextTmpOf = (names: readonly string[]): string => {
  const used = names.map((name) => Number(TMP.exec(name)?.[2] ?? Number.NaN));
  return `${FILE}.${String(process.pid)}-${String(Math.max(...used) + 1)}.tmp`;
};

const holdsValue = (text: unknown): boolean => JSON.stringify(text ?? null).includes('session0');

describe('session store', () => {
  const dirs: string[] = [];
  const tempDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-session-'));
    dirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
  });

  it('with a reversible fake DPAPI a save writes poesessid.dpapi.<pid>-<n>.tmp, decrypts it back, compares and renames over the old file, a mismatch or a failed write leaves the old file, an absent file, a changed byte and a throwing unprotect read as missing, and no thrown message holds the value', async () => {
    const dir = await tempDir();
    const dpapi = fakeDpapi();
    const store = createSessionStore({ dir, dpapi });

    // absent file
    expect(await store.source()).toEqual({ ok: false, error: 'missing' });

    // a save: blob on disk, not the plain value, no tmp left, source answers it
    expect(await store.save('old0value')).toEqual({ ok: true, value: undefined });
    expect(await store.save(VALUE)).toEqual({ ok: true, value: undefined });
    const blob = await readFile(join(dir, FILE));
    expect(Buffer.from(blob).toString('latin1')).not.toContain(VALUE);
    expect(await readdir(dir)).toEqual([FILE]);
    expect(await store.source()).toEqual({ ok: true, value: VALUE });

    // a broken R4 rule writes nothing
    expect(await store.save('ab;c')).toEqual({ ok: false, error: { rule: 'semicolon' } });
    expect(await readFile(join(dir, FILE))).toEqual(blob);

    // a mismatch on the read-back leaves the old file and no tmp
    const lying = createSessionStore({
      dir,
      dpapi: { protect: dpapi.protect, unprotect: () => new TextEncoder().encode('other') },
    });
    const mismatch = await lying.save('new0session0value');
    expect(mismatch).toEqual({ ok: false, error: { rule: 'verify' } });
    expect(holdsValue(mismatch)).toBe(false);
    expect(await readFile(join(dir, FILE))).toEqual(blob);
    expect(await readdir(dir)).toEqual([FILE]);

    // a protect that throws a message holding the value: the old file stays, the value is not answered
    const throwing = createSessionStore({
      dir,
      dpapi: {
        protect: (plain) => {
          throw new Error(new TextDecoder().decode(plain));
        },
        unprotect: dpapi.unprotect,
      },
    });
    const failed = await throwing.save('new0session0value');
    expect(failed).toEqual({ ok: false, error: { rule: 'write' } });
    expect(holdsValue(failed)).toBe(false);
    expect(await readFile(join(dir, FILE))).toEqual(blob);

    // a failed write (the tmp name is a folder) leaves the old file
    const blocked = await tempDir();
    const seen = new Set<string>();
    const blockedStore = createSessionStore({ dir: blocked, dpapi: listing(blocked, seen) });
    expect(await blockedStore.save(VALUE)).toEqual({ ok: true, value: undefined });
    const blockedBlob = await readFile(join(blocked, FILE));
    expect(seen.size).toBe(1);
    await mkdir(join(blocked, nextTmpOf([...seen])));
    const writeFailed = await blockedStore.save('new0session0value');
    expect(writeFailed).toEqual({ ok: false, error: { rule: 'write' } });
    expect(holdsValue(writeFailed)).toBe(false);
    expect(await readFile(join(blocked, FILE))).toEqual(blockedBlob);

    // one changed byte reads as missing
    const changed = Uint8Array.from(blob);
    changed[0] = (changed[0] ?? 0) ^ 0x01;
    await writeFile(join(dir, FILE), changed);
    expect(await store.source()).toEqual({ ok: false, error: 'missing' });

    // a throwing unprotect reads as missing and its message does not escape
    await writeFile(join(dir, FILE), blob);
    const unprotectThrows = createSessionStore({
      dir,
      dpapi: {
        protect: dpapi.protect,
        unprotect: () => {
          throw new Error(VALUE);
        },
      },
    });
    const thrown = await unprotectThrows.source();
    expect(thrown).toEqual({ ok: false, error: 'missing' });
    expect(holdsValue(thrown)).toBe(false);

    // source decrypts on every call: the file read now answers again
    expect(await store.source()).toEqual({ ok: true, value: VALUE });
  });

  it('twenty concurrent saves all succeed one after another and the last value wins', async () => {
    const dir = await tempDir();
    const store = createSessionStore({ dir, dpapi: fakeDpapi() });
    const values = Array.from({ length: 20 }, (_, i) => `value${String(i)}x`);
    const results = await Promise.all(values.map(async (v) => store.save(v)));
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(await store.source()).toEqual({ ok: true, value: values.at(-1) });
    expect(await readdir(dir)).toEqual([FILE]);
  });

  it('two saves at once use two different tmp names poesessid.dpapi.<pid>-<n>.tmp and the file decrypts to exactly one of the two values', async () => {
    const dir = await tempDir();
    const seen = new Set<string>();
    const store = createSessionStore({ dir, dpapi: listing(dir, seen) });
    const results = await Promise.all([store.save('value0a'), store.save('value0b')]);
    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(seen.size).toBe(2);
    expect([...seen].map((name) => TMP.exec(name)?.[1])).toEqual([
      String(process.pid),
      String(process.pid),
    ]);
    const read = await store.source();
    expect(['value0a', 'value0b']).toContain(read.ok ? read.value : read.error);
    expect(await readdir(dir)).toEqual([FILE]);
  });

  it('two stores opened on one folder in one process save at the same moment under two different tmp names and the file decrypts to exactly one of the two values', async () => {
    const dir = await tempDir();
    const seen = new Set<string>();
    const first = createSessionStore({ dir, dpapi: listing(dir, seen) });
    const second = createSessionStore({ dir, dpapi: listing(dir, seen) });
    const results = await Promise.all([first.save('value0a'), second.save('value0b')]);
    // Windows may refuse one of two renames onto one name at once: that save answers its rule, its value is not stored.
    const saved = ['value0a', 'value0b'].filter((_, i) => results[i]?.ok === true);
    expect(saved).not.toEqual([]);
    expect(seen.size).toBe(2);
    const read = await first.source();
    expect(saved).toContain(read.ok ? read.value : read.error);
    expect(await readdir(dir)).toEqual([FILE]);
  });

  it('at open a planted tmp of a dead pid is deleted and one of a live pid kept', async () => {
    const dir = await tempDir();
    const [dead, live] = [4_000_001, 4_000_002];
    const names = {
      dead: `${FILE}.${String(dead)}-1.tmp`,
      live: `${FILE}.${String(live)}-7.tmp`,
      own: `${FILE}.${String(process.pid)}-1.tmp`,
      other: `${FILE}.old.tmp`,
    };
    await Promise.all(Object.values(names).map(async (name) => writeFile(join(dir, name), 'blob')));
    await mkdir(join(dir, `${FILE}.${String(dead)}-2.tmp`));
    const asked: number[] = [];
    const store = createSessionStore({
      dir,
      dpapi: fakeDpapi(),
      pid: process.pid,
      isAlive: (pid) => {
        asked.push(pid);
        return pid === live;
      },
    });
    const left = new Set(await readdir(dir));
    expect(left.has(names.dead)).toBe(false);
    expect([names.live, names.own, names.other].every((name) => left.has(name))).toBe(true);
    expect(asked).not.toContain(process.pid);
    expect(await store.source()).toEqual({ ok: false, error: 'missing' });

    // The default check: this process lives, and a folder that does not exist opens.
    createSessionStore({ dir, dpapi: fakeDpapi() });
    expect(new Set(await readdir(dir)).has(names.own)).toBe(true);
    const absent = createSessionStore({ dir: join(dir, 'absent'), dpapi: fakeDpapi() });
    expect(await absent.source()).toEqual({ ok: false, error: 'missing' });
  });

  it('the fixed tmp name of an earlier version is deleted only by an opener that holds the folder, and kept by any other', async () => {
    const dir = await tempDir();
    const fixed = `${FILE}.tmp`;
    await writeFile(join(dir, fixed), 'blob');
    createSessionStore({ dir, dpapi: fakeDpapi() });
    expect(await readdir(dir)).toEqual([fixed]);
    createSessionStore({ dir, dpapi: fakeDpapi(), holdsFolder: true });
    expect(await readdir(dir)).toEqual([]);
  });
});
