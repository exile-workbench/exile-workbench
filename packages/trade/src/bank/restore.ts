// Restore (R23, R33): reads one identity's saved rows defensively, converts wall to monotonic instants and clamps them.
import {
  FamilySchema,
  MAX_BANK_INCIDENTS,
  parseBankIncidentV1,
  parseJson,
  type Family,
  type Result,
} from '@exile-workbench/contracts';
import { isPluginFamily } from '@exile-workbench/contracts/plugins';
import { z } from 'zod';
import {
  BACKGROUND_SEARCHES_PER_HOUR,
  BACKGROUND_WINDOW_MS,
  FOREIGN_WINDOW_MS,
  GATE_CEILING_MS,
  MAX_RESTORED_SPAN_MS,
} from './constants.ts';
import type { SaveRow } from './saver.ts';
import type { FamilyState, ForeignBurnState, IncidentState, WindowState } from './snapshot.ts';
import type { BankLog } from './types.ts';
import { padOf } from './window.ts';

/** One identity's raw rows, `null` = absent. `history` is the row of `account` (R9). */
export type RestoreRows = {
  readonly identity: string;
  readonly account: string | null;
  readonly snapshot: string | null;
  readonly history: string | null;
  readonly incidents: string | null;
};

export type RestoreClocks = {
  readonly monoNow: number;
  readonly wallNow: number;
  readonly log: BankLog;
};

/** Monotonic instants. A family absent from `families` (or `history` null) seeds per R7. */
export type RestoredState = {
  readonly families: ReadonlyMap<Family, FamilyState>;
  readonly history: FamilyState | null;
  readonly backgroundSearchesMs: readonly number[];
  readonly incidents: readonly IncidentState[];
  /** R23: each rejected row, to be written under its rejected key before the first save. */
  readonly rejectedCopies: readonly SaveRow[];
};

type Fields = Readonly<Record<string, unknown>>;

// The rows are read field by field below: the schema only routes the text through the one JSON parse.
const AnyJsonSchema = z.unknown();

const parseText = (text: string): Result<unknown, string> => {
  const parsed = parseJson(text, AnyJsonSchema, 'bank row');
  return parsed.ok ? parsed : { ok: false, error: parsed.error.issues[0]?.message ?? 'unparsable' };
};

type Ctx = {
  readonly identity: string;
  readonly monoNow: number;
  readonly wallNow: number;
  readonly savedAtMs: number;
  readonly log: BankLog;
};

type Root = { readonly ok: true; readonly fields: Fields; readonly savedAtMs: number };
type Rejected = { readonly ok: false; readonly why: string };

type FamilyRead =
  | { readonly kind: 'ok'; readonly name: Family; readonly state: FamilyState }
  | { readonly kind: 'malformed'; readonly name: string; readonly why: string }
  | { readonly kind: 'skip' };

const isFields = (v: unknown): v is Fields =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const arrayOf = (v: unknown): readonly unknown[] | null => (Array.isArray(v) ? v : null);

const numbersOf = (v: unknown): readonly number[] | null => {
  const items = arrayOf(v);
  return items !== null && items.every(isNumber) ? items.filter(isNumber) : null;
};

const clampSpan = (ms: number): number => Math.min(Math.max(ms, 0), MAX_RESTORED_SPAN_MS);

// R33 conversion, then R23's bound `now + (instant - savedAt)` against a backward wall step.
const toMono = (ctx: Ctx, wallMs: number): number =>
  Math.min(ctx.monoNow + (wallMs - ctx.wallNow), ctx.monoNow + (wallMs - ctx.savedAtMs));

/** R23: a version other than 1, an unparsable row or a non-object root is rejected whole. */
const readRoot = (text: string): Root | Rejected => {
  const parsed = parseText(text);
  if (!parsed.ok) {
    return { ok: false, why: `unparsable: ${parsed.error}` };
  }
  const fields = parsed.value;
  if (!isFields(fields)) {
    return { ok: false, why: 'root is not an object' };
  }
  if (fields['v'] !== 1) {
    return { ok: false, why: `version ${String(fields['v'])}` };
  }
  const savedAtMs = fields['savedAtMs'];
  if (!isNumber(savedAtMs)) {
    return { ok: false, why: 'savedAtMs missing' };
  }
  return { ok: true, fields, savedAtMs };
};

/**
 * R23: a release clamps to now + period + pad, releases at or before now are dropped, the rest sorted. A plugin
 * family keeps the passed ones: under a longer declared period they may still hold a slot (S48 R23, `redeclared`).
 */
const readWindow = (raw: unknown, name: Family, ctx: Ctx): WindowState | null => {
  if (!isFields(raw)) {
    return null;
  }
  const { rule, max, periodMs, timeoutMs } = raw;
  const releases = numbersOf(raw['releasesMs']);
  if (
    typeof rule !== 'string' ||
    // A max below 1 never grants and never learns again, a fraction is no server count: malformed.
    !isNumber(max) ||
    !Number.isInteger(max) ||
    max < 1 ||
    !isNumber(periodMs) ||
    !isNumber(timeoutMs) ||
    releases === null
  ) {
    return null;
  }
  const period = clampSpan(periodMs);
  const latest = ctx.monoNow + period + padOf(rule);
  const releasesMs = releases
    .map((r) => Math.min(toMono(ctx, r), latest))
    .filter((r) => r > ctx.monoNow || isPluginFamily(name))
    .sort((a, b) => a - b);
  return { rule, max, periodMs: period, timeoutMs: clampSpan(timeoutMs), releasesMs };
};

/** R23: a gate past now + 21600000 ms is trimmed with a log line. 0 = no gate. */
const readGate = (gateWallMs: number, name: Family, ctx: Ctx): number => {
  if (gateWallMs <= 0) {
    return 0;
  }
  const gate = toMono(ctx, gateWallMs);
  if (gate <= ctx.monoNow) {
    return 0;
  }
  const ceiling = ctx.monoNow + GATE_CEILING_MS;
  if (gate > ceiling) {
    ctx.log.warn({
      event: 'restore-gate-clamp',
      identity: ctx.identity,
      family: name,
      appliedMs: GATE_CEILING_MS,
      askedMs: gate - ctx.monoNow,
    });
    return ceiling;
  }
  return gate;
};

/** R23: a burn in the future or with requests <= 0 is skipped, burns older than the foreign hour pruned. */
const readBurns = (raw: readonly unknown[], ctx: Ctx): ForeignBurnState[] => {
  const burns: ForeignBurnState[] = [];
  for (const b of raw) {
    if (!isFields(b) || !isNumber(b['atMs']) || !isNumber(b['requests'])) {
      continue;
    }
    const atMs = toMono(ctx, b['atMs']);
    const requests = b['requests'];
    if (atMs <= ctx.monoNow && atMs > ctx.monoNow - FOREIGN_WINDOW_MS && requests > 0) {
      burns.push({ atMs, requests });
    }
  }
  return burns;
};

/** `null` when any window is unreadable: the family is malformed. */
const readWindows = (raw: readonly unknown[], name: Family, ctx: Ctx): WindowState[] | null => {
  const windows: WindowState[] = [];
  for (const w of raw) {
    const window = readWindow(w, name, ctx);
    if (window === null) {
      return null;
    }
    windows.push(window);
  }
  return windows;
};

/** R23: an unknown family is skipped, a family with an unreadable window or field is malformed. */
const readFamily = (raw: unknown, ctx: Ctx): FamilyRead => {
  if (!isFields(raw)) {
    return { kind: 'skip' };
  }
  const named = FamilySchema.safeParse(raw['name']);
  if (!named.success) {
    return { kind: 'skip' };
  }
  const name = named.data;
  const gateUntilMs = raw['gateUntilMs'];
  const windowsRaw = arrayOf(raw['windows']);
  const burnsRaw = arrayOf(raw['foreignBurns']);
  if (!isNumber(gateUntilMs) || windowsRaw === null || burnsRaw === null) {
    return { kind: 'malformed', name, why: 'gateUntilMs, windows or foreignBurns unreadable' };
  }
  const windows = readWindows(windowsRaw, name, ctx);
  if (windows === null) {
    return {
      kind: 'malformed',
      name,
      why: 'a window lacks a whole max of 1 or more, a numeric periodMs or timeoutMs',
    };
  }
  // S48 R23: every plugin family has a declared window, a row with none would restore with no pacing at all.
  if (windows.length === 0 && isPluginFamily(name)) {
    return { kind: 'malformed', name, why: 'a plugin family with no window' };
  }
  return {
    kind: 'ok',
    name,
    state: {
      gateUntilMs: readGate(gateUntilMs, name, ctx),
      windows,
      foreignBurns: readBurns(burnsRaw, ctx),
    },
  };
};

const warnMalformed = (ctx: Pick<Ctx, 'identity' | 'log'>, family: string, why: string): void => {
  ctx.log.warn({ event: 'restore-malformed-family', identity: ctx.identity, family, why });
};

const warnRejected = (ctx: Pick<Ctx, 'identity' | 'log'>, row: string, why: string): void => {
  ctx.log.warn({ event: 'restore-rejected', identity: ctx.identity, row, why });
};

type SnapshotRead = {
  readonly families: ReadonlyMap<Family, FamilyState>;
  readonly backgroundSearchesMs: readonly number[];
};

/** R23: background entries ahead of now clamp to now, entries out of the rolling hour are dropped. */
const readBackground = (raw: readonly number[], ctx: Ctx): number[] =>
  raw
    .map((x) => Math.min(toMono(ctx, x), ctx.monoNow))
    .filter((x) => x > ctx.monoNow - BACKGROUND_WINDOW_MS)
    .sort((a, b) => a - b);

const readSnapshot = (root: Root, ctx: Ctx): SnapshotRead | Rejected => {
  const familiesRaw = arrayOf(root.fields['families']);
  const background = numbersOf(root.fields['backgroundSearchesMs']);
  if (familiesRaw === null || background === null) {
    return { ok: false, why: 'families or backgroundSearchesMs unreadable' };
  }
  const families = new Map<Family, FamilyState>();
  for (const raw of familiesRaw) {
    const read = readFamily(raw, ctx);
    if (read.kind === 'malformed') {
      warnMalformed(ctx, read.name, read.why);
    } else if (read.kind === 'ok' && read.name !== 'history' && !families.has(read.name)) {
      families.set(read.name, read.state);
    }
  }
  return { families, backgroundSearchesMs: readBackground(background, ctx) };
};

type Base = Omit<Ctx, 'savedAtMs'>;

const ctxOf = (base: Base, savedAtMs: number): Ctx => ({ ...base, savedAtMs });

// R23 (model ADV D1): a rejected or unreadable row seeds the background ceiling closed.
const closedCeiling = (monoNow: number): number[] =>
  Array.from({ length: BACKGROUND_SEARCHES_PER_HOUR }, () => monoNow);

const restoreSnapshot = (
  text: string | null,
  base: Base,
): SnapshotRead & { readonly rejected: SaveRow | null } => {
  if (text === null) {
    return { families: new Map(), backgroundSearchesMs: [], rejected: null };
  }
  const root = readRoot(text);
  const read = root.ok ? readSnapshot(root, ctxOf(base, root.savedAtMs)) : root;
  if ('ok' in read) {
    warnRejected(base, 'snapshot', read.why);
    return {
      families: new Map(),
      backgroundSearchesMs: closedCeiling(base.monoNow),
      rejected: { row: { kind: 'rejected', id: base.identity }, json: text },
    };
  }
  return { ...read, rejected: null };
};

const restoreHistory = (
  text: string | null,
  account: string | null,
  base: Base,
): { readonly family: FamilyState | null; readonly rejected: SaveRow | null } => {
  if (text === null || account === null) {
    return { family: null, rejected: null };
  }
  const root = readRoot(text);
  if (!root.ok) {
    warnRejected(base, 'history', root.why);
    return {
      family: null,
      rejected: { row: { kind: 'rejected', id: `history:${account}` }, json: text },
    };
  }
  const read = readFamily(root.fields['family'], ctxOf(base, root.savedAtMs));
  if (read.kind === 'ok' && read.name === 'history') {
    return { family: read.state, rejected: null };
  }
  warnMalformed(base, 'history', read.kind === 'malformed' ? read.why : 'family unreadable');
  return { family: null, rejected: null };
};

/** R23 (AC44): one unreadable entry restores the whole ring empty with one warning. */
const restoreIncidents = (text: string | null, base: Base): IncidentState[] => {
  if (text === null) {
    return [];
  }
  const parsed = parseText(text);
  const items = parsed.ok ? arrayOf(parsed.value) : null;
  const ring: IncidentState[] = [];
  for (const item of items ?? [null]) {
    const incident = parseBankIncidentV1(item);
    if (!incident.ok) {
      base.log.warn({ event: 'restore-incidents-unreadable', identity: base.identity });
      return [];
    }
    const { tsMs, ...rest } = incident.value;
    ring.push({ ...rest, atMs: Math.min(base.monoNow + (tsMs - base.wallNow), base.monoNow) });
  }
  return ring.slice(-MAX_BANK_INCIDENTS);
};

/** R23, R33: one identity's rows to monotonic state. Never throws: every defect seeds and warns. */
export const restore = (rows: RestoreRows, clocks: RestoreClocks): RestoredState => {
  const base: Base = {
    identity: rows.identity,
    monoNow: clocks.monoNow,
    wallNow: clocks.wallNow,
    log: clocks.log,
  };
  const snapshot = restoreSnapshot(rows.snapshot, base);
  const history = restoreHistory(rows.history, rows.account, base);
  const rejectedCopies = [snapshot.rejected, history.rejected].filter((r) => r !== null);
  return {
    families: snapshot.families,
    history: history.family,
    backgroundSearchesMs: snapshot.backgroundSearchesMs,
    incidents: restoreIncidents(rows.incidents, base),
    rejectedCopies,
  };
};
