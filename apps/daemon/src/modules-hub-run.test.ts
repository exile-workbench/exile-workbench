// @layer module. S15a R1, R17, AC1: the composed daemon (runMain) over a temp data folder registers the five Run screens in registry order, screens.ts holds their lines in nav order, and the status module serves the logs days behind the token.
// eslint-disable-next-line no-restricted-imports -- the test plants a log file in its temp data folder
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HubScreensAnswerSchema, LogDaysAnswerSchema } from '@exile-workbench/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  callComposed as call,
  composedDaemons,
  screensTsIds,
  type ComposedDaemon,
} from './composed-daemon.testing.ts';

const RUN_IDS = ['status', 'logs', 'budget', 'jobs', 'about'] as const;
// One in-process daemon start and stop over a fresh store, under gate load.
const TEST_TIMEOUT_MS = 30_000;

describe('Run screens registration', () => {
  const daemons = composedDaemons();
  afterEach(daemons.clean);
  const started = async (): Promise<{ daemon: ComposedDaemon; dataDir: string }> => {
    const dataDir = await daemons.folder('ew-hub-run-');
    await mkdir(join(dataDir, 'logs'), { recursive: true });
    await writeFile(
      join(dataDir, 'logs', 'daemon-2026-10-30.jsonl'),
      '{"level":30,"time":1,"msg":"x"}\n',
    );
    const daemon = await daemons.start(dataDir);
    return { daemon, dataDir };
  };

  it(
    'the modules register status, logs, jobs, budget, plugins and about with section run, both games and no noData, in that order, and screens.ts holds the Run lines status, logs, budget, jobs, about',
    async () => {
      const { daemon } = await started();
      const answer = await call(daemon, { method: 'GET', path: '/hub/screens', token: true });
      expect(answer.status).toBe(200);
      const parsed = HubScreensAnswerSchema.parse(answer.body);
      const run = parsed.screens.filter((s) => s.section === 'run');
      expect(run.map((s) => [s.id, s.title, s.module])).toEqual([
        ['status', 'Status', 'status'],
        ['logs', 'Logs', 'status'],
        ['jobs', 'Jobs', 'jobs'],
        ['budget', 'Budget', 'bank'],
        // S48 R12: the settings module's Plugins screen, registered before lifecycle's About.
        ['plugins', 'Plugins', 'settings'],
        ['about', 'About', 'lifecycle'],
      ]);
      for (const screen of run) {
        expect([screen.id, screen.games, screen.noData]).toEqual([screen.id, ['poe1', 'poe2'], {}]);
      }

      expect(await screensTsIds(RUN_IDS)).toEqual([...RUN_IDS]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'the status module serves GET /hub/data/logs/days behind the token over its data folder',
    async () => {
      const { daemon } = await started();
      const refused = await call(daemon, {
        method: 'GET',
        path: '/hub/data/logs/days',
        token: false,
      });
      expect(refused.status).toBe(401);
      const answer = await call(daemon, {
        method: 'GET',
        path: '/hub/data/logs/days',
        token: true,
      });
      expect(answer.status).toBe(200);
      expect(LogDaysAnswerSchema.parse(answer.body).days).toContain('2026-10-30');
    },
    TEST_TIMEOUT_MS,
  );
});
