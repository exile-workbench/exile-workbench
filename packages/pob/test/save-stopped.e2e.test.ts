// @layer e2e. S43 R29, R29a, R29b, AC36, AC41, AC61 on the real file system: a replace whose process is killed before every disk call, a file another program holds open, and one it writes meanwhile. Each order of two faults is src/save/replace.model.test.ts.
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { holdOpen } from './hold-open.testkit.ts';
import { realDisk } from './real-disk.testkit.ts';
import {
  dataIn,
  folderOf,
  NEW,
  OLD,
  replacing,
  saverIn,
  targetIn,
} from './replace-stop.testkit.ts';

const CHILD = join(import.meta.dirname, 'replace-stop.testkit.ts');
const THEIRS = '<PathOfBuilding>what he saved in between</PathOfBuilding>';
const SWEEP_MS = loadScaledMs(60_000);
const AT_ONCE = 4;

const base = mkdtempSync(join(tmpdir(), 'ew replace '));
afterAll(() => {
  rmSync(base, { recursive: true });
});

const newRoot = (): string => {
  const root = mkdtempSync(join(base, 'run '));
  mkdirSync(folderOf(root));
  writeFileSync(targetIn(root), OLD);
  return root;
};

/** The texts of the files of a folder, by name. A folder that is not there has none. */
const textsIn = (dir: string): ReadonlyMap<string, string> => {
  try {
    return new Map(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')]));
  } catch {
    return new Map();
  }
};
const copiesIn = (root: string): readonly string[] => [
  ...textsIn(join(dataIn(root), 'pob', 'copies')).values(),
];
const targetText = (root: string): string | null =>
  textsIn(folderOf(root)).get(basename(targetIn(root))) ?? null;
const besideText = (root: string): string | null =>
  textsIn(folderOf(root)).get(`${basename(targetIn(root))}.ew-old`) ?? null;

type Work = 'replace' | 'start';

/** Kills the process of that work before its `stopAt`-th call. Answers the calls it made. */
const killed = async (root: string, work: Work, stopAt: number): Promise<readonly string[]> => {
  const child = spawnTracked(process.execPath, [CHILD, root, work, String(stopAt)], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  const printed = child.stdout === null ? '' : await text(child.stdout);
  await exited;
  return printed.split('\n').filter((line) => line !== '');
};

/** The same folder as a kill right after that call leaves, made in this process: no later call reaches the disk. */
const stoppedAfter = async (root: string, at: number): Promise<void> => {
  let call = 0;
  const saver = saverIn(root, () => {
    call += 1;
    if (call > at + 1) {
      throw new Error('the process is gone');
    }
  });
  await saver.replace(targetIn(root), replacing());
};

/** `work` for each item, a few at once. */
const forEachOf = async <T>(
  items: readonly T[],
  work: (item: T) => Promise<void>,
): Promise<void> => {
  const left = [...items.entries()];
  const one = async (): Promise<void> => {
    for (let next = left.shift(); next !== undefined; next = left.shift()) {
      await work(next[1]);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, one));
};

/** Where the name stands after a kill, or what is broken. */
const nameAfterKill = (root: string): string => {
  const [name, beside] = [targetText(root), besideText(root)];
  if (![name, beside, ...copiesIn(root)].includes(OLD)) {
    return 'the old bytes are whole nowhere';
  }
  if (name === null) {
    return beside === OLD ? 'old beside' : 'neither file is whole in the folder';
  }
  if (name === NEW) {
    return 'new';
  }
  return name === OLD ? 'old' : 'the name holds half a file';
};

/** What a start and the next save make of a killed replace: every broken promise. */
const brokenAfterStart = async (root: string): Promise<readonly string[]> => {
  const { waiting, broken } = await saverIn(root).finishPending();
  const name = targetText(root);
  const found = [
    ...(waiting.length + broken.length === 0 ? [] : ['the start left a replace open']),
    ...(name === OLD || name === NEW ? [] : ['the start left no whole file under the name']),
    ...(name !== NEW || copiesIn(root).includes(OLD) ? [] : ['replaced and no copy']),
    ...(besideText(root) === null ? [] : ['the captured file is left']),
  ];
  const { kind } = await saverIn(root).replace(targetIn(root), replacing());
  // It is asked to replace the old bytes: where the new ones stand already, they are another file than that.
  const expected = name === NEW ? 'changed' : 'saved';
  return [
    ...found,
    ...(kind === expected ? [] : [`the next save ends as ${kind}`]),
    ...(targetText(root) === NEW ? [] : ['the next save did not give the new file']),
    ...(copiesIn(root).every((copy) => copy === OLD) ? [] : ['a copy is not whole']),
  ];
};

describe('a replace on the real file system', () => {
  let calls: readonly string[] = [];

  beforeAll(async () => {
    const root = newRoot();
    calls = await killed(root, 'replace', -1);
    expect([targetText(root), copiesIn(root)]).toEqual([NEW, [OLD]]);
  }, SWEEP_MS);

  it(
    'killed before any of its calls leaves the old or the new file whole, and the next start gives it the name',
    async () => {
      const lost: string[] = [];
      const seen = new Map([
        ['new', 0],
        ['old', 0],
        ['old beside', 0],
      ]);
      await forEachOf([...calls.keys()], async (at) => {
        const root = newRoot();
        const made = await killed(root, 'replace', at);
        const left = nameAfterKill(root);
        seen.set(left, (seen.get(left) ?? 0) + 1);
        const broken = await brokenAfterStart(root);
        const found = made.length === at ? broken : [...broken, 'was not killed at its call'];
        lost.push(...found.map((what) => `before ${calls[at] ?? ''}: ${what}`));
      });
      expect(lost).toEqual([]);
      expect([...seen.keys()]).toEqual(['new', 'old', 'old beside']);
      expect([...seen.values()].every((count) => count > 0)).toBe(true);
      expect(calls.length).toBeGreaterThan(20);
    },
    SWEEP_MS,
  );

  it(
    'killed again while the next start gives the old file its name back loses nothing either',
    async () => {
      const captured = calls.indexOf(`replaceFile ${basename(targetIn(''))}`);
      expect(captured).toBeGreaterThan(0);
      const stoppedRoot = async (): Promise<string> => {
        const root = newRoot();
        await stoppedAfter(root, captured);
        return root;
      };
      const finishing = await killed(await stoppedRoot(), 'start', -1);
      const lost: string[] = [];
      await forEachOf([...finishing.keys()], async (at) => {
        const root = await stoppedRoot();
        lost.push(...(nameAfterKill(root) === 'old beside' ? [] : ['the capture did not stop']));
        const made = await killed(root, 'start', at);
        const left = nameAfterKill(root);
        const broken = await brokenAfterStart(root);
        const found = [
          ...(made.length === at ? [] : ['was not killed at its call']),
          ...(left === 'old' || left === 'old beside' ? [] : [left]),
          ...broken,
        ];
        lost.push(...found.map((what) => `before ${finishing[at] ?? ''}: ${what}`));
      });
      expect(lost).toEqual([]);
      expect(finishing.length).toBeGreaterThan(10);
    },
    SWEEP_MS,
  );
  it(
    'of a file another program holds open is refused, and the same call goes through once it is closed',
    async () => {
      for (const share of ['reads', 'reads and writes'] as const) {
        const root = newRoot();
        const close = holdOpen(targetIn(root), share);
        const refused = await saverIn(root).replace(targetIn(root), replacing());
        const left = [...textsIn(folderOf(root))];
        close();
        expect(refused).toMatchObject({ kind: 'failed', step: 'the capture', copy: null });
        expect(left).toEqual([[basename(targetIn(root)), OLD]]);

        expect(await saverIn(root).replace(targetIn(root), replacing())).toMatchObject({
          kind: 'saved',
        });
        expect([...textsIn(folderOf(root)).values()]).toEqual([NEW]);
        expect(copiesIn(root)).toEqual([OLD]);
      }
    },
    SWEEP_MS,
  );

  it(
    'of a file another program writes meanwhile leaves what it wrote under the name, whenever it wrote',
    async () => {
      const kinds = new Set<string>();
      for (const at of calls.keys()) {
        const root = newRoot();
        let call = 0;
        const saver = saverIn(root, () => {
          if (call === at) {
            writeFileSync(targetIn(root), THEIRS);
          }
          call += 1;
        });
        const { kind } = await saver.replace(targetIn(root), replacing());
        kinds.add(kind);

        expect(targetText(root), `before ${calls[at] ?? ''}`).toBe(THEIRS);
        expect([...textsIn(folderOf(root)).keys()]).toEqual([basename(targetIn(root))]);
        expect(kind === 'saved' ? copiesIn(root) : [OLD]).toContain(OLD);
      }
      expect(kinds).toEqual(new Set(['changed', 'saved']));
    },
    SWEEP_MS,
  );
});

describe('the disk of these tests', () => {
  it('refuses a write outside its folder, by a link too, and keeps it', async () => {
    const root = newRoot();
    const { files, refused } = realDisk([folderOf(root)]);
    const outside = join(dirname(root), 'outside.xml');
    await expect(files.writeFlushed(outside, Buffer.from(NEW))).rejects.toThrow('may not write');
    await expect(files.linkNoReplace(targetIn(root), outside)).rejects.toThrow('may not write');
    expect(refused).toEqual([outside, outside]);
    expect(textsIn(dirname(root)).has('outside.xml')).toBe(false);
  });
});
