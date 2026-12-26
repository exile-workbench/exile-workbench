// AC10's e2e support: Electron's binary through its own path.txt, and a retry step that logs each failure
// with its real error, whose cause chain undici's empty TypeErrors and WebSocket error events otherwise hide.
import { join } from 'node:path';

/** Electron's binary as its package resolves it (`electron/index.js`): `dist/` plus the name `path.txt` records. */
export const electronBinary = (electronDir: string, readText: (path: string) => string): string => {
  const pathFile = join(electronDir, 'path.txt');
  let name: string;
  try {
    name = readText(pathFile).trim();
  } catch (e) {
    throw new Error(`electron is not installed: no ${pathFile} (run pnpm install)`, { cause: e });
  }
  if (name === '') {
    throw new Error(`electron is not installed: ${pathFile} is empty (run pnpm install)`);
  }
  return join(electronDir, 'dist', name);
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

const MAX_DEPTH = 5;

const describeErrorObject = (error: Error, depth: number): string => {
  const message = error.message === '' ? '(empty message)' : error.message;
  const code = isRecord(error) && typeof error['code'] === 'string' ? ` [${error['code']}]` : '';
  const inner =
    error instanceof AggregateError
      ? ` [${error.errors.map((e: unknown) => describeAt(e, depth + 1)).join(' | ')}]`
      : '';
  const cause = error.cause === undefined ? '' : ` <- ${describeAt(error.cause, depth + 1)}`;
  return `${error.name}: ${message}${code}${inner}${cause}`;
};

const describeEvent = (
  event: Readonly<Record<string, unknown>>,
  type: string,
  depth: number,
): string => {
  const raw = event['message'];
  const message = typeof raw === 'string' && raw !== '' ? raw : '(no message)';
  const carried =
    event['error'] === undefined ? '' : ` <- ${describeAt(event['error'], depth + 1)}`;
  return `event ${type}: ${message}${carried}`;
};

const describeAt = (error: unknown, depth: number): string => {
  if (depth > MAX_DEPTH) {
    return '...';
  }
  if (error instanceof Error) {
    return describeErrorObject(error, depth);
  }
  if (isRecord(error) && typeof error['type'] === 'string') {
    return describeEvent(error, error['type'], depth);
  }
  return String(error);
};

/**
 * One line naming an error and every cause under it: `TypeError: (empty message) <- Error: connect ECONNREFUSED`.
 * A WebSocket `error` event is named by its type, its message and the error it carries.
 */
export const describeError = (error: unknown): string => describeAt(error, 0);

/**
 * One attempt of a bounded retry (vi.waitFor bounds it by its timeout): each failure is logged with its number and
 * real error, and rethrown with that text, so the last one names its cause too.
 */
export const loggingFailures = <T>(
  what: string,
  attempt: (n: number) => Promise<T>,
  log: (line: string) => void,
): (() => Promise<T>) => {
  let n = 0;
  return async () => {
    n += 1;
    try {
      return await attempt(n);
    } catch (e) {
      const line = `${what}: attempt ${String(n)} failed: ${describeError(e)}`;
      log(line);
      throw new Error(line, { cause: e });
    }
  };
};
