// @layer unit. S11 R1, AC1: the database name is checked before any connect, and the password file's text reaches no output.
import { describe, expect, it } from 'vitest';
import { createMemoryImageFs } from './images/png.ts';
import { main, type MainDeps } from './main.ts';

const PASSWORD = 'pw-Secret-42';
const ARGS = ['--data-dir', 'C:/data', '--pg-password-file', 'C:/pw.txt'] as const;

const worldOf = (): {
  readonly deps: MainDeps;
  readonly out: string[];
  readonly err: string[];
  readonly connects: () => number;
} => {
  const out: string[] = [];
  const err: string[] = [];
  const state = { connects: 0 };
  const deps: MainDeps = {
    openStore: async () =>
      Promise.resolve({ ok: false, error: { code: 'store.locked', detail: 'held' } }),
    openPg: async () => {
      state.connects += 1;
      return Promise.resolve({
        ok: false,
        error: { code: 'pg.auth', detail: '28P01 password authentication failed' },
      });
    },
    readFile: async () => Promise.resolve(`${PASSWORD}\n`),
    imageFs: createMemoryImageFs(),
    clocks: {
      nowMs: () => 0,
      monoMs: () => 0,
      yieldMacrotask: async () => Promise.resolve(),
      setTimeout: () => () => undefined,
    },
    setPriority: () => undefined,
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
  };
  return { deps, out, err, connects: () => state.connects };
};

describe('export-pg cli', () => {
  it('--pg-database apt_archive exits 2 before connecting, and no stdout, stderr or archive line of a fixture run contains the password file text', async () => {
    const named = worldOf();
    expect(await main([...ARGS, '--pg-database', 'apt_archive'], named.deps)).toBe(2);
    expect(named.connects()).toBe(0);
    expect(named.err.join('')).toContain('apt_archive');

    // An auth refusal quotes PostgreSQL's code and message, never the password (the fixture run's archive: main.module.test.ts).
    const refused = worldOf();
    expect(await main(ARGS, refused.deps)).toBe(2);
    expect(refused.connects()).toBe(1);
    expect(refused.err.join('')).toContain('pg.auth: 28P01');
    expect([...refused.out, ...refused.err].join('')).not.toContain(PASSWORD);
  });
});
