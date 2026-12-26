// Game presence (S6 R26, S1 R21, S24 R18): the overlay window's attach and detach, posted to the daemon with the profile's game on each change and every 60000 ms.
import type { DaemonClient } from './daemon-client/client.ts';
import type { GameProfile } from './host-config.ts';

const KEEPALIVE_MS = 60_000;

/** The game-window watcher: APT's window events (electron-overlay-window's attach and detach). */
type PresenceWatcher = {
  readonly onAttach: (listener: () => void) => void;
  readonly onDetach: (listener: () => void) => void;
};

/** Runs `tick` every `ms` until the returned stop is called. */
type Every = (ms: number, tick: () => void) => () => void;

export type Presence = {
  /** Stops the keepalive (quit). */
  readonly stop: () => void;
};

type State = { readonly running: boolean };

/** Starts posting presence: each change at once, the current state again every 60000 ms, nothing while unknown. */
export const startPresence = (deps: {
  readonly watcher: PresenceWatcher;
  readonly client: Pick<DaemonClient, 'presence'>;
  readonly nowMs: () => number;
  readonly every: Every;
  readonly log: (line: string) => void;
  /** The profile this overlay runs: the window watcher is the one source, its game the profile's (S24 R18). */
  readonly game: GameProfile;
}): Presence => {
  let state: State | null = null;

  // A report the daemon does not answer is dropped: the next change or keepalive says it again.
  const send = ({ running }: State): void => {
    const label = `presence: running=${String(running)}`;
    void deps.client.presence({ running, atMs: deps.nowMs(), game: deps.game }).then(
      (answer) => {
        if (answer.kind !== 'answer') {
          deps.log(`${label} dropped: ${answer.cause}`);
        } else if (answer.status !== 200) {
          deps.log(`${label} refused with ${String(answer.status)}`);
        }
      },
      (e: unknown) => {
        deps.log(`${label} dropped: ${String(e)}`);
      },
    );
  };

  const change = (next: State): void => {
    if (state?.running === next.running) {
      return;
    }
    state = next;
    deps.log(`presence: running=${String(next.running)}`);
    send(next);
  };
  deps.watcher.onAttach(() => {
    change({ running: true });
  });
  deps.watcher.onDetach(() => {
    change({ running: false });
  });

  const stop = deps.every(KEEPALIVE_MS, () => {
    if (state !== null) {
      send(state);
    }
  });
  return { stop };
};
