// @layer unit. AC10 finds Electron's binary through path.txt and logs each failed CDP connect attempt with its real error and causes.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { describeError, electronBinary, loggingFailures } from './e2e-support.ts';

const DIR = join('B:', 'repo', 'node_modules', 'electron');

describe('e2e support', () => {
  it("electron's binary is dist/ plus the name path.txt records, and a missing or empty path.txt names the file", () => {
    const read = (path: string): string => {
      expect(path).toBe(join(DIR, 'path.txt'));
      // Not the stock name: the binary comes from path.txt, never from a name written here.
      return 'Electron Beta.exe\n';
    };
    expect(electronBinary(DIR, read)).toBe(join(DIR, 'dist', 'Electron Beta.exe'));

    const missing = (): string => {
      throw new Error('ENOENT');
    };
    expect(() => electronBinary(DIR, missing)).toThrow(`no ${join(DIR, 'path.txt')}`);
    expect(() => electronBinary(DIR, () => ' ')).toThrow('is empty');
  });

  it('an empty TypeError is named with its cause chain, and a WebSocket error event with the error it carries', () => {
    const refused = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:9222'), {
      code: 'ECONNREFUSED',
    });
    const empty = new TypeError('', { cause: refused });
    expect(describeError(empty)).toBe(
      'TypeError: (empty message) <- Error: connect ECONNREFUSED 127.0.0.1:9222 [ECONNREFUSED]',
    );
    expect(describeError({ type: 'error', message: '', error: empty })).toBe(
      'event error: (no message) <- TypeError: (empty message) <- Error: connect ECONNREFUSED 127.0.0.1:9222 [ECONNREFUSED]',
    );
    expect(describeError(new AggregateError([new Error('a'), new Error('b')], 'all'))).toBe(
      'AggregateError: all [Error: a | Error: b]',
    );
    expect(describeError('plain')).toBe('plain');
  });

  it('each failed attempt is logged with its number and real error and rethrown with that text, its cause kept, and a success passes through', async () => {
    const log: string[] = [];
    const refused = new TypeError('', { cause: new Error('connect ECONNREFUSED') });
    const seen: number[] = [];
    const attempt = loggingFailures(
      'cdp connect',
      async (n) => {
        seen.push(n);
        await Promise.resolve();
        if (n < 3) {
          throw refused;
        }
        return 'socket';
      },
      (line) => {
        log.push(line);
      },
    );

    const first: unknown = await attempt().catch((e: unknown) => e);
    await attempt().catch(() => undefined);
    const value = await attempt();

    expect(first).toBeInstanceOf(Error);
    expect(first instanceof Error ? first.message : '').toBe(
      'cdp connect: attempt 1 failed: TypeError: (empty message) <- Error: connect ECONNREFUSED',
    );
    expect(first instanceof Error ? first.cause : undefined).toBe(refused);
    expect(value).toBe('socket');
    expect(seen).toEqual([1, 2, 3]);
    expect(log).toEqual([
      'cdp connect: attempt 1 failed: TypeError: (empty message) <- Error: connect ECONNREFUSED',
      'cdp connect: attempt 2 failed: TypeError: (empty message) <- Error: connect ECONNREFUSED',
    ]);
  });
});
