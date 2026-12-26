// The limiters of every identity, one per family made on first use (R1), with `history` keyed by account (R9) and one limiter for both games (R2).
import type { Family } from '@exile-workbench/contracts';
import { createFamilyLimiter, type FamilyLimiter } from './family-limiter.ts';
import type { TransportIdentityId } from './types.ts';

/** Who owns a limiter: an identity for every family but `history`, an account for `history`. */
export type LimiterOwner =
  | { readonly kind: 'identity'; readonly id: TransportIdentityId; readonly family: Family }
  | { readonly kind: 'account'; readonly account: string };

export type RegistryDeps = {
  /** Makes a limiter on first use; the restore path (Task 8) passes restored state through it. */
  readonly create?: (owner: LimiterOwner) => FamilyLimiter;
};

export type Registry = {
  /**
   * The limiter for this identity and family, made on first use. `history` answers the account's limiter,
   * shared by every identity of that account, and `null` when the account is null (the caller refuses `no-account`).
   * There is no game parameter: a PoE2 call spends the PoE1 family's limiter (R2).
   */
  limiterFor: (
    identityId: TransportIdentityId,
    account: string | null,
    family: Family,
  ) => FamilyLimiter | null;
};

const seeded = (owner: LimiterOwner): FamilyLimiter =>
  createFamilyLimiter({ family: owner.kind === 'account' ? 'history' : owner.family });

export const createRegistry = (deps: RegistryDeps = {}): Registry => {
  const create = deps.create ?? seeded;
  const byIdentity = new Map<TransportIdentityId, Map<Family, FamilyLimiter>>();
  const byAccount = new Map<string, FamilyLimiter>();

  const historyFor = (account: string): FamilyLimiter => {
    const known = byAccount.get(account);
    if (known !== undefined) {
      return known;
    }
    const made = create({ kind: 'account', account });
    byAccount.set(account, made);
    return made;
  };

  const familyFor = (id: TransportIdentityId, family: Family): FamilyLimiter => {
    let families = byIdentity.get(id);
    if (families === undefined) {
      families = new Map();
      byIdentity.set(id, families);
    }
    const known = families.get(family);
    if (known !== undefined) {
      return known;
    }
    const made = create({ kind: 'identity', id, family });
    families.set(family, made);
    return made;
  };

  return {
    limiterFor: (identityId, account, family) => {
      if (family === 'history') {
        return account === null ? null : historyFor(account);
      }
      return familyFor(identityId, family);
    },
  };
};
