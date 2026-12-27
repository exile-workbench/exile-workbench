// The pob family's schema cases: the hand-written pob/run.json (the command list, a request, the answers and refusals, the pob status; its numbers are made up) the waystone request and answers of waystone.json, and the values each schema must refuse.
import { parseWith } from '../src/common/parse.ts';
import { PobStatusSchema } from '../src/pob/pob-status.ts';
import {
  PobCommandsAnswerSchema,
  PobRunAnswerSchema,
  PobRunRequestSchema,
} from '../src/pob/pob.ts';
import {
  WaystoneDangerSchema,
  WaystoneDangersSchema,
  WaystoneRequestSchema,
} from '../src/pob/waystone-danger.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';

const RUN = 'packages/contracts/fixtures/pob/run.json#';
const WAYSTONE = 'packages/contracts/fixtures/pob/waystone.json#';
const DANGERS = 'packages/contracts/fixtures/pob/waystone-dangers.json#';

type Bad = readonly [fixture: string, path: readonly PathKey[], value: unknown];

const bad = ([fixture, path, value]: Bad): MutationRow => ({
  op: 'set',
  label: `${fixture} ${path.join('.')} = ${JSON.stringify(value)}`,
  fixture,
  path,
  value,
});

const without = (fixture: string, path: readonly PathKey[]): MutationRow => ({
  op: 'delete',
  label: `${fixture} without ${path.join('.')}`,
  fixture,
  path,
});

export const pobCases: readonly SchemaCase[] = [
  {
    name: 'PobCommandsAnswer',
    schema: PobCommandsAnswerSchema,
    parse: (raw) => parseWith(PobCommandsAnswerSchema, 'PobCommandsAnswer', raw),
    fixtures: [{ file: `${RUN}/commands`, label: 'commands' }],
    mutations: [
      bad(['commands', ['extra'], 1]),
      bad(['commands', ['commands', 0, 'name'], 'Builds']),
      bad(['commands', ['commands', 0, 'purpose'], '']),
      bad(['commands', ['commands', 0, 'args'], []]),
      bad(['commands', ['commands', 0, 'extra'], 1]),
      without('commands', ['commands', 0, 'args']),
    ],
  },
  {
    name: 'PobRunRequest',
    schema: PobRunRequestSchema,
    parse: (raw) => parseWith(PobRunRequestSchema, 'PobRunRequest', raw),
    fixtures: [{ file: `${RUN}/request`, label: 'request' }],
    mutations: [
      bad(['request', ['command'], 'Change']),
      bad(['request', ['command'], 'a'.repeat(65)]),
      bad(['request', ['args'], []]),
      bad(['request', ['args', 'a'.repeat(65)], 1]),
      bad(['request', ['extra'], 1]),
      without('request', ['command']),
      without('request', ['args']),
    ],
  },
  {
    name: 'PobRunAnswer',
    schema: PobRunAnswerSchema,
    parse: (raw) => parseWith(PobRunAnswerSchema, 'PobRunAnswer', raw),
    fixtures: [
      { file: `${RUN}/answer`, label: 'answer' },
      { file: `${RUN}/answerNull`, label: 'answerNull' },
      { file: `${RUN}/refusal`, label: 'refusal' },
      { file: `${RUN}/refusalNoHint`, label: 'refusalNoHint' },
    ],
    mutations: [
      bad(['answer', ['ok'], 'yes']),
      bad(['answer', ['text'], '']),
      bad(['answer', ['code'], 'off']),
      without('answer', ['data']),
      bad(['refusal', ['code'], 'tired']),
      bad(['refusal', ['message'], '']),
      bad(['refusal', ['hint'], null]),
      bad(['refusal', ['data'], null]),
      without('refusalNoHint', ['message']),
    ],
  },
  {
    name: 'PobStatus',
    schema: PobStatusSchema,
    parse: (raw) => parseWith(PobStatusSchema, 'PobStatus', raw),
    fixtures: [
      { file: `${RUN}/status`, label: 'status' },
      { file: `${RUN}/statusIdle`, label: 'statusIdle' },
    ],
    mutations: [
      without('status', ['engines']),
      without('status', ['builds']),
      without('status', ['brokenFiles']),
      without('status', ['commits']),
      without('status', ['lastDeath']),
      bad(['status', ['extra'], 1]),
      bad(['status', ['engines', 'poe1'], -1]),
      bad(['status', ['engines', 'poe3'], 0]),
      bad(['status', ['builds'], 1.5]),
      bad(['status', ['brokenFiles', 0], '']),
      bad(['statusIdle', ['builds'], '0']),
      bad(['statusIdle', ['brokenFiles'], 'none']),
      bad(['status', ['brokenItems'], null]),
      bad(['status', ['brokenItems', 0], '']),
      bad(['status', ['commits', 'poe2'], '']),
      bad(['status', ['lastDeath', 'game'], 'poe3']),
      bad(['status', ['lastDeath', 'atMs'], 0.5]),
      bad(['status', ['lastDeath', 'reason'], '']),
      bad(['status', ['lastDeath', 'extra'], 1]),
      bad(['status', ['cap'], null]),
      bad(['status', ['cap', 'engines'], 0]),
      bad(['status', ['cap', 'engines'], 1.5]),
      bad(['status', ['cap', 'setBy'], 'owner']),
      bad(['status', ['cap', 'extra'], 1]),
      without('status', ['cap', 'setBy']),
      bad(['status', ['runs'], null]),
      bad(['status', ['runs', 0, 'runId'], '']),
      bad(['status', ['runs', 0, 'command'], 'Rank']),
      bad(['status', ['runs', 0, 'done'], -1]),
      bad(['status', ['runs', 0, 'steps'], -1]),
      bad(['status', ['runs', 0, 'left'], 0.5]),
      bad(['status', ['runs', 0, 'left'], -1]),
      bad(['status', ['runs', 0, 'state'], 'lost']),
      bad(['status', ['runs', 3, 'behind'], -1]),
      bad(['status', ['runs', 3, 'behind'], null]),
      without('status', ['runs', 0, 'state']),
      without('status', ['runs', 0, 'steps']),
      bad(['status', ['runs', 1, 'label'], 'mine']),
      without('status', ['runs', 1, 'left']),
      bad(['status', ['lines'], -1]),
      bad(['status', ['saves'], null]),
      bad(['status', ['copies'], 1]),
      bad(['status', ['copies', 'bytes'], 0.5]),
      bad(['status', ['copies', 'names'], []]),
      without('status', ['copies', 'files']),
    ],
  },
  {
    name: 'WaystoneRequest',
    schema: WaystoneRequestSchema,
    parse: (raw) => parseWith(WaystoneRequestSchema, 'WaystoneRequest', raw),
    fixtures: [{ file: `${WAYSTONE}/request`, label: 'request' }],
    mutations: [
      bad(['request', ['itemText'], 'Item Class: Maps\nRarity: Rare']),
      bad(['request', ['extra'], 1]),
      without('request', ['itemText']),
    ],
  },
  {
    name: 'WaystoneDanger',
    schema: WaystoneDangerSchema,
    parse: (raw) => parseWith(WaystoneDangerSchema, 'WaystoneDanger', raw),
    fixtures: ['answer', 'noBuild', 'unidentified', 'failed'].map((label) => ({
      file: `${WAYSTONE}/${label}`,
      label,
    })),
    mutations: [
      bad(['answer', ['status'], 'fine']),
      bad(['answer', ['build', 'name'], '']),
      bad(['answer', ['build', 'level'], 101]),
      bad(['answer', ['build', 'importedAt'], 'today']),
      bad(['answer', ['build', 'penaltyEstimate'], 1]),
      bad(['answer', ['modifiers', 0, 'kind'], 'safe']),
      bad(['answer', ['modifiers', 1, 'hitsLostPct'], 0]),
      bad(['answer', ['modifiers', 2, 'line'], '']),
      bad(['answer', ['whole', 'unmeasured'], -1]),
      bad(['answer', ['whole', 'atLeast'], false]),
      without('answer', ['modifiers', 0, 'hitsLostPct']),
      without('answer', ['whole']),
      bad(['noBuild', ['build'], null]),
      bad(['failed', ['reason'], '']),
    ],
  },
  {
    name: 'WaystoneDangers',
    schema: WaystoneDangersSchema,
    parse: (raw) => parseWith(WaystoneDangersSchema, 'WaystoneDangers', raw),
    fixtures: ['answer', 'measuring', 'noBuild', 'failed'].map((label) => ({
      file: `${DANGERS}/${label}`,
      label,
    })),
    mutations: [
      bad(['answer', ['status'], 'fine']),
      bad(['answer', ['build', 'level'], 101]),
      bad(['answer', ['modifiers', 0, 'search'], '']),
      bad(['answer', ['modifiers', 0, 'line'], '']),
      bad(['answer', ['modifiers', 0, 'hitsLostPct'], null]),
      bad(['answer', ['modifiers', 0, 'atLeast'], false]),
      bad(['answer', ['unmeasured'], -1]),
      without('answer', ['unmeasured']),
      bad(['measuring', ['done'], 1.5]),
      without('measuring', ['all']),
      bad(['noBuild', ['build'], null]),
      bad(['failed', ['reason'], 'busy']),
    ],
  },
] as const;
