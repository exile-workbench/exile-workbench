// @layer module. S15a R16, AC16, S40 R10, R12: the fs adapter's three reads of the Logs routes, a file's stamp and the replace in one step, on a temp folder;
// S48 D-S48-22: the registry read. The process read is test/budget/process-read.budget.test.ts.
// eslint-disable-next-line no-restricted-imports -- the test builds its own temp folder
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { createFsAdapter, isListed } from './fs.ts';

const REGISTRY_READ_MS = loadScaledMs(10_000);

describe('fs adapter reads', () => {
  it('readRange from 10 bytes before the end answers 10 bytes, fileSize answers the size and listNames answers the names of a folder and an empty list for an absent one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ew-fs-'));
    try {
      const fs = createFsAdapter();
      const bytes = Uint8Array.from({ length: 100 }, (_, i) => i);
      const file = join(root, 'daemon-2026-10-31.jsonl');
      await writeFile(file, bytes);
      await writeFile(join(root, 'other.txt'), 'x');

      expect(await fs.fileSize(file)).toBe(100);
      const tail = await fs.readRange(file, 90, 65536);
      expect([...tail]).toEqual([90, 91, 92, 93, 94, 95, 96, 97, 98, 99]);
      expect([...(await fs.readRange(file, 3, 2))]).toEqual([3, 4]);
      expect(new Set(await fs.listNames(root))).toEqual(
        new Set(['daemon-2026-10-31.jsonl', 'other.txt']),
      );
      expect(await fs.listNames(join(root, 'absent'))).toEqual([]);
      await expect(fs.listNames(file)).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('fs adapter: a flushed write (S43 R29a)', () => {
  it('holds the new bytes alone after it, of an absent file and of a longer one, and fails in an absent folder', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ew-fs-'));
    try {
      const fs = createFsAdapter();
      const file = join(root, 'build.xml');
      for (const text of ['the first, longer text', 'short']) {
        await fs.writeFlushed(file, Buffer.from(text));
        expect(await readFile(file, 'utf8')).toBe(text);
      }
      await expect(
        fs.writeFlushed(join(root, 'absent', 'build.xml'), Buffer.from('x')),
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('fs adapter: the rights of a file (S7 R4)', () => {
  it('an icacls that gives no answer fails in its time, the read and the change alike', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ew-fs-'));
    try {
      // Node in the place of icacls runs the file it is handed, which never ends.
      const file = join(root, 'hangs.cjs');
      await writeFile(file, 'setInterval(() => {}, 1000);');
      const fs = createFsAdapter({ exe: process.execPath, timeoutMs: 50 });

      await expect(fs.restrictToUser(file, 'someone')).rejects.toThrow('no answer in 50 ms');
      await expect(fs.isUserAlone(file, 'someone')).rejects.toThrow('no answer in 50 ms');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('fs adapter: a stamp and a replace (S40)', () => {
  it('fileStamp answers the size and the time of the last write, replaceFile puts the new file in the place of the old one and leaves no temp file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ew-fs-'));
    try {
      const fs = createFsAdapter();
      const [held, temp] = [join(root, 'b1.json'), join(root, 'b1.json.tmp')];
      await writeFile(held, 'the old build');
      await writeFile(temp, 'new');
      await utimes(temp, 1_700_000_000, 1_700_000_000);
      const stamp = { sizeBytes: 3, modifiedAtMs: 1_700_000_000_000 } as const;

      expect(await fs.fileStamp(temp)).toEqual(stamp);
      await fs.replaceFile(temp, held);
      expect(await readFile(held, 'utf8')).toBe('new');
      expect(await fs.fileStamp(held)).toEqual(stamp);
      expect(await fs.listNames(root)).toEqual(['b1.json']);
      await expect(fs.fileStamp(temp)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('fs adapter: the process list (S46 D-S46-2)', () => {
  const LISTED = [
    '"System","4","Services","0","2.340 K"',
    '"Path of Building-PoE2.exe","5120","Console","1","410.224 K"',
    '',
  ].join('\r\n');

  it('finds an image in another letter case, and none by a part of its name or a later column', () => {
    expect(isListed(LISTED, ['none.exe', 'PATH OF BUILDING-POE2.EXE'])).toBe(true);
    expect(isListed(LISTED, ['Path of Building.exe', 'Console', '5120'])).toBe(false);
  });

  it.each(['', 'INFO: No tasks are running which match the specified criteria.\r\n'])(
    'a listing with no process in it is an error, never "not running": %o',
    (csv) => {
      expect(() => isListed(csv, ['node.exe'])).toThrow('tasklist listed no process');
    },
  );
});

describe('fs adapter: a registry value (S48 D-S48-22)', () => {
  // A text no Latin code page holds, in every Windows: the first year of a Japanese era.
  const ERAS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\Calendars\\Japanese';
  const live = (): AbortSignal => new AbortController().signal;
  const VERSION = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion';

  it(
    'registryText answers the text of a value, spaces in it too, and null for an absent value and an absent key',
    async () => {
      const fs = createFsAdapter();
      expect(await fs.registryText(VERSION, 'ProductName', live())).toMatch(/^Windows \S.*\S$/u);
      expect(await fs.registryText(ERAS, 'InitialEraYear', live())).toBe('元年');
      expect(await fs.registryText(VERSION, 'ew-no-such-value', live())).toBeNull();
      expect(await fs.registryText(`${VERSION}\\ew-no-such-key`, 'ProductName', live())).toBeNull();
    },
    REGISTRY_READ_MS,
  );

  it('registryText ends with its signal, and refuses a name that could be a command', async () => {
    const fs = createFsAdapter();
    const gone = AbortSignal.abort(new Error('gone'));
    await expect(fs.registryText(VERSION, 'ProductName', gone)).rejects.toThrow();
    await expect(fs.registryText(VERSION, 'a" & ver & "', live())).rejects.toThrow('registry');
  });
});
