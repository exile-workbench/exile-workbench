// S2 R35 across a restart: the refused keys in S5's meta, saved under an HMAC-SHA-256 of the own stored session with a
// per-install random key (the daemon token's file path, `bank-refused-key`), never the value and never a bare hash.
import { createHmac } from 'node:crypto';
import type { Meta } from '@exile-workbench/store';
import {
  OWN_ID,
  type RefusedKeep,
  type SessionStore,
  type TransportIdentity,
} from '@exile-workbench/trade';
import { createTokenDeps, loadOrCreateToken } from '../../start/token.ts';

/** The per-install key's file in the data folder: made once with a user-only ACL, never logged. */
const KEY_FILE = 'bank-refused-key';

/** S5 meta key of an identity's refused keys, beside the bank's own rows. */
const refusedKey = (identity: string): string => `bank_refused:${identity}`;

/**
 * `dataDir`'s key: when it cannot be read or made, nothing is saved or restored (as before W5). A row saved under the
 * old unsalted hash never matches, so the first request after the upgrade is sent once more.
 */
export const refusedKeepOf = async (
  meta: Pick<Meta, 'get' | 'put'>,
  own: { readonly session: Pick<SessionStore, 'source'> | null; readonly dataDir: string },
  identities: readonly TransportIdentity[],
): Promise<{
  readonly keep: RefusedKeep;
  readonly rehash: () => Promise<void>;
  /** Why the key is missing (a path, never a secret); null when it was read or made. */
  readonly keyError: string | null;
}> => {
  const key = await loadOrCreateToken(own.dataDir, createTokenDeps(), KEY_FILE);
  const sessions = new Map<string, string>();
  const rehash = async (): Promise<void> => {
    const source = await own.session?.source();
    sessions.delete(OWN_ID);
    if (source?.ok === true && key.ok) {
      sessions.set(
        OWN_ID,
        createHmac('sha256', key.value).update(source.value, 'utf8').digest('hex'),
      );
    }
  };
  await rehash();
  const keep: RefusedKeep = {
    identities: identities.map((identity) => identity.id),
    sessionOf: (identity) => sessions.get(identity) ?? null,
    read: (identity) => {
      const row = meta.get(refusedKey(identity));
      return row.ok ? row.value : null;
    },
    write: (identity, json) => {
      meta.put(refusedKey(identity), json);
    },
  };
  return { keep, rehash, keyError: key.ok ? null : key.error.detail };
};
