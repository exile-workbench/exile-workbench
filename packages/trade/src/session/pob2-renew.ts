// S46 R2-R7 (D-S46-1..4, review C1, W1, W2): PoB2's expired GGG pass renewed as PoB2 renews it (vendor/pob2
// src/Classes/PoEAPI.lua:34-53) and written back into its Settings.xml. Before the request: no PoB2 running, the in-place
// check, a copy and a temp file beside Settings.xml. After GGG's 200 the used refresh token is dead, so nothing may lose
// the new pass: held files are tried again, text someone else wrote is never written over, and a pass that cannot be
// saved stays in a copy and in the temp file while the current call goes on with it. One renewal at a time; a saved one
// prunes the Settings copies to the newest three (R7).
import { createHash, randomUUID } from 'node:crypto';
import { win32 } from 'node:path';
import { parseJsonText, type Result } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { TradeTransport } from '../bank/types.ts';
import { OAUTH_TOKEN_REQUEST, type OAuthCall } from '../http/oauth-requests.ts';
import {
  MAX_SETTINGS_BYTES,
  readPob2Pass,
  readPob2Text,
  readPob2TextOrThrow,
  withPob2Pass,
  type Pob2Files,
  type Pob2Pass,
} from './pob2-login.ts';

/** D-S46-2, D-S46-4, review C1, W1: what the door answers when the pass is not renewed. No text carries a token. */
export const POB2_RENEW_TEXT = {
  open: 'PoB2 is open: press Import in it once, it renews the pass itself',
  ended: "PoB2's GGG login ended: open Path of Building 2, Import tab, log in once",
  failed: "the renewal of PoB2's GGG pass failed: press Import in PoB2 once, it renews it",
  unsaved:
    "PoB2's GGG pass was renewed but could not be saved into its settings: open Path of Building 2, Import tab, log in once",
  opened: 'PoB2 was opened during the renewal: close it and load again, or log in once in it',
} as const;

type RenewText = (typeof POB2_RENEW_TEXT)[keyof typeof POB2_RENEW_TEXT];

/** The spec's timer: the token request's deadline. */
const TOKEN_TIMEOUT_MS = 10_000;
/** Review W2: after a failure no request and no copy for this long (monotonic). */
const HOLD_MS = 60_000;
/** R7: the Settings copies kept after a saved renewal, the one it just wrote among them. */
const KEEP_COPIES = 3;
/** R7, review W3: the prune's deadline; what is not removed by then stays for the next renewal. */
const PRUNE_TIMEOUT_MS = 5000;

// At least the scrub's 8 characters (session/scrub.ts), so a token GGG echoes is always redacted; printable, no space.
const TokenSchema = z.string().regex(/^[\x21-\x7e]{8,4096}$/u);

/** GGG's answer, read tolerantly (TS-DATA-20); `expires_in` a positive whole number of seconds, at most ten years. */
const TokenAnswerSchema = z.looseObject({
  access_token: TokenSchema,
  refresh_token: TokenSchema,
  expires_in: z.int().positive().max(315_360_000),
});

export type Pob2RenewFiles = Pob2Files & {
  /** Writes the whole file and the disk holds it before it answers. */
  readonly writeFlushed: (path: string, bytes: Uint8Array) => Promise<void>;
  /** Removes a file; an absent one is fine. */
  readonly removeFile: (path: string) => Promise<void>;
  /** Renames `from` over `to` in one step. */
  readonly replaceFile: (from: string, to: string) => Promise<void>;
};

/** R7: which old copies of Settings.xml go (the pob module's `pruneCopiesIn` takes this shape). */
export type Pob2PruneAsk = {
  readonly target: string;
  /** The copy this renewal wrote: never removed. */
  readonly spare: string;
  readonly keep: number;
  /** Whether a copy's bytes are PoB2's settings with a pass: a build copy of the same name stays. */
  readonly isCopy: (bytes: Uint8Array) => boolean;
  /** A copy over the size Settings.xml is read up to is not read and stays. */
  readonly maxBytes: number;
  /** The prune's deadline: it answers by then, what is not removed stays. */
  readonly signal: AbortSignal;
};

export type Pob2RenewDeps = {
  readonly files: Pob2RenewFiles;
  /** D-S46-2: whether a PoB2 process runs for the Settings.xml at this path. A throw = not known: nothing is renewed. */
  readonly pob2Running: (settingsPath: string) => Promise<boolean>;
  /** D-S46-3: bytes kept beside the pob module's copies (its naming). A throw = no copy. */
  readonly keepCopy: (target: string, bytes: Uint8Array) => Promise<{ readonly path: string }>;
  /** R7: removes the older copies and never rejects: what it could not remove is logged by the daemon's port. */
  readonly pruneCopies: (ask: Pob2PruneAsk) => Promise<void>;
  /** The guarded OAuth transport; its call's token is the refresh token for the renewal. */
  readonly transportFor: (call: OAuthCall) => TradeTransport;
  readonly setTimer: (ms: number, fn: () => void) => () => void;
  /** Monotonic ms, for the hold after a failure. */
  readonly now: () => number;
  /** A disk call done again while another program holds the file (the pob module's `patiently`, injected by the daemon). */
  readonly patiently: <T>(call: () => Promise<T>) => Promise<T>;
};

export type Pob2RenewAsk = {
  readonly settingsPath: string;
  readonly refreshToken: string;
  /** PoB2's version, for the User-Agent. */
  readonly version: string;
  readonly nowSec: number;
};

/** The new pass for the current call, or the text the door answers. */
type Pob2Renewed = Result<{ readonly token: string; readonly expiresAt: number }, RenewText>;

export type Pob2Renewer = { readonly renew: (ask: Pob2RenewAsk) => Promise<Pob2Renewed> };

const refused = <E>(error: E): { readonly ok: false; readonly error: E } => ({ ok: false, error });

const FAILED = { ok: false, error: POB2_RENEW_TEXT.failed } as const;

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A temp file a failure leaves is one `ew-*.tmp` beside Settings.xml, which PoB2 never reads. */
const removeTemp = async (files: Pob2RenewFiles, temp: string): Promise<void> => {
  await files.removeFile(temp).then(
    () => 'removed',
    () => 'left',
  );
};

/** The copy this renewal wrote before the request. */
type Prepared = { readonly old: string; readonly temp: string; readonly copy: string };

/** Before any request: no PoB2 running, the three values found once each, the copy kept, the temp file written (a probe). */
const prepare = async (
  deps: Pob2RenewDeps,
  ask: Pob2RenewAsk,
): Promise<Result<Prepared, RenewText>> => {
  const { files } = deps;
  const { settingsPath } = ask;
  const temp = win32.join(win32.dirname(settingsPath), `ew-${randomUUID()}.tmp`);
  try {
    if (await deps.pob2Running(settingsPath)) {
      return refused(POB2_RENEW_TEXT.open);
    }
    const old = await readPob2Text(files, settingsPath);
    const held = old === null ? null : readPob2Pass(old);
    if (
      old === null ||
      held?.lastRefreshToken !== ask.refreshToken ||
      withPob2Pass(old, held) === null
    ) {
      return refused(POB2_RENEW_TEXT.failed);
    }
    const kept = await deps.keepCopy(settingsPath, encode(old));
    await deps.patiently(async () => files.writeFlushed(temp, encode(old)));
    return { ok: true, value: { old, temp, copy: kept.path } };
  } catch {
    // A process list, a copy or a temp write that failed: nothing is known to be safe, so nothing is sent.
    await removeTemp(files, temp);
    return refused(POB2_RENEW_TEXT.failed);
  }
};

type Answered = Result<z.infer<typeof TokenAnswerSchema>, 'refused' | 'failed' | 'timeout'>;

/** One request under the 10 s deadline, never retried; 400 and 401 = the refresh token is dead (D-S46-4). */
const requestPass = async (deps: Pob2RenewDeps, ask: Pob2RenewAsk): Promise<Answered> => {
  const deadline = new AbortController();
  const cancel = deps.setTimer(TOKEN_TIMEOUT_MS, () => {
    deadline.abort();
  });
  try {
    const call = { token: ask.refreshToken, version: ask.version };
    const sent = await deps.transportFor(call).send(OAUTH_TOKEN_REQUEST, deadline.signal);
    if (!sent.ok) {
      // Review C1: aborted by the deadline after the send, GGG may have rotated the pass.
      return refused(deadline.signal.aborted ? 'timeout' : 'failed');
    }
    if (sent.value.status === 400 || sent.value.status === 401) {
      return refused('refused');
    }
    const json = parseJsonText(new TextDecoder().decode(sent.value.body));
    const parsed = json.ok ? TokenAnswerSchema.safeParse(json.value) : null;
    return sent.value.status === 200 && parsed?.success === true
      ? { ok: true, value: parsed.data }
      : refused('failed');
  } finally {
    cancel();
  }
};

const samePass = (text: string | null, pass: Pob2Pass): boolean => {
  const read = text === null ? null : readPob2Pass(text);
  return (
    read !== null &&
    read.lastToken === pass.lastToken &&
    read.lastRefreshToken === pass.lastRefreshToken &&
    read.tokenExpiry === pass.tokenExpiry
  );
};

type Saved = Result<null, 'unsaved' | 'opened'>;

/**
 * Review C1, W1: the new text into the temp file, PoB2 checked again, Settings.xml read again (still the old text), one
 * rename, a read-back. Held files are tried again; text someone else wrote is never written over, and nothing is restored.
 */
const save = async (
  deps: Pob2RenewDeps,
  path: string,
  o: Prepared & { readonly next: string; readonly pass: Pob2Pass },
): Promise<Saved> => {
  const { files, patiently } = deps;
  try {
    await patiently(async () => files.writeFlushed(o.temp, encode(o.next)));
    if (await deps.pob2Running(path)) {
      return refused('opened');
    }
    if ((await patiently(async () => readPob2TextOrThrow(files, path))) !== o.old) {
      return refused('unsaved');
    }
    await patiently(async () => files.replaceFile(o.temp, path));
    const back = await patiently(async () => readPob2TextOrThrow(files, path));
    return back === o.next || samePass(back, o.pass)
      ? { ok: true, value: null }
      : refused('unsaved');
  } catch {
    // The error is not carried: it may quote the path. The new pass is kept by the caller.
    return refused('unsaved');
  }
};

/** What one renewal answers, and what the renewer keeps from it (review W2, C1). */
type Outcome = {
  readonly answer: Pob2Renewed;
  /** The asked refresh token is spent: later calls with it get this text and send nothing. */
  readonly spent: RenewText | null;
  readonly hold: boolean;
};

const answered = (answer: Pob2Renewed, o: Partial<Omit<Outcome, 'answer'>> = {}): Outcome => ({
  answer,
  spent: o.spent ?? null,
  hold: o.hold ?? false,
});

/** R7, review W3: the prune of old copies under its own deadline, so a hung folder never holds the load. */
const pruneAfterSave = async (
  deps: Pob2RenewDeps,
  target: string,
  spare: string,
): Promise<void> => {
  const deadline = new AbortController();
  const cancel = deps.setTimer(PRUNE_TIMEOUT_MS, () => {
    deadline.abort();
  });
  try {
    await deps.pruneCopies({
      target,
      spare,
      keep: KEEP_COPIES,
      isCopy: (bytes) => readPob2Pass(new TextDecoder().decode(bytes)) !== null,
      maxBytes: MAX_SETTINGS_BYTES,
      signal: deadline.signal,
    });
  } finally {
    cancel();
  }
};

const renewOnce = async (deps: Pob2RenewDeps, ask: Pob2RenewAsk): Promise<Outcome> => {
  const prepared = await prepare(deps, ask);
  if (!prepared.ok) {
    return answered(refused(prepared.error), { hold: prepared.error === POB2_RENEW_TEXT.failed });
  }
  const sent = await requestPass(deps, ask);
  if (!sent.ok) {
    await removeTemp(deps.files, prepared.value.temp);
    if (sent.error === 'refused') {
      return answered(refused(POB2_RENEW_TEXT.ended), { spent: POB2_RENEW_TEXT.ended });
    }
    return answered(
      refused(sent.error === 'timeout' ? POB2_RENEW_TEXT.unsaved : POB2_RENEW_TEXT.failed),
      {
        hold: true,
      },
    );
  }
  const expiresAt = ask.nowSec + sent.value.expires_in;
  const pass = {
    lastToken: sent.value.access_token,
    lastRefreshToken: sent.value.refresh_token,
    tokenExpiry: String(expiresAt),
  };
  const renewed = { ok: true, value: { token: pass.lastToken, expiresAt } } as const;
  // Planned in `prepare`, so never null; a null would keep the old text as the new one, which nothing reads.
  const next = withPob2Pass(prepared.value.old, pass) ?? prepared.value.old;
  const saved = await save(deps, ask.settingsPath, { ...prepared.value, next, pass });
  if (saved.ok) {
    // R7: only once Settings.xml holds the new pass; a copy that holds the only live pass is never pruned by its renewal.
    await pruneAfterSave(deps, ask.settingsPath, prepared.value.copy);
    return answered(renewed);
  }
  // The old pass is dead now: the new one stays in a copy (and the temp file) whatever happens to the copy.
  await deps.keepCopy(ask.settingsPath, encode(next)).then(
    () => 'kept',
    () => 'lost',
  );
  return saved.error === 'opened'
    ? answered(refused(POB2_RENEW_TEXT.opened), { hold: true })
    : answered(renewed, { spent: POB2_RENEW_TEXT.unsaved });
};

/**
 * D-S46-4: one renewer per daemon. A call during a renewal waits for its result. A refresh token GGG refused, or one spent
 * on a pass that could not be saved, is kept by its sha256 only and answered with no request. After a failure the renewer
 * answers the failed text for 60 s with no request and no copy (review W2).
 */
export const createPob2Renewer = (deps: Pob2RenewDeps): Pob2Renewer => {
  const spent = new Map<string, RenewText>();
  const hold = { untilMs: Number.NEGATIVE_INFINITY };
  const flight: { current: Promise<Pob2Renewed> | null } = { current: null };
  const run = async (ask: Pob2RenewAsk, key: string): Promise<Pob2Renewed> => {
    const outcome = await renewOnce(deps, ask);
    if (outcome.spent !== null) {
      spent.set(key, outcome.spent);
    }
    if (outcome.hold) {
      hold.untilMs = deps.now() + HOLD_MS;
    }
    return outcome.answer;
  };
  return {
    renew: async (ask) => {
      const key = sha256(ask.refreshToken);
      const known = spent.get(key);
      if (known !== undefined) {
        return refused(known);
      }
      if (flight.current === null && deps.now() < hold.untilMs) {
        return FAILED;
      }
      flight.current ??= run(ask, key).finally(() => {
        flight.current = null;
      });
      return await flight.current;
    },
  };
};
