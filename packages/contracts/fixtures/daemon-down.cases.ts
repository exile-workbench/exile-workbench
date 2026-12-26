// The daemon-down family's schema cases (S16 R34): main's typed 502 for a daemon that is not running, and its state member.
import { parseWith } from '../src/common/parse.ts';
import { DaemonDownSchema, DaemonUnavailableSchema } from '../src/price/daemon-down.ts';
import type { SchemaCase } from './mutate.ts';

const FILE = 'packages/contracts/fixtures/price/daemon-unavailable.json';

const daemonUnavailableCase: SchemaCase = {
  name: 'DaemonUnavailable',
  schema: DaemonUnavailableSchema,
  parse: (raw) => parseWith(DaemonUnavailableSchema, 'DaemonUnavailable', raw),
  fixtures: [
    { file: `${FILE}#/starting`, label: 'starting' },
    { file: `${FILE}#/restarting`, label: 'restarting' },
    { file: `${FILE}#/failed`, label: 'failed' },
  ],
  mutations: [
    { fixture: 'failed', label: 'ok true', path: ['ok'], op: 'set', value: true },
    { fixture: 'failed', label: 'no detail', path: ['detail'], op: 'delete' },
    { fixture: 'starting', label: 'extra member', path: ['extra'], op: 'set', value: 1 },
    {
      fixture: 'starting',
      label: 'state paused',
      path: ['daemon', 'state'],
      op: 'set',
      value: 'paused',
    },
  ],
} as const;

const daemonDownCase: SchemaCase = {
  name: 'DaemonDown',
  schema: DaemonDownSchema,
  parse: (raw) => parseWith(DaemonDownSchema, 'DaemonDown', raw),
  fixtures: [
    { file: `${FILE}#/starting/daemon`, label: 'starting' },
    { file: `${FILE}#/restarting/daemon`, label: 'restarting' },
  ],
  mutations: [
    { fixture: 'starting', label: 'elapsed negative', path: ['elapsedSec'], op: 'set', value: -1 },
    { fixture: 'restarting', label: 'attempt 0', path: ['attempt'], op: 'set', value: 0 },
    { fixture: 'restarting', label: 'no of', path: ['of'], op: 'delete' },
  ],
} as const;

export const daemonDownCases: readonly SchemaCase[] = [
  daemonUnavailableCase,
  daemonDownCase,
] as const;
