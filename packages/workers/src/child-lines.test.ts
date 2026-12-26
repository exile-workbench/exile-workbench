// @layer unit. The child line reader (S10 R7): AC6's fixture cases and protocol warns, AC7's bounded tail, AC7b's levels and log cap.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createLineReader, type LineFields, type LineReader } from './child-lines.ts';

type Level = 'info' | 'warn' | 'error';
type Entry = { readonly level: Level; readonly fields: LineFields };
type Rig = { readonly reader: LineReader; readonly entries: Entry[] };

const JOB = 'backup';

const rig = (): Rig => {
  const entries: Entry[] = [];
  const at =
    (level: Level) =>
    (fields: LineFields): void => {
      entries.push({ level, fields });
    };
  const reader = createLineReader({
    job: JOB,
    log: { info: at('info'), warn: at('warn'), error: at('error') },
  });
  return { reader, entries };
};

const protocolWarns = (entries: readonly Entry[]): readonly Entry[] =>
  entries.filter((e) => e.level === 'warn' && e.fields['code'] === 'job.protocol');

type FixtureCase = {
  readonly name: string;
  readonly stdout: readonly string[];
  readonly stderr: readonly (readonly [number, string])[];
};
type Fixture = {
  readonly cases: readonly FixtureCase[];
  readonly samples: Readonly<Record<string, string>>;
  readonly invalidProgress: readonly string[];
};

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string');
const isPair = (v: unknown): v is readonly [number, string] =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'string';
const isCase = (v: unknown): v is FixtureCase =>
  isRecord(v) &&
  typeof v['name'] === 'string' &&
  isStrings(v['stdout']) &&
  Array.isArray(v['stderr']) &&
  v['stderr'].every(isPair);
const isSamples = (v: unknown): v is Readonly<Record<string, string>> =>
  isRecord(v) && Object.values(v).every((s) => typeof s === 'string');

const loadFixture = (): Fixture => {
  const parsed = parseJsonText(
    readFixture('packages/contracts/fixtures/backup/program-output.json'),
  );
  if (!parsed.ok || !isRecord(parsed.value)) {
    throw new Error('program-output.json is not a JSON object');
  }
  const { cases, samples, invalidProgress } = parsed.value;
  if (
    !Array.isArray(cases) ||
    !cases.every(isCase) ||
    !isSamples(samples) ||
    !isStrings(invalidProgress)
  ) {
    throw new Error('program-output.json has an unexpected shape');
  }
  return { cases, samples, invalidProgress };
};

const LEVEL_OF: Readonly<Record<number, Level>> = { 30: 'info', 40: 'warn', 50: 'error' } as const;

describe('child lines', () => {
  it('each case of program-output.json gives its last stdout line as progress and progress 0/3, hello, progress 2/3, progress 9/3 gives 2/3 with one job.protocol warn, and each invalidProgress line is one warn', () => {
    const fixture = loadFixture();
    expect(fixture.cases.length).toBeGreaterThan(0);
    for (const c of fixture.cases) {
      const { reader, entries } = rig();
      reader.stdout(c.stdout.map((l) => `${l}\n`).join(''));
      const stderrLines = c.stderr.map(([level]) => fixture.samples[String(level)] ?? '');
      reader.stderr(stderrLines.map((l) => `${l}\r\n`).join(''));
      reader.end();
      const last = c.stdout.at(-1);
      expect(reader.progress(), c.name).toStrictEqual(
        last === undefined ? null : expectedProgress(last),
      );
      expect(protocolWarns(entries), c.name).toStrictEqual([]);
      expect(
        entries.map((e) => e.level),
        c.name,
      ).toStrictEqual(c.stderr.map(([level]) => LEVEL_OF[level]));
      expect(
        entries.map((e) => e.fields),
        c.name,
      ).toStrictEqual(stderrLines.map((line) => ({ job: JOB, line })));
    }

    const scripted = rig();
    for (const line of ['progress 0/3', 'hello', 'progress 2/3', 'progress 9/3']) {
      scripted.reader.stdout(`${line}\n`);
    }
    scripted.reader.end();
    expect(scripted.reader.progress()).toStrictEqual({ n: 2, m: 3 });
    expect(protocolWarns(scripted.entries)).toStrictEqual([
      { level: 'warn', fields: { job: JOB, code: 'job.protocol', line: 'hello' } },
    ]);

    expect(fixture.invalidProgress.length).toBeGreaterThan(0);
    for (const bad of fixture.invalidProgress) {
      const { reader, entries } = rig();
      reader.stdout('progress 1/4\n');
      reader.stdout(`${bad}\n`);
      reader.end();
      expect(reader.progress(), bad).toStrictEqual({ n: 1, m: 4 });
      expect(protocolWarns(entries), bad).toStrictEqual([
        { level: 'warn', fields: { job: JOB, code: 'job.protocol', line: bad } },
      ]);
    }
  });

  it('150 stderr lines, one of 5000 characters and one holding NUL leave a tail of the last 100, each at most 2000 characters, the NUL as U+FFFD', () => {
    const { reader } = rig();
    const lines = Array.from({ length: 150 }, (_, i) => `line ${String(i + 1)}`);
    lines[119] = 'L'.repeat(5000);
    lines[129] = 'a\u0000b';
    // Split mid-line across chunks: a partial line waits for the next chunk.
    const text = lines.map((l) => `${l}\n`).join('');
    for (let i = 0; i < text.length; i += 777) {
      reader.stderr(text.slice(i, i + 777));
    }
    reader.end();
    const tail = reader.tail().split('\n');
    expect(tail).toHaveLength(100);
    expect(tail[0]).toBe('line 51');
    expect(tail.at(-1)).toBe('line 150');
    expect(tail.every((l) => l.length <= 2000)).toBe(true);
    expect(tail[69]).toBe('L'.repeat(2000));
    expect(tail[79]).toBe('a\uFFFDb');
    expect(reader.tail()).not.toContain('\u0000');
  });

  it('level 40, 50, 60, "x" and plain lines log warn, error, error, info, info with job and line, and 1200 lines log 1000 and one job.log-capped while the tail holds lines 1101 to 1200', () => {
    const levels = rig();
    const sent = ['{"level":40}', '{"level":50}', '{"level":60}', '{"level":"x"}', 'plain'];
    levels.reader.stderr(sent.map((l) => `${l}\n`).join(''));
    levels.reader.end();
    expect(levels.entries).toStrictEqual(
      (['warn', 'error', 'error', 'info', 'info'] as const).map((level, i) => ({
        level,
        fields: { job: JOB, line: sent[i] },
      })),
    );

    const flood = rig();
    const lines = Array.from({ length: 1200 }, (_, i) => `line ${String(i + 1)}`);
    flood.reader.stderr(lines.map((l) => `${l}\n`).join(''));
    flood.reader.end();
    const forwarded = flood.entries.filter((e) => 'line' in e.fields);
    expect(forwarded).toHaveLength(1000);
    expect(forwarded.at(-1)?.fields).toStrictEqual({ job: JOB, line: 'line 1000' });
    const others = flood.entries.filter((e) => !('line' in e.fields));
    expect(others).toStrictEqual([{ level: 'warn', fields: { job: JOB, code: 'job.log-capped' } }]);
    expect(flood.reader.tail()).toBe(lines.slice(1100).join('\n'));
  });

  it('10 chunks of 100000 characters with no newline hold one line of at most 2000 characters, and the next line after the newline reads whole', () => {
    const { reader } = rig();
    for (let i = 0; i < 10; i += 1) {
      reader.stderr('z'.repeat(100_000));
      reader.stdout('p'.repeat(100_000));
    }
    reader.end();
    expect(reader.tail()).toBe('z'.repeat(2000));

    const next = rig();
    next.reader.stdout(`${'q'.repeat(300_000)}\nprogress 1/2\n`);
    next.reader.stderr(`${'z'.repeat(300_000)}\nafter\n`);
    next.reader.end();
    expect(next.reader.progress()).toStrictEqual({ n: 1, m: 2 });
    expect(next.reader.tail()).toBe(`${'z'.repeat(2000)}\nafter`);
    expect(protocolWarns(next.entries)).toStrictEqual([
      { level: 'warn', fields: { job: JOB, code: 'job.protocol', line: 'q'.repeat(2000) } },
    ]);
  });

  it('a stdout flood of 600 million characters with no newline holds a bounded line and warns once', () => {
    // An uncapped hold would build a 600M string and throw RangeError: the bound is the edge "floods stdout".
    const { reader, entries } = rig();
    const chunk = 'p'.repeat(100_000);
    for (let i = 0; i < 6000; i += 1) {
      reader.stdout(chunk);
    }
    reader.end();
    expect(protocolWarns(entries)).toStrictEqual([
      { level: 'warn', fields: { job: JOB, code: 'job.protocol', line: 'p'.repeat(2000) } },
    ]);
  });
});

const expectedProgress = (line: string): { readonly n: number; readonly m: number } => {
  const [n, m] = line.slice('progress '.length).split('/');
  return { n: Number(n), m: Number(m) };
};
