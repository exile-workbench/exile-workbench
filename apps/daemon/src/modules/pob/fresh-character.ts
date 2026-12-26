// Keeps an import of the PoE2 character he plays fresh (S40 R31): begun by an ask for a waystone's dangers alone, once an hour at most, never waited for: createFreshCharacter.
import type { Result } from '@exile-workbench/contracts';
import type { GameCharacter, WaystoneDangers } from '@exile-workbench/contracts/pob';
import type { DoorsPort, Pob } from '@exile-workbench/pob';
import { POB2_LOGIN_TEXT, POB2_RENEW_TEXT } from '@exile-workbench/trade';
import type { FastifyBaseLogger } from 'fastify';
import type { Clock } from '../../adapters/clock.ts';
import type { WaystoneBuild } from './waystone-build.ts';

export type Refresh = NonNullable<
  Extract<WaystoneDangers, { readonly status: 'ok' }>['build']['refresh']
>;

/** Begins an import when `build`, the one that is measured on, is not the character as he plays it. Null = nothing to tell. */
export type RefreshOf = (build: WaystoneBuild | null) => Refresh | null;

type Refused = Extract<
  Awaited<ReturnType<Pob['refreshCharacter']>>,
  { readonly ok: false }
>['error'];

type FreshDeps = {
  readonly characters: DoorsPort['characters'];
  /** Holds the character by its name. */
  readonly refresh: (name: string, signal: AbortSignal) => Promise<Result<unknown, Refused>>;
  /** The loaded characters and those the client log showed, the last seen first: party members among them. */
  readonly seen: () => readonly GameCharacter[];
  /** The league the program works in, null when none is set. */
  readonly league: () => string | null;
  readonly clock: Pick<Clock, 'nowMs' | 'monoMs' | 'setTimer'>;
  /** The daemon's stop. */
  readonly stopping: AbortSignal;
  readonly logger: Pick<FastifyBaseLogger, 'info' | 'warn'>;
};

const HOUR_MS = 3_600_000;
/** GGG is asked nothing for a login known to have ended, so he meets the new one soon after he logged in. */
const LOGIN_AGAIN_MS = 300_000;
/** One import's two doors and its few engine requests, with the waits for his prices between them. */
const RUN_MS = 300_000;

/** Path of Building or the time was up: what GGG gave stands in the daemon for a next try. */
const AGAIN_MS = 900_000;

type Blocked = Exclude<Refresh, 'running' | 'another' | 'older-pob'>;

/** What the doors say when only he can help, in PoB2, and when it is worth another look: soon where GGG was asked nothing. */
const BLOCKED = [
  { text: POB2_RENEW_TEXT.ended, is: 'login-ended', againMs: LOGIN_AGAIN_MS },
  { text: POB2_RENEW_TEXT.unsaved, is: 'login-ended', againMs: LOGIN_AGAIN_MS },
  { text: POB2_LOGIN_TEXT.missing, is: 'login-ended', againMs: LOGIN_AGAIN_MS },
  // GGG itself said these two.
  { text: POB2_LOGIN_TEXT.expired, is: 'login-ended', againMs: HOUR_MS },
  { text: POB2_LOGIN_TEXT.refused, is: 'login-ended', againMs: HOUR_MS },
  { text: POB2_LOGIN_TEXT.unreadable, is: 'login-unread', againMs: LOGIN_AGAIN_MS },
  { text: POB2_LOGIN_TEXT['no-path'], is: 'login-unread', againMs: LOGIN_AGAIN_MS },
  { text: POB2_RENEW_TEXT.open, is: 'press-import', againMs: LOGIN_AGAIN_MS },
  // These met GGG on the way.
  { text: POB2_RENEW_TEXT.opened, is: 'press-import', againMs: AGAIN_MS },
  { text: POB2_RENEW_TEXT.failed, is: 'press-import', againMs: AGAIN_MS },
] as const satisfies readonly {
  readonly text: string;
  readonly is: Blocked;
  readonly againMs: number;
}[];

/** A door or its allowance said no. */
const DOOR_CODES: readonly string[] = ['daemon-refused', 'off'] as const;

const againMsOf = (failure: Extract<Outcome, object> | null): number =>
  failure === null || DOOR_CODES.includes(failure.code) ? HOUR_MS : AGAIN_MS;

/** Where it broke, without its message: that can hold a name. */
const placeOf = (error: unknown): object =>
  error instanceof Error
    ? {
        reason: error.name,
        at: (error.stack ?? '')
          .split('\n')
          .filter((line) => /^ {4}at /u.test(line))
          .slice(0, 5),
      }
    : { reason: 'unknown' };

type Listed = Extract<
  Awaited<ReturnType<DoorsPort['characters']>>,
  { readonly ok: true }
>['characters'];

type Outcome = 'imported' | 'no-character' | { readonly code: string; readonly message: string };

type Seen = Pick<FreshDeps, 'seen' | 'league'>;

const isOfLeague = ({ league }: Seen, its: string | undefined): boolean => {
  const now = league();
  return now === null || its === undefined || its === now;
};

/** Of those that are his, the one played last by what the program saw itself. */
const lastSeen = (
  deps: Seen,
  isHis: (character: GameCharacter) => boolean,
): GameCharacter | undefined =>
  deps.seen().find((each) => isOfLeague(deps, each.league) && isHis(each));

const playedOf = (deps: Seen, listed: Listed): string | undefined => {
  const inLeague = listed.filter(({ league }) => isOfLeague(deps, league));
  const names = new Set(inLeague.map(({ name }) => name));
  return (
    inLeague.find(({ current }) => current === true)?.name ??
    lastSeen(deps, ({ name }) => names.has(name))?.name ??
    (inLeague.length === 1 ? inLeague[0]?.name : undefined)
  );
};

/** One import at a time. What came of the last one stands until the next. */
const createImporter = (deps: FreshDeps) => {
  const { clock, logger, stopping } = deps;
  /** The names GGG listed: the log's names can be a party member's. */
  let own: ReadonlySet<string> = new Set();
  let state: 'rest' | 'running' | Blocked = 'rest';
  let nextAtMs = Number.NEGATIVE_INFINITY;

  const imported = async (signal: AbortSignal): Promise<Outcome> => {
    const list = await deps.characters({ game: 'poe2' }, signal);
    if (!list.ok) {
      return list;
    }
    own = new Set(list.characters.map(({ name }) => name));
    const name = playedOf(deps, list.characters);
    if (name === undefined) {
      return 'no-character';
    }
    const held = await deps.refresh(name, signal);
    return held.ok ? 'imported' : held.error;
  };

  // No line has a message of the doors or a name: a message can hold what GGG answered.
  const settle = (outcome: Outcome): void => {
    const failure = typeof outcome === 'string' ? null : outcome;
    const blocked = BLOCKED.find(({ text }) => failure?.message.includes(text) === true);
    state = blocked?.is ?? 'rest';
    nextAtMs = clock.monoMs() + (blocked?.againMs ?? againMsOf(failure));
    logger.info({ outcome: blocked?.is ?? failure?.code ?? outcome }, 'pob.character-refresh');
  };

  return {
    state: () => state,
    isHis: ({ name, build }: GameCharacter): boolean => build !== null || own.has(name),
    begin: (): void => {
      if (state === 'running' || clock.monoMs() < nextAtMs) {
        return;
      }
      state = 'running';
      const deadline = new AbortController();
      const cancel = clock.setTimer(RUN_MS, () => {
        deadline.abort(new Error('the import took too long'));
      });
      imported(AbortSignal.any([stopping, deadline.signal]))
        .then(settle)
        .catch((error: unknown) => {
          state = 'rest';
          nextAtMs = clock.monoMs() + AGAIN_MS;
          if (!stopping.aborted) {
            logger.warn(placeOf(error), 'pob.character-refresh-failed');
          }
        })
        .finally(cancel);
    },
  };
};

export const createFreshCharacter = (deps: FreshDeps): RefreshOf => {
  const importer = createImporter(deps);

  const isOld = ({ importedAt }: WaystoneBuild['shown']): boolean =>
    deps.clock.nowMs() - Date.parse(importedAt) > HOUR_MS;

  /** What he plays now by what the program saw itself: no call is spent to know it. */
  const seenAs = ({ name, level }: WaystoneBuild['shown']): 'same' | 'level' | 'class' => {
    const played = lastSeen(deps, importer.isHis);
    if (played !== undefined && played.class !== name.split(', ', 1)[0]) {
      return 'class';
    }
    return played === undefined || played.level === level ? 'same' : 'level';
  };

  const toldAtRest = ({ isOfOlderPob }: { readonly isOfOlderPob: boolean }): Refresh | null =>
    isOfOlderPob ? 'older-pob' : null;

  const tellOf = (o: {
    readonly seen: ReturnType<typeof seenAs>;
    readonly isStale: boolean;
    readonly isOfOlderPob: boolean;
  }): Refresh | null => {
    const state = importer.state();
    if (state === 'running') {
      return o.seen === 'class' ? 'another' : 'running';
    }
    if (state === 'rest') {
      return toldAtRest(o);
    }
    return o.isStale ? state : null;
  };

  return (build) => {
    const seen = build === null ? 'same' : seenAs(build.shown);
    const isOfOlderPob = build?.isOfOlderPob === true;
    const isStale = build === null || isOfOlderPob || isOld(build.shown) || seen !== 'same';
    // The daemon's own import has its hour, over a restart too.
    if (isStale && (build?.isAuto !== true || isOfOlderPob || isOld(build.shown))) {
      importer.begin();
    }
    return tellOf({ seen, isStale, isOfOlderPob });
  };
};
