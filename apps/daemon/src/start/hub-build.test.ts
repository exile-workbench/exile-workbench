// @layer module. S14 AC1, R2: the Hub build listing over a temp folder: documents split at their one placeholder, assets by an allow-list of extensions, every refusal naming the file.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports -- the test plants a build folder in a temp dir
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFsAdapter } from '../adapters/fs.ts';
import { PLACEHOLDER, readHubBuild } from './hub-build.ts';

// The refusal case writes and reads a 32 MiB asset: under a loaded gate that alone passes vitest's 5000 ms default.
const PLANT_TIMEOUT_MS = 30_000;

// Values a test made, handed back once to the afterEach that disposes of them.
const createHeld = <T>(): { readonly add: (item: T) => void; readonly take: () => T[] } => {
  const items: T[] = [];
  return {
    add: (item) => {
      items.push(item);
    },
    take: () => items.splice(0),
  };
};
const made = createHeld<string>();
const plant = (files: Readonly<Record<string, string | Buffer>>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'ew-hub-build-'));
  made.add(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
};

afterEach(() => {
  for (const dir of made.take()) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

const page = (title: string): string =>
  `<!doctype html><html><head>${PLACEHOLDER}<title>${title}</title></head><body></body></html>`;

const GOOD = {
  'index.html': page('Hub'),
  'launcher.html': page('Launcher'),
  'assets/a.js': 'console.log(1)',
  'assets/b.css': 'body{}',
} as const;

describe('readHubBuild', () => {
  it('a folder with index.html and launcher.html holding one placeholder each and assets a.js and b.css answers documents /hub/ and /hub/launcher.html and both assets with their content types', async () => {
    const listing = await readHubBuild(plant(GOOD), createFsAdapter());
    expect(listing.ok).toBe(true);
    if (!listing.ok) {
      return;
    }
    expect([...listing.value.documents.keys()].sort(byCodeUnit)).toEqual([
      '/hub/',
      '/hub/launcher.html',
    ]);
    const index = listing.value.documents.get('/hub/');
    expect(index?.head).toBe('<!doctype html><html><head>');
    expect(index?.tail).toBe('<title>Hub</title></head><body></body></html>');
    expect([...listing.value.assets.keys()].sort(byCodeUnit)).toEqual([
      '/hub/assets/a.js',
      '/hub/assets/b.css',
    ]);
    expect(listing.value.assets.get('/hub/assets/a.js')?.type).toBe(
      'text/javascript; charset=utf-8',
    );
    expect(listing.value.assets.get('/hub/assets/b.css')?.type).toBe('text/css; charset=utf-8');
    expect(listing.value.assets.get('/hub/assets/a.js')?.bytes.toString('utf8')).toBe(
      'console.log(1)',
    );
  });

  it(
    'refuses an absent folder, 0 or 2 placeholders, a .map asset, a subfolder under assets and a total over 32 MiB, naming the file',
    async () => {
      const fs = createFsAdapter();
      const refusal = async (dir: string): Promise<string> => {
        const listing = await readHubBuild(dir, fs);
        return listing.ok ? 'accepted' : listing.error;
      };

      expect(await refusal(join(tmpdir(), 'ew-no-such-hub-build'))).toMatch(/not built/u);
      expect(await refusal(plant({ ...GOOD, 'index.html': '<html></html>' }))).toMatch(
        /index\.html.*0 placeholders/u,
      );
      expect(await refusal(plant({ ...GOOD, 'index.html': `${page('a')}${PLACEHOLDER}` }))).toMatch(
        /index\.html.*2 placeholders/u,
      );
      expect(await refusal(plant({ ...GOOD, 'assets/a.js.map': '{}' }))).toMatch(/a\.js\.map/u);
      expect(await refusal(plant({ ...GOOD, 'assets/sub/c.js': '' }))).toMatch(/assets\/sub/u);
      expect(
        await refusal(plant({ ...GOOD, 'assets/big.png': Buffer.alloc(32 * 1024 * 1024) })),
      ).toMatch(/32 MiB/u);
      expect(await refusal(plant({ 'launcher.html': page('x') }))).toMatch(/index\.html/u);
    },
    PLANT_TIMEOUT_MS,
  );
});
