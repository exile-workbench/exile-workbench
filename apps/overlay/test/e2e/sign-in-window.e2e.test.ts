// @layer e2e. S16 AC59, AC60, S48 AC47: the real login window of a plugin's identity in a hidden Electron: every request of
// the site comes through the stub proxy, which alone knows the site's name, none straight; a proxy that answers nothing
// is a failed load the site never sees; the session goes to the plugin's route once and home's partition keeps nothing.
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';
import { beforeAll, describe, it } from 'vitest';
import { bundleLogin, launchLogin, onBar, typeAddress, type LoginAppRun } from './login-app.ts';
import {
  OTHER_COOKIE,
  SESSION,
  SHARED_WHY,
  STUB_HOST,
  VISITOR,
  type LoginSetup,
} from './login-servers.ts';
import { CLEANUP_MS, START_MS } from './overlay-app.ts';
import type { RunningTest } from './scenario-support.ts';

const TEST_MS = loadScaledMs(60_000);
const CANARIES = [SESSION, VISITOR, OTHER_COOKIE] as const;
const onLogin = (url: string): boolean => url.endsWith('/login');
const go = (path: string): string => `location.href = '${path}'; true`;

// Kept at this level for Electron's proxy and its partitions; the words are login-check.test.ts's.
describe.concurrent('the login window of a plugin identity, every window hidden', () => {
  slotPerTest();
  const held = { bundle: '' };
  beforeAll(async () => {
    held.bundle = await bundleLogin();
  }, START_MS);

  const launch = async (
    test: RunningTest,
    account: string,
    more: Partial<LoginSetup>,
  ): Promise<LoginAppRun> => {
    const run = await launchLogin(held.bundle, {
      account: 'Second-4321',
      ownAccounts: [account],
      ...more,
    });
    test.onTestFinished(run.stop, CLEANUP_MS);
    return run;
  };

  it(
    'a sign-in goes only through the proxy, names the account prepare named and hands the session to the plugin once',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, 'Second#4321', { proxy: 'up' });
      const page = await run.cdpOf(onLogin);
      await page.evaluate(go('/do-login'));
      const done = await run.stateWhen((now) => now.saved > 0 && now.windows.length === 0);
      expect(done).toMatchObject({ saved: 1, notices: [], visible: 0, homeCookies: 0 });
      expect(run.sessions).toEqual([JSON.stringify({ value: SESSION })]);
      expect(run.posts).toEqual([]);
      expect(run.site.hits).toEqual(expect.arrayContaining(['/login', '/do-login', '/my-account']));
      expect(run.site.direct).toEqual([]);
      expect(run.proxy?.refused).toEqual([]);
      expect(run.proxy?.hits.length).toBeGreaterThanOrEqual(run.site.hits.length);
      const text = `${run.log()}\n${run.state().notices.join('\n')}`;
      expect(CANARIES.filter((value) => text.includes(value))).toEqual([]);
    },
    TEST_MS,
  );

  it(
    'R59: a link typed in the bar goes only through the proxy, and a refusal names no paste field',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, 'Second#4321', { proxy: 'up' });
      await run.cdpOf(onLogin);
      const bar = await run.cdpOf(onBar);
      await typeAddress(bar, `http://${STUB_HOST}/reset`);
      await run.cdpOf((url) => url.endsWith('/reset'));
      expect(run.proxy?.hits).toContain('/reset');
      await typeAddress(bar, `${run.foreign.origin}/landing`);
      const refused = await run.stateWhen((now) => now.notices.length > 0);
      expect(refused.notices[0]).toContain('did not open');
      expect(refused.notices[0]).not.toContain('paste');
      expect(run.site.direct).toEqual([]);
      expect(run.foreign.hits).toEqual([]);
      expect(run.proxy?.refused).toEqual([]);
    },
    TEST_MS,
  );

  it(
    'the title keeps the identity past each navigation, and its window opens no devtools',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, 'Second#4321', { proxy: 'up' });
      await run.cdpOf(onLogin);
      const loaded = await run.stateWhen(
        (now) => now.windows[0]?.title.endsWith('.invalid') === true,
      );
      expect(loaded.windows[0]?.title).toMatch(/ as second - www\.trade-stub\.invalid$/u);
      run.command('devtools');
      const asked = await run.stateWhen((now) => now.devtools > 0 && now.devtoolsControl);
      expect(asked.windows[0]?.devToolsOpen).toBe(false);
    },
    TEST_MS,
  );

  it(
    'an exit that turned shared since prepare closes the window at the next page, says why and saves nothing',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, 'Second#4321', { proxy: 'up', exit: 'shared' });
      const page = await run.cdpOf(onLogin);
      await page.evaluate(go('/do-login'));
      const closed = await run.stateWhen((now) => now.windows.length === 0);
      expect(closed.notices).toEqual([`Sign in: second closed: ${SHARED_WHY}`]);
      expect(run.sessions).toEqual([]);
    },
    TEST_MS,
  );

  it(
    'a proxy that answers nothing is a failed load the site never sees, never a direct one',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, 'Second#4321', { proxy: 'dead' });
      const failed = await run.stateWhen((now) => now.notices.length > 0);
      expect(failed.notices[0]).toMatch(/login page did not load \(ERR_[A-Z_]+\)/u);
      expect(failed.notices[0]).not.toContain('paste');
      expect(run.site.hits).toEqual([]);
      expect(run.site.direct).toEqual([]);
      expect(run.sessions).toEqual([]);
    },
    TEST_MS,
  );
});
