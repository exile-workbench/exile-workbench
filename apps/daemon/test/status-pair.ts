// /v1/status and /status read back to back from a running daemon and compared on every field but agent and the clock
// readings: the pair is read again while its sides differ, a bounded number of times. Test code only.
import { isDeepStrictEqual } from 'node:util';
import {
  AgentStatusV1Schema,
  parseJsonText,
  StatusSchema,
  type AgentStatusV1,
  type Status,
} from '@exile-workbench/contracts';
import type { LocalDaemon } from './local-daemon.ts';

type Answer = { readonly status: number; readonly text: string };

/** /v1/status and /status read back to back. */
export type StatusPair = { readonly v1: Answer; readonly plain: Answer };

/** Every number under a member named as a clock reading (…Ms, …Tick) set to 0: two reads differ only there. */
const clockMasked = (value: unknown, key = ''): unknown => {
  if (Array.isArray(value)) {
    return value.map((v: unknown) => clockMasked(v));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clockMasked(v, k)]));
  }
  return typeof value === 'number' && /(?:Ms|Tick)$/u.test(key) ? 0 : value;
};

/** The object without `key`, `config` compared apart. */
const without = (o: object, key: string): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(o).filter(([k]) => k !== key && k !== 'config'));

const jsonOf = (text: string): unknown => {
  const read = parseJsonText(text);
  return read.ok ? read.value : null;
};

/** Both bodies under their schemas: a body off its schema throws. */
export const parsedPair = (pair: StatusPair): { v1: AgentStatusV1; status: Status } => ({
  v1: AgentStatusV1Schema.parse(jsonOf(pair.v1.text)),
  status: StatusSchema.parse(jsonOf(pair.plain.text)),
});

/** The two sides compared, clocks masked: /v1/status but for agent (its config but for league), /status but for agent. */
export const statusSides = (v1: AgentStatusV1, status: Status): readonly [unknown, unknown] => {
  const v1Config = Object.fromEntries(Object.entries(v1.config).filter(([k]) => k !== 'league'));
  return [
    clockMasked([without(v1, 'agent'), v1Config]),
    clockMasked([without(status, 'agent'), status.config]),
  ];
};

/** Both bodies parse and their sides are equal. */
const sidesAgree = (pair: StatusPair): boolean => {
  const v1 = AgentStatusV1Schema.safeParse(jsonOf(pair.v1.text));
  const status = StatusSchema.safeParse(jsonOf(pair.plain.text));
  if (!v1.success || !status.success) {
    return false;
  }
  const [left, right] = statusSides(v1.data, status.data);
  return isDeepStrictEqual(left, right);
};

// Both bodies carry the store part's last health measure, re-read every 5 s off the request path (daemon-view.ts
// STORE_REFRESH_MS): a refresh between the two reads moves store.meta.stored and the like. A pair whose sides differ
// is read again, at most STATUS_PAIR_READS times; the caller compares the last pair, so a difference that holds on
// every read (a real one) still fails with its diff.
const STATUS_PAIR_READS = 5;

/** The first pair whose sides agree, or the last of STATUS_PAIR_READS pairs. */
export const statusPairOf = async (
  daemon: LocalDaemon,
  left = STATUS_PAIR_READS,
): Promise<StatusPair> => {
  const v1 = await daemon.call('GET', '/v1/status');
  const pair = { v1, plain: await daemon.call('GET', '/status') };
  return left <= 1 || sidesAgree(pair) ? pair : statusPairOf(daemon, left - 1);
};
