// @layer module. A branded copy of a real exe (this node.exe) carries the brand name in FileDescription and ProductName and the .ico's seven images as its main icon; brandInstall refuses a missing input naming it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import * as ResEdit from 'resedit';
import { afterEach, describe, expect, it } from 'vitest';
import { tempFolders } from './fake-vendor.ts';
import { brandExe, brandInstall } from './brand-exes.mjs';
import { writeBrandIcons } from './brand-icons.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

describe('brand exes', () => {
  const folders = tempFolders('ew-brand-');
  const tempDir = folders.make;
  afterEach(folders.removeAll);

  it("a branded node.exe names the brand in every string table and holds the .ico's images as its first icon group", () => {
    const out = tempDir();
    writeBrandIcons({
      source: join(ROOT, 'packages', 'ui', 'brand', 'icon.svg'),
      smallSource: join(ROOT, 'packages', 'ui', 'brand', 'icon-small.svg'),
      outDir: out,
    });
    const branded = brandExe({
      exe: readFileSync(process.execPath),
      ico: readFileSync(join(out, 'icon.ico')),
      name: 'Exile Workbench daemon',
    });
    const res = ResEdit.NtExecutableResource.from(
      ResEdit.NtExecutable.from(branded, { ignoreCert: true }),
    );
    const [version] = ResEdit.Resource.VersionInfo.fromEntries(res.entries);
    const langs = version?.getAllLanguagesForStringValues() ?? [];
    expect(langs.length).toBeGreaterThan(0);
    for (const lang of langs) {
      expect(version?.getStringValues(lang)).toMatchObject({
        FileDescription: 'Exile Workbench daemon',
        ProductName: 'Exile Workbench daemon',
      });
    }
    const [group] = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries);
    expect(group?.icons.map((icon) => (icon.width === 0 ? 256 : icon.width))).toEqual([
      16, 24, 32, 48, 64, 128, 256,
    ]);
  });

  it('brandInstall refuses a missing icon naming its path', () => {
    const root = tempDir();
    expect(() => brandInstall({ root, electronExe: process.execPath })).toThrow(
      join(root, '.build', 'brand', 'icon.ico'),
    );
  });
});
