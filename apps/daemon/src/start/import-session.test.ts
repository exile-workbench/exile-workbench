// @layer module. S27 R19 / AC10: the cookie import over a temp data folder and a reversible fake DPAPI, its exit codes, its one line and no value anywhere.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folder
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionStore, type Dpapi } from '@exile-workbench/trade';
import { afterEach, describe, expect, it } from 'vitest';
import { runImportSession, type ImportSessionOptions } from './import-session.ts';

const VALUE = 'fixture0session0value';
const STORED = 'stored0session0value';
const SESSION_FILE = 'poesessid.dpapi';
const MARK = 0x5a;

const fakeDpapi = (): Dpapi => ({
  protect: (plain) => plain.map((b) => b ^ MARK),
  unprotect: (blob) => blob.map((b) => b ^ MARK),
});

describe('import session', () => {
  const dirs: string[] = [];
  const tempDir = async (): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'ew-import-'));
    dirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map(async (dir) => rm(dir, { recursive: true, force: true })));
  });

  type Run = { readonly code: number; readonly out: string; readonly dataDir: string };
  type Case = Partial<Pick<ImportSessionOptions, 'replace' | 'dpapi' | 'dataDir' | 'file'>> & {
    readonly text?: string | Uint8Array;
  };

  const sourceOf = async (dataDir: string) =>
    createSessionStore({ dir: dataDir, dpapi: fakeDpapi() }).source();

  const run = async (given: Case = {}): Promise<Run> => {
    const dataDir = given.dataDir ?? (await tempDir());
    const file = given.file ?? join(await tempDir(), 'cookie.txt');
    if (given.file === undefined) {
      await writeFile(file, given.text ?? VALUE);
    }
    const lines: string[] = [];
    const code = await runImportSession({
      file,
      replace: given.replace ?? false,
      dataDir,
      dpapi: given.dpapi ?? fakeDpapi,
      io: {
        stdout: (text) => {
          lines.push(text);
        },
      },
    });
    return { code, out: lines.join(''), dataDir };
  };

  it('a valid value with a CR LF prints ok true, exits 0, the source answers it without the CR LF, the file is byte-equal and no captured line holds the value', async () => {
    const file = join(await tempDir(), 'cookie.txt');
    const bytes = Buffer.from(`${VALUE}\r\n`);
    await writeFile(file, bytes);
    const done = await run({ file });
    expect(done).toMatchObject({ code: 0, out: '{"ok":true}\n' });
    expect(await sourceOf(done.dataDir)).toEqual({ ok: true, value: VALUE });
    expect(await readFile(file)).toEqual(bytes);
    expect(await readdir(done.dataDir)).toEqual([SESSION_FILE]);
    expect(done.out).not.toContain(VALUE);

    // One trailing LF is dropped, a second one is a character of the value.
    expect((await run({ text: `${VALUE}\n` })).code).toBe(0);
    expect((await run({ text: `${VALUE}\n\n` })).out).toBe('{"ok":false,"rule":"character"}\n');
  });

  it('one byte order mark at the start of the file is dropped', async () => {
    const done = await run({ text: `\uFEFF${VALUE}\r\n` });
    expect(done).toMatchObject({ code: 0, out: '{"ok":true}\n' });
    expect(await sourceOf(done.dataDir)).toEqual({ ok: true, value: VALUE });
  });

  it('a value breaking a rule prints ok false with the rule and exits 1, an existing poesessid.dpapi without replace exits 1 session-exists with the stored value unchanged, and a missing file or a throwing DPAPI exits 2', async () => {
    const refusals = [
      ['ab;c', 'semicolon'],
      ['', 'empty'],
      ['a b', 'character'],
      [`\uFEFF\uFEFF${VALUE}`, 'character'],
      [Uint8Array.from([0xff, 0xfe, 0x61]), 'character'],
      ['a'.repeat(4097), 'too-large'],
    ] as const;
    for (const [text, rule] of refusals) {
      const done = await run({ text });
      expect(done, rule).toMatchObject({ code: 1, out: `{"ok":false,"rule":"${rule}"}\n` });
      expect(await readdir(done.dataDir), rule).toEqual([]);
    }
    expect((await run({ text: 'a'.repeat(4096) })).code).toBe(0);

    const held = await tempDir();
    await createSessionStore({ dir: held, dpapi: fakeDpapi() }).save(STORED);
    const exists = await run({ dataDir: held });
    expect(exists).toMatchObject({ code: 1, out: '{"ok":false,"rule":"session-exists"}\n' });
    expect(await sourceOf(held)).toEqual({ ok: true, value: STORED });
    expect((await run({ dataDir: held, replace: true })).code).toBe(0);
    expect(await sourceOf(held)).toEqual({ ok: true, value: VALUE });

    const absent = join(await tempDir(), 'absent');
    const notRun = [
      [await run({ file: absent }), 'file'],
      [await run({ dataDir: absent }), 'data-dir'],
      [
        await run({
          dpapi: () => {
            throw new Error(VALUE);
          },
        }),
        'dpapi',
      ],
    ] as const;
    for (const [done, rule] of notRun) {
      expect(done, rule).toMatchObject({ code: 2, out: `{"ok":false,"rule":"${rule}"}\n` });
    }

    // A protect that throws the value: the store's own rule, exit 1, and nothing of the message.
    const failing = await run({
      dpapi: () => ({
        ...fakeDpapi(),
        protect: (plain) => {
          throw new Error(new TextDecoder().decode(plain));
        },
      }),
    });
    expect(failing).toMatchObject({ code: 1, out: '{"ok":false,"rule":"write"}\n' });
    expect(await readdir(failing.dataDir)).toEqual([]);
  });
});
