// Rows of the builds archive written into a test store, its clock moved until each write is done.
import type { BuildsRows } from '../src/builds/fixture-archive.testing.ts';
import type { Store } from '../src/store.ts';
import type { FakeMonoClock } from './fake-clocks.ts';

type Written = { readonly store: Pick<Store, 'builds'>; readonly mono: FakeMonoClock };

export const writeBuilds = async (t: Written, rows: BuildsRows): Promise<void> => {
  for (const written of [
    t.store.builds.upsertRuns(rows.runs),
    t.store.builds.upsertCharacters(rows.characters),
    t.store.builds.upsertSightings(rows.sightings),
  ]) {
    await t.mono.advanceAsync(0);
    const { ok } = await written;
    if (!ok) {
      throw new Error('the builds rows were not written');
    }
  }
};
