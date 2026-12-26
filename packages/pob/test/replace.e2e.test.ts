// @layer e2e. S43 R25, R27, R29 to R29b on a real NTFS folder of its own under the temp folder: what src/save/disk.testkit.ts assumes of Windows, with another process that holds the file open.
import { once } from 'node:events';
import { existsSync, realpathSync } from 'node:fs';
import {
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createChains } from '../src/files/chains.ts';
import { codeOf } from '../src/files/json-file.ts';
import { type SaveFolders, targetOf, WORKBENCH_SAVES } from '../src/save/name.ts';
import { type SaveFiles, sha256Of } from '../src/save/records.ts';
import { createSaver, type ReplacingText, type Saver } from '../src/save/replace.ts';

const TEST_MS = loadScaledMs(30_000);
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const OLD = '<PathOfBuilding2>старый</PathOfBuilding2>';
const NEW = '<PathOfBuilding2>новый</PathOfBuilding2>';

const realPath = (path: string): string =>
  existsSync(path) || dirname(path) === path
    ? realpathSync.native(path)
    : join(realPath(dirname(path)), basename(path));

const diskFiles = (): SaveFiles => ({
  kind: async (path) => {
    try {
      const found = await lstat(path);
      if (found.isFile()) {
        return 'file';
      }
      return found.isDirectory() ? 'dir' : 'other';
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') {
        throw error;
      }
    }
    return 'absent';
  },
  makeDir: async (path) => {
    await mkdir(path, { recursive: true });
  },
  listNames: async (path) => readdir(path),
  readBytes: async (path) => readFile(path),
  fileStamp: async (path) => {
    const { size, mtimeMs } = await stat(path);
    return { sizeBytes: size, modifiedAtMs: mtimeMs };
  },
  writeFlushed: async (path, bytes) => {
    const handle = await open(path, 'w');
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  replaceFile: async (from, to) => rename(from, to),
  linkNoReplace: async (from, to) => link(from, to),
  removeFile: async (path) => rm(path, { force: true }),
  realPath,
});

const errorOf = async (work: Promise<unknown>): Promise<string | null> => {
  const [end] = await Promise.allSettled([work]);
  return end.status === 'rejected' ? codeOf(end.reason) : 'none';
};

type Share = 'None' | 'ReadWrite' | 'ReadWrite, Delete';

// Another process that opens the file as .NET does, says so, writes on when told to, and lets go when its input ends.
const holder = async (path: string, share: Share) => {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$file = [IO.File]::Open($env:HELD, 'Open', 'ReadWrite', '${share}')`,
    "[Console]::Out.WriteLine('held')",
    'while ($null -ne [Console]::In.ReadLine()) {',
    "  $file.SetLength(0); $bytes = [Text.Encoding]::UTF8.GetBytes('written by the handle')",
    "  $file.Write($bytes, 0, $bytes.Length); $file.Flush(); [Console]::Out.WriteLine('written')",
    '}',
    '$file.Dispose()',
  ].join('\n');
  const child = spawnTracked(
    POWERSHELL,
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { env: { SystemRoot: 'C:\\Windows', HELD: path }, stdio: 'pipe' },
  );
  const { stdin, stdout } = child;
  if (stdin === null || stdout === null) {
    throw new Error('the holder has no pipes');
  }
  const lines = createInterface({ input: stdout })[Symbol.asyncIterator]();
  const said = async (): Promise<unknown> => (await lines.next()).value;
  expect(await said()).toBe('held');
  return {
    write: async (): Promise<void> => {
      stdin.write('\n');
      expect(await said()).toBe('written');
    },
    letGo: async (): Promise<void> => {
      const closed = once(child, 'close');
      stdin.end();
      await closed;
    },
  };
};

describe('a save on a real disk', { timeout: TEST_MS }, () => {
  const files = diskFiles();
  let root = '';

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ew-save-')));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  // A folder and a saver of each test's own.
  const place = async (name: string) => {
    const dir = join(root, name, 'Builds');
    const dataDir = join(root, name, 'data');
    await mkdir(dir, { recursive: true });
    const waits: number[] = [];
    const saverWith = (over: Partial<SaveFiles> = {}, nowMs = 1_797_225_727_000): Saver =>
      createSaver({
        files: { ...files, ...over },
        dataDir,
        clock: { nowMs: () => nowMs },
        wait: async (ms) => {
          await Promise.resolve();
          waits.push(ms);
        },
        inTurn: createChains().inTurn,
      });
    const builds = { poe1: null, poe2: dir };
    const folders: SaveFolders = { dataDir, builds, rules: WORKBENCH_SAVES };
    const target = async (asked: { name: string } | { file: string }) =>
      targetOf({ ...asked, game: 'poe2', folders, files });
    return { dir, copies: join(dataDir, 'pob', 'copies'), waits, saverWith, target };
  };
  const replacing = (seen = OLD): ReplacingText => ({
    bytes: Buffer.from(NEW),
    for: { buildId: 'b0123456789ab', ownerWords: 'да' },
    seenHash: sha256Of(Buffer.from(seen)),
  });

  it('gives a link on a taken name, in other letters and on a folder too, the error the saver reads', async () => {
    const { dir } = await place('link');
    const [from, to] = [join(dir, 'from.xml'), join(dir, 'Орб.xml')];
    await writeFile(from, NEW);
    await writeFile(to, OLD);
    await mkdir(join(dir, 'folder.xml'));
    for (const taken of [to, join(dir, 'ОРБ.XML'), join(dir, 'folder.xml')]) {
      expect(await errorOf(files.linkNoReplace(from, taken)), taken).toBe('EEXIST');
    }
    expect(await readFile(to, 'utf8')).toBe(OLD);
  });

  it('replaces a file with a long name that is not English, deep in a path over 260 characters', async () => {
    const { dir, copies, saverWith, target } = await place('long');
    const name = `${'指輪'.repeat(20)} Кольцо \u{1F48D} ö`.padEnd(100, 'ж');
    const deep = join(dir, 'д'.repeat(90), 'e'.repeat(90));
    const file = join(deep, `${name}.xml`);
    expect([name.length, file.length > 260]).toEqual([100, true]);
    await mkdir(deep, { recursive: true });
    await writeFile(file, OLD);
    expect(await target({ file })).toEqual({ ok: true, value: { path: file, exists: true } });
    const outcome = await saverWith().replace(file, replacing());
    const copy = join(copies, `${name}.20261214T052207Z.xml`);
    expect(outcome).toEqual({ kind: 'saved', unfinished: null, copy, beside: null });
    expect(await readFile(file, 'utf8')).toBe(NEW);
    expect(await readFile(copy, 'utf8')).toBe(OLD);
    expect(await readdir(deep)).toEqual([`${name}.xml`]);
    expect(await saverWith().ownerOf(file, Buffer.from(NEW))).toBe('module');
  });

  it('refuses a new file through a junction out of the builds folder, and follows one to a file that is there', async () => {
    const { dir, target } = await place('junction');
    const outside = join(root, 'junction', 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'his.xml'), OLD);
    await symlink(outside, join(dir, 'out'), 'junction');
    expect(await target({ file: join(dir, 'out', 'new.xml') })).toMatchObject({
      error: { code: 'outside-folder' },
    });
    expect(await target({ file: join(dir, 'OUT', 'HIS.xml') })).toEqual({
      ok: true,
      value: { path: join(outside, 'his.xml'), exists: true },
    });
    await symlink(outside, join(dir, 'Exile Workbench'), 'junction');
    expect(await target({ name: 'new' })).toMatchObject({ error: { code: 'outside-folder' } });
    expect(await readdir(outside)).toEqual(['his.xml']);
  });

  it('changes nothing while another process holds the file with no delete sharing', async () => {
    const { dir, copies, waits, saverWith } = await place('held');
    const file = join(dir, 'orb.xml');
    await writeFile(file, OLD);
    const other = await holder(file, 'ReadWrite');
    const outcome = await saverWith().replace(file, replacing());
    expect(outcome).toEqual({
      ...{ kind: 'failed', step: 'the capture', reason: 'EBUSY' },
      ...{ copy: null, beside: null },
    });
    expect(waits).toEqual([50, 50, 50]);
    await other.letGo();
    expect(await readdir(dir)).toEqual(['orb.xml']);
    expect(await readFile(file, 'utf8')).toBe(OLD);
    expect(await errorOf(readdir(copies))).toBe('ENOENT');
    expect(await saverWith().replace(file, replacing())).toMatchObject({ kind: 'saved' });
  });

  it('reads no file that another process holds for itself, and names the step', async () => {
    const { dir, saverWith } = await place('closed');
    const file = join(dir, 'orb.xml');
    await writeFile(file, OLD);
    const other = await holder(file, 'None');
    expect(await saverWith().replace(file, replacing())).toMatchObject({
      ...{ kind: 'failed', step: 'the old file' },
    });
    await other.letGo();
    expect(await readdir(dir)).toEqual(['orb.xml']);
    expect(await readFile(file, 'utf8')).toBe(OLD);
  });

  it('replaces a file held with delete sharing, and keeps what the holder writes into the captured one', async () => {
    const { dir, copies, saverWith } = await place('shared');
    const file = join(dir, 'orb.xml');
    await writeFile(file, OLD);
    const other = await holder(file, 'ReadWrite, Delete');
    // It writes once the copy is made and the new file has the name.
    const linkNoReplace: SaveFiles['linkNoReplace'] = async (from, to) => {
      await files.linkNoReplace(from, to);
      if (to === file) {
        await other.write();
      }
    };
    const outcome = await saverWith({ linkNoReplace }).replace(file, replacing());
    expect(outcome).toMatchObject({ kind: 'saved', unfinished: null, beside: null });
    expect(await readdir(dir)).toEqual(['orb.xml']);
    expect(await readFile(file, 'utf8')).toBe(NEW);
    await other.letGo();
    const kept = await Promise.all(
      (await readdir(copies)).map(async (name) => readFile(join(copies, name), 'utf8')),
    );
    expect(new Set(kept)).toEqual(new Set([OLD, 'written by the handle']));
  });

  it('gives the old file back after a stop right behind the capture, its new text gone an hour later', async () => {
    const { dir, saverWith } = await place('stopped');
    const file = join(dir, 'orb.xml');
    await writeFile(file, OLD);
    let isStopped = false;
    const until =
      <A extends readonly unknown[], T>(call: (...args: A) => Promise<T>) =>
      async (...args: A): Promise<T> => {
        if (isStopped) {
          throw new Error('stopped');
        }
        return call(...args);
      };
    const stopping: Partial<SaveFiles> = {
      kind: until(files.kind),
      readBytes: until(files.readBytes),
      removeFile: until(files.removeFile),
      writeFlushed: until(files.writeFlushed),
      linkNoReplace: until(files.linkNoReplace),
      replaceFile: until(async (from, to) => {
        await files.replaceFile(from, to);
        isStopped = from === file;
      }),
    };
    await saverWith(stopping).replace(file, replacing());
    expect((await readdir(dir)).filter((name) => !name.endsWith('.tmp'))).toEqual([
      'orb.xml.ew-old',
    ]);
    expect(await saverWith().finishPending()).toEqual({
      finished: [file],
      waiting: [],
      broken: [],
    });
    expect(await readFile(file, 'utf8')).toBe(OLD);
    const [left = ''] = (await readdir(dir)).filter((name) => name.endsWith('.tmp'));
    const { mtimeMs } = await stat(join(dir, left));
    const later = saverWith({}, mtimeMs + 3_600_001);
    expect(await later.replace(file, replacing())).toMatchObject({ kind: 'saved' });
    expect(await readdir(dir)).toEqual(['orb.xml']);
  });
});
