// The build a waystone is measured on (S40 R29): the newest of his PoE2 characters as imported, or the newest build that only chooses its main skill, skill parts or config: waystoneBuildOf.
import { lineIdOf, type createStores } from '@exile-workbench/pob';

export type HeldBuilds = Pick<ReturnType<typeof createStores>['builds'], 'list' | 'get'>;
type HeldBuild = Awaited<ReturnType<HeldBuilds['list']>>[number];
type Change = Extract<HeldBuild['source'], { readonly kind: 'change' }>['changes'][number];

export type WaystoneBuild = {
  readonly id: string;
  /** The same for each build of one character. */
  readonly character: string;
  /** Its import is the daemon's own (R31). */
  readonly isAuto: boolean;
  /** Its import was made by the Path of Building of another commit: that one read the character its own way. */
  readonly isOfOlderPob: boolean;
  /** What an answer says of it. `name` begins with the ascendancy, the class while unascended. */
  readonly shown: {
    readonly name: string;
    readonly level: number;
    readonly importedAt: string;
    /** Absent = he chose it. */
    readonly penaltyEstimate?: number;
  };
};

/** PoB's own attribute of the whole build. */
const LEVEL = /<Build\b[^>]*?\slevel="(?<level>\d+)"/u;

const PENALTY = 'resistancePenalty';
const PENALTY_INPUT = /<Input name="resistancePenalty" number="(?<percent>-?\d+)"/u;
/** PoB's default, which it leaves out of a file (`vendor/pob2/src/Modules/CalcSetup.lua:1005`). */
const ENDGAME_PENALTY = -60;

const penaltyIn = (xml: string): number =>
  Number(PENALTY_INPUT.exec(xml)?.groups?.['percent'] ?? ENDGAME_PENALTY);

/** An import is labelled `level 92 Oracle, Comet`, and each change adds its words behind it. */
const nameOf = (label: string): string =>
  label
    .replace(/^level \d+ /u, '')
    .split(', ')
    .slice(0, 2)
    .join(', ');

/** What an import cannot know of the character he plays. Any other change, a switch of a gem or a group too, is a what-if. */
const isChoice = (change: Change): boolean =>
  change.kind === 'main-skill' ||
  change.kind === 'config' ||
  (change.kind === 'skill-choices' && change.on === undefined && change.gem === undefined);

/** One his account gave: a character's JSON can be anybody's. */
const isOwn = ({ source }: HeldBuild): boolean =>
  source.kind === 'import' && source.given === undefined;

/** The import a build is with choices alone, itself for an import. Undefined for any other build or a parent held no more. */
const importOf = (
  build: HeldBuild,
  held: ReadonlyMap<string, HeldBuild>,
): HeldBuild | undefined => {
  const seen = new Set<string>();
  let at: HeldBuild | undefined = build;
  while (at?.source.kind === 'change' && at.source.changes.every(isChoice) && !seen.has(at.id)) {
    seen.add(at.id);
    at = held.get(at.source.parent);
  }
  return at !== undefined && isOwn(at) ? at : undefined;
};

/** Whether he set the penalty himself on the way from the import to `build`. */
const isPenaltyChosen = (build: HeldBuild, held: ReadonlyMap<string, HeldBuild>): boolean => {
  const { source } = build;
  if (source.kind !== 'change') {
    return false;
  }
  const parent = held.get(source.parent);
  return (
    source.changes.some((change) => change.kind === 'config' && change.option === PENALTY) ||
    (parent !== undefined && isPenaltyChosen(parent, held))
  );
};

/** Null when no PoE2 character is held. `pin` is the commit of the Path of Building that measures now. */
export const waystoneBuildOf = async (
  builds: HeldBuilds,
  pin: string,
): Promise<WaystoneBuild | null> => {
  const list = (await builds.list()).filter(({ game }) => game === 'poe2');
  const held = new Map(list.map((build) => [build.id, build]));
  const imported = list.find(isOwn);
  const newest = list.find((build) => importOf(build, held)?.id === imported?.id);
  if (imported === undefined || newest === undefined) {
    return null;
  }
  const { id, label } = newest;
  const xml = (await builds.get(id))?.xml ?? '';
  const level = Number(LEVEL.exec(xml)?.groups?.['level']);
  if (Number.isNaN(level)) {
    throw new Error(`the held build ${id} names no level`);
  }
  const whole = await builds.get(imported.id);
  const madeBy = whole?.importedWith ?? whole?.measured?.pin ?? pin;
  return {
    id,
    character: lineIdOf({ game: 'poe2', xml, file: null, buildId: id }),
    isAuto: imported.auto === true,
    isOfOlderPob: madeBy !== pin,
    shown: {
      ...{ level, name: nameOf(label) },
      importedAt: new Date(imported.loadedAtMs).toISOString(),
      ...(isPenaltyChosen(newest, held) ? {} : { penaltyEstimate: penaltyIn(xml) }),
    },
  };
};
