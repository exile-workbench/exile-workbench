// S35 R1-R10 (task S35-A): the character doors' entries: the query's own rules, one request at a time under the
// allowance and the 85 s deadline, the game's door, then the call's agent_characters row and its archive line.
import type {
  AgentCharacterAnswer,
  AgentCharacterPoe2Answer,
  AgentCharacterQuery,
  AgentCharactersAnswer,
  AgentCharactersQuery,
  Game,
} from '@exile-workbench/contracts';
import type { MonotonicClock } from '../../bank/types.ts';
import { agentLine, type AgentArchiveLine } from '../archive-line.ts';
import { AGENT_DEADLINE_MS, withDeadline } from '../deadline.ts';
import { toAgentAnswer, type AgentDoorOutcome, type AgentFailure } from '../refusal.ts';
import { badRequest } from '../strict-body.ts';
import type { CharacterAllowance } from './allowance.ts';
import { poe1Character, poe1List, type Poe1CharacterDeps } from './poe1.ts';
import { poe2Character, poe2List, type Poe2CharacterDeps } from './poe2.ts';
import {
  ARCHIVE_UNREACHABLE,
  rowOf,
  type CharacterArchive,
  type CharacterCall,
  type CharacterRun,
} from './replay-plan.ts';

/** The doors' collaborators, built once by the agent module. */
export type AgentCharactersDeps = {
  /** R7: the one allowance of both games (one instance per daemon). */
  readonly allowance: CharacterAllowance;
  /** The game's `Store.agent.characters`, null when its store is closed. */
  readonly archiveOf: (game: Game) => CharacterArchive | null;
  /** `config.accountName`, null or '' when none is configured. */
  readonly accountName: () => string | null;
  readonly wallMs: () => number;
  readonly monotonic: MonotonicClock['now'];
  readonly setTimer: MonotonicClock['setTimer'];
  /** The PoE1 session cookie, read per call, only to scrub GGG's echoes of it; null when none. */
  readonly cookie: () => Promise<string | null>;
  readonly appendLine: (line: AgentArchiveLine) => void;
  readonly poe2: Poe2CharacterDeps;
  /** Null when no PoE1 client runs (no PoE1 store). */
  readonly poe1: Poe1CharacterDeps | null;
};

const DEFAULT_MAX_AGE_MINUTES = 5;
/** Review W5: the requests that may wait behind the one in flight (S35 R7 amended 09.12.2026). */
const MAX_WAITING = 4;
/** S35 R1: the PoE2 answer's account label when no account is configured (the fixture's answer carries the configured one). */
const POB2_LABEL = 'pob2-login';

type Query = AgentCharactersQuery & { readonly name?: string };

const labelOf = (configured: string): string => (configured === '' ? POB2_LABEL : configured);

/** R1: the game's account: PoE2 refuses one (PoB2's login answers), PoE1 takes the query's or the configured one. */
const callOf = (
  deps: AgentCharactersDeps,
  query: Query,
):
  | { readonly ok: true; readonly call: CharacterCall }
  | { readonly ok: false; readonly failure: AgentFailure } => {
  const game = query.game ?? 'poe1';
  const configured = deps.accountName() ?? '';
  if (game === 'poe2' && query.account !== undefined) {
    return badRequest(
      'characters',
      "account is not taken with game=poe2: the PoB2 login's own account answers",
    );
  }
  const account = game === 'poe2' ? labelOf(configured) : (query.account ?? configured);
  if (account === '') {
    return badRequest('characters', 'account is required');
  }
  return {
    ok: true,
    call: {
      game,
      account,
      name: query.name ?? null,
      maxAgeMinutes: query.maxAgeMinutes ?? DEFAULT_MAX_AGE_MINUTES,
      now: deps.wallMs(),
    },
  };
};

/** One door run: the game's door over the call, its archive and the deadline's signal. */
type DoorInput = {
  readonly deps: AgentCharactersDeps;
  readonly call: CharacterCall;
  readonly archive: CharacterArchive;
  readonly signal: AbortSignal;
};

type RunSpec<A> = {
  readonly deps: AgentCharactersDeps;
  readonly query: Query;
  readonly path: string;
  readonly door: (input: DoorInput) => Promise<CharacterRun<A>>;
  readonly signal: AbortSignal;
};

const run = async <A>({
  deps,
  query,
  path,
  door,
  signal,
}: RunSpec<A>): Promise<AgentDoorOutcome<A>> => {
  const arrivedAt = deps.monotonic();
  const read = callOf(deps, query);
  if (!read.ok) {
    return { ok: false, failure: read.failure };
  }
  const { call } = read;
  // Review W5 (S35 R7, amended 09.12.2026): at most 4 requests wait behind the one in flight; a fifth is refused.
  if (deps.allowance.waiting() >= MAX_WAITING) {
    return {
      ok: false,
      failure: { kind: 'agent-cap', retryAfterSec: AGENT_DEADLINE_MS.characters / 1000 },
    };
  }
  const archive = deps.archiveOf(call.game);
  // R10: the deadline covers the wait for the one request in flight too.
  const ran = await withDeadline<CharacterRun<A>>({
    monotonic: deps.monotonic,
    setTimer: deps.setTimer,
    ms: AGENT_DEADLINE_MS.characters,
    path,
    arrivedAt,
    caller: signal,
    run: async (bounded) =>
      archive === null
        ? { outcome: { ok: false, failure: ARCHIVE_UNREACHABLE }, halves: {} }
        : await deps.allowance.exclusive(async () =>
            // A run whose caller left while it waited reads nothing and sends nothing.
            bounded.aborted
              ? { outcome: { ok: false, failure: { kind: 'stopping' } }, halves: {} }
              : await door({ deps, call, archive, signal: bounded }),
          ),
  });
  const done: CharacterRun<A> = 'halves' in ran ? ran : { outcome: ran, halves: {} };
  const answer = done.outcome.ok ? null : toAgentAnswer(done.outcome.failure);
  const status = answer?.status ?? 200;
  // R9: every call is a row, a refusal included; a closed store has none to write to.
  await archive?.insert(
    rowOf(call, { halves: done.halves, status, refusal: answer?.body.error ?? null }),
  );
  deps.appendLine(
    agentLine({
      door: 'characters',
      game: call.game,
      request: query,
      status,
      answer: done.outcome.ok ? done.outcome.answer : answer?.body,
      spend: null,
      ts: call.now,
      ms: deps.monotonic() - arrivedAt,
    }),
  );
  return done.outcome;
};

type GameContext<D> = {
  readonly deps: D;
  readonly archive: CharacterArchive;
  readonly allowance: CharacterAllowance;
  readonly secrets: readonly string[];
  readonly signal: AbortSignal;
};

/** The game door's context; the cookie is read per call, only to scrub GGG's echoes of it (R5). */
const contextOf = async <D>(input: DoorInput, gameDeps: D): Promise<GameContext<D>> => {
  const cookie = await input.deps.cookie();
  return {
    deps: gameDeps,
    archive: input.archive,
    allowance: input.deps.allowance,
    secrets: cookie === null ? [] : [cookie],
    signal: input.signal,
  };
};

// No PoE1 client runs without the PoE1 store: its archive is the reason.
const noPoe1 = <A>(): CharacterRun<A> => ({
  outcome: { ok: false, failure: ARCHIVE_UNREACHABLE },
  halves: {},
});

export const runAgentCharacter = async (
  deps: AgentCharactersDeps,
  request: AgentCharacterQuery,
  signal: AbortSignal,
): Promise<AgentDoorOutcome<AgentCharacterAnswer | AgentCharacterPoe2Answer>> =>
  run<AgentCharacterAnswer | AgentCharacterPoe2Answer>({
    deps,
    query: request,
    path: '/v1/agent/character',
    signal,
    door: async (input) => {
      if (input.call.game === 'poe2') {
        return poe2Character(await contextOf(input, input.deps.poe2), input.call);
      }
      const poe1 = input.deps.poe1;
      return poe1 === null ? noPoe1() : poe1Character(await contextOf(input, poe1), input.call);
    },
  });

export const runAgentCharacters = async (
  deps: AgentCharactersDeps,
  request: AgentCharactersQuery,
  signal: AbortSignal,
): Promise<AgentDoorOutcome<AgentCharactersAnswer>> =>
  run<AgentCharactersAnswer>({
    deps,
    query: request,
    path: '/v1/agent/characters',
    signal,
    door: async (input) => {
      if (input.call.game === 'poe2') {
        return poe2List(await contextOf(input, input.deps.poe2), input.call);
      }
      const poe1 = input.deps.poe1;
      return poe1 === null ? noPoe1() : poe1List(await contextOf(input, poe1), input.call);
    },
  });
