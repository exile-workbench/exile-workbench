// The vision family's schema cases: the hand-written vision/read.json (the request and one answer per kind), two of the program's lines, and the values each schema must refuse.
import { parseWith } from '../src/common/parse.ts';
import { VisionProgramLineSchema } from '../src/vision/program-output.ts';
import { VisionAnswerSchema, VisionRequestSchema } from '../src/vision/vision.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';

const READ = 'packages/contracts/fixtures/vision/read.json#';
const PROGRAM = 'packages/contracts/fixtures/vision/program-output.json#/cases';

type Bad = readonly [fixture: string, path: readonly PathKey[], value: unknown];

const bad = ([fixture, path, value]: Bad): MutationRow => ({
  op: 'set',
  label: `${fixture} ${path.join('.')} = ${JSON.stringify(value)}`,
  fixture,
  path,
  value,
});

export const visionCases: readonly SchemaCase[] = [
  {
    name: 'VisionRequest',
    schema: VisionRequestSchema,
    parse: (raw) => parseWith(VisionRequestSchema, 'VisionRequest', raw),
    fixtures: [{ file: `${READ}/request`, label: 'request' }],
    mutations: [
      bad(['request', ['game'], 'poe3']),
      bad(['request', ['cursor', 'x'], 0.5]),
      // No caller names a rectangle.
      bad(['request', ['rect'], { x: 0, y: 0, w: 1, h: 1 }]),
    ],
  },
  {
    name: 'VisionAnswer',
    schema: VisionAnswerSchema,
    parse: (raw) => parseWith(VisionAnswerSchema, 'VisionAnswer', raw),
    fixtures: [
      { file: `${READ}/item`, label: 'item' },
      { file: `${READ}/list`, label: 'list' },
      { file: `${READ}/notSure`, label: 'notSure' },
    ],
    mutations: [
      bad(['item', ['score'], 101]),
      bad(['item', ['price', 'chaos'], -1]),
      bad(['item', ['lines'], ['another line of the screen']]),
      bad(['list', ['rows'], []]),
      bad(['list', ['rows', 0, 'count'], 1.5]),
      bad(['list', ['rows', 0, 'item', 'ask'], '']),
      bad(['list', ['rows', 0, 'item', 'floor'], false]),
      bad(['list', ['rows', 0, 'noItem'], false]),
      bad(['list', ['isWhole'], null]),
      bad(['list', ['missing'], 0]),
      bad(['list', ['best', 'mark'], 'cheapest']),
      bad(['notSure', ['reason'], 'tired']),
      bad(['notSure', ['text'], '']),
    ],
  },
  {
    name: 'VisionProgramLine',
    schema: VisionProgramLineSchema,
    parse: (raw) => parseWith(VisionProgramLineSchema, 'VisionProgramLine', raw),
    fixtures: [
      { file: `${PROGRAM}/0/stdout/0`, label: 'line' },
      { file: `${PROGRAM}/1/stdout/0`, label: 'panel line' },
      { file: `${PROGRAM}/0/stdout/1`, label: 'done' },
    ],
    mutations: [
      bad(['line', ['words'], []]),
      bad(['line', ['x'], -1]),
      bad(['panel line', ['panel'], false]),
      bad(['done', ['done'], false]),
    ],
  },
] as const;
