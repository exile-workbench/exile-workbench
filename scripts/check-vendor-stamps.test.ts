// @layer module. Runbook vendor-repin: every derived game-data file records the vendor commits it was generated from; a pin moved without its generator is named with the command that fixes it (exit 0/1/2).
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript, tempFolders } from '../apps/overlay/build/fake-vendor.ts';
import { stampViolations } from './check-vendor-stamps.mjs';
import { loadScaledMs } from '../packages/config/testing/index.ts';

const SCRIPT = fileURLToPath(new URL('check-vendor-stamps.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('../', import.meta.url));

describe('check-vendor-stamps', () => {
  const folders = tempFolders('ew-vendor-stamps-');
  afterEach(folders.removeAll);

  it(
    'the repo itself: every derived file carries the checked-out vendor commits, exit 0',
    async () => {
      const run = await runScript(SCRIPT, []);

      expect(run.stderr).toBe('');
      expect(run.code).toBe(0);
    },
    loadScaledMs(30_000),
  );

  it('a vendor/pob2 pin moved without its generator names both PoE2 files and the command', () => {
    const found = stampViolations(ROOT, { pob2: 'f'.repeat(40) });

    expect(found).toEqual([
      expect.stringMatching(
        /^packages\/game-data\/data\/poe2\/mod-tiers\.json: _meta\.commit [0-9a-f]{40} is not the vendor\/pob2 pin f{40}, run node scripts\/gen-poe2-tiers\.mjs$/,
      ),
      expect.stringMatching(/^packages\/game-data\/data\/poe2\/bases\.json: _meta\.commit /),
    ]);
  });

  it('a vendor/apt pin moved names the PoE1 mod weights by their apt stamp', () => {
    expect(stampViolations(ROOT, { apt: 'a'.repeat(40) })).toEqual([
      expect.stringMatching(
        /^packages\/game-data\/data\/poe1\/mod-weights\.json: _meta\.apt [0-9a-f]{40} is not the vendor\/apt pin a{40}, run node scripts\/gen-poe1-tiers\.mjs$/,
      ),
    ]);
  });

  it('a vendor/pob1 pin moved names the three PoE1 tables', () => {
    const files = stampViolations(ROOT, { pob1: 'b'.repeat(40) }).map((l) => l.split(':')[0]);

    expect(files).toEqual([
      'packages/game-data/data/poe1/mod-weights.json',
      'packages/game-data/data/poe1/bases.json',
      'packages/game-data/data/poe1/mod-affixes.json',
    ]);
  });

  it(
    'a root with no derived files or checkouts does not run, exit 2',
    async () => {
      const run = await runScript(SCRIPT, ['--root', folders.make()]);

      expect(run.code).toBe(2);
      expect(run.stderr).toContain('check-vendor-stamps: did not run');
    },
    loadScaledMs(30_000),
  );
});
