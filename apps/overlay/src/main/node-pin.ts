// checkNodePin and pinnedSpawner, a Decorator over the Spawner (S6 R25, S7 R11): the branded daemon copy is spawned only when the source hash its stamp records equals the pin in tools/node/node.sha256, so a pin bump without a rebuild is refused instead of running a stale node.
import { parseJsonText, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { ReadText } from './daemon-client/token-cache.ts';
import type { Spawner } from './launcher/spawn.ts';

/**
 * The spawner with the pin checked at each spawn, never before the probe: a running daemon is reused whatever node it
 * runs on (R25). A refused pin starts nothing, and the child ends at once with the reason as its start error.
 */
export const pinnedSpawner =
  (spawn: Spawner, check: () => Result<string, string>): Spawner =>
  (command) => {
    const pin = check();
    if (!pin.ok) {
      return {
        pid: undefined,
        exited: Promise.resolve({ code: null, stderr: '', error: pin.error }),
        release: () => undefined,
        kill: () => undefined,
      };
    }
    return spawn(command);
  };

const Stamp = z.object({ source: z.string().regex(/^[0-9a-f]{64}$/) });

const FIX = 'Fix: node apps/overlay/build/build-overlay.mjs';

const stampSource = (stampFile: string, readText: ReadText): Result<string, string> => {
  const bad = (why: string): Result<string, string> => ({
    ok: false,
    error: `the daemon copy's stamp ${stampFile} is ${why}. ${FIX}`,
  });
  const text = readText(stampFile);
  if (!text.ok) {
    return bad(`unreadable (${text.error})`);
  }
  const json = parseJsonText(text.value);
  if (!json.ok) {
    return bad(`not JSON (${json.error})`);
  }
  const stamp = Stamp.safeParse(json.value);
  return stamp.success ? { ok: true, value: stamp.data.source } : bad('not a stamp');
};

/** Ok with the pinned hash, else the reason the price window shows. */
export const checkNodePin = (input: {
  readonly pinFile: string;
  readonly stampFile: string;
  readonly readText: ReadText;
}): Result<string, string> => {
  const pin = input.readText(input.pinFile);
  if (!pin.ok) {
    return { ok: false, error: `the node pin ${input.pinFile} is unreadable: ${pin.error}` };
  }
  const source = stampSource(input.stampFile, input.readText);
  if (!source.ok) {
    return source;
  }
  const pinned = pin.value.trim();
  return source.value === pinned
    ? { ok: true, value: pinned }
    : {
        ok: false,
        error: `the daemon copy was branded from node ${source.value}, the pin is ${pinned}. ${FIX}`,
      };
};
