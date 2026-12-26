// The daemon launcher's parts (S6 R25, X42, X43, ADR-0003) the supervisor (supervisor.ts, S16 R26-R31) composes: settings.json's port, the /status probe, the child's exit reason, whether the daemon outlives the quit.
import { join } from 'node:path';
import { DEFAULT_DAEMON_PORT, parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';
import {
  createDaemonClient,
  type DaemonClient,
  type DaemonClientDeps,
} from '../daemon-client/client.ts';
import type { ReadText } from '../daemon-client/token-cache.ts';
import { exitCodeText } from './exit-code.ts';
import type { DaemonExit, DaemonProcess, Spawner } from './spawn.ts';

const PROBE_MS = 1000;
const REASON_PREFIX = 'daemon.';

// settings.json is the daemon's file (other sections pass through untouched), the overlay reads two keys.
const SettingsSchema = z.looseObject({
  daemon: z
    .looseObject({
      port: z.number().int().min(1).max(65_535).optional(),
      keepRunning: z.boolean().optional(),
    })
    .optional(),
});

const StatusSchema = z.looseObject({ protocol: z.number(), ready: z.boolean().optional() });

type Settings = { readonly port: number; readonly keepRunning: boolean };

export type LaunchOptions = {
  readonly dataDir: string;
  readonly nodeExe: string;
  readonly bundle: string;
  /** This build's commit: only a daemon of the same one may be restarted when reused (S38 R17). Absent = none is. */
  readonly revision?: string;
  readonly log: (line: string) => void;
  readonly readText: ReadText;
};

/** The ports the composition root meets: the spawner (`createSpawner()`), the clock adapter's wait and monotonic ms, the client's network (its real one when absent). */
export type LaunchPorts = {
  readonly spawn: Spawner;
  readonly wait: (ms: number) => Promise<void>;
  readonly now: () => number;
  /** Whether a process runs (S38 R17): a reused daemon is gone, its daemon.lock free, only when its process is. Absent = unknown. */
  readonly alive?: (pid: number) => boolean;
  /** The processes that run a daemon.mjs (S6 R25), null when the list could not be read. Absent = not known. */
  readonly daemons?: () => Promise<readonly DaemonProcess[] | null>;
  /** Ends a process at once (S6 R25): a daemon this overlay did not spawn that outlived its stop. Null, or why it was not. */
  readonly kill?: (pid: number) => string | null;
  readonly net?: DaemonClientDeps;
};

/** What reading settings.json and asking the daemon needs. */
type ConnectOptions = Pick<LaunchOptions, 'dataDir' | 'readText' | 'log'>;

const readSettings = (
  options: ConnectOptions,
): { ok: true; value: Settings } | { ok: false; error: string } => {
  const text = options.readText(join(options.dataDir, 'settings.json'));
  if (!text.ok) {
    options.log(
      `launcher: settings.json unread (${text.error}), port ${String(DEFAULT_DAEMON_PORT)}`,
    );
    return { ok: true, value: { port: DEFAULT_DAEMON_PORT, keepRunning: false } };
  }
  const parsed = parseJson(text.value, SettingsSchema, 'settings.json');
  if (!parsed.ok) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: `settings.json refused: ${issue ? issue.message : 'invalid'}` };
  }
  return {
    ok: true,
    value: {
      port: parsed.value.daemon?.port ?? DEFAULT_DAEMON_PORT,
      keepRunning: parsed.value.daemon?.keepRunning ?? false,
    },
  };
};

export type StatusRead = 'ready' | 'not-ready' | 'none';

/** One /status read: ready, answering but not ready, or no protocol 1 answer. */
export const readStatus = async (client: Pick<DaemonClient, 'status'>): Promise<StatusRead> => {
  const answer = await client.status();
  if (answer.kind !== 'answer' || answer.status !== 200) {
    return 'none';
  }
  const body = parseJson(answer.body, StatusSchema, 'Status');
  if (!body.ok || body.value.protocol !== 1) {
    return 'none';
  }
  return body.value.ready === true ? 'ready' : 'not-ready';
};

/** R25's probe: a /status read cut at 1000 ms; the read itself goes on. */
export const cutRead = async (
  read: Promise<StatusRead>,
  ports: Pick<LaunchPorts, 'wait'>,
): Promise<StatusRead> => Promise.race([read, ports.wait(PROBE_MS).then((): StatusRead => 'none')]);

/** The child's cause: its `daemon.<reason>` stderr line, its start error, else its exit code. */
export const exitReason = (exit: DaemonExit): string => {
  const line = exit.stderr
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.startsWith(REASON_PREFIX));
  if (line !== undefined) {
    return line;
  }
  if (exit.error !== null) {
    return `daemon could not start: ${exit.error}`;
  }
  return `daemon exited with code ${exitCodeText(exit.code)} before ready`;
};

/** R25: whether settings.json keeps the daemon running after the overlay's quit, as the file says at the quit; a refused one does not. */
export const keepsRunning = (options: ConnectOptions): boolean => {
  const settings = readSettings(options);
  return settings.ok && settings.value.keepRunning;
};

/** The daemon's client on the port settings.json names; a refused settings.json is the reason. */
type Connection =
  | {
      readonly ok: true;
      readonly port: number;
      readonly client: DaemonClient;
    }
  | { readonly ok: false; readonly reason: string };

/** Reads settings.json and builds the client on its port (R25, X42). */
export const connectDaemon = (
  options: ConnectOptions,
  ports: Pick<LaunchPorts, 'net'>,
): Connection => {
  const settings = readSettings(options);
  if (!settings.ok) {
    options.log(`launcher: ${settings.error}`);
    return { ok: false, reason: settings.error };
  }
  const { port } = settings.value;
  const client = createDaemonClient(
    { dataDir: options.dataDir, port, log: options.log, readText: options.readText },
    ports.net,
  );
  return { ok: true, port, client };
};
