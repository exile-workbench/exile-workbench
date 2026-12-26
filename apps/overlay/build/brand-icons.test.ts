// @layer module. The brand icons come from the one source SVG: every size as a PNG and in the .ico, the small sizes without the grain filter, and a missing source fails naming its path.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { tempFolders } from './fake-vendor.ts';
import { iconSizes, packIco, smallVariant, writeBrandIcons } from './brand-icons.mjs';
import { loadScaledMs } from '@exile-workbench/config/testing';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SOURCE = join(ROOT, 'packages', 'ui', 'brand', 'icon.svg');
const SMALL = join(ROOT, 'packages', 'ui', 'brand', 'icon-small.svg');
const SCRIPT = fileURLToPath(new URL('brand-icons.mjs', import.meta.url));

/** A PNG's signature, width and height (IHDR). */
const pngSize = (png: Buffer): readonly [string, number, number] => [
  png.subarray(1, 4).toString('latin1'),
  png.readUInt32BE(16),
  png.readUInt32BE(20),
];

/** The .ico header and directory: each entry's size and its embedded image. */
const icoEntries = (ico: Buffer): { size: number; png: Buffer }[] => {
  expect([ico.readUInt16LE(0), ico.readUInt16LE(2)]).toEqual([0, 1]);
  return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const at = 6 + i * 16;
    const width = ico.readUInt8(at) === 0 ? 256 : ico.readUInt8(at);
    const length = ico.readUInt32LE(at + 8);
    const offset = ico.readUInt32LE(at + 12);
    return { size: width, png: ico.subarray(offset, offset + length) };
  });
};

describe('brand icons', () => {
  const folders = tempFolders('ew-brand-');
  const tempDir = folders.make;
  afterEach(folders.removeAll);

  it('the source SVG gives a PNG per size and an .ico holding 16, 24, 32, 48, 64, 128 and 256', () => {
    const out = tempDir();
    writeBrandIcons({ source: SOURCE, smallSource: SMALL, outDir: out });
    expect(iconSizes()).toEqual([16, 24, 32, 48, 64, 128, 256]);
    for (const size of iconSizes()) {
      const png = readFileSync(join(out, `icon-${String(size)}.png`));
      expect(pngSize(png), String(size)).toEqual(['PNG', size, size]);
    }
    expect(pngSize(readFileSync(join(out, 'icon.png')))).toEqual(['PNG', 256, 256]);
    const entries = icoEntries(readFileSync(join(out, 'icon.ico')));
    expect(entries.map((e) => e.size)).toEqual(iconSizes());
    expect(entries.map((e) => pngSize(e.png))).toEqual(
      iconSizes().map((size) => ['PNG', size, size]),
    );
  });

  it('the small variant drops every filter reference and keeps the rest of a style, and the source has one to drop', () => {
    const svg = readFileSync(SOURCE, 'utf8');
    expect(svg).toMatch(/filter\s*:\s*url\(/);
    const small = smallVariant(
      `${svg}<g filter="url(#grain)"/><g style="opacity:1;filter:url(#x);fill:red"/>`,
    );
    expect(small).not.toMatch(/url\(#grain\)|url\(#x\)/);
    expect(small).toContain('opacity:1;fill:red');
  });

  it('a missing source throws naming its path, and the CLI exits 1 naming it', () => {
    const out = tempDir();
    const missing = join(out, 'nope.svg');
    expect(() => {
      writeBrandIcons({ source: missing, smallSource: SMALL, outDir: out });
    }).toThrow(missing);
    expect(existsSync(join(out, 'icon.ico'))).toBe(false);
    const run = spawnSync(process.execPath, [SCRIPT, '--root', out], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: loadScaledMs(60_000),
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(join(out, 'packages', 'ui', 'brand', 'icon.svg'));
  });

  // The full seal reads as a dark blob on a dark taskbar at 16 px.
  it('16, 24 and 32 render from icon-small.svg and 48 up from icon.svg, and a missing small source throws naming its path', () => {
    const own = tempDir();
    writeBrandIcons({ source: SOURCE, smallSource: SMALL, outDir: own });
    const full = tempDir();
    writeBrandIcons({ source: SOURCE, smallSource: SOURCE, outDir: full });
    const same = iconSizes().map((size) =>
      readFileSync(join(own, `icon-${String(size)}.png`)).equals(
        readFileSync(join(full, `icon-${String(size)}.png`)),
      ),
    );
    expect(same).toEqual([false, false, false, true, true, true, true]);

    // A small source that does not render is named, not icon.svg (review W3).
    const broken = join(own, 'broken-small.svg');
    writeFileSync(broken, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 0">');
    expect(() => {
      writeBrandIcons({ source: SOURCE, smallSource: broken, outDir: own });
    }).toThrow(`${broken} did not render`);

    const missing = join(own, 'nope-small.svg');
    expect(() => {
      writeBrandIcons({ source: SOURCE, smallSource: missing, outDir: own });
    }).toThrow(missing);
  });

  it('packIco refuses an empty list and a size over 256', () => {
    expect(() => packIco([])).toThrow('no image');
    expect(() => packIco([{ size: 512, png: Buffer.alloc(0) }])).toThrow('512');
  });
});
