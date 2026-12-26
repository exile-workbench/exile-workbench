// S34 R4: a door's game: absent or poe1 = PoE1, poe2 = PoE2, any other value a 400 naming it, never a default.
import type { Game } from '@exile-workbench/contracts';
import { badRequest, gameText, type AgentDoor, type StrictRead } from './strict-body.ts';

export const gameOf = (value: unknown, door: AgentDoor): StrictRead<Game> => {
  if (value === undefined || value === 'poe1') {
    return { ok: true, value: 'poe1' };
  }
  return value === 'poe2' ? { ok: true, value: 'poe2' } : badRequest(door, gameText(value));
};
