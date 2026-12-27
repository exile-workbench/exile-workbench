// The store of met players as `load` asks it (the peer `players`): one plugin adds its read at start, with none there is no such store.
import type { Peers, ReadPlayer } from '../../define-module.ts';

export const createPlayers = (): NonNullable<Peers['players']> => {
  const held: { read: ReadPlayer | null } = { read: null };
  return {
    add: (read) => {
      if (held.read !== null) {
        return 'another plugin has the met players';
      }
      held.read = read;
      return null;
    },
    read: (ask) => held.read?.(ask) ?? { ok: true, value: null },
  };
};
