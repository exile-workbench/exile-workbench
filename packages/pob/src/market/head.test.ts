// @layer unit. What several slots say together of a search the site did not count to its end.
import { describe, expect, it } from 'vitest';
import { lookedSlots } from './gains.ts';
import { countedOutLines } from './head.ts';
import { page } from './slot.testkit.ts';
import { createUpgrades } from './upgrades.ts';
import { searchedFor, upgradeWorld, worn } from './upgrades.testkit.ts';

describe('the slots of a search the site did not count to its end', () => {
  it('are named in one line, and those it counted are not', async () => {
    const world = upgradeWorld(['Gloves', 'Boots', 'Belt'].map((slot) => worn(slot)));
    world.market.search.standing((ask) =>
      page('q', { total: searchedFor(ask) === 'accessory.belt' ? 5 : 2000 }),
    );
    const { ask, parts, upgradeRun } = world;
    const answer = await createUpgrades(parts).all(ask, upgradeRun);
    const slots = answer.ok ? lookedSlots(answer.value.slots) : [];
    const some = slots.filter(({ slot }) => ['Gloves', 'Boots', 'Belt'].includes(slot));

    expect(countedOutLines(some)).toEqual([
      'The site counts no further than 2,000, and what it showed is not the best of all it has: better ones can be missing. So for Gloves, Boots',
    ]);
    expect(countedOutLines(some.slice(2))).toEqual([]);
  });
});
