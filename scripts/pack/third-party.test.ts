// @layer module. S38 R26, AC29: THIRD_PARTY.md is what the installed packages, the crates, vendor/ and parts.mjs give now; a font, a data file or a submodule named nowhere is refused by name.
import { fileURLToPath } from 'node:url';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { runScript } from '../../apps/overlay/build/fake-vendor.ts';
import { renderThirdParty, unnamed } from './third-party.mjs';

const SCRIPT = fileURLToPath(new URL('../third-party.mjs', import.meta.url));

describe('THIRD_PARTY.md', () => {
  // Only the real install, crates and submodules can show that the committed list is theirs.
  it(
    'the committed file is the list of this checkout',
    async () => {
      const run = await runScript(SCRIPT, ['--check']);

      expect(run).toEqual({ code: 0, stdout: '', stderr: '' });
    },
    loadScaledMs(30_000),
  );

  it('a font, a data file and a submodule with no source are named, known ones are not', () => {
    expect(
      unnamed({
        fonts: ['Exo2-Medium.ttf', 'Planted-Regular.ttf'],
        data: ['packages/game-data/data/poe1/bases.json', 'packages/game-data/data/planted.json'],
        forks: ['apt', 'planted'],
      }),
    ).toEqual([
      'font Planted-Regular.ttf',
      'data packages/game-data/data/planted.json',
      'submodule vendor/planted',
    ]);
  });

  it('a package stands with its version, licence and link, and one with no id points at its file', () => {
    const pack = { name: '@a/b', version: '1.2.0', dir: '', licence: null };
    const text = renderThirdParty({
      forks: [],
      npm: [pack],
      crates: [{ ...pack, name: 'c', licence: 'MIT OR Apache-2.0' }],
    });

    expect(text).toContain(
      '| [@a/b](https://www.npmjs.com/package/@a/b/v/1.2.0) | 1.2.0 | its licence file |',
    );
    expect(text).toContain('| [c](https://crates.io/crates/c/1.2.0) | 1.2.0 | MIT OR Apache-2.0 |');
    expect(text).toContain('Friz Quadrata (not shipped)');
  });
});
