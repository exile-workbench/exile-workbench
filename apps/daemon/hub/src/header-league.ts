// The header's league of a game (S31 R1) and the game's name, as the Hub's screens read them. The bodies are the contracts', which the overlay's My Market widget reads too (S15b R27).
import type { HubGame } from '@exile-workbench/contracts';
import * as league from '@exile-workbench/contracts/header-league';
import { GAME_LABEL as NOTICE_GAME_LABEL } from '@exile-workbench/contracts/league-notice';

// The one table lives with the league notice (review W6); the Hub's screens read it here.
export const GAME_LABEL: Readonly<Record<HubGame, string>> = NOTICE_GAME_LABEL;

export type LeagueConfig = league.LeagueConfig;
export const leagueOfGame = league.leagueOfGame;
export const headerLeague = league.headerLeague;
export const noLeagueText = league.noLeagueText;
