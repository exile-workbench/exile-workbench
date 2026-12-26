// The transport choice of the send step (S27 R15-R18, Strategy: the chooser is handed in): which identities a request may ask a grant on, home unless its game and kind may leave it and it names no own account.
import type { Family, Game, Priority } from '@exile-workbench/contracts';
import type { TradeTransport, TransportIdentityId } from '../bank/types.ts';
import type { RequestKind } from './types.ts';

type ChoiceRequest = {
  readonly kind: RequestKind;
  readonly family: Family;
  readonly priority: Priority;
  readonly origin: string;
  readonly game: Game;
};

/** S27 R15: at most two identity ids in order; called synchronously, with no I/O of the caller's. */
export type TransportChooser = (request: ChoiceRequest) => readonly TransportIdentityId[];

/** The most candidates a request asks a grant on (R15, R17). */
const MAX_CANDIDATES = 2;

/**
 * R16, D-S27-5: an allow list by game and kind, so `account`, `history` and every kind added later stay home. PoE2's
 * exchange, leagues and trade-data were never measured on another identity (`old: TradeEgressPolicy.cs:495-507`).
 */
const LEAVES_HOME: Readonly<Record<Game, Readonly<Partial<Record<RequestKind, true>>>>> = {
  poe1: { search: true, fetch: true, exchange: true, leagues: true, 'trade-data': true },
  poe2: { search: true, fetch: true },
} as const;

type Choice = ChoiceRequest & {
  /** R16: the request names the user's own account, so it leaves from home only. */
  readonly namesOwnAccount: boolean;
  readonly chooser: TransportChooser | undefined;
  /** Every transport the client holds, home included. */
  readonly held: ReadonlyMap<TransportIdentityId, TradeTransport>;
  readonly home: TradeTransport;
};

// R18: a throw, or an answer that is no array, is an empty answer.
const namedIds = (chooser: TransportChooser, request: ChoiceRequest): readonly unknown[] => {
  const ids: unknown[] = [];
  try {
    const answer: unknown = chooser(request);
    if (Array.isArray(answer)) {
      const named: readonly unknown[] = answer;
      ids.push(...named);
    }
  } catch {
    ids.length = 0;
  }
  return ids;
};

/** The transports to ask a grant on, in order: home alone unless the request may leave it and the chooser named a held one. */
export const candidatesFor = (o: Choice): readonly [TradeTransport, ...TradeTransport[]] => {
  const mayLeave = Object.hasOwn(LEAVES_HOME[o.game], o.kind) && !o.namesOwnAccount;
  if (o.chooser === undefined || !mayLeave) {
    return [o.home];
  }
  const { kind, family, priority, origin, game } = o;
  const chosen: TradeTransport[] = [];
  for (const id of namedIds(o.chooser, { kind, family, priority, origin, game })) {
    const transport = typeof id === 'string' ? o.held.get(id) : undefined;
    if (transport !== undefined && !chosen.includes(transport)) {
      chosen.push(transport);
    }
  }
  const [first, ...rest] = chosen.slice(0, MAX_CANDIDATES);
  return first === undefined ? [o.home] : [first, ...rest];
};
