// The brand icons from packages/ui/brand/: a PNG per size and a multi-size icon.ico into .build/brand/, rasterised by
// resvg. 48 px up from icon.svg; 16, 24 and 32 from icon-small.svg, the same seal with a light rim and glyph that reads
// on a dark taskbar. Sizes under 40 px render with every filter dropped: the grain turns to noise there.
// Usage: node apps/overlay/build/brand-icons.mjs [--root <dir>]. Exit 0 written, 1 the source is missing or bad, 2 did not run.
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import console from 'node:console';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseArgs } from 'node:util';
import { Resvg } from '@resvg/resvg-js';

/** Every size the .ico carries and a PNG is written for. */
export const iconSizes = () => [16, 24, 32, 48, 64, 128, 256];
// The source SVG's own @media cut-off for its grain filter.
const GRAIN_MIN_PX = 40;

class Refusal extends Error {}
class DidNotRun extends Error {}

/** The source SVG, from the repo root. @param {string} root */
export const sourceOf = (root) => join(root, 'packages', 'ui', 'brand', 'icon.svg');

/** The small-size source (16, 24, 32: the tray and the small .ico frames), from the repo root. @param {string} root */
export const smallSourceOf = (root) => join(root, 'packages', 'ui', 'brand', 'icon-small.svg');

/** @param {string} path */
const readSource = (path) => {
  if (!existsSync(path)) {
    throw new Refusal(`the brand source ${path} is missing`);
  }
  return readFileSync(path, 'utf8');
};

/** The SVG with every filter reference removed: a `filter="url(...)"` attribute and a `filter:url(...)` declaration. @param {string} svg */
export const smallVariant = (svg) =>
  svg.replaceAll(/\sfilter="url\([^)]*\)"/g, '').replaceAll(/filter\s*:\s*url\([^)]*\)\s*;?/g, '');

/** @param {string} svg @param {number} size */
const renderPng = (svg, size) =>
  new Resvg(size < GRAIN_MIN_PX ? smallVariant(svg) : svg, {
    fitTo: { mode: 'width', value: size },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();

/**
 * An .ico of PNG images (the Vista+ form, which Windows, Electron's nativeImage and resedit read).
 * @param {readonly { readonly size: number, readonly png: Buffer }[]} images
 */
export const packIco = (images) => {
  if (images.length === 0) {
    throw new Refusal('packIco: no image');
  }
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    if (size < 1 || size > 256) {
      throw new Refusal(`packIco: size ${String(size)} is outside 1..256`);
    }
    const at = 6 + i * 16;
    // 256 is written as 0: the field is one byte.
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.png)]);
};

/**
 * Writes icon-<size>.png per size, icon.png (256) and icon.ico into `outDir`; sizes under 40 px come from `smallSource`.
 * @param {{ readonly source: string, readonly smallSource: string, readonly outDir: string }} paths
 */
export const writeBrandIcons = ({ source, smallSource, outDir }) => {
  const svg = readSource(source);
  const small = readSource(smallSource);
  /** @type {{ size: number, png: Buffer }[]} */
  const images = iconSizes().map((size) => {
    const [text, path] = size < GRAIN_MIN_PX ? [small, smallSource] : [svg, source];
    try {
      return { size, png: renderPng(text, size) };
    } catch (error) {
      throw new Refusal(
        `${path} did not render: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  });
  mkdirSync(outDir, { recursive: true });
  for (const { size, png } of images) {
    writeFileSync(join(outDir, `icon-${String(size)}.png`), png);
  }
  writeFileSync(join(outDir, 'icon.png'), images.at(-1)?.png ?? Buffer.alloc(0));
  writeFileSync(join(outDir, 'icon.ico'), packIco(images));
};

/** The --root argument, else the repo this file lives in. */
const rootArg = () => {
  try {
    const { values } = parseArgs({ options: { root: { type: 'string' } } });
    return resolve(values.root ?? fileURLToPath(new URL('../../../', import.meta.url)));
  } catch (error) {
    throw new DidNotRun(error instanceof Error ? error.message : String(error), { cause: error });
  }
};

/** @param {unknown} error */
const exitCodeOf = (error) => {
  if (error instanceof Refusal) {
    console.error(`brand-icons: ${error.message}`);
    return 1;
  }
  if (error instanceof DidNotRun) {
    console.error(`brand-icons: did not run: ${error.message}`);
    return 2;
  }
  throw error;
};

const main = () => {
  try {
    const root = rootArg();
    const outDir = join(root, '.build', 'brand');
    writeBrandIcons({ source: sourceOf(root), smallSource: smallSourceOf(root), outDir });
    console.log(`brand-icons: ${String(iconSizes().length)} sizes -> ${outDir}`);
    return 0;
  } catch (error) {
    return exitCodeOf(error);
  }
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
