// The league switch of a Hub page (S16 R38, R39, R41, amendment of 09.12.2026): /status.leagues read, Switch and Dismiss
// posted with the token through HUB_DEPS, and each game's switch phase. A switch is done only once /status names it.
import {
  LeagueChoiceAnswerSchema,
  StatusSchema,
  type Game,
  type LeagueWatches,
} from '@exile-workbench/contracts';
import { switchedPhaseOf, type LeagueSwitchPhase } from '@exile-workbench/contracts/league-notice';
import { unsentReason } from '@exile-workbench/contracts/status';
import { ref, type Ref } from 'vue';
import { readErrorText } from '../shell/api.ts';
import type { HubDeps } from '../shell/deps.ts';

const IDLE = { kind: 'idle' } as const satisfies LeagueSwitchPhase;
const GAMES = ['poe1', 'poe2'] as const satisfies readonly Game[];

export type LeagueSwitch = {
  readonly watches: Ref<LeagueWatches | null>;
  readonly session: Ref<boolean | null>;
  /** PROPOSED 11.12.2026: a stored cookie the trade site refused on its last use. */
  readonly sessionRefused: Ref<boolean>;
  /** Why the daemon sends nothing (no contact, or one that waits for a restart), null when it does. */
  readonly unsent: Ref<string | null>;
  readonly phases: Ref<Readonly<Record<Game, LeagueSwitchPhase>>>;
  /** Reads /status: the league watches and the session flag; a failed read is each idle game's `unread` (W7). */
  readonly load: () => Promise<void>;
  readonly switchTo: (game: Game, league: string) => Promise<void>;
  readonly dismiss: (game: Game, league: string) => Promise<void>;
  /** A throw on the way (a bug, never an answer): the game's quiet `unread` line, never a lost failure (W7). */
  readonly fault: (game: Game, error: unknown) => void;
};

export const createLeagueSwitch = (deps: Pick<HubDeps, 'read'>): LeagueSwitch => {
  const watches = ref<LeagueWatches | null>(null);
  const session = ref<boolean | null>(null);
  const sessionRefused = ref(false);
  const unsent = ref<string | null>(null);
  const phases = ref<Readonly<Record<Game, LeagueSwitchPhase>>>({ poe1: IDLE, poe2: IDLE });
  const setPhase = (game: Game, phase: LeagueSwitchPhase): void => {
    phases.value = { ...phases.value, [game]: phase };
  };

  const load = async (): Promise<void> => {
    const answer = await deps.read('/status', StatusSchema);
    for (const game of GAMES) {
      const kind = phases.value[game].kind;
      if (answer.kind !== 'ok' && kind === 'idle') {
        setPhase(game, { kind: 'unread', reason: readErrorText(answer) });
      } else if (answer.kind === 'ok' && kind === 'unread') {
        setPhase(game, IDLE);
      }
    }
    if (answer.kind === 'ok') {
      watches.value = answer.value.leagues ?? null;
      session.value = answer.value.session;
      sessionRefused.value = answer.value.sessionRefused === true;
      unsent.value = unsentReason(answer.value.modules);
    }
  };

  const switchTo = async (game: Game, league: string): Promise<void> => {
    setPhase(game, { kind: 'switching', league });
    const answer = await deps.read('/leagues/switch', LeagueChoiceAnswerSchema, {
      method: 'POST',
      body: { game, league },
    });
    await load();
    // Done only when the daemon itself names the league (R38 reads it back; /status is the user's proof).
    setPhase(
      game,
      answer.kind === 'ok'
        ? switchedPhaseOf(league, watches.value?.[game].configured ?? null)
        : { kind: 'failed', league, reason: readErrorText(answer) },
    );
  };

  const dismiss = async (game: Game, league: string): Promise<void> => {
    await deps.read('/leagues/dismiss', LeagueChoiceAnswerSchema, {
      method: 'POST',
      body: { game, league },
    });
    setPhase(game, IDLE);
    await load();
  };

  const fault = (game: Game, error: unknown): void => {
    const reason = error instanceof Error ? error.message : String(error);
    setPhase(game, { kind: 'unread', reason });
  };

  return { watches, session, sessionRefused, unsent, phases, load, switchTo, dismiss, fault };
};
