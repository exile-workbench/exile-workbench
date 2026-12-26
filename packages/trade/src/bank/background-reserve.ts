// The reserved background search (R34): the origins one slot of an identity's hourly ceiling is kept for, named after the bank started.
import { BACKGROUND_SEARCHES_RESERVED } from './constants.ts';
import type { TransportIdentityId } from './types.ts';

export type BackgroundReserve = {
  /** Keeps the reserved slot of `identity` for `origins`; none = nothing reserved. The last call wins. */
  readonly keep: (identity: TransportIdentityId, origins: readonly string[]) => void;
  /** The slots a background search of `origin` on `identity` must leave free: 0 for a kept origin, or with no reserve. */
  readonly heldFrom: (identity: TransportIdentityId, origin: string) => number;
  /** The slots kept on `identity` for any origin: what its status reports as `reserved`. */
  readonly held: (identity: TransportIdentityId) => number;
  /** True for an origin the slot of `identity` is kept for: only its owner may ask under it, never an outside caller. */
  readonly keeps: (identity: TransportIdentityId, origin: string) => boolean;
};

export const createBackgroundReserve = (): BackgroundReserve => {
  const kept = new Map<TransportIdentityId, ReadonlySet<string>>();
  const held = (identity: TransportIdentityId): number =>
    (kept.get(identity)?.size ?? 0) > 0 ? BACKGROUND_SEARCHES_RESERVED : 0;
  const keeps = (identity: TransportIdentityId, origin: string): boolean =>
    kept.get(identity)?.has(origin) === true;
  return {
    keep: (identity, origins) => {
      kept.set(identity, new Set(origins));
    },
    heldFrom: (identity, origin) => (keeps(identity, origin) ? 0 : held(identity)),
    held,
    keeps,
  };
};
