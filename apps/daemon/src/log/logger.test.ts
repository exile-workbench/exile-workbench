// @layer module. The daemon logger: JSON lines in the UTC day file, the token and secret headers redacted before they reach the disk.
// eslint-disable-next-line no-restricted-imports -- the test reads the day file the logger wrote, and readFixture reads only committed fixtures
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJson } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createServer } from '../http/server.ts';
import { createLogger } from './logger.ts';

const TOKEN = 'c3'.repeat(32);
const COOKIE = 'POESESSID=cookie-canary-7f3e';
const DAY_MS = Date.UTC(2026, 9, 25, 12, 0, 0);

const fixedClock = (
  start: number,
): { readonly nowMs: () => number; readonly set: (ms: number) => void } => {
  const state = { now: start };
  return {
    nowMs: () => state.now,
    set: (ms: number) => {
      state.now = ms;
    },
  };
};

// Every character JSON does not escape that the logger must (TS-DATA-19), listed here apart from the logger's
// pattern: DEL and C1, the Arabic letter mark, LRM and RLM, the line and paragraph separators, the bidi embeddings
// and overrides, the bidi isolates. C0 controls are JSON's own escapes and ride along.
const codePoints = (from: number, to: number): readonly number[] =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);
const UNSAFE = [
  ...codePoints(0x7f, 0x9f),
  0x61c,
  0x200e,
  0x200f,
  0x2028,
  0x2029,
  ...codePoints(0x202a, 0x202e),
  ...codePoints(0x2066, 0x2069),
].map((point) => String.fromCodePoint(point));
const C0 = codePoints(0x00, 0x1f).map((point) => String.fromCodePoint(point));
const MsgLine = z.looseObject({ msg: z.string() });

const msgOf = (line: string): string | undefined => {
  const parsed = parseJson(line, MsgLine, 'MsgLine');
  return parsed.ok ? parsed.value.msg : undefined;
};

const lastLine = (path: string): string =>
  readFileSync(path, 'utf8').trimEnd().split('\n').at(-1) ?? '';

const dayFile = (dataDir: string, day: string): string =>
  join(dataDir, 'logs', `daemon-${day}.jsonl`);

describe('logger', () => {
  const dirs: string[] = [];
  const tempDir = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-logger-'));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the token and the cookie never reach the day file', async () => {
    const dataDir = tempDir();
    const clock = fixedClock(DAY_MS);
    const log = createLogger({ dataDir, token: TOKEN, level: 'info', clock });
    const app = createServer({ port: 17860, token: TOKEN, logger: log.logger });
    app.post('/echo', (request) => {
      request.log.info(
        {
          headers: request.headers,
          rawHeaders: request.raw.headers,
          req: request,
          request,
          nested: { deep: { list: [{ cookie: COOKIE }] } },
        },
        `handler saw ${String(request.headers['x-apt-token'])}`,
      );
      request.log.error(
        Object.assign(new Error(`failed with ${TOKEN}`), { headers: request.headers }),
        'boom',
      );
      return { ok: true };
    });

    const res = await app.inject({
      method: 'POST',
      url: `/echo?t=${TOKEN}`,
      headers: { host: '127.0.0.1:17860', 'x-apt-token': TOKEN, cookie: COOKIE },
      payload: { a: 1 },
    });
    await app.close();
    log.close();

    expect(res.statusCode).toBe(200);
    const text = readFileSync(dayFile(dataDir, '2026-10-25'), 'utf8');
    // Positive controls: the lines the redaction must clean were written.
    expect(text).toContain('handler saw [redacted]');
    expect(text).toContain('"message":"failed with [redacted]"');
    expect(text).toContain('"stack":"Error: failed with [redacted]');
    expect(text).toContain('"msg":"boom"');
    expect(text).toContain('"msg":"incoming request"');
    expect(text).toContain('"reqId":');
    expect(text).toContain(`"time":${String(DAY_MS)}`);
    // The secrets themselves, in any form.
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain('cookie-canary-7f3e');
    expect(text).not.toContain('POESESSID');
    expect(text.toLowerCase()).not.toContain('x-apt-token');
    expect(text).not.toContain('"host"');
  });

  it('TS-DATA-19: untrusted text with ESC, BEL, CR, a C1 CSI, U+202E and U+061C reaches the day file escaped, never raw', () => {
    const dataDir = tempDir();
    const log = createLogger({ dataDir, token: TOKEN, level: 'info', clock: fixedClock(DAY_MS) });
    const text = 'note \u001b[31mred\u0007 \r over \u009b2J \u202egnp.exe \u061cmark';

    log.logger.info({ listingNote: text, nested: { list: [text] } }, `item ${text}`);
    log.logger.error(new Error(`bad item ${text}`), 'refused');
    log.close();

    const written = readFileSync(dayFile(dataDir, '2026-10-25'), 'utf8');
    // Positive controls: the lines carrying the text were written, with each character as its JSON escape.
    expect(written).toContain(
      '"msg":"item note \\u001b[31mred\\u0007 \\r over \\u009b2J \\u202egnp.exe \\u061cmark"',
    );
    expect(written).toContain('"listingNote":"note \\u001b');
    expect(written).toContain('"message":"bad item note \\u001b');
    for (const raw of ['\u001b', '\u0007', '\r', '\u009b', '\u202e', '\u061c']) {
      expect(written).not.toContain(raw);
    }
  });

  it('TS-DATA-19: every character JSON leaves raw and every C0 control is written escaped, and the line parses back to the exact text', () => {
    const dataDir = tempDir();
    const log = createLogger({ dataDir, token: TOKEN, level: 'info', clock: fixedClock(DAY_MS) });
    const text = ['start', ...UNSAFE, ...C0, 'end'].join('|');

    log.logger.info(text);
    log.close();

    const line = lastLine(dayFile(dataDir, '2026-10-25'));
    expect(msgOf(line)).toBe(text);
    expect([...UNSAFE, ...C0].filter((char) => line.includes(char))).toEqual([]);
  });

  it('TS-DATA-19 property: any text is one valid JSON line that parses back to it, with no unsafe character raw and every other non-ASCII letter kept raw', () => {
    const dataDir = tempDir();
    const log = createLogger({ dataDir, token: TOKEN, level: 'info', clock: fixedClock(DAY_MS) });
    const file = dayFile(dataDir, '2026-10-25');
    const unsafe = [...UNSAFE, ...C0];

    const outcome = fc.check(
      fc.property(fc.string({ unit: 'binary', maxLength: 40 }), (text) => {
        log.logger.info(`note ${text}`);
        const line = lastLine(file);
        const letters = text.match(/[^\p{ASCII}](?<=\p{L})/gu) ?? [];
        return (
          msgOf(line) === `note ${text}` &&
          !unsafe.some((char) => line.includes(char)) &&
          letters.every((char) => line.includes(char))
        );
      }),
      { numRuns: 200, seed: 19 },
    );
    log.close();

    expect(outcome.failed, JSON.stringify(outcome.counterexample)).toBe(false);
  });

  it('switches the day file at UTC midnight', () => {
    const dataDir = tempDir();
    const clock = fixedClock(Date.UTC(2026, 9, 25, 23, 59, 59, 999));
    const log = createLogger({ dataDir, token: TOKEN, level: 'info', clock });
    log.logger.info('before midnight');
    clock.set(Date.UTC(2026, 9, 26, 0, 0, 0, 0));
    log.logger.info('after midnight');
    log.close();

    const first = readFileSync(dayFile(dataDir, '2026-10-25'), 'utf8');
    const second = readFileSync(dayFile(dataDir, '2026-10-26'), 'utf8');
    expect(first).toContain('before midnight');
    expect(first).not.toContain('after midnight');
    expect(second).toContain('after midnight');
  });

  it('appends to an existing day file and keeps one JSON object per line', () => {
    const dataDir = tempDir();
    const clock = fixedClock(DAY_MS);
    const first = createLogger({ dataDir, token: TOKEN, level: 'info', clock });
    first.logger.info('one');
    first.close();
    const second = createLogger({ dataDir, token: TOKEN, level: 'info', clock });
    second.logger.info('two');
    second.close();

    const lines = readFileSync(dayFile(dataDir, '2026-10-25'), 'utf8').split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe('');
    expect(lines[0]).toMatch(/^\{"level":30,"time":\d+,"msg":"one"\}$/);
    expect(lines[1]).toMatch(/^\{"level":30,"time":\d+,"msg":"two"\}$/);
  });

  it('a failed write drops the line and counts it, the caller goes on', () => {
    const dataDir = tempDir();
    // A file where the logs folder should be: the day file cannot be opened.
    writeFileSync(join(dataDir, 'logs'), 'not a folder');
    const log = createLogger({ dataDir, token: TOKEN, level: 'info', clock: fixedClock(DAY_MS) });
    log.logger.info('lost');
    log.logger.info('lost too');
    log.close();

    expect(log.droppedLines()).toBe(2);
    expect(existsSync(dayFile(dataDir, '2026-10-25'))).toBe(false);
  });

  it('refuses a token that is not 64 lower-case hex, so redaction can never match nothing', () => {
    const dataDir = tempDir();
    expect(() =>
      createLogger({ dataDir, token: '', level: 'info', clock: fixedClock(DAY_MS) }),
    ).toThrow(/64 lower-case hex/);
  });
});
