// createLoginCheck (S16 R53 to R56): after a navigation past the login page it asks the site who is signed in, holds the account against Configure's own accounts and only then hands the daemon the session cookie, the same before the question and at the save. Every outcome is words; none holds the value.
import { parseJson, SettingsAnswerSchema, type Result } from '@exile-workbench/contracts';
import { foldedAccount, sameAccount } from '@exile-workbench/contracts/account-name';
import { accountOf } from '@exile-workbench/contracts/account-page';
import { isSessionIdForm } from '@exile-workbench/contracts/session-id';
import { z } from 'zod';
import type { DaemonClient } from '../daemon-client/client.ts';

/** How long a page may load before its loading is ended: one image that never comes must not refuse a sign-in. */
const LOAD_MS = 30_000;
/** How long the site may take to answer, counted once the page stopped loading. */
const ASK_MS = 15_000;
export const PASTE_INSTEAD =
  'You can paste the POESESSID cookie in Configure, under Trade session, instead.';
/** S16 R57: an identity's window has no paste field. */
const ASK_AGAIN = 'Close this window and open it again to try once more.';

/** S48 R42: the plugin's answer to the save of its identity's session. */
export type IdentitySaved =
  | { readonly kind: 'saved' }
  | { readonly kind: 'refused'; readonly why: string }
  /** No answer came, or none that could be read: the end is not known. */
  | { readonly kind: 'not-known' };

/** S16 R57: the sign-in of a plugin's identity: the one account it must name, and the plugin's save. */
export type IdentityOwner = {
  readonly account: string;
  readonly save: (value: string) => Promise<IdentitySaved>;
};

// The page is remote content, so its answer is a claim: the shape is checked here, the account is read by accountOf.
const ClaimSchema = z.strictObject({
  status: z.int(),
  redirected: z.boolean(),
  body: z.string(),
});
const OwnAccountsSchema = z.looseObject({ ownAccounts: z.array(z.string()).default([]) });

export type LoginCheckDeps = {
  readonly client: Pick<DaemonClient, 'settings' | 'saveSession'>;
  /** S16 R57: present = the sign-in of a plugin's identity; `client` is then never asked. */
  readonly identity?: IdentityOwner;
  /** Settles once the page stopped loading: no question runs in it before that. */
  readonly loaded: () => Promise<void>;
  readonly stopLoading: () => void;
  /** The page's own request for /my-account, aborted after `limitMs`, its answer unread. */
  readonly ask: (limitMs: number) => Promise<unknown>;
  /** The session cookie of this window's partition, null when it holds none. */
  readonly cookie: () => Promise<string | null>;
  readonly wait: (ms: number) => Promise<void>;
  /** False once the window is closed: nothing is saved after it. */
  readonly open: () => boolean;
  readonly say: (text: string) => void;
  readonly saved: () => void;
  readonly log: (line: string) => void;
};

/** `signed-out` is the window's ordinary state and is not said. */
type Outcome =
  | { readonly kind: 'signed-out' | 'dropped' }
  /** `note` is said beside the save, null when there is nothing to add. */
  | { readonly kind: 'saved'; readonly note: string | null }
  /** Also a save whose end is not known: `log` says which. */
  | { readonly kind: 'refused'; readonly why: string; readonly log: string };

const refused = (why: string, log: string): Outcome => ({ kind: 'refused', why, log });

const insteadOf = (deps: LoginCheckDeps): string =>
  deps.identity === undefined ? PASTE_INSTEAD : ASK_AGAIN;

const unconfirmedBy =
  (deps: LoginCheckDeps) =>
  (what: string): Outcome =>
    refused(
      `The trade site did not confirm the sign-in (${what}), so nothing was saved. ${insteadOf(deps)}`,
      `the sign-in is not confirmed: ${what}, nothing saved`,
    );

/** The signed-in account, or the outcome that ends the check. */
const askAccount = async (deps: LoginCheckDeps): Promise<Result<string, Outcome>> => {
  const unconfirmed = unconfirmedBy(deps);
  const stopped = await Promise.race([
    deps.loaded().then(() => true),
    deps.wait(LOAD_MS).then(() => false),
  ]);
  if (!stopped) {
    deps.stopLoading();
  }
  // The asking page can leave and take its promise with it: the wait always ends the check.
  const answer = await Promise.race([
    deps.ask(ASK_MS).then(
      (value) => ClaimSchema.safeParse(value),
      () => null,
    ),
    deps.wait(ASK_MS).then(() => null),
  ]);
  if (answer === null) {
    return { ok: false, error: unconfirmed('it did not answer') };
  }
  if (!answer.success) {
    return { ok: false, error: unconfirmed('its answer is unreadable') };
  }
  const { status, redirected, body } = answer.data;
  if (redirected) {
    return { ok: false, error: { kind: 'signed-out' } };
  }
  if (status !== 200) {
    return { ok: false, error: unconfirmed(`it answered HTTP ${String(status)}`) };
  }
  const account = accountOf(body);
  return account === null
    ? { ok: false, error: unconfirmed('its page names no account') }
    : { ok: true, value: account };
};

/** Configure's own accounts, or a refusal: an unread list never counts as an empty one, a blank name names nobody. */
const ownAccounts = async (deps: LoginCheckDeps): Promise<Result<readonly string[], string>> => {
  const answer = await deps.client.settings();
  const settings =
    answer.kind === 'answer' && answer.status === 200
      ? parseJson(answer.body, SettingsAnswerSchema, 'SettingsAnswer')
      : null;
  if (settings?.ok !== true) {
    return { ok: false, error: 'GET /settings unread' };
  }
  const trade = settings.value.sections.find((section) => section.name === 'trade')?.value ?? {};
  const own = OwnAccountsSchema.safeParse(trade);
  return own.success
    ? { ok: true, value: own.data.ownAccounts.filter((name) => foldedAccount(name) !== '') }
    : { ok: false, error: 'trade.ownAccounts unread' };
};

/** What a save takes besides the confirmed account. */
type Held = {
  /** The session cookie as it was before the question. */
  readonly before: string | null;
  /** True once another page arrived: its own check decides. */
  readonly overtaken: () => boolean;
  readonly note: string | null;
};

const NOT_KNOWN = 'the daemon gave no answer to the save';

// S48 R42: the plugin stores it; its refusal is its own words.
const identitySave = async (owner: IdentityOwner, value: string, held: Held): Promise<Outcome> => {
  const answer = await owner.save(value);
  switch (answer.kind) {
    case 'saved':
      return { kind: 'saved', note: held.note };
    case 'refused':
      return refused(
        `You are signed in, but nothing was saved: ${answer.why} ${ASK_AGAIN}`,
        'the plugin did not store it, nothing saved',
      );
    case 'not-known':
      return refused(
        `You are signed in, but ${NOT_KNOWN}, so it is not known whether the session was saved. ${ASK_AGAIN}`,
        `${NOT_KNOWN}, the end is not known`,
      );
  }
};

const save = async (deps: LoginCheckDeps, held: Held): Promise<Outcome> => {
  const unconfirmed = unconfirmedBy(deps);
  const value = await deps.cookie();
  if (held.overtaken() || !deps.open()) {
    return { kind: 'dropped' };
  }
  if (value === null || !isSessionIdForm(value)) {
    return unconfirmed('it set no session cookie of the known form');
  }
  if (value !== held.before) {
    return unconfirmed('its session changed while it was checked');
  }
  if (deps.identity !== undefined) {
    return identitySave(deps.identity, value, held);
  }
  const answer = await deps.client.saveSession(value);
  if (answer.kind === 'answer' && answer.status === 200) {
    return { kind: 'saved', note: held.note };
  }
  if (answer.kind === 'unreachable') {
    return refused(
      `You are signed in, but ${NOT_KNOWN}, so it is not known whether the session was saved. Open Configure and read the line under Trade session. ${PASTE_INSTEAD}`,
      `${NOT_KNOWN}, the end is not known`,
    );
  }
  const what =
    answer.kind === 'answer'
      ? `the daemon did not store it (HTTP ${String(answer.status)})`
      : 'the daemon could not be asked';
  return refused(
    `You are signed in, but ${what}, so nothing was saved. ${PASTE_INSTEAD}`,
    `${what}, nothing saved`,
  );
};

// S16 R57: the one account the plugin named, or nothing is saved.
const checkIdentity = async (
  deps: LoginCheckDeps,
  owner: IdentityOwner,
  held: Held & { readonly account: string },
): Promise<Outcome> =>
  sameAccount(held.account, owner.account)
    ? save(deps, held)
    : refused(
        `This is not the account ${owner.account}: you signed in as ${held.account}, so nothing was saved.`,
        'the signed-in account is not the one asked for, nothing saved',
      );

const checkOnce = async (deps: LoginCheckDeps, overtaken: () => boolean): Promise<Outcome> => {
  const before = await deps.cookie();
  const account = await askAccount(deps);
  if (!account.ok) {
    return account.error;
  }
  if (deps.identity !== undefined) {
    return checkIdentity(deps, deps.identity, {
      before,
      overtaken,
      note: null,
      account: account.value,
    });
  }
  const own = await ownAccounts(deps);
  if (!own.ok) {
    return refused(
      `You are signed in, but the daemon did not say which account is yours, so nothing was saved. ${PASTE_INSTEAD}`,
      `${own.error}, nothing saved`,
    );
  }
  const signedIn = foldedAccount(account.value);
  if (own.value.length > 0 && !own.value.some((name) => foldedAccount(name) === signedIn)) {
    return refused(
      `You signed in as ${account.value}, but Configure names ${own.value.join(', ')} as your own account, so nothing was saved. Log out in the login window and sign in to that account, or change it in Configure, trade.`,
      'the signed-in account is not one of trade.ownAccounts, nothing saved',
    );
  }
  const note =
    own.value.length > 0
      ? null
      : `The trade session of ${account.value} is saved. Configure names no account of yours, so no other account would have been refused.`;
  return save(deps, { before, overtaken, note });
};

/** One check at a time; a page that arrives during one gets its own check, and the first one ends without a word or a save. */
export const createLoginCheck = (deps: LoginCheckDeps): { readonly arrived: () => void } => {
  const state = { checking: false, again: false };
  const settle = (outcome: Outcome): void => {
    const { again } = state;
    state.checking = false;
    state.again = false;
    if (outcome.kind === 'saved') {
      deps.log('login: the session is saved');
      deps.saved();
      if (outcome.note !== null) {
        deps.say(outcome.note);
      }
      return;
    }
    if (!deps.open()) {
      deps.log('login: the window closed, nothing saved');
      return;
    }
    if (again) {
      arrived();
    } else if (outcome.kind === 'refused') {
      deps.log(`login: ${outcome.log}`);
      deps.say(outcome.why);
    }
  };
  const arrived = (): void => {
    if (state.checking) {
      state.again = true;
      return;
    }
    state.checking = true;
    checkOnce(deps, () => state.again).then(settle, () => {
      // The error's own text stays out: it can quote a page's address.
      settle(unconfirmedBy(deps)('the check failed'));
    });
  };
  return { arrived };
};
