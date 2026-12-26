// guideFirstStart (S38 R15-R17): names what a first start still lacks (an e-mail, a sign-in to the trade site), opens Configure once, applies a contact typed later by a restart, waits until both exist and then fills the league of the chosen game (first-league.ts). A start that lacks nothing only runs that fill.
import { isPlainEmail, parseJson, type Result } from '@exile-workbench/contracts';
import { CONFIGURE_PLACE } from '@exile-workbench/contracts/header-league';
import { z } from 'zod';
import type { DaemonClient } from '../daemon-client/client.ts';
import type { GameProfile } from '../host-config.ts';
import { fillFirstStart, readTrade, type FillClient } from './first-league.ts';
import type { DeliberateRestart } from './supervisor.ts';

/** S38 R17: a loopback read answered from memory. */
const POLL_MS = 2000;

// The keys the guide reads; every other member of /status passes untouched (as launcher.ts reads it).
const LeagueName = z.string().nullish();
const StatusNeedsSchema = z.looseObject({
  session: z.boolean(),
  modules: z.array(z.looseObject({ name: z.string(), state: z.string() })),
  config: z.looseObject({ poe1League: LeagueName, poe2League: LeagueName }),
});

const OTHER_COPY_TEXT =
  'Your e-mail is saved, but another copy of Exile Workbench runs the daemon. Close that copy and start this one again.';

type GuideDeps = {
  readonly client: FillClient;
  readonly game: GameProfile;
  /** A daemon found running: an earlier overlay (a game switch) may have started it before the contact was typed. */
  readonly reused: boolean;
  readonly log: (line: string) => void;
  readonly alert: (text: string) => void;
  readonly configure: () => void;
  readonly restart: DeliberateRestart;
  readonly wait: (ms: number) => Promise<void>;
  readonly active: () => boolean;
};

/** What pricing needs, each true once it is there. */
type Has = {
  readonly contact: boolean;
  readonly session: boolean;
  readonly league: boolean;
  /** The trade module: off until the daemon starts with a contact (S3 R3). */
  readonly trade: boolean;
};

const statusOf = (answer: Awaited<ReturnType<DaemonClient['status']>>) =>
  answer.kind === 'answer' && answer.status === 200
    ? parseJson(answer.body, StatusNeedsSchema, 'Status')
    : null;

const readHas = async (client: FillClient, game: GameProfile): Promise<Result<Has, string>> => {
  const status = statusOf(await client.status());
  const trade = await readTrade(client);
  if (status?.ok !== true || !trade.ok) {
    return { ok: false, error: trade.ok ? 'GET /status unread' : trade.error };
  }
  const { config, modules, session } = status.value;
  const contact = trade.value['contact'];
  const league = game === 'poe1' ? config.poe1League : config.poe2League;
  return {
    ok: true,
    value: {
      contact: typeof contact === 'string' && isPlainEmail(contact),
      session,
      league: (league ?? '') !== '',
      trade: modules.find((row) => row.name === 'trade')?.state !== 'off',
    },
  };
};

/** S38 R15: the notification, each missing item by name. */
export const missingNotice = (has: Pick<Has, 'contact' | 'session'>): string => {
  const missing = [
    ...(has.contact ? [] : ['your e-mail']),
    ...(has.session ? [] : ['your sign-in to the trade site']),
  ];
  return `To price items Exile Workbench needs ${missing.join(' and ')}: ${CONFIGURE_PLACE}`;
};

/** What this start already did. */
type Progress = Set<'told' | 'restarted' | 'fillFailed'>;
type Step = 'again' | 'wait' | 'done';

const fill = async (deps: GuideDeps): Promise<boolean> => {
  const result = await fillFirstStart(deps);
  if (result.kind === 'written' && result.restartNeeded) {
    const what = result.league === null ? 'the trade settings' : `league ${result.league}`;
    const restarted = await deps.restart(`${what} written`, { reusedToo: true });
    if (!restarted.ok) {
      deps.log(`launcher: restart: ${restarted.error}`);
    }
  }
  return result.kind !== 'failed';
};

// A contact typed after the daemon started applies only at its start: one restart, a reused daemon's too (R17).
const applyContact = async (deps: GuideDeps, progress: Progress): Promise<Step> => {
  if (progress.has('restarted')) {
    return 'wait';
  }
  progress.add('restarted');
  const restarted = await deps.restart('the contact written', { reusedToo: true });
  if (!restarted.ok) {
    deps.log(`launcher: restart: ${restarted.error}`);
    deps.alert(OTHER_COPY_TEXT);
  }
  return 'again';
};

const tell = (deps: GuideDeps, progress: Progress, has: Has): Step => {
  if (!progress.has('told')) {
    progress.add('told');
    deps.log(`launcher: ${missingNotice(has)}`);
    deps.alert(missingNotice(has));
    deps.configure();
  }
  progress.delete('fillFailed');
  return 'wait';
};

const step = async (deps: GuideDeps, progress: Progress): Promise<Step> => {
  const read = await readHas(deps.client, deps.game);
  if (!deps.active()) {
    return 'done';
  }
  if (!read.ok) {
    if (progress.has('told') || progress.has('restarted')) {
      return 'wait';
    }
    deps.log(`launcher: first start fill skipped: ${read.error}`);
    return 'done';
  }
  const has = read.value;
  if (has.contact && !has.trade && (progress.has('told') || deps.reused)) {
    return applyContact(deps, progress);
  }
  // With the league set the start lacks nothing it must ask for now: a lost sign-in shows in the panel and the page.
  if (!has.contact || !(has.session || has.league)) {
    return tell(deps, progress, has);
  }
  // S16 R9: a failed fill is not repeated, unless the sign-in it failed on was replaced.
  if (progress.has('fillFailed') || (await fill(deps))) {
    return 'done';
  }
  progress.add('fillFailed');
  return 'again';
};

/** Runs until the start lacks nothing or `active` says the app quits. */
export const guideFirstStart = async (deps: GuideDeps): Promise<void> => {
  const progress: Progress = new Set();
  for (;;) {
    const next = await step(deps, progress);
    if (next === 'done') {
      return;
    }
    if (next === 'wait') {
      await deps.wait(POLL_MS);
    }
    if (!deps.active()) {
      return;
    }
  }
};
