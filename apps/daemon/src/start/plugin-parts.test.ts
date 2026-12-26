// @layer module. S27 R3 / AC15: what the own store answers a local module's compare: absent, readable, or unreadable and never absent.
// eslint-disable-next-line no-restricted-imports -- the test builds and removes its own temp data folder
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createSessionStore, SESSION_FILE, type Dpapi } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { ownSessionOf } from './plugin-parts.ts';
import { tempFolders } from './plugins.testkit.ts';

const VALUE = 'own0session0value';
const UNREADABLE = { ok: false, error: 'unreadable' } as const;
const dpapi = (): Dpapi => ({
  protect: (plain) => plain.toReversed(),
  unprotect: (blob) => blob.toReversed(),
});

describe('ownSessionOf', () => {
  const temp = tempFolders();
  const folder = temp.make;
  afterEach(temp.clean);

  it('an absent file reads missing, a stored value reads back, and a file that does not decrypt or a DPAPI that does not load is unreadable', async () => {
    const dataDir = await folder();
    const source = ownSessionOf({ dataDir, dpapi });
    expect(await source()).toEqual({ ok: false, error: 'missing' });
    expect((await createSessionStore({ dir: dataDir, dpapi: dpapi() }).save(VALUE)).ok).toBe(true);
    expect(await source()).toEqual({ ok: true, value: VALUE });

    const undecryptable = await folder();
    await writeFile(join(undecryptable, SESSION_FILE), 'blob');
    const refusing = (): Dpapi => ({ protect: (b) => b, unprotect: () => null });
    expect(await ownSessionOf({ dataDir: undecryptable, dpapi: refusing })()).toEqual(UNREADABLE);

    const noDpapi = (): Dpapi => {
      throw new Error('no dpapi');
    };
    expect(await ownSessionOf({ dataDir: await folder(), dpapi: noDpapi })()).toEqual(UNREADABLE);
  });

  it('a DPAPI that loads later is used from then on', async () => {
    const dataDir = await folder();
    const loads = { n: 0 };
    const source = ownSessionOf({
      dataDir,
      dpapi: () => {
        loads.n += 1;
        if (loads.n === 1) {
          throw new Error('no dpapi yet');
        }
        return dpapi();
      },
    });
    expect(await source()).toEqual(UNREADABLE);
    expect(await source()).toEqual({ ok: false, error: 'missing' });
    expect(await source()).toEqual({ ok: false, error: 'missing' });
    expect(loads.n).toBe(2);
  });
});
