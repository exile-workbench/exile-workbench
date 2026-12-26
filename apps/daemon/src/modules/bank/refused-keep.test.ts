// @layer module. S2 R35 (review round 3): the refused-session fingerprint is an HMAC under a per-install key in the data folder.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Meta } from '@exile-workbench/store';
import { afterEach, describe, expect, it } from 'vitest';
import { tempFolders } from '../../start/plugins.testkit.ts';
import { refusedKeepOf } from './refused-keep.ts';

const SESSION = 'same0session0value';
const OWN = { id: 'own', account: null, exit: 'direct' } as const;

describe('the refused-session fingerprint (S2 R35)', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  const install = async (dataDir?: string) => {
    const dir = dataDir ?? (await temp.make());
    const rows = new Map<string, string>();
    const meta: Pick<Meta, 'get' | 'put'> = {
      get: (key) => ({ ok: true, value: rows.get(key) ?? null }),
      put: (key, value) => {
        rows.set(key, value);
      },
    };
    const session = { source: async () => Promise.resolve({ ok: true, value: SESSION } as const) };
    const { keep, keyError } = await refusedKeepOf(meta, { session, dataDir: dir }, [OWN]);
    return { dir, fingerprint: keep.sessionOf('own'), keyError };
  };

  it('a data folder the key cannot be made in reports why and keeps no fingerprint (W12)', async () => {
    const dir = await temp.make();
    const missing = join(dir, 'no-such-folder', 'deeper');
    const result = await install(missing);
    expect(result.fingerprint).toBeNull();
    expect(result.keyError).toEqual(expect.any(String));
    expect(result.keyError).not.toContain(SESSION);
  });

  it('two installs give different values for one session, one install the same value after a restart, and neither is the value or its bare SHA-256', async () => {
    const first = await install();
    const second = await install();
    const restarted = await install(first.dir);
    expect(first.keyError).toBeNull();
    expect(first.fingerprint).toMatch(/^[0-9a-f]{64}$/u);
    expect(second.fingerprint).not.toBe(first.fingerprint);
    expect(restarted.fingerprint).toBe(first.fingerprint);
    const bare = createHash('sha256').update(SESSION, 'utf8').digest('hex');
    expect([first.fingerprint, second.fingerprint]).not.toContain(bare);
    expect(first.fingerprint).not.toContain(SESSION);
  });
});
