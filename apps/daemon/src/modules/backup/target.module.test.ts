// @layer module. The backup folder guard on real temp folders (S10 R23, AC23) with the real port fs.realpathSync.native and the one temp junction the spec allows.
// eslint-disable-next-line no-restricted-imports -- AC23 builds temp data folders and one temp junction, and judges them through fs.realpathSync.native (S10 R23)
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { judgeTarget, type TargetVerdict } from './target.ts';

const realpath = (path: string): string => realpathSync.native(path);

const ruleOf = (verdict: TargetVerdict): string | null => (verdict.ok ? null : verdict.rule);

describe('backup target', () => {
  const folders = { root: '', data: '', link: '' };
  beforeEach(() => {
    folders.root = mkdtempSync(join(tmpdir(), 'ew-backup-target-'));
    folders.data = join(folders.root, 'data');
    folders.link = join(folders.root, 'link');
    mkdirSync(join(folders.data, 'archive'), { recursive: true });
    mkdirSync(join(folders.root, 'Backups'));
    // The junction resolves to the data folder's parent, the temp root itself.
    symlinkSync(folders.root, folders.link, 'junction');
  });
  afterEach(() => {
    if (folders.root === '') {
      return;
    }
    // The junction goes first, so the recursive remove never walks through it. A setup that failed before it leaves none.
    if (lstatSync(folders.link, { throwIfNoEntry: false }) !== undefined) {
      unlinkSync(folders.link);
    }
    rmSync(folders.root, { recursive: true });
    folders.root = '';
  });

  it("on temp folders backups, B:\\, b:\\, \\\\host\\share\\, the data folder, it in upper case, its parent, <dataDir>\\archive\\x and a junction to the data folder's parent are refused naming their rule, and a Backups folder beside the data folder and the absent dir pass", () => {
    const { root, data, link } = folders;
    const refused: readonly (readonly [string, string])[] = [
      ['backups', 'not-absolute'],
      ['B:\\', 'root'],
      ['b:\\', 'root'],
      ['\\\\host\\share\\', 'root'],
      [data, 'is-data-dir'],
      [data.toUpperCase(), 'is-data-dir'],
      [root, 'contains-data-dir'],
      [join(data, 'archive', 'x'), 'under-archive'],
      [link, 'contains-data-dir'],
    ];
    for (const [dir, rule] of refused) {
      expect(ruleOf(judgeTarget({ dir, dataDir: data, realpath })), dir).toBe(rule);
    }
    const beside = join(root, 'Backups');
    expect(judgeTarget({ dir: beside, dataDir: data, realpath })).toEqual({
      ok: true,
      dir: beside,
    });
    expect(judgeTarget({ dir: undefined, dataDir: data, realpath })).toEqual({
      ok: true,
      dir: join(data, 'backups'),
    });
  });
});
