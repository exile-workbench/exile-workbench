// @layer module. S23 R1, R2, AC1: gen-poe1-tiers --check exits 0 on the committed tables, 1 naming the key of one edited weight in a copy, and 2 with vendor/pob1 absent.
// eslint-disable-next-line no-restricted-imports -- the test copies the committed tables into a temp folder to edit one weight
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript, tempFolders } from '../apps/overlay/build/fake-vendor.ts';
import { loadScaledMs } from '../packages/config/testing/index.ts';

const SCRIPT = fileURLToPath(new URL('gen-poe1-tiers.mjs', import.meta.url));
const COMMITTED = fileURLToPath(new URL('../packages/game-data/data/poe1/', import.meta.url));
// The maximum Life stat: its body-armour row weighs [1000,0] at the pin.
const LIFE = '3299347043';
const run = async (args: readonly string[]) => runScript(SCRIPT, args);

describe('gen-poe1-tiers', () => {
  const folders = tempFolders('ew-gen-poe1-tiers-');
  afterEach(folders.removeAll);

  it(
    '--check exits 0 on the committed tables, 1 naming the key of one edited weight in a copy, and 2 with vendor/pob1 absent',
    async () => {
      const committed = await run(['--check']);
      expect(committed.code).toBe(0);

      const copy = folders.make();
      for (const file of ['bases.json', 'mod-affixes.json']) {
        copyFileSync(join(COMMITTED, file), join(copy, file));
      }
      const weights = readFileSync(join(COMMITTED, 'mod-weights.json'), 'utf8');
      const lifeLine = weights.split('\n').find((l) => l.startsWith(`"${LIFE}":`)) ?? '';
      expect(lifeLine).toContain('[1000,0]');
      writeFileSync(
        join(copy, 'mod-weights.json'),
        weights.replace(lifeLine, lifeLine.replace('[1000,0]', '[999,0]')),
      );
      const edited = await run(['--check', '--out', copy]);
      expect(edited.code).toBe(1);
      expect(edited.stderr).toContain(`at key ${LIFE}`);

      const noPob = await run(['--check', '--root', folders.make()]);
      expect(noPob.code).toBe(2);
      expect(noPob.stderr).toContain(`${join('vendor', 'pob1')} is no checkout`);
    },
    loadScaledMs(120_000),
  );
});
