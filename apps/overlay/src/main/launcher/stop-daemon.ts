// Stops the daemon of one data folder (S6 R25, S16 R33, both amended 23.12.2026): POST /shutdown, which only a daemon of this folder takes because the token lies in it, asked again until it is heard, then a wait for its process. The overlay's quit and the start check (build/running-daemon.mjs) share it. Exports EXIT_WITHIN_MS, askToStop, processGone, awaitStop, findDaemon, stopDaemon.
import { win32 } from 'node:path';
import type { DaemonClient } from '../daemon-client/client.ts';
import { placeOf } from './daemon-place.ts';
import type { LaunchOptions, LaunchPorts } from './launcher.ts';

const POLL_MS = 250;
const ASK_AGAIN_MS = 1000;
/**
 * How long a stopping daemon's process may take to exit (S16 R30): S7 R8's stop ceiling, 5000 ms drain + the
 * 20000 ms budget above the stores + 30000 ms per store (two). The port closes after the drain while daemon.lock stays
 * held, so only the process's end says the stop is over.
 */
export const EXIT_WITHIN_MS = 85_000;
/** When a stop is given up: past the daemon's own ceiling, so a store's close is never cut (as stop-daemon.ps1). */
const GIVE_UP_AFTER_MS = 90_000;

type StopPorts = Pick<LaunchPorts, 'wait' | 'now' | 'alive' | 'daemons'>;
type StopOptions = Pick<LaunchOptions, 'dataDir' | 'readText' | 'log'>;

/** `another`: the daemon refused this folder's token. `no-token`: this folder's token cannot be read, so nothing was sent. */
type Heard = 'stopping' | 'another' | 'no-token' | 'unheard';

/** One POST /shutdown, its answer logged. */
export const askToStop = async (
  client: Pick<DaemonClient, 'shutdown'>,
  log: (line: string) => void,
): Promise<Heard> => {
  const answer = await client.shutdown();
  if (answer.kind === 'answer') {
    log(`launcher: POST /shutdown answered ${String(answer.status)}`);
    if (answer.status === 200) {
      return 'stopping';
    }
    return answer.status === 401 ? 'another' : 'unheard';
  }
  log(`launcher: POST /shutdown not delivered: ${answer.cause}`);
  return answer.kind === 'no-token' ? 'no-token' : 'unheard';
};

/** Settles once the process is gone or `until` passed: nothing tells the end of one we did not spawn, so it is asked for. */
export const processGone = async (
  alive: () => boolean,
  ports: Pick<LaunchPorts, 'wait' | 'now'>,
  until: number = ports.now() + EXIT_WITHIN_MS,
): Promise<void> => {
  while (alive() && ports.now() < until) {
    await ports.wait(POLL_MS);
  }
};

/**
 * After a first ask: asks again while the process lives unheard (it holds daemon.lock before it listens), then waits for
 * its end. `runs` = given up, the process is still there.
 */
export const awaitStop = async (
  first: Heard,
  process: { readonly alive: () => boolean; readonly ask: () => Promise<Heard> },
  ports: Pick<LaunchPorts, 'wait' | 'now'>,
): Promise<'gone' | 'another' | 'no-token' | 'runs'> => {
  const { alive, ask } = process;
  const until = ports.now() + GIVE_UP_AFTER_MS;
  let heard = first;
  while (heard === 'unheard' && alive() && ports.now() < until) {
    await ports.wait(ASK_AGAIN_MS);
    heard = alive() ? await ask() : heard;
  }
  if (heard === 'another' || heard === 'no-token') {
    return heard;
  }
  // Its own ceiling starts when it hears the ask.
  await processGone(alive, ports, heard === 'stopping' ? ports.now() + GIVE_UP_AFTER_MS : until);
  return alive() ? 'runs' : 'gone';
};

const spelled = (text: string): string => text.replaceAll('/', '\\').toLowerCase();

/** Whether a command line runs `<dir>\daemon.mjs`. */
export const runsFrom = (command: string, dir: string): boolean =>
  spelled(command).includes(spelled(win32.join(dir, 'daemon.mjs')));

// A plain start over this folder, as spawn.ts and start-daemon.ps1 write it: a rebuild or an import has more arguments.
const startedOver = (command: string, dataDir: string): boolean => {
  const [, tail = ''] = spelled(command).split('\\daemon.mjs');
  return tail.replaceAll('"', '').trim() === spelled(`--data-dir ${dataDir}`);
};

/** `sure`: its command line was read. Not sure = the process daemon-place.json names, which may be another program. */
type Found = { readonly pid: number; readonly command: string; readonly sure: boolean };

/**
 * The process of this folder's daemon: the one daemon-place.json names, else one started over the folder that has not
 * written the file yet. A dead daemon's number may be another program's by now, so its command line decides.
 */
export const findDaemon = async (
  options: Pick<StopOptions, 'dataDir' | 'readText'>,
  ports: Pick<StopPorts, 'alive' | 'daemons'>,
): Promise<Found | 'none' | 'unknown'> => {
  const place = placeOf(options);
  const named = place !== null && ports.alive?.(place.pid) === true ? place : null;
  const list = (await ports.daemons?.()) ?? null;
  if (list === null) {
    return named === null
      ? 'unknown'
      : { pid: named.pid, command: win32.join(named.dir, 'daemon.mjs'), sure: false };
  }
  const found =
    list.find(({ pid, command }) => pid === named?.pid && runsFrom(command, named.dir)) ??
    list.find(({ command }) => startedOver(command, options.dataDir));
  return found === undefined ? 'none' : { ...found, sure: true };
};

/** `unknown`: the process list could not be read, so whether a daemon still runs is not known (`pid`: the one named). */
export type StopOutcome =
  | { readonly kind: 'gone' | 'another' | 'no-token' }
  | { readonly kind: 'runs'; readonly pid: number }
  | { readonly kind: 'unknown'; readonly pid: number | null };

// The daemon that answered has written daemon-place.json before it listened; one that did not answer is looked for.
const stoppingOf = async (
  heard: Heard,
  options: StopOptions,
  ports: StopPorts,
): Promise<Found | 'none' | 'unknown'> => {
  if (heard !== 'stopping') {
    return findDaemon(options, ports);
  }
  const place = placeOf(options);
  return place === null ? 'none' : { pid: place.pid, command: '', sure: true };
};

/** Asks the daemon to stop and waits for its process. Ends nothing itself. */
export const stopDaemon = async (
  client: Pick<DaemonClient, 'shutdown'>,
  options: StopOptions,
  ports: StopPorts,
): Promise<StopOutcome> => {
  const ask = async (): Promise<Heard> => askToStop(client, options.log);
  const first = await ask();
  if (first === 'another' || first === 'no-token') {
    return { kind: first };
  }
  const found = await stoppingOf(first, options, ports);
  if (found === 'none') {
    return { kind: 'gone' };
  }
  if (found === 'unknown') {
    return { kind: 'unknown', pid: null };
  }
  const { pid, sure } = found;
  const end = await awaitStop(first, { alive: () => ports.alive?.(pid) === true, ask }, ports);
  if (end === 'runs') {
    return { kind: sure ? 'runs' : 'unknown', pid };
  }
  return { kind: end };
};
