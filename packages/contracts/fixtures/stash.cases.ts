// The stash family's schema cases (S29 R15, S1 R25): GGG's synthetic list answer and the hand-written route answers, one passing fixture per schema and the mutations each must refuse.
import { parseWith } from '../src/common/parse.ts';
import { StashItemsAnswerSchema } from '../src/stash/items-answer.ts';
import {
  StashSnapshotEventSchema,
  StashSnapshotItemsAnswerSchema,
  StashSnapshotsAnswerSchema,
  StashTabsAnswerSchema,
  StashTrackBodySchema,
} from '../src/stash/routes.ts';
import type { MutationRow, PathKey, SchemaCase } from './mutate.ts';

const STASH = 'packages/contracts/fixtures/stash';
const LIST = 'packages/trade/src/client/fixtures/poe1/stash-list-4tabs.json#/body';

const deleteRow = (path: readonly PathKey[]): MutationRow => ({
  fixture: 'answer',
  label: `delete ${path.join('.')}`,
  path,
  op: 'delete',
});

const setRow = (path: readonly PathKey[], value: unknown): MutationRow => ({
  fixture: 'answer',
  label: `${path.join('.')} ${JSON.stringify(value)}`,
  path,
  op: 'set',
  value,
});

export const stashItemsAnswerCase: SchemaCase = {
  name: 'StashItemsAnswer',
  schema: StashItemsAnswerSchema,
  parse: (raw) => parseWith(StashItemsAnswerSchema, 'StashItemsAnswer', raw),
  fixtures: [{ file: LIST, label: 'answer' }],
  mutations: [
    deleteRow(['numTabs']),
    deleteRow(['items']),
    setRow(['tabs'], {}),
    deleteRow(['tabs', 0, 'id']),
    setRow(['tabs', 0, 'i'], -1),
    setRow(['tabs', 1, 'type'], 1),
    setRow(['tabs', 0, 'colour'], '#fff'),
    setRow(['items', 0, 'id'], ''),
    deleteRow(['items', 0, 'typeLine']),
    deleteRow(['items', 0, 'baseType']),
    deleteRow(['items', 0, 'name']),
    setRow(['items', 0, 'frameType'], '5'),
    setRow(['items', 0, 'stackSize'], null),
    setRow(['items', 0, 'ilvl'], '1'),
  ],
} as const;

const stashTabsAnswerCase: SchemaCase = {
  name: 'StashTabsAnswer',
  schema: StashTabsAnswerSchema,
  parse: (raw) => parseWith(StashTabsAnswerSchema, 'StashTabsAnswer', raw),
  fixtures: [{ file: `${STASH}/tabs.json`, label: 'answer' }],
  mutations: [
    setRow(['league'], '..'),
    setRow(['tabs', 0, 'tracked'], 1),
    deleteRow(['tabs', 0, 'colour']),
    setRow(['tabs', 0, 'extra'], 1),
  ],
} as const;

const stashTrackBodyCase: SchemaCase = {
  name: 'StashTrackBody',
  schema: StashTrackBodySchema,
  parse: (raw) => parseWith(StashTrackBodySchema, 'StashTrackBody', raw),
  fixtures: [{ file: `${STASH}/track-body.json`, label: 'answer' }],
  mutations: [setRow(['tracked'], 'yes'), deleteRow(['tracked']), setRow(['extra'], 1)],
} as const;

export const stashSnapshotsAnswerCase: SchemaCase = {
  name: 'StashSnapshotsAnswer',
  schema: StashSnapshotsAnswerSchema,
  parse: (raw) => parseWith(StashSnapshotsAnswerSchema, 'StashSnapshotsAnswer', raw),
  fixtures: [{ file: `${STASH}/snapshots.json`, label: 'answer' }],
  mutations: [
    setRow(['snapshots', 0, 'items'], []),
    setRow(['snapshots', 2, 'complete'], 1),
    deleteRow(['snapshots', 1, 'error']),
    setRow(['next'], '1'),
  ],
} as const;

const stashSnapshotItemsAnswerCase: SchemaCase = {
  name: 'StashSnapshotItemsAnswer',
  schema: StashSnapshotItemsAnswerSchema,
  parse: (raw) => parseWith(StashSnapshotItemsAnswerSchema, 'StashSnapshotItemsAnswer', raw),
  fixtures: [{ file: `${STASH}/snapshot-items.json`, label: 'answer' }],
  mutations: [
    setRow(['items', 0, 'matchKind'], 'cheapest'),
    deleteRow(['items', 1, 'unitChaos']),
    setRow(['items', 1, 'stackSize'], 1.5),
    deleteRow(['next']),
  ],
} as const;

const stashSnapshotEventCase: SchemaCase = {
  name: 'StashSnapshotEvent',
  schema: StashSnapshotEventSchema,
  parse: (raw) => parseWith(StashSnapshotEventSchema, 'StashSnapshotEvent', raw),
  fixtures: [{ file: `${STASH}/snapshot-event.json`, label: 'answer' }],
  mutations: [setRow(['complete'], 1), setRow(['id'], 0), setRow(['extra'], 1)],
} as const;

export const stashCases: readonly SchemaCase[] = [
  stashItemsAnswerCase,
  stashTabsAnswerCase,
  stashTrackBodyCase,
  stashSnapshotsAnswerCase,
  stashSnapshotItemsAnswerCase,
  stashSnapshotEventCase,
] as const;
