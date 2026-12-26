// @layer budget (each case runs a publication or its refusal over throwaway git repositories: over the module cap by git's processes).
// What a part's repository gets and what is refused, on throwaway git repositories: the seam is git itself. pnpm is a fake, the real one runs at every publication.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  makeFakeSuperproject,
  makeFakeVendor,
  runGit,
  runScript,
  tempFolders,
} from '../../apps/overlay/build/fake-vendor.ts';
import { loadScaledMs } from '../../packages/config/testing/index.ts';
import { Refused } from './list.mjs';
import type { Pnpm } from './checks.mjs';
import { publish } from './publish.mjs';

const LIST = Object.freeze({
  take: ['packages/a', 'LICENSE'],
  leave: { 'packages/a/**/*.e2e.ts': 'starts a program' },
  vendorFiles: { 'vendor/apt': ['LICENSE', 'data/lf.txt', 'data/x.ndjson'] },
  submodules: ['vendor/pob'],
});
const CI = ['install --frozen-lockfile', 'run lint', 'run test', 'run build']
  .map((run) => `      - run: pnpm ${run}\n`)
  .join('');
const green = async () =>
  Promise.resolve({ code: 0, signal: null, error: undefined, stdout: '', stderr: '' });

const folders = tempFolders('ew-parts-');
/** The source tree: `first` and `second` are commits of `root`, `lists` a third one with the lists only a refusal reads, `other` follows none of them. */
const plant = () => {
  const dir = folders.make();
  makeFakeVendor(join(dir, 'apt'), {
    LICENSE: 'MIT of apt\n',
    // A line end git would write as this machine's own, and one that is in the commit as it is.
    '.gitattributes': '* text=auto\n*.ndjson -text\n',
    'data/lf.txt': 'one\ntwo\n',
    'data/x.ndjson': '{"a":1}\r\n',
    'big/unused.bin': 'x',
  });
  makeFakeVendor(join(dir, 'pob'), { 'src/Launch.lua': 'print(1)\n' });
  const root = join(dir, 'tree');
  for (const name of ['public', 'tool', 'pages', 'taken']) {
    runGit(dir, ['init', '-q', '--bare', '-b', 'main', `${name}.git`]);
  }
  const tool = { repository: join(dir, 'tool.git'), ...LIST };
  makeFakeSuperproject(root, {
    vendors: { apt: join(dir, 'apt'), pob: join(dir, 'pob') },
    files: {
      'package.json': JSON.stringify({ repository: { url: `git+${join(dir, 'public.git')}` } }),
      LICENSE: 'MIT of the tree\n',
      'packages/a/src/index.ts': 'export const a = 1;\n',
      'packages/a/src/run.e2e.ts': 'never published\n',
      'packages/a/package.json': '{ "name": "of the tree" }\n',
      'packages/b/index.ts': 'another package\n',
      'parts/tool.json': JSON.stringify(tool),
      'parts/tool/package.json': '{ "name": "tool", "version": "0.1.0" }\n',
      'parts/tool/packages/a/package.json': '{ "name": "of the part" }\n',
      'parts/tool/.gitignore': 'dist\n',
      'parts/tool/.github/workflows/ci.yml': CI,
      'parts/bare.json': JSON.stringify({ ...tool, submodules: [] }),
      'parts/half.json': JSON.stringify(tool),
      'parts/half/README.md': 'half a part\n',
      'parts/pages.json': JSON.stringify({
        ...{ build: false, take: [], leave: {}, vendorFiles: {}, submodules: [] },
        repository: join(dir, 'pages.git'),
      }),
      'parts/pages/profile/README.md': 'a page\n',
    },
  });
  runGit(root, ['config', 'user.name', 'ew-test']);
  runGit(root, ['config', 'user.email', 'user@example.com']);
  const commit = (files: Readonly<Record<string, string>>, subject: string): string => {
    makeFakeVendor(root, files);
    runGit(root, ['commit', '-q', '--amend', '--no-verify', '-m', subject]);
    return runGit(root, ['rev-parse', 'HEAD']);
  };
  const first = runGit(root, ['rev-parse', 'HEAD']);
  const other = runGit(root, ['commit-tree', 'HEAD^{tree}', '-m', 'another history']);
  commit({ 'packages/b/index.ts': 'a change elsewhere\n' }, 'fix(b): nothing of the part');
  const second = commit({ 'packages/a/src/index.ts': 'export const a = 2;\n' }, 'feat(a): a is 2');
  const lists = commit(
    {
      'parts/other.json': JSON.stringify({ ...tool, repository: join(dir, 'taken.git') }),
      'parts/other/package.json': '{}\n',
      'parts/gone.json': JSON.stringify({ ...tool, take: ['packages/a', 'packages/gone'] }),
      'parts/gone/package.json': '{}\n',
    },
    'chore: lists of other parts',
  );
  // The working folder is never read.
  writeFileSync(join(root, 'packages/a/src/index.ts'), 'not committed\n');
  runGit(root, ['remote', 'add', 'public', join(dir, 'public.git')]);
  // `lists` lies on a public branch this checkout knows, and not on main.
  runGit(root, ['push', '-q', 'public', `${second}:refs/heads/main`, `${lists}:refs/heads/next`]);
  runGit(root, ['fetch', '-q', 'public']);
  return Object.freeze({ root, first, second, lists, other, dir });
};
const source = plant();

type Given = {
  /** None is `--push`. */
  readonly to?: string;
  readonly from?: string;
  readonly subject?: string;
  readonly part?: string;
  readonly pnpm?: Pnpm;
};
const run = async (given: Given) => {
  const { to, from = source.first, part = 'tool', pnpm = green } = given;
  const { subject = 'Tool 0.1.0: the first public version' } = given;
  const said: string[] = [];
  await publish(
    { root: source.root, part, from, to, subject },
    { pnpm, say: (line: string) => said.push(line) },
  );
  return said.join('\n');
};
const files = (repo: string, at = 'main'): readonly string[] =>
  runGit(repo, ['ls-tree', '-r', '--name-only', at]).split('\n');
/** A copy of the target `first` was published to, for one test to write. */
const published = (): string => {
  const to = join(folders.make(), 'copy');
  cpSync(join(source.dir, 'published'), to, { recursive: true });
  return to;
};
const bare = (): string => {
  const dir = folders.make();
  runGit(dir, ['init', '-q', '--bare', '-b', 'main']);
  return dir;
};
beforeAll(async () => {
  await run({ to: join(source.dir, 'published') });
}, loadScaledMs(60_000));
afterAll(folders.removeAll);

const LIMIT = Object.freeze({ timeout: loadScaledMs(60_000) });

describe.concurrent('publish', LIMIT, () => {
  it('puts the listed files, the named vendor files, the submodule at its pin and the root files of the part into an empty folder', ({
    expect,
  }) => {
    const to = join(source.dir, 'published');

    expect(files(to)).toEqual([
      '.github/workflows/ci.yml',
      '.gitignore',
      '.gitmodules',
      'LICENSE',
      'package.json',
      'packages/a/package.json',
      'packages/a/src/index.ts',
      'vendor/apt/LICENSE',
      'vendor/apt/data/lf.txt',
      'vendor/apt/data/x.ndjson',
      'vendor/pob',
    ]);
    expect(readFileSync(join(to, 'packages/a/src/index.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect(readFileSync(join(to, 'packages/a/package.json'), 'utf8')).toContain('of the part');
    for (const file of ['data/lf.txt', 'data/x.ndjson', 'LICENSE']) {
      expect(runGit(to, ['rev-parse', `main:vendor/apt/${file}`])).toBe(
        runGit(join(source.dir, 'apt'), ['rev-parse', `HEAD:${file}`]),
      );
    }
    expect(runGit(to, ['ls-tree', 'main', 'vendor/pob'])).toContain(
      runGit(join(source.dir, 'pob'), ['rev-parse', 'HEAD']),
    );
    expect(runGit(to, ['config', '-f', '.gitmodules', 'submodule.vendor/pob.path'])).toBe(
      'vendor/pob',
    );
  });

  it('the second commit has the subject it was given and names its source and the subjects that touched the part, on top of the first', async ({
    expect,
  }) => {
    const to = published();

    await run({ to, from: source.second, subject: 'A tool that knows 2' });

    const message = runGit(to, ['log', '-1', '--format=%B']);
    expect(message.split('\n').slice(0, 3)).toEqual([
      'A tool that knows 2',
      '',
      '- feat(a): a is 2',
    ]);
    expect(message).toContain(`Source-Commit: ${source.second}`);
    expect(message).not.toContain('nothing of the part');
    expect(runGit(to, ['rev-list', '--count', 'main'])).toBe('2');
  });

  it.for(['', '  ', 'two\nlines', 'x'.repeat(73)])(
    'a subject of no words, two lines or over 72 characters did not run: %j',
    async (subject, { expect }) => {
      const to = join(folders.make(), 'new');

      await expect(run({ to, subject })).rejects.toThrow('--subject');
      expect(existsSync(to)).toBe(false);
    },
  );

  it('a subject that names another version than the package.json of the part did not run', async ({
    expect,
  }) => {
    const to = join(folders.make(), 'new');

    await expect(run({ to, subject: 'Tool 0.2.0: more' })).rejects.toThrow(
      '--subject names 0.2.0, the part is 0.1.0',
    );
    expect(existsSync(to)).toBe(false);
  });

  it('the same state again makes no commit and runs no check', async ({ expect }) => {
    const to = published();

    const said = await run({
      to,
      pnpm: async () => Promise.reject(new Error('a check ran')),
    });

    expect(said).toContain('nothing new');
    expect(runGit(to, ['rev-list', '--count', 'main'])).toBe('1');
  });

  it('a part of pages alone holds them and nothing of the tree, and nothing is run', async ({
    expect,
  }) => {
    const to = join(folders.make(), 'new');

    await run({ to, part: 'pages', pnpm: async () => Promise.reject(new Error('a check ran')) });

    expect(files(to)).toEqual(['profile/README.md']);
  });

  it('a bare repository gets nothing without --push', async ({ expect }) => {
    const to = bare();

    expect(await run({ to })).toContain('nothing sent');
    expect(runGit(to, ['for-each-ref'])).toBe('');
  });

  it('--push sends the commit to the repository the list names', async ({ expect }) => {
    await run({});

    const at = join(source.dir, 'tool.git');
    expect(files(at)).toContain('packages/a/src/index.ts');
    expect(runGit(at, ['log', '-1', '--format=%B', 'main'])).toContain(
      `Source-Commit: ${source.first}`,
    );
  });

  it('--push refuses a commit that is on another public branch and not on main', async ({
    expect,
  }) => {
    const answer = await run({ part: 'pages', from: source.lists }).catch((e: unknown) => e);

    expect(answer).toBeInstanceOf(Refused);
    expect(String(answer)).toContain('is not on main of');
    expect(runGit(join(source.dir, 'pages.git'), ['for-each-ref'])).toBe('');
  });

  it('a folder gets a source that is not public as a rehearsal, which nothing is published on top of', async ({
    expect,
  }) => {
    const to = join(folders.make(), 'new');

    const said = await run({ to, part: 'pages', from: source.lists });
    const again = await run({ to, part: 'pages' }).catch((e: unknown) => e);

    expect(said).toContain('rehearsed pages');
    expect(said).toContain('is not on main of');
    const message = runGit(to, ['log', '-1', '--format=%B']);
    expect(message).toContain('Rehearsal: ');
    expect(message).toContain('not to be pushed');
    expect(message).not.toContain('Source-Commit');
    expect(again).toBeInstanceOf(Refused);
    expect(String(again)).toContain('holds a rehearsal');
  });

  it('an address after --to did not run: only --push goes to one, the list names it', async ({
    expect,
  }) => {
    const answer = await run({ to: 'https://example.com/x.git', part: 'pages' }).catch(
      (e: unknown) => e,
    );

    expect(String(answer)).toContain('--push');
    expect(answer).not.toBeInstanceOf(Refused);
  });

  it('a build that leaves a file no .gitignore names or changes a tracked one refuses, dist may stay, and the target is not made', async ({
    expect,
  }) => {
    const writes: Pnpm = async (_args, cwd) => {
      ['left.txt', 'LICENSE', 'dist'].forEach((name) => {
        writeFileSync(join(cwd, name), 'built\n');
      });
      return green();
    };
    const to = join(folders.make(), 'new');

    const answer = await run({ to, pnpm: writes }).catch((e: unknown) => e);

    expect(answer).toBeInstanceOf(Refused);
    expect(String(answer)).toContain('LICENSE\nleft.txt\nFix:');
    expect(existsSync(to)).toBe(false);
  });
});

describe.concurrent('publish refuses a target it did not make', LIMIT, () => {
  const refusal = async (given: Given): Promise<unknown> => run(given).catch((e: unknown) => e);

  it('a commit made by hand on top of a published one', async ({ expect }) => {
    const to = published();
    const tip = makeFakeVendor(to, { 'README.md': 'by hand\n' });

    const answer = await refusal({ to, from: source.second });

    expect(answer).toBeInstanceOf(Refused);
    expect(String(answer)).toContain(tip.slice(0, 12));
    expect(runGit(to, ['rev-parse', 'main'])).toBe(tip);
  });

  it('a published commit whose files were amended by hand', async ({ expect }) => {
    const to = published();
    writeFileSync(join(to, 'LICENSE'), 'another\n');
    runGit(to, ['commit', '-q', '-a', '--amend', '--no-edit', '--no-verify']);

    expect(await refusal({ to, from: source.second })).toBeInstanceOf(Refused);
  });

  it('the repository of another part', async ({ expect }) => {
    const to = published();

    expect(await refusal({ to, part: 'other', from: source.lists })).toBeInstanceOf(Refused);
  });

  it('a state that does not follow the one it holds', async ({ expect }) => {
    const to = published();

    expect(String(await refusal({ to, from: source.other }))).toContain('is no ancestor of');
  });

  it('a folder with files and no repository, one inside another repository, and one with changes: every file stays', async ({
    expect,
  }) => {
    const plain = folders.make();
    writeFileSync(join(plain, 'mine.txt'), 'mine\n');
    const dirty = published();
    writeFileSync(join(dirty, 'LICENSE'), 'changed\n');

    expect(await refusal({ to: plain })).toBeInstanceOf(Refused);
    expect(await refusal({ to: join(source.root, 'packages') })).toBeInstanceOf(Refused);
    expect(await refusal({ to: source.root })).toBeInstanceOf(Refused);
    expect(await refusal({ to: dirty, from: source.second })).toBeInstanceOf(Refused);
    expect(readdirSync(plain)).toEqual(['mine.txt']);
    expect(readFileSync(join(dirty, 'LICENSE'), 'utf8')).toBe('changed\n');
  });

  it('a list with no root files, one with no package.json, and a path that is not in the commit, did not run', async ({
    expect,
  }) => {
    const to = join(folders.make(), 'new');

    const bareList = await refusal({ to, part: 'bare' });
    const half = await refusal({ to, part: 'half' });
    const gone = await refusal({ to, part: 'gone', from: source.lists });

    expect(String(bareList)).toContain('no root files yet');
    expect(String(half)).toContain('parts/half/package.json is not in');
    expect(String(gone)).toContain('packages/gone');
    expect([bareList, half, gone].some((e) => e instanceof Refused)).toBe(false);
  });
});

describe('the command', () => {
  // The program once: its exit code of a run that could not start.
  it(
    'without --subject answers 2 and its usage',
    async () => {
      const script = join(import.meta.dirname, 'publish.mjs');

      const to = join(folders.make(), 'new');
      const answer = await runScript(script, ['org-profile', '--from', 'HEAD', '--to', to]);

      expect(answer.code).toBe(2);
      expect(answer.stderr).toContain('usage: publish.mjs');
    },
    loadScaledMs(20_000),
  );
});
