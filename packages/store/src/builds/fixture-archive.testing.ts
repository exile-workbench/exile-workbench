// The builds fixture's `archive` as the three tables' rows, the way the old harvest wrote them (agent-builds.json's comment):
// runs get ids 1.. in order, a character gets a new row only when its item set changed, else its newest row's last sighting moves.
import { z } from 'zod';
import type { BuildCharacter, BuildRun, BuildSighting } from './types.ts';

const CharacterSchema = z.object({
  account: z.string(),
  name: z.string(),
  class: z.string().nullable(),
  mainSkill: z.string().nullable(),
  level: z.number().nullable(),
  itemSetHash: z.string(),
  seenAt: z.number(),
  payload: z.unknown(),
});

/** One run of the fixture's `archive`, its characters in the order the harvest wrote them. */
export type BuildsArchive = readonly {
  readonly version: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly ok: boolean | null;
  readonly characters: readonly {
    readonly account: string;
    readonly name: string;
    readonly class: string | null;
    readonly mainSkill: string | null;
    readonly level: number | null;
    readonly itemSetHash: string;
    readonly seenAt: number;
    readonly payload: unknown;
  }[];
}[];

export const BuildsArchiveSchema: z.ZodType<BuildsArchive> = z.array(
  z.object({
    version: z.string(),
    startedAt: z.number(),
    endedAt: z.number().nullable(),
    ok: z.boolean().nullable(),
    characters: z.array(CharacterSchema),
  }),
);

export type BuildsRows = {
  readonly runs: readonly BuildRun[];
  readonly characters: readonly BuildCharacter[];
  readonly sightings: readonly BuildSighting[];
};

/** `firstRunId` and `firstCharacterId` let two leagues share one store without an id clash. */
export const rowsOfArchive = (
  league: string,
  archive: BuildsArchive,
  ids: { readonly firstRunId: number; readonly firstCharacterId: number } = {
    firstRunId: 1,
    firstCharacterId: 1,
  },
): BuildsRows => {
  const runs: BuildRun[] = [];
  const characters: BuildCharacter[] = [];
  const sightings: BuildSighting[] = [];
  archive.forEach((run, i) => {
    const runId = ids.firstRunId + i;
    runs.push({
      id: runId,
      league,
      version: run.version,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      ok: run.ok,
      error: null,
      characters: run.characters.length,
      source: 'export-pg',
    });
    for (const c of run.characters) {
      const at = characters.findLastIndex(
        (row) => row.account === c.account && row.name === c.name,
      );
      const newest = characters[at];
      if (newest?.itemSetHash === c.itemSetHash) {
        characters[at] = { ...newest, lastSeenAt: c.seenAt, lastRunId: runId };
        sightings.push({ runId, characterId: newest.id, seenAt: c.seenAt });
        continue;
      }
      const id = ids.firstCharacterId + characters.length;
      characters.push({
        id,
        league,
        account: c.account,
        name: c.name,
        class: c.class,
        mainSkill: c.mainSkill,
        level: c.level,
        itemSetHash: c.itemSetHash,
        payload: JSON.stringify(c.payload),
        firstSeenAt: c.seenAt,
        lastSeenAt: c.seenAt,
        lastRunId: runId,
      });
      sightings.push({ runId, characterId: id, seenAt: c.seenAt });
    }
  });
  return { runs, characters, sightings };
};
