// @layer unit. The form of a part's list, the verdict of its checks and the message of a published commit.
import { describe, expect, it } from 'vitest';
import type { Run } from '../gate.mjs';
import { partFolder, partList, pathspecs, Refused } from './list.mjs';
import { checksOf, runChecks } from './checks.mjs';
import { messageFor } from './target.mjs';

const GOOD = Object.freeze({
  repository: 'https://example.com/tool',
  ...{ take: ['packages/a'], leave: {}, vendorFiles: {}, submodules: [] },
});

describe('partList', () => {
  it.each([
    ['an unknown key', { ...GOOD, folders: [] }, 'unknown key folders'],
    ['a list without its repository', { ...GOOD, repository: '' }, 'repository is the address'],
    ['an empty take', { ...GOOD, take: [] }, 'take and submodules are lists of paths'],
    ['a build that is no yes or no', { ...GOOD, build: 'no' }, 'build is true or false'],
    ['a leave with no reason', { ...GOOD, leave: { x: '' } }, 'leave x has no reason'],
    ['an empty file list', { ...GOOD, vendorFiles: { v: [] } }, 'vendorFiles v is no list'],
  ])('%s is named', (_what, list, message) => {
    expect(() => partList(JSON.stringify(list), 'tool')).toThrow(message);
  });

  it('git gets the paths as written and the left ones as globs', () => {
    expect(pathspecs({ take: ['a/b'], leave: { 'a/**/*.test.ts': 'why' } })).toEqual([
      ':(literal)a/b',
      ':(exclude,glob)a/**/*.test.ts',
    ]);
  });

  it.each(['..', '../x', 'C:/x', ''])('"%s" is no part name', (name) => {
    expect(() => partFolder(name)).toThrow('is no part name');
  });
});

describe('runChecks', () => {
  const OK = { code: 0, signal: null, error: undefined, stdout: '', stderr: '' };
  const CHECKS = checksOf(
    [
      '      - name: Types\n        run: pnpm run typecheck',
      '        run: pnpm install --frozen-lockfile',
      '        run: git submodule update --init --depth 1',
      '        run: pnpm run test',
      '        run: pnpm run build',
      '',
    ].join('\n'),
  );
  /** `last` is the answer of `at`. */
  const answerOf = async (last: Readonly<Partial<Run>>, at = 'test') => {
    const ran: string[] = [];
    const pnpm = async (args: readonly string[]): Promise<Run> => {
      ran.push(args.join(' '));
      return Promise.resolve(args.includes(at) ? { ...OK, ...last } : OK);
    };
    const answer: unknown = await runChecks('stage', CHECKS, { pnpm, say: () => undefined }).catch(
      (e: unknown) => e,
    );
    return { ran, answer };
  };

  it('runs what the CI of the part runs: the install first, the test after the build, the rest beside them', async () => {
    const { ran, answer } = await answerOf({});

    expect(ran.slice(0, 2)).toEqual(['--version', 'install --frozen-lockfile']);
    expect(new Set(ran.slice(2))).toEqual(new Set(['run build', 'run test', 'run typecheck']));
    expect(ran.indexOf('run test')).toBeGreaterThan(ran.indexOf('run build'));
    expect(answer).toBeUndefined();
  });

  it('red types are a refusal too, and the rest has ended by then', async () => {
    const { ran, answer } = await answerOf({ code: 2, stdout: 'TS2741' }, 'typecheck');

    expect(answer).toBeInstanceOf(Refused);
    expect(String(answer)).toContain('TS2741');
    expect(ran).toContain('run test');
  });

  it('no pnpm on PATH did not run', async () => {
    const { ran, answer } = await answerOf({ code: 1, stderr: 'not recognized' }, '--version');

    expect(answer).not.toBeInstanceOf(Refused);
    expect(String(answer)).toContain('pnpm is not on PATH');
    expect(ran).toEqual(['--version']);
  });

  it('a CI that runs no test did not run', () => {
    expect(() =>
      checksOf('  run: pnpm install --frozen-lockfile\n  run: pnpm run build\n'),
    ).toThrow('runs no pnpm run test');
  });

  it('a red test is a refusal with its output, one that did not start is not', async () => {
    const red = await answerOf({ code: 1, stdout: '3 failed' });
    const lost = await answerOf({ code: null, error: 'no pnpm' });

    expect(red.answer).toBeInstanceOf(Refused);
    expect(String(red.answer)).toContain('3 failed');
    expect(lost.answer).toBeInstanceOf(Error);
    expect(lost.answer).not.toBeInstanceOf(Refused);
  });
});

describe('messageFor', () => {
  it('names a hundred subjects and counts the rest', () => {
    const subjects = Array.from({ length: 103 }, (_, at) => `subject ${String(at)}`);

    const lines = messageFor({
      part: 'tool',
      subject: 'Now',
      rehearsal: undefined,
      commit: 'c'.repeat(40),
      tree: 't',
      subjects,
    }).split('\n');

    expect(lines[0]).toBe('Now');
    expect(lines.filter((line) => line.startsWith('- subject'))).toHaveLength(100);
    expect(lines).toContain('- and 3 more');
    expect(lines.slice(-4)).toEqual([
      'Published-Part: tool',
      `Source-Commit: ${'c'.repeat(40)}`,
      'Published-Tree: t',
      '',
    ]);
  });
});
