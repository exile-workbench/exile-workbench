// @layer module. TS-TOOL-4: every tsconfig.json the gate type-checks reaches a base of packages/config/tsconfig/ through its extends chain, read from the repo and a planted tree.
import { describe, expect, it } from 'vitest';
import { findTsconfigs } from '../../../scripts/gate.mjs';
import { byCodeUnit } from './by-code-unit.ts';
import {
  PRETTIER_HOME,
  configFiles,
  configHomeViolations,
  repoText,
  unknownPrettierOptions,
} from './config-homes.ts';
import { repoRoot, tree } from './cruise.ts';
import { tsconfigBaseViolations } from './toolchain.ts';

describe('fitness: every tsconfig extends a base', () => {
  it('every tsconfig the gate walks reaches a base, every one read', () => {
    const configs = findTsconfigs(repoRoot(), '');

    // A walk that found nothing would pass vacuously: the root and the daemon tsconfig are known members.
    expect(configs).toEqual(expect.arrayContaining(['tsconfig.json', 'apps/daemon/tsconfig.json']));
    expect(tsconfigBaseViolations(repoRoot(), configs)).toEqual([]);
  });

  it('no extends, a commented-out extends, an extends nested under compilerOptions, a chain ending outside the bases, a cycle and a missing file are named; a direct, a chained, a by-name and an array extends reaching a base pass', () => {
    const root = tree('configs-extend');
    const configs = findTsconfigs(root, '');

    // Positive control: the passing configs were walked too, so their absence from the list is a pass.
    expect(configs.toSorted(byCodeUnit)).toEqual([
      'apps/array/tsconfig.json',
      'apps/by-name/tsconfig.json',
      'apps/chained/tsconfig.json',
      'apps/commented/tsconfig.json',
      'apps/direct/tsconfig.json',
      'apps/elsewhere/tsconfig.json',
      'apps/loop/tsconfig.json',
      'apps/missing/tsconfig.json',
      'apps/nested/tsconfig.json',
      'apps/rogue/tsconfig.json',
      'tsconfig.json',
    ]);
    const fix =
      'Fix: extend packages/config/tsconfig/base.json, package.json, app.json or vue.json';
    expect(tsconfigBaseViolations(root, configs).toSorted(byCodeUnit)).toEqual([
      `TS-TOOL-4: apps/commented/tsconfig.json reaches no base (apps/commented/tsconfig.json extends nothing). ${fix}`,
      `TS-TOOL-4: apps/elsewhere/tsconfig.json reaches no base (other/base.json extends nothing). ${fix}`,
      `TS-TOOL-4: apps/loop/tsconfig.json reaches no base (the chain passes 8 files). ${fix}`,
      `TS-TOOL-4: apps/missing/tsconfig.json reaches no base (apps/missing/nope.json is missing). ${fix}`,
      `TS-TOOL-4: apps/nested/tsconfig.json reaches no base (apps/nested/tsconfig.json extends nothing). ${fix}`,
      `TS-TOOL-4: apps/rogue/tsconfig.json reaches no base (apps/rogue/tsconfig.json extends nothing). ${fix}`,
    ]);
  });
});

describe('fitness: one ESLint and one Prettier config (TS-TOOL-4)', () => {
  it('the repo holds the root eslint.config.js and the one Prettier config only, and that config sets known options only, every package.json read', async () => {
    const root = repoRoot();
    const files = configFiles(root);

    // A walk that found nothing would pass vacuously: the homes and two package.json files are known members.
    expect(files).toEqual(
      expect.arrayContaining(['eslint.config.js', 'package.json', 'apps/daemon/package.json']),
    );
    expect(configHomeViolations(files, repoText(root))).toEqual([]);
    expect(await unknownPrettierOptions(repoText(root)(PRETTIER_HOME))).toEqual([]);
  });

  it('a second flat config, an eslintrc, an eslintConfig key, a .prettierrc, a prettier.config.js, a nested prettier key and a misnamed root config are each named; the home and a clean package.json pass', () => {
    const texts = new Map([
      ['package.json', '{ "prettier": "./other.json", "eslintConfig": {} }'],
      ['apps/c/package.json', '{ "name": "c", "prettier": {} }'],
      ['packages/clean/package.json', '{ "name": "clean" }'],
      ['packages/broken/package.json', '{ "name": "broken", "prettier": {} '],
    ]);
    const paths = [
      'eslint.config.js',
      'apps/a/.eslintrc.json',
      'packages/b/eslint.config.mjs',
      'apps/d/.prettierrc',
      'packages/e/prettier.config.js',
      'packages/config/README.md',
      ...texts.keys(),
    ];

    expect(
      configHomeViolations(paths, (path) => texts.get(path) ?? '').toSorted(byCodeUnit),
    ).toEqual([
      'TS-TOOL-4: apps/a/.eslintrc.json is a second ESLint config. Fix: move its rules into eslint.config.js',
      `TS-TOOL-4: apps/c/package.json holds a prettier config. Fix: delete it, ${PRETTIER_HOME} is the one`,
      `TS-TOOL-4: apps/d/.prettierrc is a second Prettier config. Fix: delete it, ${PRETTIER_HOME} is the one`,
      'TS-TOOL-4: package.json holds an eslintConfig. Fix: move the rules into eslint.config.js',
      'TS-TOOL-4: package.json names Prettier config ./other.json. Fix: set "prettier": "@exile-workbench/config/prettier"',
      'TS-TOOL-4: packages/b/eslint.config.mjs is a second ESLint config. Fix: move its rules into eslint.config.js',
      'TS-TOOL-4: packages/broken/package.json does not parse as a JSON object, so its config keys cannot be checked. Fix: correct the JSON',
      `TS-TOOL-4: packages/e/prettier.config.js is a second Prettier config. Fix: delete it, ${PRETTIER_HOME} is the one`,
    ]);
  });

  it('a misspelt Prettier option is named, a known option, $schema and overrides pass', async () => {
    expect(
      await unknownPrettierOptions(
        '{ "$schema": "x", "printWidth": 100, "semii": true, "overrides": [] }',
      ),
    ).toEqual([
      `TS-TOOL-4: ${PRETTIER_HOME} sets semii, which is no Prettier option. Fix: delete it or correct its name`,
    ]);
    expect(await unknownPrettierOptions('{ "printWidth": 100, ')).toEqual([
      `TS-TOOL-4: ${PRETTIER_HOME} does not parse as a JSON object, so its config keys cannot be checked. Fix: correct the JSON`,
    ]);
  });
});
