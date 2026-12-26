// @layer unit. S9 R46, R47, AC68: the cargo legs are default-deny (include targets, native-test imports, a missing manifest, a cargo that cannot start, a build with no exe), all through fakes.
import { describe, expect, it } from 'vitest';
import {
  FIXTURE_READERS,
  cargoLegsNeeded,
  ensureBackupExe,
  includeTargets,
  nativeBuild,
  nativeIncludes,
  nativeTestsNeeded,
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
const CARGO = { ok: true, path: 'C:\\cargo\\cargo.exe' } as const;
const KNOWN = { ok: true, paths: [] } as const;
const CRATE = { manifest: true, dir: true } as const;
/** A complete change list: no include target, no native test picked, the crate present. */
const KNOWN_SEL = { includes: KNOWN, vitestPicked: [], crate: CRATE } as const;
const exited = (code: number | null, stdout = ''): Run => ({
  code,
  signal: null,
  error: undefined,
  stdout,
  stderr: '',
});
const fakeRun = (answer: (c: Call) => Run = () => exited(0)) => {
  const calls: Call[] = [];
  const run = async (cmd: string, args: readonly string[], cwd: string): Promise<Run> => {
    const call = { cmd, args, cwd };
    calls.push(call);
    return Promise.resolve(answer(call));
  };
  return { run, calls };
};
const statuses = (legs: readonly { leg: string; status: string }[]) =>
  legs.map((l) => `${l.leg}:${l.status}`);
const TREE = [
  { path: 'native/Cargo.toml', bytes: new TextEncoder().encode('[workspace]') },
] as const;
/** A disk holding only the `there` programs; records writes. */
const diskWith = (there: readonly string[]) => {
  const writes: { path: string; text: string }[] = [];
  return {
    writes,
    disk: {
      exists: (path: string) => there.some((name) => path.endsWith(name)),
      read: () => undefined,
      write: (path: string, text: string) => {
        writes.push({ path, text });
      },
    },
  };
};

const ALL_PASS = Object.freeze([
  'cargo-fmt:PASS',
  'cargo-clippy:PASS',
  'cargo-test:PASS',
  'cargo-deny:PASS',
  'native-tests:PASS',
]);
const CONTRACT = 'packages/contracts/src/backup/program-output.ts';
const FIVE = (status: string) => Array.from({ length: 5 }, () => status);

describe('cargo legs vitest runner', () => {
  it('native-tests starts vitest through vitestRun (the gate env with its factor), the cargo legs through run', async () => {
    const cargo = fakeRun();
    const vitest = fakeRun();

    const legs = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: cargo.run,
      vitestRun: vitest.run,
      touched: ['native\\backup\\src\\run.rs'],
      full: false,
      ...KNOWN_SEL,
    });

    expect(legs.at(-1)?.status).toBe('PASS');
    expect(cargo.calls.map((c) => c.args[0])).toEqual(['fmt', 'clippy', 'test', 'deny']);
    expect(vitest.calls.map((c) => c.args.slice(1, 2))).toEqual([['run']]);
  });
});

describe('the native build of the full run', () => {
  const runWith = async (status: 'FRESH' | 'BUILT' | 'STALE' | 'FAIL' | 'DID-NOT-RUN') => {
    const cargo = fakeRun();
    const vitest = fakeRun();
    const legs = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: cargo.run,
      vitestRun: vitest.run,
      nativeLeg: nativeBuild(ROOT, async ({ root, build }) => {
        // After the four cargo legs, never beside one.
        expect([root, build, cargo.calls.length]).toEqual([ROOT, true, 4]);
        return Promise.resolve({ status, exe: '', detail: ['error: linking failed'] });
      }),
      touched: [],
      full: true,
      ...KNOWN_SEL,
    });
    expect(vitest.calls).toEqual([]);
    return legs.at(-1);
  };

  it('stands in for native-tests after the cargo legs and passes on a built or a fresh program alone', async () => {
    expect(await runWith('FRESH')).toMatchObject({ leg: 'native-build', status: 'PASS' });
    expect(await runWith('BUILT')).toMatchObject({ leg: 'native-build', status: 'PASS' });
    expect(await runWith('STALE')).toMatchObject({ status: 'DID-NOT-RUN' });
    expect(await runWith('DID-NOT-RUN')).toMatchObject({ status: 'DID-NOT-RUN' });
    const failed = await runWith('FAIL');
    expect(failed).toMatchObject({ leg: 'native-build', status: 'FAIL' });
    expect(failed?.detail).toContain('error: linking failed');
  });
});

describe('cargo legs default-deny', () => {
  it('a change only to a file the crate pulls in through include_str! runs the cargo legs, includeTargets resolves each literal against its .rs file, and a non-literal include or an unreadable crate is an unknown list that runs them', async () => {
    const legs = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: fakeRun().run,
      touched: [CONTRACT],
      full: false,
      ...KNOWN_SEL,
      includes: { ok: true, paths: [CONTRACT] },
    });
    expect(statuses(legs)).toEqual(ALL_PASS);

    // The literal may sit on the line after the macro, as in output.rs.
    expect(
      includeTargets([
        {
          path: 'native/backup/src/output.rs',
          text: `const S: &str =\n        include_str!("../../../${CONTRACT}");`,
        },
        {
          path: 'native\\backup\\tests\\sqlite.rs',
          text: 'include_bytes!( "../../../packages/contracts/fixtures/backup/sqlite.json" )',
        },
        { path: 'native/backup/src/lib.rs', text: 'fn main() {}' },
      ]),
    ).toEqual({
      ok: true,
      paths: [CONTRACT, 'packages/contracts/fixtures/backup/sqlite.json'],
    });
    // A raw string, a concat!, an absolute or an outside-the-repo target: the list is unknown.
    // Every delimiter and spacing rustc accepts names the same target.
    for (const text of [
      'include_str!["../../../a.ts"]',
      'include_str!{"../../../a.ts"}',
      'include_str !( "../../../a.ts" )',
      'include_bytes! ["../../../a.ts"]',
    ]) {
      expect(includeTargets([{ path: 'native/backup/src/a.rs', text }]), text).toEqual({
        ok: true,
        paths: ['a.ts'],
      });
    }
    for (const text of [
      'include_str!(r"../x.ts")',
      'include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/x.ts"))',
      'include!("C:/x.rs")',
      'include_str!("../../../../outside.ts")',
      '#[path = "../../../packages/shared/m.rs"] mod m;',
      '#![path = "x.rs"]',
    ]) {
      const unknown = includeTargets([{ path: 'native/backup/src/a.rs', text }]);
      expect(unknown.ok, text).toBe(false);
      expect(cargoLegsNeeded({ touched: ['docs/a.md'], full: false, includes: unknown })).toBe(
        true,
      );
    }
    const unreadable = nativeIncludes(ROOT, () => {
      throw new Error('EACCES');
    });
    expect(unreadable.ok).toBe(false);
    expect(nativeIncludes(ROOT, () => [])).toEqual({ ok: true, paths: [] });
  });

  it('native-tests run when vitest --changed picked a native test (an edit to a file one imports) or the pick is unknown, and an unrelated pick runs none', async () => {
    const picked = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: fakeRun().run,
      touched: ['apps/daemon/tsdown.config.ts'],
      full: false,
      ...KNOWN_SEL,
      vitestPicked: [
        'apps/daemon/test/bundle.e2e.test.ts',
        'apps/daemon/test/backup-exe.e2e.test.ts',
      ],
    });
    expect(statuses(picked)).toEqual([
      'cargo-fmt:SKIP',
      'cargo-clippy:SKIP',
      'cargo-test:SKIP',
      'cargo-deny:SKIP',
      'native-tests:PASS',
    ]);
    const store = ['apps/daemon/src/start/store.ts'];
    expect(nativeTestsNeeded({ touched: store, full: false, includes: KNOWN })).toBe(true);
    expect(
      nativeTestsNeeded({
        touched: store,
        full: false,
        includes: KNOWN,
        vitestPicked: ['apps/daemon/test/bundle.e2e.test.ts'],
      }),
    ).toBe(false);
  });

  it('a needed leg with native/Cargo.toml missing is FAIL and starts nothing, a full run over a tree with no native/ is SKIP, and an unneeded leg stays SKIP', async () => {
    const none = fakeRun();
    const base = { root: ROOT, cargo: CARGO, run: none.run, ...KNOWN_SEL } as const;
    const missing = await runCargoLegs({
      ...base,
      touched: ['native/backup/src/run.rs'],
      full: false,
      crate: { manifest: false, dir: false },
    });
    expect(missing.map((l) => l.status)).toEqual(FIVE('FAIL'));
    expect(missing[0]?.detail.join(' ')).toContain('native/Cargo.toml');
    const dir = await runCargoLegs({
      ...base,
      touched: [],
      full: true,
      crate: { manifest: false, dir: true },
    });
    expect(dir.map((l) => l.status)).toEqual(FIVE('FAIL'));
    const noCrate = await runCargoLegs({
      ...base,
      touched: [],
      full: true,
      crate: { manifest: false, dir: false },
    });
    expect(noCrate.map((l) => l.status)).toEqual(FIVE('SKIP'));
    const unneeded = await runCargoLegs({
      ...base,
      touched: ['docs/a.md'],
      full: false,
      crate: { manifest: false, dir: true },
    });
    expect(unneeded.map((l) => l.status)).toEqual(FIVE('SKIP'));
    expect(none.calls).toEqual([]);
  });

  it('nothing touched on an affected run is SKIP (AC68) and no touched list is did-not-run', async () => {
    const idle = fakeRun();
    const base = { root: ROOT, cargo: CARGO, run: idle.run, full: false, ...KNOWN_SEL } as const;
    const clean = await runCargoLegs({ ...base, touched: [] });
    expect(clean.map((l) => l.status)).toEqual(FIVE('SKIP'));
    const unknown = await runCargoLegs({
      ...base,
      // @ts-expect-error -- a caller that hands no touched list at all
      touched: undefined,
    });
    expect(unknown.map((l) => l.status)).toEqual(FIVE('DID-NOT-RUN'));
    expect(idle.calls).toEqual([]);
  });

  it('a touched pob fixture runs the cargo legs and selects its vitest reader (S40 D-S40-7)', () => {
    const touched = ['packages/contracts/fixtures/pob/run.json'];
    expect(cargoLegsNeeded({ touched, full: false, includes: KNOWN })).toBe(true);
    expect(FIXTURE_READERS['packages/contracts/fixtures/pob/']).toEqual([
      'packages/contracts/src/pob/pob.test.ts',
    ]);
  });

  it('a cargo that cannot start (a negative errno exit, a missing subcommand) is did-not-run, never FAIL', async () => {
    const legs = await runCargoLegs({
      root: ROOT,
      cargo: CARGO,
      run: fakeRun((c) =>
        c.args[0] === 'deny'
          ? exited(101, 'error: no such command: `deny`\n\nhelp: view all installed commands')
          : exited(-4058),
      ).run,
      touched: [],
      full: true,
      ...KNOWN_SEL,
    });
    expect(statuses(legs).slice(0, 4)).toEqual([
      'cargo-fmt:DID-NOT-RUN',
      'cargo-clippy:DID-NOT-RUN',
      'cargo-test:DID-NOT-RUN',
      'cargo-deny:DID-NOT-RUN',
    ]);
  });

  it('a build that exits 0 without one of the three programs is FAIL naming it and writes no stamp', async () => {
    const cases = [
      { there: [], missing: 'ew-backup.exe, ew-vision.exe, ew-pob.exe' },
      { there: ['ew-backup.exe', 'ew-pob.exe'], missing: 'ew-vision.exe' },
      { there: ['ew-vision.exe', 'ew-pob.exe'], missing: 'ew-backup.exe' },
      { there: ['ew-backup.exe', 'ew-vision.exe'], missing: 'ew-pob.exe' },
    ];
    for (const { there, missing } of cases) {
      const disk = diskWith(there);
      const answer = await ensureBackupExe({
        root: ROOT,
        build: true,
        cargo: CARGO,
        run: fakeRun().run,
        hashFiles: async () => Promise.resolve(TREE),
        disk: disk.disk,
      });
      expect(answer.status).toBe('FAIL');
      expect(answer.detail.join(' ')).toContain(`left no ${missing} in `);
      expect(disk.writes).toEqual([]);
    }
  });
});
