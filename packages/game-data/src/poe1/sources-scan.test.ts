// @layer module. S23 R15, R16, AC11: no file of packages/game-data holds a transcribed pseudo-rule or base-category
// table, and the pseudo tables a PoE1 run gets are the bundle's own PSEUDO_RULES.
// lift-verified 2026-11-29 no-restricted-imports fires on node:fs without it
// eslint-disable-next-line no-restricted-imports -- the scan lists and reads the package's own files, which readFixture cannot
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { AptCore } from '../apt/core.ts';
import type { GameData } from '../create-game-data.ts';
import { pseudoTablesOf } from '../pseudo/pseudo-tables.ts';
import { loadAptCore, loadPoe1GameData } from './apt-core.testkit.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** Built output and installs, not sources: the bundle holds APT's own PSEUDO_RULES by design. */
const SKIPPED: readonly string[] = ['node_modules', 'generated'] as const;
const SELF = 'src/poe1/sources-scan.test.ts';

/** The old service's transcribed copies (`old: Ladder/{pseudo-rules,base-categories}.json`) and an inlined rule list. */
const TABLE_NAME = /pseudo-rules|base-categor/iu;
const TABLE_TEXT = [
  /"topic":\s*"(?:pseudo-rules|base-categories)"/u,
  /"byBase":\s*\{/u,
  /PSEUDO_RULES\s*[:=]\s*\[/u,
] as const;

const filesOf = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED.includes(entry.name)) {
      return [];
    }
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesOf(path) : [path];
  });

describe('PoE1 sources', () => {
  let core: AptCore | null = null;
  let gameData: GameData | null = null;
  beforeAll(async () => {
    [core, gameData] = await Promise.all([loadAptCore(), loadPoe1GameData()]);
  }, 120_000);

  it('no file of packages/game-data holds a pseudo-rule or base-category table, and the pseudo tables of a PoE1 input equal the bundle export', () => {
    if (core === null || gameData === null) {
      throw new Error('no APT core');
    }
    const tables = filesOf(ROOT)
      .map((path) => relative(ROOT, path).replaceAll('\\', '/'))
      .filter((rel) => rel !== SELF)
      .filter(
        (rel) =>
          TABLE_NAME.test(rel) ||
          TABLE_TEXT.some((re) => re.test(readFileSync(join(ROOT, rel), 'utf8'))),
      );
    const bundle = pseudoTablesOf(core);
    const given = gameData.pseudoTables();
    expect({
      tables,
      rules: given?.rules,
      count: (given?.rules.length ?? 0) > 0,
    }).toEqual({
      tables: [],
      rules: bundle.ok ? bundle.value.rules : 'bundle rules did not narrow',
      count: true,
    });
  });
});
