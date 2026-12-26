// @layer module. S15a R27: over the real modules, every Jobs row's switch is the setting that turns that very job on and off, and a row with no switch follows no setting.
import { JobsAnswerSchema, SettingsAnswerSchema } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { switchNote, switchOf } from '../hub/src/screens/jobs/switch-view.ts';
import { callComposed, composedDaemons } from './composed-daemon.testing.ts';
import { MODULES } from './modules.ts';
import { settingsSchemasOf } from './start/store.ts';

// At most three in-process daemon starts and stops over fresh stores, under gate load.
const TEST_TIMEOUT_MS = 60_000;
const LEAGUES = { poe1League: 'Covens', poe2League: 'Standard' } as const;
const JOBS = [
  'ninja-poe2',
  'ninja-poe1',
  'rates-fallback',
  'backup',
  'backup-poe1',
  'grading-poe2',
  'grading-poe1',
  'shop-watch-poe2',
  'shop-watch-poe1',
  'market-watch-poe2',
  'market-watch-poe1',
  'scanner-poe1',
  'sales-watch-poe2',
  'sales-watch-poe1',
  'characters',
  'stash-watch-poe1',
  'stash-prune-poe1',
] as const;
const daemons = composedDaemons();
afterEach(daemons.clean);

type Switches = { readonly enabled: boolean; readonly poe1Enabled: boolean };

/** The sections of every module whose schema takes `enabled` or `poe1Enabled`, each such member set. */
const sectionsWith = (switches: Switches): Readonly<Record<string, object>> =>
  Object.fromEntries(
    [...settingsSchemasOf(MODULES)].flatMap(([name, schema]) => {
      const taken = Object.fromEntries(
        Object.entries(switches).filter(([key, on]) => schema.safeParse({ [key]: on }).success),
      );
      return Object.keys(taken).length === 0 ? [] : [[name, taken]];
    }),
  );

/** Each job of a daemon started on those switches: its running state, what its row's switch shows, and the note it would carry if it did not run yet. */
const jobsUnder = async (switches: Switches, leagues: object = LEAGUES) => {
  const dir = await daemons.folder('ew-job-switches-', {
    v: 1,
    ...sectionsWith(switches),
    trade: { ...leagues, ownAccounts: ['Seller1#0001'] },
  });
  const daemon = await daemons.start(dir);
  const read = async (path: string) => (await callComposed(daemon, { method: 'GET', path })).body;
  const { sections } = SettingsAnswerSchema.parse(await read('/settings'));
  const { jobs } = JobsAnswerSchema.parse(await read('/jobs'));
  const trade = sections.find(({ name }) => name === 'trade');
  return new Map(
    jobs.map(({ status, owner }) => {
      const section = sections.find(({ name }) => name === owner);
      const shown = switchOf(section, status);
      const waits = switchNote({ on: true, pending: true }, { ...status, enabled: false }, trade);
      return [status.name, { runs: status.enabled, shown, waits }];
    }),
  );
};

describe('the Jobs switches over the real workers', () => {
  it(
    'a row shows a switch exactly when a setting turns its job on and off, and the switch reads that setting for its own game',
    async () => {
      const poe2Only = await jobsUnder({ enabled: true, poe1Enabled: false });
      const poe1Only = await jobsUnder({ enabled: false, poe1Enabled: true });
      const none = await jobsUnder({ enabled: false, poe1Enabled: false });
      expect(new Set(none.keys())).toEqual(new Set(JOBS));

      const wrong = [poe2Only, poe1Only, none].flatMap((rows) =>
        [...rows].flatMap(([name, { runs, shown }]) =>
          shown === null || shown.on === runs ? [] : [`${name}: runs ${String(runs)}`],
        ),
      );
      const follows = (name: string): boolean =>
        new Set([poe2Only, poe1Only, none].map((rows) => rows.get(name)?.runs)).size > 1;
      const unlike = [...none].flatMap(([name, { shown }]) =>
        (shown !== null) === follows(name) ? [] : [name],
      );
      expect({ wrong, unlike }).toEqual({ wrong: [], unlike: [] });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'with every switch on and no league set, a row whose job does not run names its league, and one whose job runs never does',
    async () => {
      const rows = await jobsUnder({ enabled: true, poe1Enabled: true }, {});
      const switched = [...rows].filter(([, { shown }]) => shown !== null);
      expect(switched.filter(([, { runs }]) => !runs).length).toBeGreaterThan(0);
      const wrong = switched.flatMap(([name, { runs, waits }]) =>
        runs === (waits === 'applies after the daemon restarts') ? [] : [`${name}: ${waits ?? ''}`],
      );
      expect(wrong).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});
