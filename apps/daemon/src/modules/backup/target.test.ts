// @layer unit. The backup folder guard (S10 R23, AC23): every case of S9's target-cases.json, the file the Rust guard reads too (S9 R43), and the real-path walk over a fake port.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { readFixture } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { installDirOf, judgeTarget, type RealPath, type TargetVerdict } from './target.ts';

const CASES = 'packages/contracts/fixtures/backup/target-cases.json';

const RuleSchema = z.enum([
  'not-absolute',
  'root',
  'is-data-dir',
  'contains-data-dir',
  'under-archive',
  'under-vision',
  'under-install',
]);

const CasesSchema = z.strictObject({
  cases: z.array(
    z.strictObject({ dir: z.string(), dataDir: z.string(), rule: RuleSchema.nullable() }),
  ),
});

const identity: RealPath = (path) => path;

const absent = (path: string): Error =>
  Object.assign(new Error(`ENOENT: no such file or directory, realpath '${path}'`), {
    code: 'ENOENT',
  });

/** A fake disk: `existing` keys (lower case) are folders, `links` map a folder to its target. */
const fakeDisk =
  (o: {
    readonly existing: readonly string[];
    readonly links?: Readonly<Record<string, string>>;
  }) =>
  (path: string): string => {
    const key = path.toLowerCase();
    if (!o.existing.includes(key)) {
      throw absent(path);
    }
    return o.links?.[key] ?? path;
  };

const ruleOf = (verdict: TargetVerdict): string | null => (verdict.ok ? null : verdict.rule);

describe('backup target', () => {
  it('each case of target-cases.json answers its rule or passes', () => {
    const fixture = parseJson(readFixture(CASES), CasesSchema, 'target-cases.json');
    expect(fixture.ok).toBe(true);
    const cases = fixture.ok ? fixture.value.cases : [];
    expect(cases.length).toBeGreaterThanOrEqual(12);
    for (const c of cases) {
      const verdict = judgeTarget({ dir: c.dir, dataDir: c.dataDir, realpath: identity });
      expect(ruleOf(verdict), `${c.dir} beside ${c.dataDir}`).toBe(c.rule);
      if (verdict.ok) {
        expect(verdict.dir).toBe(c.dir);
      }
    }
  });

  it('an absent dir is <dataDir>\\backups and passes', () => {
    expect(judgeTarget({ dir: undefined, dataDir: 'D:\\ew\\data', realpath: identity })).toEqual({
      ok: true,
      dir: 'D:\\ew\\data\\backups',
    });
  });

  it('a rooted path with no drive and a drive-relative path are not absolute', () => {
    for (const dir of ['\\Backups', '/Backups', 'D:Backups']) {
      const verdict = judgeTarget({ dir, dataDir: 'D:\\ew\\data', realpath: identity });
      expect(ruleOf(verdict), dir).toBe('not-absolute');
    }
  });

  it('trailing dots and spaces of a segment are dropped before the compare, as Windows and the Rust guard read them', () => {
    const judge = (dir: string): string | null =>
      ruleOf(judgeTarget({ dir, dataDir: 'D:\\ew\\data', realpath: identity }));
    expect(judge('D:\\ew\\data.')).toBe('is-data-dir');
    expect(judge('D:\\ew\\data \\')).toBe('is-data-dir');
    expect(judge('D:\\ew\\data\\archive.\\x')).toBe('under-archive');
    expect(judge('D:\\ew. \\data\\vision')).toBe('under-vision');
  });

  it('S38 AC16: a folder at or under the install folder is refused, a folder beside it and any folder of a checkout pass', () => {
    const judge = (dir: string, installDir: string | null): string | null =>
      ruleOf(judgeTarget({ dir, dataDir: 'D:\\ew\\data', installDir, realpath: identity }));
    for (const dir of [
      'D:\\app\\ExileWB',
      'd:\\APP\\exilewb\\current\\backups',
      'D:\\app\\ExileWB.\\x',
    ]) {
      expect(judge(dir, 'D:\\app\\ExileWB'), dir).toBe('under-install');
      expect(judge(dir, null), dir).toBeNull();
    }
    expect(judge('D:\\app\\ExileWB-backups', 'D:\\app\\ExileWB')).toBeNull();
  });

  it('S38 AC16: the install folder is the one above current, beside the marker, and none in a checkout', () => {
    const installed = (path: string): boolean =>
      path === 'D:\\app\\ExileWB\\current\\ew-install.json';
    expect(installDirOf('D:\\app\\ExileWB\\current\\daemon', installed)).toBe('D:\\app\\ExileWB');
    expect(installDirOf('D:\\repo\\apps\\daemon\\dist', installed)).toBeNull();
  });

  it('a data folder at a drive root still has its archive and vision folders', () => {
    const judge = (dir: string): string | null =>
      ruleOf(judgeTarget({ dir, dataDir: 'D:\\', realpath: identity }));
    expect(judge('D:\\archive\\x')).toBe('under-archive');
    expect(judge('D:\\vision')).toBe('under-vision');
    expect(judge('D:\\Backups')).toBeNull();
  });

  it('the rules hold in R23 order: a root that is also the data folder names root', () => {
    expect(ruleOf(judgeTarget({ dir: 'D:\\', dataDir: 'D:\\', realpath: identity }))).toBe('root');
    expect(ruleOf(judgeTarget({ dir: 'D:\\', dataDir: 'D:\\ew', realpath: identity }))).toBe(
      'root',
    );
  });

  it('a link resolved by the port is judged as the folder it names, a missing tail joined to its nearest ancestor', () => {
    const realpath = fakeDisk({
      existing: ['e:\\', 'e:\\link', 'd:\\', 'd:\\ew', 'd:\\ew\\data'],
      links: { 'e:\\link': 'D:\\ew' },
    });
    const judge = (dir: string): string | null =>
      ruleOf(judgeTarget({ dir, dataDir: 'D:\\ew\\data', realpath }));
    expect(judge('E:\\link')).toBe('contains-data-dir');
    expect(judge('E:\\link\\data')).toBe('is-data-dir');
    expect(judge('E:\\link\\data\\archive\\x\\y')).toBe('under-archive');
    expect(judge('E:\\link\\data\\vision')).toBe('under-vision');
    expect(judge('E:\\link\\Backups')).toBeNull();
    expect(judge('E:\\other\\data')).toBeNull();
  });

  it('a path with no existing ancestor compares as written', () => {
    const realpath = fakeDisk({ existing: ['d:\\', 'd:\\ew', 'd:\\ew\\data'] });
    expect(judgeTarget({ dir: 'Q:\\Backups\\', dataDir: 'D:\\ew\\data', realpath })).toEqual({
      ok: true,
      dir: 'Q:\\Backups\\',
    });
  });

  it('a port error other than an absent path is thrown, never read as absent', () => {
    const realpath: RealPath = (path) => {
      throw Object.assign(new Error(`EACCES ${path}`), { code: 'EACCES' });
    };
    expect(() => judgeTarget({ dir: 'E:\\x', dataDir: 'D:\\ew\\data', realpath })).toThrow(
      /EACCES/u,
    );
  });

  it('a share root as written is refused before the port runs, and a link to a drive root is root', () => {
    const unreachable: RealPath = (path) => {
      throw Object.assign(new Error(`EACCES ${path}`), { code: 'EACCES' });
    };
    const share = judgeTarget({
      dir: '\\\\host\\share\\',
      dataDir: 'D:\\ew\\data',
      realpath: unreachable,
    });
    expect(ruleOf(share)).toBe('root');
    const realpath = fakeDisk({
      existing: ['e:\\', 'e:\\link', 'd:\\', 'd:\\ew', 'd:\\ew\\data'],
      links: { 'e:\\link': 'D:\\' },
    });
    expect(ruleOf(judgeTarget({ dir: 'E:\\link', dataDir: 'D:\\ew\\data', realpath }))).toBe(
      'root',
    );
  });
});
