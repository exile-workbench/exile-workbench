// Reads over main's `/ew/` routes: readReply, main's answer in the loader's `MarketRead` (a waystone's too, S20 R32), and readOver, My Market's daemon path sent as main's route (S20 R30).
import {
  ApiErrorSchema,
  DaemonUnavailableSchema,
  parseJson,
  parseJsonText,
} from '@exile-workbench/contracts';
import type { MarketRead } from '@exile-workbench/contracts/my-market-load';
import type { DoorFetch } from '@exile-workbench/price-panel/adapter';
import type { z } from 'zod';

// Over main's own 10 s hop to the daemon, so main's reason arrives before this cut.
const READ_TIMEOUT_MS = 15_000;
const BAD_GATEWAY = 502;

const NO_SERVICE = 'The price service does not answer: restart Exile Workbench if it stays so.';

/** The loader's daemon path as main's route. */
const mainPath = (path: string): string => {
  const items = '/hub/data/my-market/items';
  return path.startsWith(items) ? `/ew/my-market/items${path.slice(items.length)}` : `/ew${path}`;
};

// Main's 502: its own sentence while the daemon starts or is down for good, else the daemon did not answer.
const downOf = (text: string): MarketRead<never> => {
  const body = parseJson(text, DaemonUnavailableSchema, 'DaemonUnavailable');
  return { kind: 'down', cause: body.ok ? body.value.error : NO_SERVICE };
};

/** What main answered to `ask`; it never throws. */
export const readReply = async <T>(
  ask: () => ReturnType<DoorFetch>,
  path: string,
  schema: z.ZodType<T>,
): Promise<MarketRead<T>> => {
  let status: number;
  let text: string;
  try {
    const answer = await ask();
    status = answer.status;
    text = await answer.text();
  } catch {
    return downOf('');
  }
  if (status === BAD_GATEWAY) {
    return downOf(text);
  }
  if (status !== 200) {
    const error = parseJson(text, ApiErrorSchema, 'ApiError');
    return { kind: 'refused', status, error: error.ok ? error.value : null };
  }
  const json = parseJsonText(text);
  const value = json.ok ? schema.safeParse(json.value) : null;
  return value?.success === true
    ? { kind: 'ok', status, value: value.data }
    : { kind: 'unparsed', detail: path };
};

/** One read of the loader over `fetch`. */
export const readOver =
  (fetch: DoorFetch) =>
  async <T>(path: string, schema: z.ZodType<T>): Promise<MarketRead<T>> =>
    readReply(
      async () =>
        fetch(mainPath(path), { method: 'GET', signal: AbortSignal.timeout(READ_TIMEOUT_MS) }),
      path,
      schema,
    );
