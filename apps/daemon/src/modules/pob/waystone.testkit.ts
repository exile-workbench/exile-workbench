// Test kit of the waystone's routes: held builds as the store lists them, newest first, and the answers of the dangers. Test code only.
import { createHash } from 'node:crypto';
import { parseJson } from '@exile-workbench/contracts';
import { WaystoneDangersSchema, type WaystoneDangers } from '@exile-workbench/contracts/pob';
import { xmlOf } from '@exile-workbench/pob/testing';
import { expect, vi } from 'vitest';
import { NOW, type PobRig } from './pob.testkit.ts';
import type { HeldBuilds } from './waystone-build.ts';
import type { MeasureWaystone } from './waystone.ts';

export type Held = Awaited<ReturnType<HeldBuilds['list']>>[number];

export const HOUR = 3_600_000;
export const IMPORT = { kind: 'import' } as const;

export const build = (id: string, source: Held['source'], hoursAgo: number): Held => ({
  ...{ id, source, game: 'poe2', label: 'level 92 Oracle, Comet', fileStamp: null },
  loadedAtMs: NOW - hoursAgo * HOUR,
});

/** Newest first, as the store lists them. Builds whose ids differ in their last character alone are of one character. */
/** The commit of the Path of Building a bench measures with. */
export const PIN = 'this commit';

export const buildsOf = (...held: readonly Held[]): HeldBuilds => buildsMeasuredBy(null, ...held);

/** The same, each measured by the Path of Building of this commit. */
export const buildsMeasuredBy = (pin: string | null, ...held: readonly Held[]): HeldBuilds => ({
  list: async () => Promise.resolve(held),
  get: async (id) => {
    const found = held.find((one) => one.id === id);
    const hash = createHash('sha256').update(id.slice(0, -1)).digest('hex').slice(0, 40);
    const xml = xmlOf('poe2', id)
      .replace(/<Build\b/u, '<Build level="92"')
      .replace('</PathOfBuilding2>', `<Import lastCharacterHash="${hash}"/></PathOfBuilding2>`);
    return Promise.resolve(
      found === undefined
        ? null
        : { ...found, xml, measured: pin === null ? null : { pin, outputs: new Map() } },
    );
  },
});

export const lossOf = (
  hitsLostPct: number,
  unmeasured = 0,
): Awaited<ReturnType<MeasureWaystone>> => ({
  ok: true,
  value: { modifiers: [], whole: { hitsLostPct, damageLostPct: 0, unmeasured } },
});

/** The first answer that is no measurement under way. */
export const settled = async (ask: () => Promise<WaystoneDangers>): Promise<WaystoneDangers> =>
  vi.waitFor(
    async () => {
      const answer = await ask();
      expect(answer.status).not.toBe('measuring');
      return answer;
    },
    { interval: 1 },
  );

export const dangersOf = async (rig: PobRig): Promise<WaystoneDangers> => {
  const { body } = await rig.call('GET', '/pob/waystone/dangers');
  const parsed = parseJson(body, WaystoneDangersSchema, 'WaystoneDangers');
  if (!parsed.ok) {
    throw new Error(`no dangers: ${body}`);
  }
  return parsed.value;
};
