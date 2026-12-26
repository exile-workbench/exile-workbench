// The child process: `measure.ts <build id>` loads one build in PoB and prints its measurement as JSON; `measure.ts make <recipe> <file>` writes the build that `lua/<recipe>.lua` makes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';
import { bootFile, openLua } from '@exile-workbench/pob/lua-host';
import { toLua } from '@exile-workbench/pob/lua-literal';
import { corpusBuilds, type CorpusBuild } from './builds.ts';

const lua = (name: string): Buffer => readFileSync(join(import.meta.dirname, 'lua', name));
const inRepo = (path: string): string => resolve(import.meta.dirname, '../../..', path);

// An export code is zlib over URL-safe base64, on the first line of a recorded file.
const buildXml = (path: string): Buffer => {
  const raw = readFileSync(path);
  const text = raw.toString('latin1');
  return text.trimStart().startsWith('<')
    ? raw
    : inflateSync(Buffer.from(text.split('\n', 1)[0] ?? '', 'base64url'));
};

const started = (vendor: CorpusBuild['vendor']) => {
  const host = openLua(inRepo(join('vendor', vendor)));
  host.run(readFileSync(bootFile()), 'boot.lua');
  return host;
};

const measure = (id: string): string => {
  const build = corpusBuilds().find((b) => b.id === id);
  if (build === undefined) {
    throw new Error(`no corpus build ${id}`);
  }
  const host = started(build.vendor);
  host.setGlobal('EW_XML', buildXml(inRepo(build.file)));
  host.setGlobal('EW_CASES', Buffer.from(toLua(build.cases)));
  if (build.whatIfOf === undefined) {
    host.setGlobal('EW_STILL', Buffer.from(toLua(build.still ?? {})));
  }
  return host.run(lua('measure.lua'), 'measure.lua').toString();
};

const main = ([what = '', recipe, file]: readonly string[]): 0 => {
  if (what !== 'make') {
    process.stdout.write(measure(what));
    return 0;
  }
  if (recipe === undefined || file === undefined) {
    throw new Error('make takes a recipe name and the file to write');
  }
  const target = resolve(file);
  const script = `${recipe}.lua`;
  writeFileSync(target, `${started('pob2').run(lua(script), script).toString()}\n`);
  return 0;
};

process.exitCode = main(process.argv.slice(2));
