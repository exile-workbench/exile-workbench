// @layer module. ADR-0008: the whole checks refuse a run by hand without --before-install, run as before on
// another machine, and a commit green once is not run again: never for a dirty tree, another commit, command, node or installed lockfile.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { dropRepo, put, writeRepo } from '../../packages/config/testing/gate-fixture.ts';
import { beforeInstall, isOnLaptop } from './before-install.mjs';
import { recordPaths } from './full-record.mjs';

const LOCK = 'node_modules/.pnpm/lock.yaml';
const RECORD = recordPaths('.git').green;

describe('a whole check started by hand', () => {
  let root = '';
  let said: string[] = [];
  let runs = 0;
  // The real git over a planted repo: scripts/gate-static.test.ts.
  let tree = { status: '', head: 'a'.repeat(40) };
  const git = async (dir: string, args: readonly string[]): Promise<string> => {
    const answers: Readonly<Record<string, string>> = {
      status: tree.status,
      log: 'aaaaaaaaa base',
    };
    return Promise.resolve(
      answers[args[0] ?? ''] ?? (args.includes('--git-common-dir') ? `${dir}/.git` : tree.head),
    );
  };
  beforeAll(() => {
    root = writeRepo({});
  });
  afterAll(() => {
    dropRepo(root);
  });
  beforeEach(() => {
    said = [];
    runs = 0;
    tree = { status: '', head: 'a'.repeat(40) };
    put(root, LOCK, 'lock 1\n');
    put(root, RECORD, '');
  });

  const start = async (
    over: Partial<Parameters<typeof beforeInstall>[0]> = {},
    end: { readonly code: number; readonly isWhole: boolean } = { code: 0, isWhole: true },
    during: () => void = () => undefined,
  ): Promise<number> =>
    beforeInstall(
      {
        who: 'static',
        command: async () => Promise.resolve('static'),
        root,
        isAsked: true,
        isAgain: false,
        node: 'v24.0.0',
        now: () => Date.parse('2026-12-25T08:00:00.000Z'),
        git,
        print: (line) => {
          said.push(line);
        },
        ...over,
      },
      async () => {
        runs += 1;
        during();
        return Promise.resolve(end);
      },
    );

  it('is refused at once in one line that names pnpm t and the flag', async () => {
    expect(await start({ isAsked: false })).toBe(2);
    expect(runs).toBe(0);
    expect(said).toEqual([
      expect.stringMatching(/^static: DID NOT RUN.*pnpm t.*--before-install/u),
    ]);
  });

  it('runs without the flag only where its caller says that another machine was sent the bare words', async () => {
    const far = { CARGO_BUILD_BUILD_DIR: 'C:/build/far/b/k/{workspace-path-hash}' };

    expect(isOnLaptop(far)).toBe(true);
    expect(isOnLaptop({ CARGO_BUILD_BUILD_DIR: 'C:/builds' })).toBe(false);
    expect(await start({ isAsked: false, isSent: true })).toBe(0);
    expect(runs).toBe(1);
  });

  it('is not run again on a commit it passed on, and says when that was; --again runs it', async () => {
    await start();
    expect(await start()).toBe(0);
    expect(runs).toBe(1);
    expect(said).toEqual([expect.stringMatching(/^static: PASS already.*UTC.*--again/u)]);

    await start({ isAgain: true });
    expect(runs).toBe(2);
  });

  it.each([
    { what: 'another command', over: { command: async () => Promise.resolve('landing abc') } },
    { what: 'another node', over: { node: 'v24.0.1' } },
  ])('$what has no record', async ({ over }) => {
    await start();
    await start(over);

    expect(runs).toBe(2);
  });

  it('another commit and another installed lockfile have none', async () => {
    await start();
    put(root, LOCK, 'lock 2\n');
    await start();
    expect(runs).toBe(2);

    tree = { ...tree, head: 'b'.repeat(40) };
    await start();
    expect(runs).toBe(3);
  });

  it.each([
    { what: 'a red run', end: { code: 1, isWhole: true } },
    { what: 'one that did not run', end: { code: 2, isWhole: true } },
    { what: 'a green one that left a leg out', end: { code: 0, isWhole: false } },
  ])('$what leaves no record', async ({ end }) => {
    expect(await start({}, end)).toBe(end.code);
    await start();

    expect(runs).toBe(2);
  });

  it('a dirty tree is run each time', async () => {
    tree = { ...tree, status: '?? b.ts\n' };
    await start();
    await start();

    expect(runs).toBe(2);
  });

  it('a file changed while it ran leaves no record', async () => {
    await start({}, { code: 0, isWhole: true }, () => {
      tree = { ...tree, status: ' M a.ts\n' };
    });
    tree = { ...tree, status: '' };
    await start();

    expect(runs).toBe(2);
  });

  it('a submodule checked out since is another tree', async () => {
    await start();
    put(root, 'vendor/pob1/.git', 'gitdir\n');
    await start();
    dropRepo(`${root}/vendor`);

    expect(runs).toBe(2);
  });

  it('a tree with the private folder is another one: tests that skip without it run there', async () => {
    await start();
    put(root, 'private/README.md', 'x\n');
    await start();
    dropRepo(`${root}/private`);

    expect(runs).toBe(2);
  });

  it('a torn record is none', async () => {
    await start();
    put(root, RECORD, '[{"key":"');
    await start();

    expect(runs).toBe(2);
  });
});
