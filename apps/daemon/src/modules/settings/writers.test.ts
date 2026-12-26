// @layer module. S16 AC8, R2: `settingsFile.update` is called only under modules/settings, the one writer of settings.json; a planted call elsewhere fails naming its file.
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports -- AC8 scans the daemon's own sources, no fixture
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'; // eslint-disable-line no-restricted-imports -- AC8 plants a call in a temp tree
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const DAEMON_SRC = join(import.meta.dirname, '..', '..');
const WRITER_FOLDER = 'modules/settings/';
// `settingsFile.update` and `.settingsFile` member calls of `update`, spaces and line breaks between the parts included.
const UPDATE_CALL =
  /\bsettingsFile\s*(?:\?\.|\.)\s*update\b|\bsettingsFile\s*\[\s*['"`]update['"`]\s*\]/g;

const sources = (root: string): readonly string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => /\.[mc]?ts$/.test(path))
    .toSorted((a, b) => (a < b ? -1 : Number(a > b)));

/** Every call outside the writer folder, as `<file>:<line>`. */
const writersOutside = (root: string): readonly string[] =>
  sources(root).flatMap((file) => {
    if (file.startsWith(WRITER_FOLDER)) {
      return [];
    }
    const text = readFileSync(join(root, file), 'utf8');
    return [...text.matchAll(UPDATE_CALL)].map(
      (match) => `${file}:${String(text.slice(0, match.index).split('\n').length)}`,
    );
  });

describe('settings writers', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('settingsFile.update appears only under modules/settings and a planted call elsewhere fails naming the file', async () => {
    const files = sources(DAEMON_SRC);
    expect(files).toEqual(expect.arrayContaining(['compose.ts', 'modules/settings/index.ts']));
    expect(writersOutside(DAEMON_SRC)).toEqual([]);

    const planted = await mkdtemp(join(tmpdir(), 'ew-settings-writers-'));
    dirs.push(planted);
    await mkdir(join(planted, 'modules', 'price'), { recursive: true });
    await mkdir(join(planted, 'modules', 'settings'), { recursive: true });
    await writeFile(
      join(planted, 'modules', 'price', 'sneak.ts'),
      "const a = 1;\nawait ctx.settingsFile\n  .update('price', {});\nctx.settingsFile?.update('x', {});\n",
    );
    await writeFile(
      join(planted, 'modules', 'settings', 'routes.ts'),
      "await ctx.settingsFile.update('price', {});\n",
    );
    expect(writersOutside(planted)).toEqual([
      'modules/price/sneak.ts:2',
      'modules/price/sneak.ts:4',
    ]);
  });
});
