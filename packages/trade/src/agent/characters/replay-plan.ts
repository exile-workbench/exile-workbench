// S35 R2, R6, R9: what a character call answers from the archive and what it must fetch, and the row it writes. The
// archive is declared here by shape (`packages/trade` may not import the store): `Store.agent.characters` meets it.
import type { Game, Result } from '@exile-workbench/contracts';
import type { AgentFailure } from '../refusal.ts';

/** The GGG bodies a row can hold (S35 R2, R6): PoE1's list, items and passives, PoE2's list or character body. */
export type CharacterHalf = 'list' | 'items' | 'passives' | 'body';

/** One `agent_characters` row as written (S35 R9): GGG's bytes only when this call fetched them. */
export type CharacterRowDraft = {
  readonly ts: number;
  readonly game: Game;
  readonly account: string;
  readonly name: string | null;
  readonly status: number;
  readonly list: string | null;
  readonly items: string | null;
  readonly passives: string | null;
  readonly body: string | null;
  readonly fetchedAt: number | null;
  readonly replayOf: number | null;
  readonly refusal: string | null;
};

export type CharacterRow = CharacterRowDraft & { readonly id: number };

/** `Store.agent.characters` of one game. */
export type CharacterArchive = {
  readonly insert: (row: CharacterRowDraft) => Promise<Result<number, unknown>>;
  readonly freshOf: (key: {
    readonly game: Game;
    readonly account: string;
    readonly name: string | null;
    readonly half: CharacterHalf;
    readonly sinceTs: number;
  }) => Result<CharacterRow | null, unknown>;
};

/** One call's key and window. */
export type CharacterCall = {
  readonly game: Game;
  readonly account: string;
  readonly name: string | null;
  readonly maxAgeMinutes: number;
  /** Wall ms at the call. */
  readonly now: number;
};

/** A half's text: read from a fresh row (`replayOf` its id) or fetched by this call. */
export type HalfText = {
  readonly text: string;
  readonly fetchedAt: number;
  readonly replayOf: number | null;
};

/** What a door ran: its outcome and the halves it holds, for the row (S35 R9). */
export type CharacterRun<A> = {
  readonly outcome:
    | { readonly ok: true; readonly answer: A }
    | { readonly ok: false; readonly failure: AgentFailure };
  readonly halves: Partial<Readonly<Record<CharacterHalf, HalfText>>>;
};

const MINUTE_MS = 60_000;

export const ARCHIVE_UNREACHABLE: AgentFailure = {
  kind: 'unavailable',
  text: 'archive unreachable',
} as const;

/**
 * R2: the newest row of the call's key that fetched `half` inside `maxAgeMinutes`, null when none or the window is 0;
 * a failed read is `archive unreachable` (fail closed: an archive that cannot say "already asked" must not buy a call).
 */
export const freshHalf = (
  archive: CharacterArchive,
  call: CharacterCall,
  half: CharacterHalf,
): Result<HalfText | null, AgentFailure> => {
  if (call.maxAgeMinutes === 0) {
    return { ok: true, value: null };
  }
  const read = archive.freshOf({
    game: call.game,
    account: call.account,
    name: call.name,
    half,
    sinceTs: call.now - call.maxAgeMinutes * MINUTE_MS,
  });
  if (!read.ok) {
    return { ok: false, error: ARCHIVE_UNREACHABLE };
  }
  const row = read.value;
  const text = row?.[half] ?? null;
  return {
    ok: true,
    value:
      row === null || text === null
        ? null
        : { text, fetchedAt: row.fetchedAt ?? row.ts, replayOf: row.id },
  };
};

/** R6: `ageMinutes` and `fetchedAt` of the OLDEST half, so a half fetched now never makes a stale one look fresh. */
export const ageOf = (
  halves: readonly HalfText[],
  now: number,
): { readonly cached: boolean; readonly ageMinutes: number; readonly fetchedAt: string } => {
  const oldest = Math.min(...halves.map((h) => h.fetchedAt));
  return {
    cached: halves.every((h) => h.replayOf !== null),
    ageMinutes: Math.max(0, Math.floor((now - oldest) / MINUTE_MS)),
    fetchedAt: new Date(oldest).toISOString(),
  };
};

/** R9: the call's row: a fetched half's bytes, `replay_of` when any half was replayed, the refusal text on a failure. */
export const rowOf = (
  call: CharacterCall,
  run: {
    readonly halves: CharacterRun<unknown>['halves'];
    readonly status: number;
    readonly refusal: string | null;
  },
): CharacterRowDraft => {
  const fetched = (half: CharacterHalf): string | null => {
    const h = run.halves[half];
    return h !== undefined && h.replayOf === null ? h.text : null;
  };
  const all = Object.values(run.halves);
  const replayOf = all.find((h) => h.replayOf !== null)?.replayOf ?? null;
  const fetchedAt = all.filter((h) => h.replayOf === null).map((h) => h.fetchedAt)[0] ?? null;
  return {
    ts: call.now,
    game: call.game,
    account: call.account,
    name: call.name,
    status: run.status,
    list: fetched('list'),
    items: fetched('items'),
    passives: fetched('passives'),
    body: fetched('body'),
    fetchedAt,
    replayOf,
    refusal: run.refusal,
  };
};
