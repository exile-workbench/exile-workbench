// configureUrl (S16 R13): the Configure page of a game, as the overlay's window opens it.
import type { HubGame } from '@exile-workbench/contracts';

export const configureUrl = (game: HubGame): string => `/hub/launcher.html?game=${game}`;
