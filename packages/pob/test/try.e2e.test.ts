// @layer e2e. S41 AC1, AC2, AC14: what `try` leaves behind, in the store and in the engine, and what a removed passive takes along.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { parseJson } from '@exile-workbench/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ordinal } from '../src/builds/build-id.ts';
import type { AskedChange } from '../src/changes/change.ts';
import type { Change } from '../src/engine/protocol.ts';
import {
  expectedOutputs,
  outputDifferences,
  withEngine,
  fileOf,
  xmlOf,
  type Vendor,
} from './corpus.testkit.ts';
import { empty } from './kinds-items.testkit.ts';
import { sharedPobs, toldOutputs, withFolder, wrongOutputs, type Opened } from './pob.testkit.ts';
import { triedRow, wrongCase } from './try-cases.testkit.ts';
import { toldOf } from './try.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const shared = sharedPobs();

type Asked = {
  readonly corpus: string;
  /** The id of the corpus case. */
  readonly after: string;
  readonly changes: readonly AskedChange[];
};
// The two of one game stand together: one engine answers both.
const TRIES = [
  {
    ...{ corpus: 'p1-perforate', after: 'empty Jewel 2491' },
    changes: [{ kind: 'empty', slot: 'Jewel 2491' }],
  },
  {
    ...{ corpus: 'p1-vortex', after: 'remove Cruel Preparation' },
    changes: [{ kind: 'passive', remove: 21_958 }],
  },
  {
    ...{ corpus: 'p2-flameblast', after: 'remove Raw Mana' },
    changes: [{ kind: 'passive', remove: 3567 }],
  },
  {
    ...{ corpus: 'p2-made-two-sets', after: 'empty Weapon 1 Swap' },
    changes: [{ kind: 'empty', slot: 'Weapon 1 Swap' }],
  },
] as const satisfies readonly Asked[];

const PassivesSchema = z.object({
  passives: z.object({ allocated: z.array(z.object({ id: z.number(), name: z.string() })) }),
});
const StoredSchema = z.looseObject({ xml: z.string() });
const WENT = 'passives that went: ';

// A small passive of a cluster jewel is called "Cold Damage, Cold Ailment Duration": such a list stands with semicolons.
const namesIn = (text: string): readonly string[] =>
  text.split(text.includes('; ') ? '; ' : ', ').toSorted(ordinal);

/** The stored builds without the numbers of their first measurement: the first control row writes those (R3). */
const unmeasured = (stored: readonly (readonly [string, string])[]): readonly unknown[] =>
  stored.map(([file, text]) => {
    const build = parseJson(text, StoredSchema, 'stored build');
    return [file, build.ok ? { ...build.value, measured: null } : text];
  });

const passivesOf = async (pob: Opened, id: string) => {
  const { data } = await pob.answered('show', { build_id: id, part: 'passives' });
  return PassivesSchema.parse(data).passives.allocated;
};

/** The names of the passives `changes` takes out of the build, read off the two builds and not off the row. */
const goneBy = async (
  pob: Opened,
  id: string,
  changes: readonly AskedChange[],
): Promise<readonly string[]> => {
  const changed = await pob.made('change', { build_id: id, changes });
  const left = new Set((await passivesOf(pob, changed)).map((passive) => passive.id));
  const held = await passivesOf(pob, id);
  return held
    .filter((passive) => !left.has(passive.id))
    .map(({ name }) => name)
    .toSorted(ordinal);
};

const proofOf = async (pob: Opened, builds: string, { corpus, after, changes }: Asked) => {
  const stored = (): readonly (readonly [string, string])[] =>
    readdirSync(builds).map((file) => [file, readFileSync(join(builds, file), 'utf8')]);
  const id = await pob.made('load', { xml: fileOf(corpus) });
  const loaded = stored();
  const row = await triedRow(pob, id, changes);
  const before = stored();
  await triedRow(pob, id, changes);
  const then = stored();
  const next = await wrongOutputs(pob, id, toldOutputs(corpus));
  const said = row.assumed.find((text) => text.startsWith(WENT))?.slice(WENT.length);
  return {
    ...{ corpus, after, loaded, before, then, next, wrong: wrongCase(row, corpus, after) },
    named: namesIn(said ?? ''),
    gone: await goneBy(pob, id, changes),
  };
};

describe('the command', () => {
  const proofs: Awaited<ReturnType<typeof proofOf>>[] = [];
  const refused: string[] = [];
  beforeAll(async () => {
    await withFolder(async (dir) => {
      await shared.withPobIn(dir, async (pob) => {
        for (const asked of TRIES) {
          proofs.push(await proofOf(pob, join(dir, 'pob', 'builds'), asked));
        }
        refused.push(...pob.enginesRefused());
      });
    });
  }, 2 * ENGINE_MS);

  describe('after a try', () => {
    it("the build's bytes and the next stats are the same", () => {
      expect(proofs).toHaveLength(TRIES.length);
      for (const { corpus, loaded, before, then, next, wrong } of proofs) {
        expect(wrong, corpus).toEqual([]);
        expect(unmeasured(before), corpus).toEqual(unmeasured(loaded));
        expect(then, corpus).toEqual(before);
        expect(next, corpus).toEqual([]);
      }
      expect(refused).toEqual([]);
    });
  });

  describe('a passive with others behind it', () => {
    it('equals the corpus and names every one that went', () => {
      const removals = proofs.filter(({ after }) => after.startsWith('remove '));
      expect(removals).toHaveLength(2);
      for (const { corpus, wrong, named, gone } of removals) {
        expect(wrong, corpus).toEqual([]);
        expect(gone.length, corpus).toBeGreaterThan(1);
        expect(named, corpus).toEqual(gone);
      }
    });
  });
});

type Lasting = { readonly corpus: string; readonly change: Change };
// What PoB does not put back by itself (E7, E8, E15). Every case of the corpus stands before another row in
// try-poe1.e2e.test.ts and try-poe2.e2e.test.ts. Here no pool stands between the engine and the test.
const LASTING: Readonly<Record<Vendor, readonly Lasting[]>> = {
  pob1: [
    { corpus: 'p1-perforate', change: empty('Jewel 2491') },
    { corpus: 'p1-cospri-coc', change: empty('Jewel 2311') },
  ],
  pob2: [
    { corpus: 'p2-made-two-sets', change: empty('Weapon 1 Swap') },
    {
      corpus: 'p2-made-stages',
      change: { kind: 'stage', tree: 3, items: 3, skills: 3, config: 3 },
    },
  ],
} as const;

describe('the next row', () => {
  it.each(['pob1', 'pob2'] as const)(
    'starts from the corpus base, its facts too, after a cluster, a weapon of set 2 and a stage: %s',
    async (vendor) => {
      await withEngine(vendor, async (ask) => {
        for (const { corpus, change } of LASTING[vendor]) {
          const xml = xmlOf(corpus);
          const first = toldOf(await ask({ op: 'try', xml, changes: [change] }));
          const next = toldOf(await ask({ op: 'try', xml, changes: [] }));

          expect(first.after.facts, corpus).not.toEqual(first.base.facts);
          expect(outputDifferences(expectedOutputs(corpus), next.base.outputs)).toEqual([]);
          expect(next.base.facts, corpus).toEqual(first.base.facts);
          expect(next.after, corpus).toEqual(next.base);
        }
      });
    },
    ENGINE_MS,
  );
});
