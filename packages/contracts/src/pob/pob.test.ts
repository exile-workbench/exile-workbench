// @layer unit. The pob request, answer and status over fixtures/pob/run.json: what a command name may be, what stays open, what a refusal carries, what a status may leave out, and that GET /status has no pob.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson, parseWith } from '../common/parse.ts';
import { StatusSchema, statusShape } from '../status/status.ts';
import { PobStatusSchema } from './pob-status.ts';
import { PobRunAnswerSchema, PobRunRequestSchema } from './pob.ts';

const Member = z.record(z.string(), z.unknown());
const FixtureSchema = z.object({
  request: Member,
  answer: Member,
  answerNull: Member,
  refusal: Member,
  refusalNoHint: Member,
  status: Member,
  statusIdle: Member,
});
const M1Schema = z.object({ status: Member });

const read = <T>(file: string, schema: z.ZodType<T>): T => {
  const parsed = parseJson(readFixture(`packages/contracts/fixtures/${file}`), schema, file);
  if (!parsed.ok) {
    throw new Error(`${file} does not parse`);
  }
  return parsed.value;
};
const fixture = () => read('pob/run.json', FixtureSchema);
const m1Status = () => read('status/m1.json', M1Schema).status;

/** The paths a schema refuses a value at, empty when it parses. */
const refusedAt = (
  schema: z.ZodType,
  value: unknown,
): readonly (readonly (string | number)[])[] => {
  const parsed = parseWith(schema, 'Pob', value);
  return parsed.ok ? [] : parsed.error.issues.map((issue) => issue.path);
};

describe('PobRunRequestSchema', () => {
  it('takes a lower-case kebab command name of at most 64 characters, a plugin <plugin>_<name> among them (S48 R24), and refuses every other at command', () => {
    const at = (command: unknown) =>
      refusedAt(PobRunRequestSchema, { ...fixture().request, command });

    for (const good of [
      'load',
      'check-config',
      'a1-b2-c3',
      'a'.repeat(64),
      'check_config',
      'my-plugin_scan-all',
    ]) {
      expect([good, at(good)]).toEqual([good, []]);
    }
    for (const odd of [
      '',
      'Load',
      'a_b_c',
      '_load',
      'load_',
      'acme.scan',
      'acme_-scan',
      'acme-_scan',
      'check config',
      '-load',
      'load-',
      'load--all',
      '1load',
      'load\n',
      '../load',
      'lоad',
      'a'.repeat(65),
      7,
    ]) {
      expect([odd, at(odd)]).toEqual([odd, [['command']]]);
    }
  });

  it('keeps every member of args as it came and refuses args that are no object', () => {
    const args = { build: 'b0123456789ab', of_a_newer_command: { deep: [1, null, 'x'] } };

    expect(parseWith(PobRunRequestSchema, 'PobRunRequest', { command: 'stats', args })).toEqual({
      ok: true,
      value: { command: 'stats', args },
    });
    for (const odd of [null, [], 'build', 1]) {
      expect(refusedAt(PobRunRequestSchema, { command: 'stats', args: odd })).toEqual([['args']]);
    }
    expect(refusedAt(PobRunRequestSchema, { command: 'stats' })).toEqual([['args']]);
  });
});

describe('PobRunAnswerSchema', () => {
  it('takes an answer whose data is null and refuses one with no data or with a number JSON prints as null', () => {
    const { answer, answerNull } = fixture();

    expect(parseWith(PobRunAnswerSchema, 'PobRunAnswer', answerNull)).toEqual({
      ok: true,
      value: answerNull,
    });
    expect(refusedAt(PobRunAnswerSchema, { ok: true, text: answer['text'] })).toEqual([['data']]);
    for (const lost of [Infinity, NaN]) {
      expect(refusedAt(PobRunAnswerSchema, { ...answer, data: { value: lost } })).toEqual([
        ['data'],
      ]);
    }
  });

  it('takes a refusal with no hint, refuses an empty or a null one, and takes every code of R22', () => {
    const { refusal, refusalNoHint } = fixture();

    expect(refusedAt(PobRunAnswerSchema, refusalNoHint)).toEqual([]);
    expect(refusedAt(PobRunAnswerSchema, { ...refusal, hint: '' })).toEqual([['hint']]);
    expect(refusedAt(PobRunAnswerSchema, { ...refusal, hint: null })).toEqual([['hint']]);
    for (const code of [
      'unknown-command',
      'bad-arguments',
      'unknown-build',
      'bad-build',
      'unknown-option',
      'unknown-skill',
      'unknown-stage',
      'file-unreadable',
      'engine-died',
      'engine-timeout',
      'off',
    ]) {
      expect([code, refusedAt(PobRunAnswerSchema, { ...refusal, code })]).toEqual([code, []]);
    }
  });

  it('takes every code of S41 R27', () => {
    const { refusal } = fixture();

    for (const code of [
      'unknown-slot',
      'unknown-item',
      'unknown-passive',
      'unknown-gem',
      'unknown-rune',
      'name-shared',
      'choice-needed',
      'does-not-fit',
      'group-full',
      'not-applied',
      'too-many',
      'unknown-run',
      'control-moved',
      'base-differs',
      'unknown-handle',
      'busy',
      'daemon-refused',
      'bad-import',
      'link-unknown',
      'needs-browser',
      'not-found',
      'site-wait',
      'site-down',
      'not-a-build',
      'file-exists',
      'own-file',
      'outside-folder',
      'file-changed',
      'save-failed',
    ]) {
      expect([code, refusedAt(PobRunAnswerSchema, { ...refusal, code })]).toEqual([code, []]);
    }
  });

  it('names code as the refused member when a newer daemon sends a code this build does not know', () => {
    const newer = { ...fixture().refusal, code: 'a-later-code' };

    expect(refusedAt(PobRunAnswerSchema, newer)).toEqual([['code']]);
  });
});

describe('PobStatusSchema', () => {
  it('takes a status without its optional members, each alone, an empty list of runs, each reason of the cap and each state of a run', () => {
    const { status, statusIdle } = fixture();
    const at = (more: object) => refusedAt(PobStatusSchema, { ...statusIdle, ...more });

    expect(Object.keys(status).filter((key) => !Object.hasOwn(statusIdle, key))).toEqual([
      'brokenItems',
      'cap',
      'runs',
      'lines',
      'saves',
      'copies',
    ]);
    for (const key of ['brokenItems', 'cap', 'runs', 'lines', 'saves', 'copies']) {
      expect([key, at({ [key]: status[key] })]).toEqual([key, []]);
    }
    expect(at({})).toEqual([]);
    // An empty folder that was read is another state than one nobody read: null.
    expect([statusIdle['builds'], statusIdle['brokenFiles']]).toEqual([null, null]);
    expect(at({ builds: 0, brokenFiles: [] })).toEqual([]);
    for (const key of ['brokenItems', 'cap', 'runs']) {
      expect([key, at({ [key]: status[key] })]).toEqual([key, []]);
    }
    expect(at({ runs: [] })).toEqual([]);
    for (const setBy of ['processors', 'memory', 'game', 'setting']) {
      expect([setBy, at({ cap: { engines: 1, setBy } })]).toEqual([setBy, []]);
    }
    for (const state of ['queued', 'running', 'finished', 'cancelled']) {
      const run = { runId: 'r1', command: 'rank', state, done: 0, steps: 0, left: null };
      expect([state, at({ runs: [run] })]).toEqual([state, []]);
      expect([state, at({ runs: [{ ...run, behind: 4 }] })]).toEqual([state, []]);
    }
  });
});

describe('StatusSchema', () => {
  it('has no pob member, so GET /status and GET /v1/status stay what installed readers parse', () => {
    const status = m1Status();

    expect(refusedAt(StatusSchema, status)).toEqual([]);
    expect(refusedAt(StatusSchema, { ...status, pob: fixture().status })).toEqual([['pob']]);
    expect(Object.keys(statusShape)).not.toContain('pob');
  });
});
