// @layer module. S48 R17, R21 / AC10: the crash note the fatal path writes, and what the next start makes of it.
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLife } from '../compose-life.ts';
import { createFsAdapter } from '../adapters/fs.ts';
import { crashNoteFor, enabledPluginsOf } from '../compose-plugins.ts';
import { afterCrash, crashNoteOf, CRASH_NOTE_FILE, takeCrashNote } from './plugins-crash.ts';
import { enabling, manifestOf, rigOf, tempFolders } from './plugins.testkit.ts';

const AT = '2026-12-19T05:00:00.000Z';
const DATA = 'C:\\Users\\x\\AppData\\Local\\ExileWorkbench';

const stackThrough = (folder: string): Error => {
  const error = new Error('boom');
  error.stack = [
    'Error: boom',
    `    at tick (file:///C:/Users/x/AppData/Local/ExileWorkbench/plugins/${folder}/index.mjs:3:9)`,
    '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
  ].join('\n');
  return error;
};

describe('plugin crash', () => {
  const temp = tempFolders();
  afterEach(temp.clean);

  it('a stack through a plugin folder holds it off at the next start', async () => {
    const note = crashNoteOf({
      error: stackThrough('acme'),
      dataDir: DATA,
      atUtc: AT,
      uptimeMs: 600_000,
      loaded: ['acme', 'other'],
    });
    const next = afterCrash(note, {
      enabled: { acme: { version: '1.0.0' }, other: { version: '2.0.0' } },
      safeStart: null,
      crashed: {},
    });
    const later = enabledPluginsOf({ v: 1, plugins: next.section }, { noPlugins: false });
    const rig = await rigOf(temp, [
      { folder: 'acme', manifest: manifestOf('acme') },
      { folder: 'other', manifest: manifestOf('other') },
    ]);
    const loaded = await rig.load({}, { ...enabling(['other']), off: next.off });

    expect(note).toEqual({
      atUtc: AT,
      uptimeMs: 600_000,
      loaded: ['acme', 'other'],
      named: ['acme'],
    });
    expect(next.section).toEqual({
      enabled: { other: { version: '2.0.0' } },
      safeStart: null,
      crashed: { acme: { atUtc: AT } },
    });
    // R17: the reason outlives the start that applied the note.
    expect(later.off?.get('acme')).toBe(`crashed the daemon at ${AT}`);
    expect(loaded.entries.map((e) => [e.name, e.row.state(), e.row.error()])[0]).toEqual([
      'acme',
      'off',
      `crashed the daemon at ${AT}`,
    ]);
    expect(rig.imported).not.toContain('acme');
  });

  it('a non-Error rejection 5 s after a start with plugins makes the next start safe, and the fatal path hands the note its error', async () => {
    const at = { dataDir: DATA, atUtc: AT };
    const note = crashNoteOf({ ...at, error: 'boom', uptimeMs: 5000, loaded: ['acme'] });
    const late = crashNoteOf({ ...at, error: 'boom', uptimeMs: 120_000, loaded: ['acme'] });
    const none = crashNoteOf({ ...at, error: 'boom', uptimeMs: 5000, loaded: [] });
    const section = { enabled: { acme: { version: '1.0.0' } }, safeStart: null, crashed: {} };
    const notes: unknown[] = [];
    const io = { stdout: () => undefined, stderr: () => undefined };
    const life = createLife(io, async () => Promise.resolve());
    life.attach({
      crashNote: async (error) => {
        notes.push(error);
        return Promise.resolve();
      },
    });

    life.fatal(new Error('fatal here'));
    await life.exited;

    expect(note.named).toEqual([]);
    expect(afterCrash(note, section).section).toEqual({ ...section, safeStart: { atUtc: AT } });
    expect(afterCrash(late, section).section).toBeNull();
    expect(afterCrash(none, section).section).toBeNull();
    expect(notes).toHaveLength(1);
    expect(join(DATA, CRASH_NOTE_FILE)).toBe(`${DATA}\\plugin-crash.json`);
  });

  it('the writer, attached before any import, lists a plugin whose import started after it was attached', async () => {
    const dataDir = await temp.make();
    const started: string[] = [];
    const write = crashNoteFor({
      dataDir,
      clock: { nowMs: () => Date.parse(AT), monoMs: () => 5000 },
      startedMono: 0,
      loaded: () => started,
    });

    started.push('acme');
    await write(new Error('boom'));
    const note = await takeCrashNote(dataDir, createFsAdapter());

    expect(note).toEqual({ atUtc: AT, uptimeMs: 5000, loaded: ['acme'], named: [] });
  });
});
