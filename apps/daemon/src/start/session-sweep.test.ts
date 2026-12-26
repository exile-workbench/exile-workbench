// @layer module. S27 R20: the fixed tmp name of the versions before S27 is swept by the daemon's own session part, which opens under daemon.lock, and kept by an import, which may run beside an older daemon.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SESSION_FILE, type Dpapi } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { runImportSession } from './import-session.ts';
import { sessionPartOf } from './trade.ts';

const FIXED = `${SESSION_FILE}.tmp`;
const fakeDpapi = (): Dpapi => ({ protect: (b) => b, unprotect: (b) => b });

describe('the fixed session tmp', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
  });

  it('an import keeps it and the daemon session part deletes it', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ew-sweep-'));
    dirs.push(dataDir);
    const file = join(dataDir, 'cookie.txt');
    await writeFile(file, 'fixture0session0value');
    await writeFile(join(dataDir, FIXED), 'blob');
    const code = await runImportSession({
      file,
      replace: false,
      dataDir,
      dpapi: fakeDpapi,
      io: { stdout: () => undefined },
    });
    expect(code).toBe(0);
    expect(new Set(await readdir(dataDir))).toEqual(new Set(['cookie.txt', FIXED, SESSION_FILE]));
    expect(sessionPartOf(dataDir, fakeDpapi).error).toBeNull();
    expect(new Set(await readdir(dataDir))).toEqual(new Set(['cookie.txt', SESSION_FILE]));
  });
});
