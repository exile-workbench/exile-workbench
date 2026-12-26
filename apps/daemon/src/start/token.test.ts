// @layer module. The daemon token (S7 R4, AC5, AC6): kept, refused unchanged, created once with a user-only ACL, the temp file always removed, the token never in a message.
// eslint-disable-next-line no-restricted-imports -- the test builds and reads its own temp data folders
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnTracked } from '@exile-workbench/config/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFsAdapter, type FsAdapter } from '../adapters/fs.ts';
import type { StartStep } from './flags.ts';
import { createTokenDeps, loadOrCreateToken, type TokenDeps } from './token.ts';

const ICACLS = 'C:\\Windows\\System32\\icacls.exe';
const VALID = 'a'.repeat(32) + '0123456789abcdef'.repeat(2);
const FRESH = 'f'.repeat(64);

const WHOAMI = 'C:\\Windows\\System32\\whoami.exe';

const runTool = async (cmd: string, args: readonly string[]): Promise<string> => {
  const child = spawnTracked(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    out += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    err += chunk.toString('utf8');
  });
  const code = await new Promise<number | null>((done) => {
    child.once('close', (exitCode: number | null) => {
      done(exitCode);
    });
  });
  expect(err).toBe('');
  expect(code).toBe(0);
  return out;
};

// `icacls <file> /save <out>` writes UTF-16LE: the file name, then its DACL as SDDL. `D:P` is a
// protected DACL (inheritance off); each `(...)` is one ACE.
const readDacl = async (path: string, saveTo: string): Promise<string> => {
  await runTool(ICACLS, [path, '/save', saveTo]);
  const lines = (await readFile(saveTo, 'utf16le')).split(/\r?\n/u);
  return lines[1]?.trim() ?? '';
};

// The current user's SID: `whoami /user /fo csv /nh` prints `"<domain>\<user>","<SID>"`.
const currentSid = async (): Promise<string> => {
  const sid = /,"(S-1-[\d-]+)"/u.exec(await runTool(WHOAMI, ['/user', '/fo', 'csv', '/nh']))?.[1];
  if (sid === undefined) {
    throw new Error('whoami printed no SID');
  }
  return sid;
};
const detailOf = <T>(step: StartStep<T>): string => (step.ok ? '' : step.error.detail);
const reasonOf = <T>(step: StartStep<T>): string => (step.ok ? 'ok' : step.error.reason);

describe('token', () => {
  let dataDir = '';
  const tokenPath = (): string => join(dataDir, 'daemon-token');
  const tempPath = (): string => join(dataDir, 'daemon-token.tmp');
  const deps = (over: Partial<TokenDeps> = {}): TokenDeps => ({
    ...createTokenDeps(),
    newToken: () => FRESH,
    ...over,
  });
  const failing = (name: keyof FsAdapter): FsAdapter => ({
    ...createFsAdapter(),
    [name]: async () => {
      await Promise.resolve();
      throw Object.assign(new Error(`planted ${FRESH}`), { code: 'EPLANTED' });
    },
  });

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'ew-token-'));
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it('a valid token survives a restart, 63 hex refuses unchanged, a leftover tmp is replaced', async () => {
    await writeFile(tokenPath(), VALID);
    expect(await loadOrCreateToken(dataDir, deps())).toEqual({ ok: true, value: VALID });
    expect(await loadOrCreateToken(dataDir, deps())).toEqual({ ok: true, value: VALID });
    expect(await readFile(tokenPath(), 'utf8')).toBe(VALID);

    await writeFile(tokenPath(), VALID.slice(1));
    const refused = await loadOrCreateToken(dataDir, deps());
    expect(reasonOf(refused)).toBe('token');
    expect(detailOf(refused)).not.toContain(VALID.slice(1));
    expect(await readFile(tokenPath(), 'utf8')).toBe(VALID.slice(1));

    await rm(tokenPath());
    await writeFile(tempPath(), 'left by a killed start');
    expect(await loadOrCreateToken(dataDir, deps())).toEqual({ ok: true, value: FRESH });
    expect(await readFile(tokenPath(), 'utf8')).toBe(FRESH);
    expect(await createFsAdapter().kind(tempPath())).toBe('absent');
  });

  it.each([
    { folder: 'that hands its rights down', isBare: false },
    // Windows then gives a new file the default rights of the login, as its own: SYSTEM and Administrators in an elevated one.
    { folder: 'that hands no rights down', isBare: true },
  ])(
    'in a folder $folder the created file has a protected DACL with exactly one ACE: full access for the current user',
    async ({ isBare }) => {
      if (isBare) {
        await runTool(ICACLS, [
          dataDir,
          '/inheritance:r',
          '/grant:r',
          `${createTokenDeps().account}:F`,
        ]);
      }
      expect(reasonOf(await loadOrCreateToken(dataDir, createTokenDeps()))).toBe('ok');
      const dacl = await readDacl(tokenPath(), join(dataDir, 'acl-save.sddl'));
      // P = protected (inheritance off); AI (auto-inherited) may follow; one ACE: allow, no flags, FA.
      expect(dacl).toMatch(/^D:P(AI)?\(A;;FA;;;S-1-[\d-]+\)$/u);
      expect(dacl.endsWith(`;;;${await currentSid()})`)).toBe(true);
    },
  );

  it.each(['daemon-token', 'bank-refused-key'])(
    "a %s others may read keeps its value and is the current user's alone after the start, which the next one leaves as it is",
    async (name) => {
      const path = join(dataDir, name);
      await writeFile(path, VALID);
      // S-1-1-0 is Everyone.
      await runTool(ICACLS, [path, '/grant', '*S-1-1-0:R']);
      const restricted: string[] = [];
      const real = createFsAdapter();
      const watched: FsAdapter = {
        ...real,
        restrictToUser: async (at, account) => {
          restricted.push(at);
          await real.restrictToUser(at, account);
        },
      };

      for (const start of ['the healing one', 'the next one']) {
        const step = await loadOrCreateToken(dataDir, deps({ fs: watched }), name);
        expect(step, start).toEqual({ ok: true, value: VALID });
      }

      expect(await readDacl(path, join(dataDir, 'acl-save.sddl'))).toMatch(
        /^D:P(AI)?\(A;;FA;;;S-1-[\d-]+\)$/u,
      );
      expect(await readFile(path, 'utf8')).toBe(VALID);
      expect(restricted).toEqual([`${path}.tmp`]);
    },
  );

  it.each(['isUserAlone', 'restrictToUser', 'replaceFile'] as const)(
    'a token others may read refuses the start when %s fails, and stays',
    async (name) => {
      await writeFile(tokenPath(), VALID);
      const step = await loadOrCreateToken(dataDir, deps({ fs: failing(name) }));

      expect(reasonOf(step)).toBe('token');
      expect(detailOf(step)).not.toContain(VALID);
      expect(await readFile(tokenPath(), 'utf8')).toBe(VALID);
      expect(await createFsAdapter().kind(tempPath())).toBe('absent');
    },
  );

  it('creates a fresh token of 64 lower-case hex with no newline', async () => {
    const created = await loadOrCreateToken(dataDir, createTokenDeps());
    const value = created.ok ? created.value : '';
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(await readFile(tokenPath(), 'utf8')).toBe(value);
  });

  it('refuses an empty, whitespace, newline-ended, upper-case or BOM file and keeps its bytes', async () => {
    const bad = [
      '',
      '   ',
      `${VALID}\n`,
      `${VALID}\r\n`,
      VALID.toUpperCase(),
      `\uFEFF${VALID}`,
      ` ${VALID}`,
    ];
    for (const content of bad) {
      await writeFile(tokenPath(), content);
      const step = await loadOrCreateToken(dataDir, deps());
      expect(reasonOf(step), JSON.stringify(content)).toBe('token');
      expect(detailOf(step)).not.toContain(VALID);
      expect(detailOf(step).toLowerCase()).not.toContain(VALID);
      expect(await readFile(tokenPath(), 'utf8')).toBe(content);
    }
  });

  it('refuses a daemon-token folder and keeps it', async () => {
    await mkdir(tokenPath());
    expect(reasonOf(await loadOrCreateToken(dataDir, deps()))).toBe('token');
    expect(await createFsAdapter().kind(tokenPath())).toBe('dir');
  });

  it('an ACL that cannot be set refuses with token, deletes the temp file and writes no token', async () => {
    const step = await loadOrCreateToken(dataDir, deps({ fs: failing('restrictToUser') }));
    expect(step).toEqual({
      ok: false,
      error: { reason: 'token', detail: `cannot set the ACL of ${tempPath()}: EPLANTED` },
    });
    const fs = createFsAdapter();
    expect(await fs.kind(tempPath())).toBe('absent');
    expect(await fs.kind(tokenPath())).toBe('absent');
  });

  it('an unknown account makes icacls fail: token, no temp file, no token', async () => {
    const step = await loadOrCreateToken(dataDir, deps({ account: 'no-such-account-ew-test' }));
    expect(reasonOf(step)).toBe('token');
    expect(detailOf(step)).not.toContain(FRESH);
    const fs = createFsAdapter();
    expect(await fs.kind(tempPath())).toBe('absent');
    expect(await fs.kind(tokenPath())).toBe('absent');
  });

  it('a failed rename or read-back never names the token and leaves no temp file', async () => {
    for (const name of ['linkNoReplace', 'writeBytes'] as const) {
      const step = await loadOrCreateToken(dataDir, deps({ fs: failing(name) }));
      expect(reasonOf(step), name).toBe('token');
      expect(detailOf(step)).not.toContain(FRESH);
      expect(await createFsAdapter().kind(tempPath())).toBe('absent');
    }
  });

  it('a token source that gives no 64 hex refuses and writes nothing', async () => {
    const step = await loadOrCreateToken(dataDir, deps({ newToken: () => 'short' }));
    expect(reasonOf(step)).toBe('token');
    expect(await createFsAdapter().kind(tokenPath())).toBe('absent');
  });
});
