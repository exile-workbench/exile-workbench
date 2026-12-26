// @layer unit. S16 R33, R47, AC35, AC49, AC63, AC64: the start check over fake git, bundles, input records and builds: a build no later commit changed an input of starts, a stale or missing one rebuilds saying why and how long, a build that did not finish is rebuilt, a running daemon is stopped before its build, a dirty tree is reported and started, a failed rebuild refuses.
import { describe, expect, it } from 'vitest';
import type { Stopped } from './running-daemon.mjs';
import { embeddedRevision, formatRevision, parts, runStartCheck } from './start-check.mjs';

const HEAD = 'ef2b46b3'.padEnd(40, '0');
const OLD = 'cf1ea1bf'.padEnd(40, '1');

const daemonText = (revision: string): string =>
  `const BUILD = {\n\t"version": "0.0.0",\n\t"revision": "${revision}"\n};`;
const overlayText = (revision: string): string =>
  `var OVERLAY_BUILD = { revision: "${revision}" };`;

type Setup = {
  readonly porcelain?: string;
  readonly daemon: string | null;
  readonly overlay: string | null;
  /** What changed between a build's commit and HEAD, one daemon source by default; null = git cannot compare them. */
  readonly changed?: readonly string[] | null;
  /** The uncommitted paths the records name. */
  readonly builtDirty?: readonly string[];
  /** The revision the records name, each build's own by default; null = the builds left no record. */
  readonly recorded?: string | null;
  /** The native programs' state after the start ensured them, FRESH by default. */
  readonly natives?: { readonly status: string; readonly detail?: readonly string[] };
  /** The native programs missing beside daemon.mjs; none by default. */
  readonly distMissing?: readonly string[];
  /** A daemon running from the checkout's dist, and whether it stops when asked; none by default. */
  readonly running?: { readonly stops: Stopped };
  /** What each build writes, or its failure. */
  readonly builds?: Readonly<
    Record<string, { readonly writes: string } | { readonly code: number }>
  >;
};

const recordText = (setup: Setup, revision: string | null): string | null =>
  setup.recorded === null
    ? null
    : JSON.stringify({
        revision: setup.recorded ?? revision ?? '',
        dirty: setup.builtDirty ?? [],
        inputs: ['docs/grading'],
        unread: ['apps/browser-ext'],
      });

const gitAnswer = (setup: Setup, command: string | undefined): string | null => {
  if (command === 'rev-parse') {
    return `${HEAD}\n`;
  }
  if (command === 'diff-tree') {
    const changed = setup.changed === undefined ? ['apps/daemon/src/main.ts'] : setup.changed;
    return changed === null ? null : changed.map((file) => `${file}\0`).join('');
  }
  return setup.porcelain ?? '';
};

const check = async (setup: Setup) => {
  const files: Record<string, string | null> = {
    'apps/daemon/dist/daemon.mjs': setup.daemon === null ? null : daemonText(setup.daemon),
    'apps/daemon/dist/build-inputs.json': recordText(setup, setup.daemon),
    '.build/vendor/apt/main/dist/main.js':
      setup.overlay === null ? null : overlayText(setup.overlay),
    '.build/vendor/apt/main/dist/build-inputs.json': recordText(setup, setup.overlay),
  };
  for (const exe of ['ew-backup.exe', 'ew-vision.exe', 'ew-pob.exe']) {
    files[`apps/daemon/dist/${exe}`] = setup.distMissing?.includes(exe) === true ? null : 'exe';
  }
  const lines: string[] = [];
  const built: string[] = [];
  const clock = { ms: 0 };
  const code = await runStartCheck({
    git: (args) => gitAnswer(setup, args[0]),
    read: (file) => files[file] ?? null,
    exists: (file) => (files[file] ?? null) !== null,
    natives: { status: 'FRESH', detail: [], ...setup.natives },
    runningDaemon: async () =>
      Promise.resolve(
        setup.running === undefined
          ? null
          : {
              pid: 4242,
              stop: async () => {
                built.push('stop');
                return Promise.resolve(setup.running?.stops ?? 'gone');
              },
            },
      ),
    build: (part) => {
      built.push(part.name);
      clock.ms += 42_000;
      const outcome = setup.builds?.[part.name] ?? { code: 1 };
      if ('writes' in outcome) {
        files[part.file] =
          part.name === 'daemon' ? daemonText(outcome.writes) : overlayText(outcome.writes);
        for (const exe of part.name === 'daemon' ? (setup.distMissing ?? []) : []) {
          files[`apps/daemon/dist/${exe}`] = 'exe';
        }
        return { code: 0, error: null };
      }
      return { code: outcome.code, error: null };
    },
    nowMs: () => clock.ms,
    say: (line) => lines.push(line),
  });
  return { code, lines, built };
};

describe('start check', () => {
  it('a build of the checkout commit starts with nothing rebuilt and nothing said', async () => {
    expect(await check({ daemon: HEAD, overlay: HEAD })).toEqual({ code: 0, lines: [], built: [] });
  });

  it('a daemon built from another commit and a missing overlay are rebuilt, each saying why before and how long after', async () => {
    const run = await check({
      daemon: OLD,
      overlay: null,
      builds: { daemon: { writes: HEAD }, overlay: { writes: `${HEAD}-dirty` } },
    });

    expect(run.code).toBe(0);
    expect(run.built).toEqual(['daemon', 'overlay']);
    expect(run.lines).toEqual([
      'start-overlay: rebuilding the daemon: built from cf1ea1bf, the checkout is ef2b46b3, changed inputs: 1, first apps/daemon/src/main.ts (pnpm -C apps/daemon build)',
      'start-overlay: rebuilt the daemon in 42 s',
      'start-overlay: rebuilding the overlay: .build/vendor/apt/main/dist/main.js is missing or names no revision (node apps/overlay/build/build-overlay.mjs)',
      'start-overlay: rebuilt the overlay in 42 s',
    ]);
  });

  it('commits that changed only files no build reads start the older builds and say so', async () => {
    const run = await check({
      daemon: OLD,
      overlay: OLD,
      changed: ['scripts/live/land.ps1', 'docs/specs/S16-launcher-m2.md', 'apps/x/a.test.ts'],
    });

    expect(run).toEqual({
      code: 0,
      built: [],
      lines: [
        'start-overlay: note: the daemon is from cf1ea1bf: nothing it reads changed up to ef2b46b3',
        'start-overlay: note: the overlay is from cf1ea1bf: nothing it reads changed up to ef2b46b3',
      ],
    });
  });

  it.each([
    [
      'a copied docs file changed',
      { changed: ['docs/grading/rule.md'] },
      'changed inputs: 1, first docs/grading/rule.md',
    ],
    ['git cannot compare the commits', { changed: null }, 'git cannot compare the two'],
    ['it left no record', { changed: [], recorded: null }, 'it left no record of what it read'],
    [
      'the record is of another build',
      { changed: [], recorded: HEAD },
      'it left no record of what it read',
    ],
    [
      'it held an uncommitted input',
      { changed: [], builtDirty: ['docs/a.md', 'packages/a.ts'] },
      'changed inputs: 1, first packages/a.ts',
    ],
  ])('an older build is rebuilt when %s', async (_why, setup, says) => {
    const run = await check({
      ...setup,
      daemon: OLD,
      overlay: HEAD,
      builds: { daemon: { writes: HEAD }, overlay: { writes: HEAD } },
    });

    // The overlay's own build is touched only by the case with no record at all.
    expect(run.built[0]).toBe('daemon');
    expect(run.lines[0]).toContain(`the checkout is ef2b46b3, ${says}`);
  });

  it('a daemon of the checkout commit whose dist lacks a native program is rebuilt, so vision finds ew-vision.exe beside it', async () => {
    const run = await check({
      daemon: HEAD,
      overlay: HEAD,
      distMissing: ['ew-backup.exe', 'ew-vision.exe', 'ew-pob.exe'],
      builds: { daemon: { writes: HEAD } },
    });

    expect(run).toEqual({
      code: 0,
      built: ['daemon'],
      lines: [
        'start-overlay: rebuilding the daemon: apps/daemon/dist/ew-backup.exe is missing (pnpm -C apps/daemon build)',
        'start-overlay: rebuilt the daemon in 42 s',
      ],
    });
  });

  it('native programs the start just rebuilt rebuild the daemon, so its dist holds the new ones', async () => {
    const run = await check({
      daemon: HEAD,
      overlay: HEAD,
      natives: { status: 'BUILT' },
      builds: { daemon: { writes: HEAD } },
    });

    expect(run.built).toEqual(['daemon']);
    expect(run.lines[0]).toBe(
      'start-overlay: rebuilding the daemon: the native programs were rebuilt (pnpm -C apps/daemon build)',
    );
  });

  it('native programs that could not be built are reported and the daemon starts without them, never rebuilt for them', async () => {
    const run = await check({
      daemon: HEAD,
      overlay: HEAD,
      natives: { status: 'DID-NOT-RUN', detail: ['no cargo'] },
      distMissing: ['ew-vision.exe'],
    });

    expect(run).toEqual({
      code: 0,
      built: [],
      lines: [
        'start-overlay: note: the native programs are not fresh (DID-NOT-RUN: no cargo): the daemon starts without them, its vision and backup off',
      ],
    });
  });

  it('a daemon of the checkout commit whose build did not finish leaves no record and is rebuilt, never started', async () => {
    const run = await check({
      daemon: HEAD,
      overlay: HEAD,
      recorded: null,
      builds: { daemon: { writes: HEAD }, overlay: { writes: HEAD } },
    });

    expect(run.built).toEqual(['daemon', 'overlay']);
    expect(run.lines[0]).toBe(
      'start-overlay: rebuilding the daemon: its build at ef2b46b3 did not finish, it left no build-inputs.json (pnpm -C apps/daemon build)',
    );
  });

  it('a running daemon is stopped before the build that replaces its files, and is left alone when only the overlay is rebuilt', async () => {
    const stale = await check({
      daemon: OLD,
      overlay: HEAD,
      running: { stops: 'gone' },
      builds: { daemon: { writes: HEAD } },
    });
    const fresh = await check({
      daemon: HEAD,
      overlay: OLD,
      running: { stops: 'gone' },
      builds: { overlay: { writes: HEAD } },
    });

    expect([stale.code, stale.built]).toEqual([0, ['stop', 'daemon']]);
    expect(stale.lines[1]).toBe(
      'start-overlay: stopping the running daemon first, process 4242 holds the files of its build',
    );
    expect(fresh.built).toEqual(['overlay']);
  });

  it.each([
    {
      stops: 'runs',
      says: 'the old daemon is still running and did not stop when asked, so the new version cannot be built. Fix: open Task Manager, on the Details tab end the process with PID 4242, then start Exile Workbench again',
    },
    {
      stops: 'no-token',
      says: 'the old daemon is still running and cannot be asked to stop, because its file daemon-token cannot be read, so the new version cannot be built. Fix: open Task Manager, on the Details tab end the process with PID 4242, then start Exile Workbench again',
    },
    {
      stops: 'unknown',
      says: 'an old daemon may still be running, and Windows did not say what the process with PID 4242 is, so the new version was not built. Fix: restart the PC, then start Exile Workbench again',
    },
  ] as const)(
    'a running daemon that is not stopped ($stops) refuses the start before any build, in words that say what to do',
    async ({ stops, says }) => {
      const run = await check({ daemon: OLD, overlay: OLD, running: { stops } });

      expect([run.code, run.built]).toEqual([1, ['stop']]);
      expect(run.lines.at(-1)).toBe(`start-overlay: ${says}`);
    },
  );

  it('a dirty tree and a dirty build at the checkout commit are reported and started, never rebuilt', async () => {
    const run = await check({
      porcelain: ' M apps/x.ts\n',
      daemon: `${HEAD}-dirty`,
      overlay: HEAD,
    });

    expect(run).toEqual({
      code: 0,
      built: [],
      lines: [
        'start-overlay: note: the daemon was built from uncommitted changes at ef2b46b3',
        'start-overlay: note: the checkout has uncommitted changes: a build at ef2b46b3 may not hold them',
      ],
    });
  });

  it('a failed rebuild refuses the start with exit 1 and the reason, and the next part is not built', async () => {
    const run = await check({ daemon: OLD, overlay: OLD, builds: { daemon: { code: 3 } } });

    expect(run.code).toBe(1);
    expect(run.built).toEqual(['daemon']);
    expect(run.lines.at(-1)).toBe(
      'start-overlay: the daemon rebuild failed after 42 s (exit code 3): not starting a stale build. Fix the build, then run pnpm -C apps/daemon build',
    );
  });

  it('a rebuild that still leaves another revision refuses, and an unreadable checkout did not run', async () => {
    const older = await check({ daemon: OLD, overlay: HEAD, builds: { daemon: { writes: OLD } } });
    expect(older.code).toBe(1);
    const none = await runStartCheck({
      git: () => null,
      read: () => null,
      exists: () => false,
      natives: { status: 'FRESH', detail: [] },
      runningDaemon: async () => Promise.resolve(null),
      build: () => ({ code: 0, error: null }),
      nowMs: () => 0,
      say: () => undefined,
    });
    expect(none).toBe(2);
  });

  it('reads the revision in the daemon bundle form and the overlay form, and none from a bundle naming two', () => {
    expect(embeddedRevision(daemonText(`${HEAD}-dirty`))).toBe(`${HEAD}-dirty`);
    expect(embeddedRevision(overlayText(HEAD))).toBe(HEAD);
    expect(embeddedRevision(`${daemonText(HEAD)}${overlayText(OLD)}`)).toBeNull();
    expect(embeddedRevision('revision: deps.build.revision')).toBeNull();
    expect(formatRevision(`${HEAD}\n`, '?? x\n')).toBe(`${HEAD}-dirty`);
    expect(parts().map((part) => part.name)).toEqual(['daemon', 'overlay']);
  });
});
