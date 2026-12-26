// @layer unit. S15a R13-R15, AC11, AC12, AC14, AC15: the log tail scan over a port of bytes, the line parser and the filter.
import type { LogLine } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import {
  logDaysOf,
  logFileName,
  matchesLog,
  parseLogLine,
  readLogTail,
  TAIL_CHUNK_BYTES,
  TAIL_MAX_BYTES,
  type TailPort,
} from './tail.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

// A port over bytes in memory that records every read's start.
const portOver = (bytes: Uint8Array): { port: TailPort; starts: number[] } => {
  const starts: number[] = [];
  const port: TailPort = {
    size: async () => Promise.resolve(bytes.length),
    read: async (start, length) => {
      starts.push(start);
      return Promise.resolve(bytes.subarray(start, start + length));
    },
  };
  return { port, starts };
};

const infoLine = (time: number, msg: string): string =>
  `{"level":30,"time":${String(time)},"msg":"${msg}"}\n`;

describe('readLogTail', () => {
  it('3000 lines and n 500 answer the last 500 oldest first with their byte offsets and a last line with no newline is not read', async () => {
    const texts = Array.from({ length: 3000 }, (_, i) => infoLine(i, `line ${String(i)}`));
    const offsets = texts.reduce<number[]>(
      (acc, text, i) => [...acc, i === 0 ? 0 : (acc[i - 1] ?? 0) + (texts[i - 1] ?? '').length],
      [],
    );
    const bytes = encode(`${texts.join('')}{"level":30,"time":3000,"msg":"partial"}`);
    const { port } = portOver(bytes);

    const answer = await readLogTail(port, { level: 'info', n: 500 });

    expect(bytes.length).toBeGreaterThan(TAIL_CHUNK_BYTES);
    expect(answer.lines).toHaveLength(500);
    expect(answer.lines.map((l) => l.time)).toEqual(
      Array.from({ length: 500 }, (_, i) => 2500 + i),
    );
    expect(answer.lines.map((l) => l.offset)).toEqual(offsets.slice(2500));
    expect(answer.lines.at(-1)?.msg).toBe('line 2999');
    expect(answer.truncated).toBe(false);
    expect(answer.unreadable).toBe(0);
  });

  it('a 10 MiB file with one match at its start stops after 8388608 bytes truncated with no line, and a 3-byte character across a chunk border decodes whole', async () => {
    const filler =
      '{"level":20,"time":5,"msg":"debug filler line padded to a hundred bytes......................."}\n';
    const head = infoLine(1, 'the one match');
    const count = Math.ceil((10 * 1024 * 1024) / filler.length);
    const big = portOver(encode(head + filler.repeat(count)));

    const capped = await readLogTail(big.port, { level: 'info', n: 500 });

    expect(capped.scannedBytes).toBe(TAIL_MAX_BYTES);
    expect(capped.truncated).toBe(true);
    expect(capped.lines).toEqual([]);

    // The euro sign's 3 bytes start 1 byte before the last chunk's start: the border cuts it after its first byte.
    const tail = `{"level":30,"time":2,"msg":"€${'b'.repeat(65531)}"}\n`;
    const bytes = encode(infoLine(1, 'first') + tail);
    const border = bytes.length - TAIL_CHUNK_BYTES;
    expect([...bytes.subarray(border - 1, border + 2)]).toEqual([0xe2, 0x82, 0xac]);
    const small = portOver(bytes);

    const answer = await readLogTail(small.port, { level: 'info', n: 500 });

    expect(small.starts[0]).toBe(border);
    expect(answer.lines.map((l) => l.msg?.slice(0, 4))).toEqual(['firs', '€bbb']);
    expect(answer.lines[1]?.offset).toBe(infoLine(1, 'first').length);
    expect(answer.scannedBytes).toBe(bytes.length);
    expect(answer.truncated).toBe(false);
  });
});

describe('parseLogLine', () => {
  it('a jobs line with no msg, a store line with part, level 35, a non-JSON line and a long rest answer module, part, unreadable, unreadable and 2000 characters plus three dots, the member order kept', () => {
    const jobs = parseLogLine(
      '{"level":30,"time":1,"module":"jobs","runId":7,"job":"ninja","ok":{"b":true}}',
      42,
    );
    expect(jobs).toEqual({
      offset: 42,
      time: 1,
      level: 'info',
      module: 'jobs',
      msg: null,
      rest: 'runId=7 job=ninja ok={"b":true}',
    });
    expect(Object.keys(jobs ?? {})).toEqual(['offset', 'time', 'level', 'module', 'msg', 'rest']);

    const store = parseLogLine('{"level":40,"time":2,"part":"store","msg":"slow","ms":12}', 0);
    expect(store).toEqual({
      offset: 0,
      time: 2,
      level: 'warn',
      module: 'store',
      msg: 'slow',
      rest: 'part=store ms=12',
    });

    expect(parseLogLine('{"level":35,"time":3,"msg":"x"}', 0)).toBeNull();
    expect(parseLogLine('not json', 0)).toBeNull();
    expect(parseLogLine('[30,1]', 0)).toBeNull();
    expect(parseLogLine('{"level":30,"msg":"no time"}', 0)).toBeNull();

    const long = parseLogLine(`{"level":60,"time":4,"big":"${'x'.repeat(2500)}"}`, 0);
    expect(long?.rest).toBe(`big=${'x'.repeat(1996)}...`);
    expect(long?.rest).toHaveLength(2003);
    expect(long?.level).toBe('fatal');
  });
});

describe('matchesLog', () => {
  it('the minimum warn with SHOP matches a warn shop-watch line and an error shop msg, not an info line, and a needle only the joined text holds matches nothing', () => {
    const line = (over: Partial<LogLine>): LogLine => ({
      offset: 0,
      time: 1,
      level: 'info',
      module: null,
      msg: null,
      rest: '',
      ...over,
    });
    const q = { level: 'warn', contains: 'SHOP' } as const;

    expect(matchesLog(line({ level: 'warn', module: 'shop-watch' }), q)).toBe(true);
    expect(matchesLog(line({ level: 'error', msg: 'shop' }), q)).toBe(true);
    expect(matchesLog(line({ level: 'info', msg: 'shop' }), q)).toBe(false);
    expect(matchesLog(line({ level: 'warn', msg: 'other' }), q)).toBe(false);
    expect(matchesLog(line({ level: 'warn' }), { level: 'warn' })).toBe(true);
    expect(matchesLog(line({ level: 'debug' }), { level: 'warn' })).toBe(false);

    const jobLine = line({ level: 'error', module: 'jobs', msg: 'failed', rest: 'job=x' });
    expect(matchesLog(jobLine, { level: 'trace', contains: 'job":"x' })).toBe(false);
    expect(matchesLog(jobLine, { level: 'trace', contains: 'jobs failed' })).toBe(false);
    expect(matchesLog(jobLine, { level: 'trace', contains: 'JOB=X' })).toBe(true);
  });
});

describe('log day files', () => {
  it('logDaysOf answers the matching days newest first and logFileName the logger file name', () => {
    expect(
      logDaysOf([
        'daemon-2026-10-30.jsonl',
        'other.txt',
        'daemon-x.jsonl',
        'daemon-2026-10-31.jsonl',
      ]),
    ).toEqual(['2026-10-31', '2026-10-30']);
    expect(logFileName('2026-10-31')).toBe('daemon-2026-10-31.jsonl');
  });
});
