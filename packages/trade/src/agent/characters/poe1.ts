// S35 R2, R5, R6, R8: the PoE1 character doors over GGG's character window with the user's session cookie, priority
// agent on the default identity; the character is two halves, each answered from a fresh row or fetched.
import {
  AgentCharacterAnswerSchema,
  parseJsonText,
  type AgentCharacterAnswer,
  type AgentCharactersAnswer,
} from '@exile-workbench/contracts';
import { scrubCut, type AgentFailure } from '../refusal.ts';
import type { CharacterAllowance } from './allowance.ts';
import { isObject, listRunOf, summaryOf } from './list-answer.ts';
import {
  ageOf,
  freshHalf,
  type CharacterArchive,
  type CharacterCall,
  type CharacterRun,
  type HalfText,
} from './replay-plan.ts';

/** One character-window answer as the PoE1 client returns it: GGG's text on 200, else the failure it met. */
export type Poe1CallResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly failure: Poe1CallFailure };

/**
 * `http`: GGG answered `status` (its text unscrubbed: the door scrubs it); `session`: the cookie was refused or the login
 * page came back (the status GGG used); `refused`: the bank or the client refused before sending.
 */
export type Poe1CallFailure =
  | { readonly kind: 'http'; readonly status: number; readonly text: string }
  | { readonly kind: 'session'; readonly status: number }
  | { readonly kind: 'refused'; readonly failure: AgentFailure }
  /** Sent, and no answer GGG gave can be named (a network fault, a timeout, a body of no known shape). */
  | { readonly kind: 'egress'; readonly what: string };

/** R2: the three calls of the PoE1 client (families character, stash-items, character), origin agent-character. */
export type Poe1CharacterDeps = {
  readonly list: (account: string, signal: AbortSignal) => Promise<Poe1CallResult>;
  readonly items: (account: string, name: string, signal: AbortSignal) => Promise<Poe1CallResult>;
  readonly passives: (
    account: string,
    name: string,
    signal: AbortSignal,
  ) => Promise<Poe1CallResult>;
};

export type Poe1Context = {
  readonly deps: Poe1CharacterDeps;
  readonly archive: CharacterArchive;
  readonly allowance: CharacterAllowance;
  /** The cookie (and any other secret) GGG may echo: scrubbed before any cut (R5). */
  readonly secrets: readonly string[];
  readonly signal: AbortSignal;
};

/** The family each half's call spends, as the egress text names it (fixture `errors.upstream`, `errors.partial`). */
const FAMILY_OF = { list: 'character', items: 'stash-items', passives: 'character' } as const;

type Poe1Half = keyof typeof FAMILY_OF;

const NOT_FOUND = {
  list: 'account not found',
  items: 'character not found',
  passives: 'character not found',
} as const;

/** R5, R8: a call's failure; `partial` = another half already proved the character, so a 404 is no `not found`. */
const failureOf = (
  half: Poe1Half,
  failure: Poe1CallFailure,
  { secrets, partial }: { readonly secrets: readonly string[]; readonly partial: boolean },
): AgentFailure => {
  if (failure.kind === 'refused') {
    return failure.failure;
  }
  if (failure.kind === 'session') {
    return { kind: 'session-refused', status: failure.status };
  }
  if (failure.kind === 'egress') {
    const lost = `${FAMILY_OF[half]}: ${scrubCut(failure.what, secrets)}`;
    return partial
      ? { kind: 'unavailable', text: `egress: ${lost}` }
      : { kind: 'egress', what: lost };
  }
  const what = `${FAMILY_OF[half]} answered ${String(failure.status)}: ${scrubCut(failure.text, secrets)}`;
  if (partial) {
    return { kind: 'unavailable', text: `egress: ${what}` };
  }
  if (failure.status === 404) {
    return { kind: 'not-found', text: NOT_FOUND[half] };
  }
  if (failure.status === 403) {
    return { kind: 'private', text: 'profile private' };
  }
  return failure.status >= 400 && failure.status < 500
    ? { kind: 'upstream-refused', what }
    : { kind: 'egress', what };
};

const callHalf = async (
  ctx: Poe1Context,
  call: CharacterCall,
  half: Poe1Half,
): Promise<Poe1CallResult> => {
  const name = call.name ?? '';
  if (half === 'list') {
    return await ctx.deps.list(call.account, ctx.signal);
  }
  return half === 'items'
    ? await ctx.deps.items(call.account, name, ctx.signal)
    : await ctx.deps.passives(call.account, name, ctx.signal);
};

type Halves = Partial<Record<Poe1Half, HalfText>>;

/** R2, R7: the fresh halves, then one admission for the rest, then each missing half in order; the first failure stops. */
const halvesOf = async (
  ctx: Poe1Context,
  call: CharacterCall,
  wanted: readonly Poe1Half[],
): Promise<{ readonly halves: Halves; readonly failure: AgentFailure | null }> => {
  const halves: Halves = {};
  for (const half of wanted) {
    const fresh = freshHalf(ctx.archive, call, half);
    if (!fresh.ok) {
      return { halves, failure: fresh.error };
    }
    if (fresh.value !== null) {
      halves[half] = fresh.value;
    }
  }
  const missing = wanted.filter((half) => halves[half] === undefined);
  const admitted = ctx.allowance.admit(missing.length);
  if (!admitted.ok) {
    return { halves, failure: { kind: 'agent-cap', retryAfterSec: admitted.retryAfterSec } };
  }
  for (const half of missing) {
    const sent = await callHalf(ctx, call, half);
    if (sent.ok || sent.failure.kind !== 'refused') {
      ctx.allowance.count();
    }
    if (!sent.ok) {
      const partial = Object.keys(halves).length > 0;
      return { halves, failure: failureOf(half, sent.failure, { secrets: ctx.secrets, partial }) };
    }
    halves[half] = { text: sent.text, fetchedAt: call.now, replayOf: null };
  }
  return { halves, failure: null };
};

const jsonOf = (text: string | undefined): unknown => {
  const json = text === undefined ? null : parseJsonText(text);
  return json?.ok === true ? json.value : null;
};

const SHAPE = (half: Poe1Half): AgentFailure => ({
  kind: 'egress',
  what: `${FAMILY_OF[half]} answered a body that is not the documented shape`,
});

const failed = <A>(failure: AgentFailure, halves: Halves): CharacterRun<A> => ({
  outcome: { ok: false, failure },
  halves,
});

/** R6: get-characters answers a bare array. */
export const poe1List = async (
  ctx: Poe1Context,
  call: CharacterCall,
): Promise<CharacterRun<AgentCharactersAnswer>> => {
  const { halves, failure } = await halvesOf(ctx, call, ['list']);
  const list = halves.list;
  if (failure !== null || list === undefined) {
    return failed(failure ?? SHAPE('list'), halves);
  }
  return listRunOf(call, { list, characters: jsonOf(list.text), shape: SHAPE('list') });
};

/** R6: `character` from get-items' own `character` object, `items` and `passives` GGG's bodies verbatim. */
export const poe1Character = async (
  ctx: Poe1Context,
  call: CharacterCall,
): Promise<CharacterRun<AgentCharacterAnswer>> => {
  const { halves, failure } = await halvesOf(ctx, call, ['items', 'passives']);
  const { items, passives } = halves;
  if (failure !== null || items === undefined || passives === undefined) {
    return failed(failure ?? SHAPE('items'), halves);
  }
  const itemsJson = jsonOf(items.text);
  const answer = AgentCharacterAnswerSchema.safeParse({
    ok: true,
    account: call.account,
    ...ageOf([items, passives], call.now),
    character: summaryOf(isObject(itemsJson) ? itemsJson['character'] : null),
    items: itemsJson,
    passives: jsonOf(passives.text),
  });
  return answer.success
    ? { outcome: { ok: true, answer: answer.data }, halves }
    : failed(SHAPE('items'), halves);
};
