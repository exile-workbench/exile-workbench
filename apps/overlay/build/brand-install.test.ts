// @layer budget (copies the 94 MB pinned node several times and runs it: over the module cap by the copies and processes).
// brandInstall on a throwaway root: the pinned node is verified first, the branded daemon copy runs as its source does, the Electron copy is branded, an unchanged run rewrites nothing, a stale stamp re-brands, and a running copy fails the build naming the file in use while the old copy stays.
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScaledMs } from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import * as ResEdit from 'resedit';
import { afterEach, describe, expect, it } from 'vitest';
import { brandInstall } from './brand-exes.mjs';
import { packIco, writeBrandIcons } from './brand-icons.mjs';
import { tempFolders } from './fake-vendor.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const PINNED_NODE = join(REPO, 'tools', 'node', 'node.exe');

// Each test copies, hashes and rewrites the 94 MB pinned node several times: 1.7 s alone at most, 6 s with the run
// held to 0.3 of a core, past vitest's 5 s default, which the gate's single-thread calibration does not stretch for a
// parallel run's load (11.12.2026, a whole run timed out at 5200 ms). So each test states its bound on that real work.
const BRAND_MAX_MS = loadScaledMs(20_000);

/** A root with fetch-node.mjs, the pinned node and its pin, the brand icons and a stand-in Electron dist (the pinned node renamed). */
const fixtureRoot = (root: string): { electronExe: string } => {
  mkdirSync(join(root, 'scripts'), { recursive: true });
  copyFileSync(join(REPO, 'scripts', 'fetch-node.mjs'), join(root, 'scripts', 'fetch-node.mjs'));
  cpSync(join(REPO, 'tools', 'node'), join(root, 'tools', 'node'), { recursive: true });
  writeBrandIcons({
    source: join(REPO, 'packages', 'ui', 'brand', 'icon.svg'),
    smallSource: join(REPO, 'packages', 'ui', 'brand', 'icon-small.svg'),
    outDir: join(root, '.build', 'brand'),
  });
  const dist = join(root, 'electron', 'dist');
  mkdirSync(join(dist, 'resources'), { recursive: true });
  writeFileSync(join(dist, 'version'), '42.0.0');
  writeFileSync(join(dist, 'resources', 'app.txt'), 'resource');
  copyFileSync(PINNED_NODE, join(dist, 'electron.exe'));
  return { electronExe: join(dist, 'electron.exe') };
};

const paths = (root: string) => ({
  electronExe: join(root, '.build', 'bin', 'electron', 'exile-workbench.exe'),
  marker: join(root, '.build', 'bin', 'electron', '.ew-brand.json'),
  daemonExe: join(root, '.build', 'bin', 'exile-workbench-daemon.exe'),
  stamp: join(root, '.build', 'bin', 'exile-workbench-daemon.json'),
  pin: join(root, 'tools', 'node', 'node.sha256'),
});

const versionStrings = (exe: string): Record<string, string>[] => {
  const res = ResEdit.NtExecutableResource.from(
    ResEdit.NtExecutable.from(readFileSync(exe), { ignoreCert: true }),
  );
  const [version] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
  return (version?.getAllLanguagesForStringValues() ?? []).map((lang) =>
    version === undefined ? {} : version.getStringValues(lang),
  );
};

const nodeVersion = (exe: string): string =>
  spawnSync(exe, ['-p', 'process.version'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
  }).stdout.trim();

const stampSource = (stamp: string): unknown => {
  const parsed = parseJsonText(readFileSync(stamp, 'utf8'));
  return parsed.ok && typeof parsed.value === 'object' && parsed.value !== null
    ? Reflect.get(parsed.value, 'source')
    : undefined;
};

/** A long-running process of `exe`, so Windows holds the file open; killed by the returned stop. */
const running = (exe: string): (() => Promise<void>) => {
  const child = spawn(exe, ['-e', 'setTimeout(() => {}, 60000)'], {
    windowsHide: true,
    stdio: 'ignore',
  });
  child.on('error', () => undefined);
  return async () => {
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  };
};

/** A different valid icon, so the stamps no longer match. */
const changeIcon = (root: string): void => {
  const png = readFileSync(join(root, '.build', 'brand', 'icon-16.png'));
  writeFileSync(join(root, '.build', 'brand', 'icon.ico'), packIco([{ size: 16, png }]));
};

describe('brandInstall', () => {
  const folders = tempFolders('ew-brand-install-');
  afterEach(folders.removeAll);

  it(
    'brands both copies: the daemon copy prints the source node version, the Electron copy is "Exile Workbench" beside its resources, the stamp records the pin',
    () => {
      const root = folders.make();
      const { electronExe } = fixtureRoot(root);
      brandInstall({ root, electronExe });
      const p = paths(root);
      expect(nodeVersion(p.daemonExe)).toBe(nodeVersion(PINNED_NODE));
      expect(nodeVersion(PINNED_NODE)).toMatch(/^v\d+\.\d+\.\d+$/);
      expect(versionStrings(p.daemonExe)[0]).toMatchObject({
        FileDescription: 'Exile Workbench daemon',
      });
      expect(versionStrings(p.electronExe)[0]).toMatchObject({
        FileDescription: 'Exile Workbench',
        ProductName: 'Exile Workbench',
      });
      expect(
        readFileSync(join(root, '.build', 'bin', 'electron', 'resources', 'app.txt'), 'utf8'),
      ).toBe('resource');
      expect(existsSync(join(root, '.build', 'bin', 'electron', 'electron.exe'))).toBe(false);
      expect(existsSync(p.marker)).toBe(true);
      expect(stampSource(p.stamp)).toBe(readFileSync(p.pin, 'ascii').trim());
    },
    BRAND_MAX_MS,
  );

  it(
    'a second run with nothing changed rewrites neither exe nor the marker',
    () => {
      const root = folders.make();
      const { electronExe } = fixtureRoot(root);
      brandInstall({ root, electronExe });
      const p = paths(root);
      const before = [p.electronExe, p.marker, p.daemonExe, p.stamp].map(
        (f) => statSync(f).mtimeMs,
      );
      brandInstall({ root, electronExe });
      expect(
        [p.electronExe, p.marker, p.daemonExe, p.stamp].map((f) => statSync(f).mtimeMs),
      ).toEqual(before);
    },
    BRAND_MAX_MS,
  );

  it(
    'a stamp recording another source than the pin re-brands the daemon copy',
    () => {
      const root = folders.make();
      const { electronExe } = fixtureRoot(root);
      brandInstall({ root, electronExe });
      const p = paths(root);
      writeFileSync(p.stamp, JSON.stringify({ source: 'c'.repeat(64), ico: 'd'.repeat(64) }));
      brandInstall({ root, electronExe });
      expect(stampSource(p.stamp)).toBe(readFileSync(p.pin, 'ascii').trim());
    },
    BRAND_MAX_MS,
  );

  it(
    'a node.exe that differs from the pin is refused by fetch-node --verify before any copy is written',
    () => {
      const root = folders.make();
      const { electronExe } = fixtureRoot(root);
      writeFileSync(paths(root).pin, 'b'.repeat(64));
      expect(() => brandInstall({ root, electronExe })).toThrow('sha256 mismatch');
      expect(existsSync(join(root, '.build', 'bin'))).toBe(false);
    },
    BRAND_MAX_MS,
  );

  it(
    'a running daemon copy with a changed icon fails naming the file in use, and the old copy stays',
    async () => {
      const root = folders.make();
      const { electronExe } = fixtureRoot(root);
      brandInstall({ root, electronExe });
      const p = paths(root);
      const old = readFileSync(p.daemonExe);
      const stop = running(p.daemonExe);
      try {
        changeIcon(root);
        expect(() => brandInstall({ root, electronExe })).toThrow(
          /exile-workbench-daemon\.exe is in use/,
        );
        expect(readFileSync(p.daemonExe).equals(old)).toBe(true);
      } finally {
        await stop();
      }
    },
    BRAND_MAX_MS,
  );

  it(
    'a running Electron copy with a changed icon fails naming its folder in use, and the old copy stays',
    async () => {
      const root = folders.make();
      const { electronExe } = fixtureRoot(root);
      brandInstall({ root, electronExe });
      const p = paths(root);
      const old = readFileSync(p.electronExe);
      const stop = running(p.electronExe);
      try {
        changeIcon(root);
        expect(() => brandInstall({ root, electronExe })).toThrow(/in use/);
        expect(readFileSync(p.electronExe).equals(old)).toBe(true);
      } finally {
        await stop();
      }
    },
    BRAND_MAX_MS,
  );
});
