// placeOf reads the daemon-place.json the daemon holding daemon.lock wrote. ownReusedDaemon (S38 R17): whether a daemon this overlay found running is its own copy's: the same commit by /status and the same folder by the daemon-place.json its process writes once it holds daemon.lock. Answers the question whether that process still runs.
import { dirname, join, win32 } from 'node:path';
import { parseJson, type Result } from '@exile-workbench/contracts';
import {
  DAEMON_PLACE_FILE,
  DaemonPlaceSchema,
  type DaemonPlace,
} from '@exile-workbench/contracts/daemon-place';
import { z } from 'zod';
import type { DaemonClient } from '../daemon-client/client.ts';
import type { LaunchOptions, LaunchPorts } from './launcher.ts';

const RevisionSchema = z.looseObject({ revision: z.string() });

/** A folder by the name Windows compares it by. @public */
export const keyOf = (dir: string): string => win32.normalize(dir).toLowerCase();

/** Which process holds the data folder's daemon.lock and where it runs from, as it wrote; null = not said. */
export const placeOf = (
  options: Pick<LaunchOptions, 'dataDir' | 'readText'>,
): DaemonPlace | null => {
  const text = options.readText(join(options.dataDir, DAEMON_PLACE_FILE));
  const place = text.ok ? parseJson(text.value, DaemonPlaceSchema, DAEMON_PLACE_FILE) : undefined;
  return place?.ok === true ? place.value : null;
};

/** Ok = the daemon is this copy's, with a read of whether its process runs; else why it is left alone. */
export const ownReusedDaemon = async (
  options: LaunchOptions,
  ports: Pick<LaunchPorts, 'alive'>,
  client: Pick<DaemonClient, 'status'>,
): Promise<Result<() => boolean, string>> => {
  const answer = await client.status();
  const status =
    answer.kind === 'answer' ? parseJson(answer.body, RevisionSchema, 'Status') : undefined;
  if (status?.ok !== true || status.value.revision !== options.revision) {
    return { ok: false, error: 'the daemon found running is of another build' };
  }
  const place = placeOf(options);
  const { alive } = ports;
  if (place === null || alive === undefined) {
    return { ok: false, error: 'the daemon found running does not say where it runs from' };
  }
  const { dir, pid } = place;
  return keyOf(dir) === keyOf(dirname(options.bundle))
    ? { ok: true, value: () => alive(pid) }
    : { ok: false, error: 'the daemon found running belongs to another copy' };
};
