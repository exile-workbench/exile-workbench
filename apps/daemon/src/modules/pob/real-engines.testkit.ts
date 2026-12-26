// Test kit: Path of Building's real engines out of vendor/, one at a time, and the saved builds of the repository they read. Test code only.
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { fakeClock, spawnTracked } from '@exile-workbench/config/testing';
import { createNodeStart, createPool, readReferences } from '@exile-workbench/pob';
import { createFsAdapter, readDataFile } from '../../adapters/fs.ts';

export const inRepo = (path: string): string =>
  fileURLToPath(new URL(`../../../../../${path}`, import.meta.url));

/** The saved build itself, or the export code on the file's first line. */
export const xmlOf = async (file: string): Promise<string> => {
  const text = Buffer.from(await createFsAdapter().readBytes(inRepo(file))).toString('utf8');
  return text.trimStart().startsWith('<')
    ? text
    : inflateSync(Buffer.from(text.split('\n', 1)[0] ?? '', 'base64url')).toString();
};

export type Engines = ReturnType<typeof createPool>;

const referenceText = (file: string): string => {
  const read = readDataFile(inRepo(`packages/pob/src/engine/lua/reference/${file}`));
  if (!read.ok) {
    throw new Error(`${file} cannot be read`);
  }
  return new TextDecoder().decode(read.value);
};

export const realEngines = (): Engines => {
  const { clock } = fakeClock();
  return createPool({
    start: createNodeStart(inRepo('packages/pob/src/engine/child.ts'), (file, args, options) =>
      // Tests run side by side: the child check after one of them would end the engines of the others.
      spawnTracked(process.execPath, [file, ...args], { ...options, life: 'driver' }),
    ),
    clock: { monoMs: clock.now, setTimer: clock.setTimer },
    log: { warn: () => undefined },
    dirs: { poe1: inRepo('vendor/pob1'), poe2: inRepo('vendor/pob2') },
    // One engine, as the PC is shared with other runs.
    machine: {
      logicalProcessors: 8,
      freeBytes: () => 64 * 1024 ** 3,
      gameRunning: () => false,
      onGameChange: () => () => undefined,
      maxEngines: () => 1,
    },
    references: readReferences(referenceText),
  });
};
