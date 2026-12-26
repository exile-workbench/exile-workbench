// @layer e2e. S42 R27: the text behind an id of a found listing. It is read beside no build, and it is the same text a real build reads.
import { loadScaledMs, readFixture } from '@exile-workbench/config/testing';
import { parseJson, type Game } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { listingText } from '../src/commands/market-parts.ts';
import { fakePool } from '../src/commands/pool.testkit.ts';
import { seenListing } from '../src/market/listings/listings.testkit.ts';
import { sharedEngine, xmlOf } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const BUILDS = {
  poe1: { vendor: 'pob1', build: 'p1-vortex' },
  poe2: { vendor: 'pob2', build: 'p2-made-two-sets' },
} as const;

const RecordedSchema = z.object({ item: z.record(z.string(), z.unknown()) });

/** A PoE1 listing as GGG sent it: the one of the market's own fixtures is shorter than PoB's reader takes. */
const recordedPoe1 = (): z.infer<typeof RecordedSchema> => {
  const path = 'packages/game-data/test/fixtures/poe1/listings/abyss-jewel.fetch.json';
  const read = parseJson(readFixture(path), RecordedSchema, path);
  if (!read.ok) {
    throw new Error(`${path} has another shape`);
  }
  return read.value;
};

describe('the text of a listing', () => {
  const withEngine = sharedEngine();

  it.each(['poe1', 'poe2'] as const satisfies readonly Game[])(
    'is the one a build of %s reads',
    { timeout: ENGINE_MS },
    async (game) => {
      const { vendor, build } = BUILDS[game];
      const listing = {
        ...seenListing(game === 'poe1' ? recordedPoe1() : {}, game),
        handle: 'L0123456789',
      } as const;
      const { alone, inBuild } = await withEngine(vendor, async (ask) => {
        const from = { json: JSON.stringify(listing.item) };
        const read = await ask({
          ...{ op: 'read-listing', xml: xmlOf(build), slot: 'Body Armour', from },
        });
        return {
          alone: await listingText(fakePool(async (request) => ask(request)))(listing),
          inBuild: read.ok && 'text' in read.value ? read.value.text : 'not read',
        };
      });

      expect(inBuild).toContain('Rarity: ');
      expect(alone).toEqual({ ok: true, value: inBuild });
    },
  );
});
