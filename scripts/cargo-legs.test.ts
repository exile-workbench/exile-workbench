// @layer unit. S9 R46, R47, AC68: the cargo legs' selection, order and statuses, resolveCargo, and the backup exe's stamp, all through fakes (no cargo, no child, no disk write).
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  CARGO_LEGS,
  FIXTURE_READERS,
  NATIVE_TESTS,
  cargoLegsNeeded,
  ensureBackupExe,
  nativeTestsNeeded,
  resolveCargo,
  runCargoLegs,
} from './cargo-legs.mjs';

type Run = {
  code: number | null;
  signal: string | null;
  error: string | undefined;
  stdout: string;
  stderr: string;
};
type Call = { cmd: string; args: readonly string[]; cwd: string };

const ROOT = 'C:\\repo';
const NATIVE = `${ROOT}\\native`;
const CARGO = { ok: true, path: 'C:\\cargo\\cargo.exe' } as const;
// S38 R6: the ship exe carries no path of the user's profile.
const HOME_FLAG = JSON.stringify(`--remap-path-prefix=${homedir()}=~`);
const REMAP_HOME = `build.rustflags=[${HOME_FLAG}]`;
const NO_CARGO = { ok: false, why: 'cargo not found: CARGO and the user cargo bin' } as const;
const exited = (code: number | null, stdout = ''): Run => ({
  code,
  signal: null,
  error: undefined,
  stdout,
  stderr: '',
});

/** A fake run: answers `answer(call)` and records every call, refusing an overlap (one at a time). */
const fakeRun = (answer: (c: Call) => Run | Promise<Run> = () => exited(0)) => {
  const calls: Call[] = [];
  let open = 0;
  const run = async (cmd: string, args: readonly string[], cwd: string): Promise<Run> => {
    if (open > 0) {
      throw new Error('two cargo legs at once');
    }
    open += 1;
    const call = { cmd, args, cwd };
    calls.push(call);
    try {
      await Promise.resolve();
      return await answer(call);
    } finally {
      open -= 1;
    }
  };
  return { run, calls };
};

const KNOWN = { ok: true, paths: [] } as const;
const CRATE = { manifest: true, dir: true } as const;
/** A complete change list: no include target, no native test picked, the crate present. */
const KNOWN_SEL = { includes: KNOWN, vitestPicked: [], crate: CRATE } as const;

const statuses = (legs: readonly { leg: string; status: string }[]) =>
  legs.map((l) => `${l.leg}:${l.status}`);

const readersOf = (touched: readonly string[]): string[] =>
  Object.entries(FIXTURE_READERS).flatMap(([prefix, readers]) =>
    touched.some((t) => t.replaceAll('\\', '/').startsWith(prefix)) ? [...readers] : [],
  );

describe('cargo legs', () => {
  it("an unresolved cargo makes every cargo leg and native-tests did-not-run, a touched native or backup fixture file runs fmt, clippy, test and deny in that order one at a time then native-tests and selects the fixture readers, a snapshot-only change runs only native-tests, any other change runs none, and resolveCargo answers CARGO, then the user's cargo bin, else an error naming both", async () => {
    // Missing cargo on a full run: never PASS, never SKIP, and no process starts.
    const none = fakeRun();
    const missing = await runCargoLegs({
      root: ROOT,
      cargo: NO_CARGO,
      run: none.run,
      touched: [],
      full: true,
      ...KNOWN_SEL,
    });
    expect(statuses(missing)).toEqual([
      'cargo-fmt:DID-NOT-RUN',
      'cargo-clippy:DID-NOT-RUN',
      'cargo-test:DID-NOT-RUN',
      'cargo-deny:DID-NOT-RUN',
      'native-tests:DID-NOT-RUN',
    ]);
    expect(missing.every((l) => l.detail.includes(NO_CARGO.why))).toBe(true);
    expect(none.calls).toEqual([]);

    // A native file (Windows form) and a backup fixture (POSIX form) each run the four legs in order, then native-tests.
    for (const touched of [
      ['native\\backup\\src\\run.rs'],
      ['packages/contracts/fixtures/backup/sqlite.json'],
      ['packages/contracts/fixtures/vision/pictures.json'],
    ]) {
      const fake = fakeRun();
      const legs = await runCargoLegs({
        root: ROOT,
        cargo: CARGO,
        run: fake.run,
        touched,
        full: false,
        ...KNOWN_SEL,
      });
      expect(statuses(legs)).toEqual([
        'cargo-fmt:PASS',
        'cargo-clippy:PASS',
        'cargo-test:PASS',
        'cargo-deny:PASS',
        'native-tests:PASS',
      ]);
      expect(fake.calls.slice(0, 4)).toEqual([
        { cmd: CARGO.path, args: ['fmt', '--check'], cwd: NATIVE },
        {
          cmd: CARGO.path,
          args: ['clippy', '--all-targets', '--locked', '--', '-D', 'warnings'],
          cwd: NATIVE,
        },
        { cmd: CARGO.path, args: ['test', '--locked'], cwd: NATIVE },
        {
          cmd: CARGO.path,
          args: ['deny', '--offline', '--locked', 'check', 'licenses', 'bans', 'sources'],
          cwd: NATIVE,
        },
      ]);
      expect(fake.calls[4]?.args.slice(-(NATIVE_TESTS.length + 1))).toEqual([
        'run',
        ...NATIVE_TESTS,
      ]);
      expect(fake.calls[4]?.cwd).toBe(ROOT);
      expect(cargoLegsNeeded({ touched, full: false, includes: KNOWN })).toBe(true);
    }
    expect(CARGO_LEGS.map((l) => l.leg)).toEqual([
      'cargo-fmt',
      'cargo-clippy',
      'cargo-test',
      'cargo-deny',
    ]);
    expect(readersOf(['packages/contracts/fixtures/backup/sqlite.json'])).toEqual([
      'packages/contracts/src/backup/program-output.test.ts',
      'packages/store/src/sqlite-version.test.ts',
      'packages/workers/src/child-lines.test.ts',
      'apps/daemon/src/modules/backup/target.test.ts',
    ]);
    expect(
      cargoLegsNeeded({ touched: ['scripts/cargo-legs.mjs'], full: false, includes: KNOWN }),
    ).toBe(true);

    // A snapshot-only change runs only native-tests.
    const snap = fakeRun();
    const snapLegs = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: snap.run,
      touched: ['packages\\store\\src\\snapshot\\snapshot.ts'],
      full: false,
      ...KNOWN_SEL,
    });
    expect(statuses(snapLegs)).toEqual([
      'cargo-fmt:SKIP',
      'cargo-clippy:SKIP',
      'cargo-test:SKIP',
      'cargo-deny:SKIP',
      'native-tests:PASS',
    ]);
    expect(snap.calls).toHaveLength(1);

    // Anything else, including look-alike prefixes, runs none: SKIP with a reason, never PASS.
    const lookAlikes = [
      'native-x/src/lib.rs',
      'packages/contracts/fixtures/backup-old/a.json',
      'apps/native/x.ts',
      'scripts/cargo-legs.test.ts',
      'packages/store/src/snapshot-old/x.ts',
    ];
    const other = fakeRun();
    const otherLegs = await runCargoLegs({
      root: ROOT,
      cargo: NO_CARGO,
      run: other.run,
      touched: lookAlikes,
      full: false,
      ...KNOWN_SEL,
    });
    expect(otherLegs.map((l) => l.status)).toEqual(['SKIP', 'SKIP', 'SKIP', 'SKIP', 'SKIP']);
    expect(otherLegs.every((l) => l.detail.length === 1)).toBe(true);
    expect(other.calls).toEqual([]);
    expect(cargoLegsNeeded({ touched: lookAlikes, full: false, includes: KNOWN })).toBe(false);
    expect(nativeTestsNeeded({ touched: lookAlikes, full: false, ...KNOWN_SEL })).toBe(false);
    expect(readersOf(lookAlikes)).toEqual([]);

    // resolveCargo: CARGO first, then the user's cargo bin only when it exists, else both places named.
    const fallback = 'C:\\Users\\u\\.cargo\\bin\\cargo.exe';
    expect(
      resolveCargo({
        env: { CARGO: 'D:\\c\\cargo.exe', USERPROFILE: 'C:\\Users\\u' },
        exists: () => true,
      }),
    ).toEqual({ ok: true, path: 'D:\\c\\cargo.exe' });
    expect(
      resolveCargo({ env: { USERPROFILE: 'C:\\Users\\u' }, exists: (p) => p === fallback }),
    ).toEqual({ ok: true, path: fallback });
    const unresolved = resolveCargo({ env: { USERPROFILE: 'C:\\Users\\u' }, exists: () => false });
    expect(unresolved.ok).toBe(false);
    expect(unresolved.ok ? '' : unresolved.why).toMatch(
      /CARGO.*C:\\Users\\u\\\.cargo\\bin\\cargo\.exe/u,
    );
    const noHome = resolveCargo({ env: {}, exists: () => true });
    expect(noHome.ok ? '' : noHome.why).toMatch(/CARGO.*%USERPROFILE%\\\.cargo\\bin\\cargo\.exe/u);
  });

  it('NATIVE_TESTS holds the backup job test, FIXTURE_READERS maps packages/contracts/fixtures/backup/ to the line reader and target tests too, and a touched backup module or workers child file selects the native tests', () => {
    expect(NATIVE_TESTS).toContain('apps/daemon/test/backup-job.e2e.test.ts');
    expect(FIXTURE_READERS['packages/contracts/fixtures/backup/']).toEqual(
      expect.arrayContaining([
        'packages/workers/src/child-lines.test.ts',
        'apps/daemon/src/modules/backup/target.test.ts',
      ]),
    );
    // S10 R24: the backup module and the workers' child files feed the backup job e2e, both path forms.
    for (const path of [
      'apps/daemon/src/modules/backup/index.ts',
      'apps\\daemon\\src\\modules\\backup\\backup-job.ts',
      'packages/workers/src/child.ts',
      'packages/workers/src/child-lines.ts',
      'packages/workers/src/child-job.ts',
      'packages/workers/src/node-spawn.ts',
      'packages/workers/src/registry.ts',
      'apps/daemon/src/modules/jobs/routes.ts',
      'packages/store/src/jobs/state.ts',
    ]) {
      expect(nativeTestsNeeded({ touched: [path], full: false, ...KNOWN_SEL }), path).toBe(true);
      expect(cargoLegsNeeded({ touched: [path], full: false, includes: KNOWN }), path).toBe(false);
    }
    // Look-alikes stay out: a sibling module folder, another workers file, a backup folder elsewhere.
    for (const path of [
      'apps/daemon/src/modules/backup-old/index.ts',
      'apps/daemon/src/modules/backups.ts',
      'packages/workers/src/job.ts',
      'packages/workers/testing/child.ts',
      'packages/workers/src/sub/child.ts',
    ]) {
      expect(nativeTestsNeeded({ touched: [path], full: false, ...KNOWN_SEL }), path).toBe(false);
    }
  });

  it('a FAIL stops no later leg, a spawn error, a signal, a missing exit or a throw is did-not-run, and no leg is PASS without an exit 0', async () => {
    const byLeg: Record<string, Run | Error> = {
      fmt: exited(1, 'Diff in src/run.rs'),
      clippy: { ...exited(null), error: 'spawn failed: ENOENT' },
      test: { ...exited(null), signal: 'SIGKILL' },
      deny: new Error('boom'),
    };
    const answers: Run[] = [];
    const fake = fakeRun((c) => {
      const a = byLeg[c.args[0] ?? ''] ?? exited(0);
      if (a instanceof Error) {
        throw a;
      }
      answers.push(a);
      return a;
    });
    const legs = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: fake.run,
      touched: [],
      full: true,
      ...KNOWN_SEL,
    });
    expect(statuses(legs)).toEqual([
      'cargo-fmt:FAIL',
      'cargo-clippy:DID-NOT-RUN',
      'cargo-test:DID-NOT-RUN',
      'cargo-deny:DID-NOT-RUN',
      'native-tests:PASS',
    ]);
    expect(legs[0]?.detail).toContain('Diff in src/run.rs');
    expect(fake.calls).toHaveLength(5);
    // Each PASS pairs with a run whose exit was 0.
    const passes = legs.filter((l) => l.status === 'PASS').length;
    expect(passes).toBe(answers.filter((a) => a.code === 0 && a.error === undefined).length);

    const tail = Array.from({ length: 80 }, (_, i) => `line ${String(i)}`).join('\n');
    const long = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: fakeRun(() => exited(101, tail)).run,
      touched: [],
      full: true,
      ...KNOWN_SEL,
    });
    expect(long[2]?.detail).toHaveLength(60);
    expect(long[2]?.detail.at(-1)).toBe('line 79');
  });
});

const file = (path: string, text: string) => ({ path, bytes: new TextEncoder().encode(text) });
const TREE = [
  file('native/backup/src/run.rs', 'fn run() {}'),
  file('native/Cargo.toml', '[workspace]'),
] as const;
const RELEASE = `${NATIVE}\\target\\release`;
const EXE = `${RELEASE}\\ew-backup.exe`;
const STAMP = `${RELEASE}\\ew-backup.src-sha256`;

/** A fake disk: the exe present, the stamp as given; records writes. */
const fakeDisk = (stamp: string | undefined, { exe }: { exe: boolean } = { exe: true }) => {
  const writes: { path: string; text: string }[] = [];
  const files = new Map<string, string>(stamp === undefined ? [] : [[STAMP, stamp]]);
  return {
    writes,
    disk: {
      exists: (p: string) => (p.endsWith('.exe') ? exe : files.has(p)),
      read: (p: string) => files.get(p),
      write: (p: string, text: string) => {
        writes.push({ path: p, text });
        files.set(p, text);
      },
    },
  };
};

/** The stamp for a tree, taken from a successful build's write. */
const stampFor = async (tree: readonly { path: string; bytes: Uint8Array }[]): Promise<string> => {
  const d = fakeDisk(undefined);
  await ensureBackupExe({
    root: ROOT,
    build: true,
    cargo: CARGO,
    run: fakeRun().run,
    hashFiles: async () => Promise.resolve(tree),
    disk: d.disk,
  });
  return d.writes[0]?.text ?? '';
};

describe('backup exe', () => {
  it('a stamp equal to the hash of native runs no cargo, one changed tracked file makes it stale, stale without build answers stale and starts nothing, and stale with build runs cargo build --release --locked in native and writes the stamp', async () => {
    const stamp = await stampFor(TREE);
    expect(stamp).toMatch(/^[0-9a-f]{64}$/u);
    // Order of the listing does not move the stamp.
    expect(await stampFor(TREE.toReversed())).toBe(stamp);

    // Fresh: no cargo, no write, even with build.
    const fresh = fakeRun();
    const freshDisk = fakeDisk(stamp);
    const answer = await ensureBackupExe({
      root: ROOT,
      build: true,
      cargo: NO_CARGO,
      run: fresh.run,
      hashFiles: async () => Promise.resolve(TREE),
      disk: freshDisk.disk,
    });
    expect(answer).toEqual({ status: 'FRESH', exe: EXE, detail: [] });
    expect(fresh.calls).toEqual([]);
    expect(freshDisk.writes).toEqual([]);

    // One changed byte in a tracked file, a renamed path, a missing exe, a short or unreadable stamp: all stale.
    const changedBytes = [
      file('native/backup/src/run.rs', 'fn ran() {}'),
      file('native/Cargo.toml', '[workspace]'),
    ];
    const renamed = [
      file('native/backup/src/lib.rs', 'fn run() {}'),
      file('native/Cargo.toml', '[workspace]'),
    ];
    for (const [tree, disk] of [
      [changedBytes, fakeDisk(stamp)],
      [renamed, fakeDisk(stamp)],
      [TREE, fakeDisk(stamp, { exe: false })],
      [TREE, fakeDisk(stamp.slice(0, 63))],
      [TREE, fakeDisk(undefined)],
    ] as const) {
      const idle = fakeRun();
      const stale = await ensureBackupExe({
        root: ROOT,
        run: idle.run,
        cargo: CARGO,
        hashFiles: async () => Promise.resolve(tree),
        disk: disk.disk,
      });
      expect(stale.status).toBe('STALE');
      expect(idle.calls).toEqual([]);
      expect(disk.writes).toEqual([]);
    }

    // Stale with build: cargo build --release --locked in native, then the stamp.
    const build = fakeRun();
    const buildDisk = fakeDisk('0'.repeat(64));
    const built = await ensureBackupExe({
      root: ROOT,
      build: true,
      cargo: CARGO,
      run: build.run,
      hashFiles: async () => Promise.resolve(TREE),
      disk: buildDisk.disk,
    });
    expect(built.status).toBe('BUILT');
    expect(build.calls).toEqual([
      {
        cmd: CARGO.path,
        args: ['build', '--release', '--locked', '--config', REMAP_HOME, '-j', '4'],
        cwd: NATIVE,
      },
    ]);
    expect(buildDisk.writes).toEqual([{ path: STAMP, text: stamp }]);

    // A failed build answers FAIL with its tail and keeps the old stamp.
    const failDisk = fakeDisk('0'.repeat(64));
    const failed = await ensureBackupExe({
      root: ROOT,
      build: true,
      cargo: CARGO,
      run: fakeRun(() => exited(101, 'error[E0425]')).run,
      hashFiles: async () => Promise.resolve(TREE),
      disk: failDisk.disk,
    });
    expect(failed.status).toBe('FAIL');
    expect(failed.detail).toContain('error[E0425]');
    expect(failDisk.writes).toEqual([]);

    // Stale with build and no cargo: did-not-run naming both places, nothing started.
    const nocargo = fakeRun();
    const dnr = await ensureBackupExe({
      root: ROOT,
      build: true,
      cargo: resolveCargo({ env: { USERPROFILE: 'C:\\Users\\u' }, exists: () => false }),
      run: nocargo.run,
      hashFiles: async () => Promise.resolve(TREE),
      disk: fakeDisk(undefined).disk,
    });
    expect(dnr.status).toBe('DID-NOT-RUN');
    expect(dnr.detail.join('\n')).toMatch(/CARGO.*\.cargo\\bin\\cargo\.exe/u);
    expect(nocargo.calls).toEqual([]);
  });
});
