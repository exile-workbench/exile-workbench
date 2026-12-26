// vision-grade (S39 AC16): the composition root. Reads the labelled frames and the recorded OCR lines, decides each with the daemon's own rule over the real item tables and prints counts; --frames prints every frame's verdict. Read-only, names and numbers only.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseJson } from '@exile-workbench/contracts';
import { createGameData, createPoe1GameData, type GameData } from '@exile-workbench/game-data';
import { ensureEe2CoreBundle } from '@exile-workbench/game-data/build';
import { ensureAptCoreBundle } from '@exile-workbench/game-data/build-apt';
import { createNameIndex } from '@exile-workbench/vision';
import type { z } from 'zod';
import { countsOf, gradeFrame, LinesSchema, TargetsSchema } from './grade.ts';

const USAGE = 'usage: vision-grade --targets <targets.json> --lines <lines.json> [--frames]\n';
const dataFile = (path: string): string =>
  resolve(import.meta.dirname, '../../../packages/game-data', path);

const bytesOf = (path: string): Uint8Array | null => (existsSync(path) ? readFileSync(path) : null);

const readersBeside = (bundleUrl: URL) => ({
  bundleUrl,
  read: (path: string) => {
    const bytes = bytesOf(dataFile(path));
    return bytes === null ? null : new TextDecoder().decode(bytes);
  },
  readBytes: (path: string) => bytesOf(join(dirname(fileURLToPath(bundleUrl)), path)),
  log: () => undefined,
});

const indexOf = (data: GameData) => createNameIndex(data.itemNames?.() ?? []);

const read = <T>(path: string, schema: z.ZodType<T>): T => {
  const parsed = parseJson(readFileSync(path, 'utf8'), schema, path);
  if (!parsed.ok) {
    throw new Error(`${path} is not what the grade reads: ${JSON.stringify(parsed.error)}`);
  }
  return parsed.value;
};

const run = async (): Promise<number> => {
  const { targets, lines, frames } = parseArgs({
    options: {
      targets: { type: 'string' },
      lines: { type: 'string' },
      frames: { type: 'boolean', default: false },
    },
  }).values;
  if (targets === undefined || lines === undefined) {
    process.stderr.write(USAGE);
    return 2;
  }
  const recorded = read(lines, LinesSchema);
  const indexes = {
    poe1: indexOf(await createPoe1GameData(readersBeside(await ensureAptCoreBundle()))),
    poe2: indexOf(await createGameData(readersBeside(await ensureEe2CoreBundle()))),
  };
  const graded = read(targets, TargetsSchema).flatMap((target) =>
    gradeFrame(target, recorded, indexes),
  );
  const rows = frames
    ? graded.map(({ set, frame, verdict, said }) => `${set}:${frame} ${verdict} ${said}`)
    : [];
  process.stdout.write(`${[...rows, ...countsOf(graded)].join('\n')}\n`);
  return 0;
};

process.exitCode = await run();
