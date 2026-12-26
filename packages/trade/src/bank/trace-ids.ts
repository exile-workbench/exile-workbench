// The trace ids of grants not yet observed (R32's incident trace), per identity, family and origin, oldest first. Both
// bounds are ours: an origin keeps at most TRACE_IDS_KEPT_PER_FAMILY ids, an identity at most TRACE_ORIGINS_KEPT keys,
// so a local caller naming a new origin on every /bank/grant cannot grow the map.
import { TRACE_IDS_KEPT_PER_FAMILY, TRACE_ORIGINS_KEPT } from './constants.ts';
import type { BankRequest } from './types.ts';

type Traced = Pick<BankRequest, 'identity' | 'family' | 'origin'>;

const keyOf = ({ identity, family, origin }: Traced): string =>
  `${identity}\u0000${family}\u0000${origin}`;

export class TraceIds {
  readonly #ids = new Map<string, string[]>();
  #seq = 0;

  /** A fresh id, for an answer no grant is waiting for. */
  mint(): string {
    this.#seq += 1;
    return `bank-${String(this.#seq)}`;
  }

  /** A grant's id waits under its identity, family and origin; the identity's oldest key goes past the bound. */
  granted(req: Traced): void {
    const key = keyOf(req);
    const ids = [...(this.#ids.get(key) ?? []), this.mint()];
    this.#ids.delete(key);
    this.#ids.set(key, ids.slice(-TRACE_IDS_KEPT_PER_FAMILY));
    const mine = [...this.#ids.keys()].filter((k) => k.startsWith(`${req.identity}\u0000`));
    for (const old of mine.slice(0, Math.max(0, mine.length - TRACE_ORIGINS_KEPT))) {
      this.#ids.delete(old);
    }
  }

  /** The oldest waiting id of this identity, family and origin, else a fresh one. */
  take(answer: Traced): string {
    return this.#ids.get(keyOf(answer))?.shift() ?? this.mint();
  }

  /** The keys an identity holds, for the bound's test. */
  keysOf(identity: string): number {
    return [...this.#ids.keys()].filter((k) => k.startsWith(`${identity}\u0000`)).length;
  }
}
