// @layer e2e. S16 AC52 to AC58: the real login window in a hidden Electron over a local stub site: a sign-in is saved once through the daemon and no file keeps its cookie, a closed window saves nothing and keeps nothing, a foreign page, redirect and pop-up are refused before any request, the pages run locked, and no log line or notice holds a cookie's value.
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Cdp } from './cdp-client.ts';
import {
  bundleLogin,
  launchLogin,
  type LoginAppRun,
  onBar,
  POLL,
  typeAddress,
} from './login-app.ts';
import { OTHER_COOKIE, SESSION, VISITOR, type LoginSetup } from './login-servers.ts';
import { CLEANUP_MS, START_MS } from './overlay-app.ts';
import type { RunningTest } from './scenario-support.ts';

const TEST_MS = loadScaledMs(60_000);
const CANARIES = [SESSION, VISITOR, OTHER_COOKIE] as const;
const LOCKED = {
  sandbox: true,
  contextIsolation: true,
  webSecurity: true,
  nodeIntegration: false,
  preload: null,
} as const;
const POST = JSON.stringify({ poesessid: SESSION });
const onLogin = (url: string): boolean => url.endsWith('/login');
const go = (path: string): string => `location.href = '${path}'; true`;

// Kept at this level for Electron's session, cookies, pop-ups and sandbox; the words and the checks are login-check.test.ts's.
describe.concurrent('login window, every window hidden', () => {
  slotPerTest();
  const held = { bundle: '' };
  beforeAll(async () => {
    held.bundle = await bundleLogin();
  }, START_MS);

  const launch = async (
    test: RunningTest,
    setup: Partial<LoginSetup> = {},
    hurry = 1,
  ): Promise<LoginAppRun> => {
    const run = await launchLogin(
      held.bundle,
      { account: 'Exile-1234', ownAccounts: [], ...setup },
      hurry,
    );
    test.onTestFinished(run.stop, CLEANUP_MS);
    return run;
  };
  const atLogin = async (
    test: RunningTest,
  ): Promise<{ readonly run: LoginAppRun; readonly page: Cdp }> => {
    const run = await launch(test);
    return { run, page: await run.cdpOf(onLogin) };
  };
  const expectNoValue = (run: LoginAppRun): void => {
    const text = `${run.log()}\n${run.state().notices.join('\n')}`;
    expect(CANARIES.filter((value) => text.includes(value))).toEqual([]);
  };

  it(
    'a sign-in sends the session cookie once to the daemon with the token, closes the window and signals once, and no log line or file of the whole home holds a value after the quit',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, { ownAccounts: ['Exile#1234'] });
      const page = await run.cdpOf(onLogin);
      await page.evaluate(go('/do-login'));
      const done = await run.stateWhen((now) => now.saved > 0 && now.windows.length === 0);
      // The fake daemon answers a wrong token 401 before its handler counts a post.
      expect(run.posts).toEqual([POST]);
      expect(done).toMatchObject({ saved: 1, notices: [], visible: 0 });
      await vi.waitFor(() => {
        expect(run.log()).toContain('login: the session is saved');
      }, POLL);
      expectNoValue(run);
      expect(await run.quitAndSearch(CANARIES)).toEqual([]);
    },
    TEST_MS,
  );

  it(
    'a window closed before the sign-in saves nothing and its cookies are gone, also when the page would keep the window open',
    async (test) => {
      const { expect } = test;
      const { run, page } = await atLogin(test);
      await run.stateWhen((now) => now.cookies > 0);
      // A page may hold a window only once its user touched it.
      await page.send('Runtime.evaluate', {
        expression: 'window.onbeforeunload = () => "stay"; true',
        userGesture: true,
      });
      run.command('close');
      const closed = await run.stateWhen((now) => now.windows.length === 0 && now.cookies === 0);
      expect(closed).toMatchObject({ saved: 0, notices: [], visible: 0 });
      expect(run.posts).toEqual([]);
    },
    TEST_MS,
  );

  it(
    'a page whose own fetch claims a signed-in account is not believed: the site itself is asked',
    async (test) => {
      const { expect } = test;
      const { run, page } = await atLogin(test);
      await page.evaluate(go('/forged'));
      await vi.waitFor(() => {
        expect(run.site.hits).toContain('/my-account');
      }, POLL);
      const next = await run.cdpOf((url) => url.endsWith('/forged'));
      await next.evaluate(go('/do-login'));
      await run.stateWhen((now) => now.saved > 0);
      expect(run.posts).toEqual([POST]);
    },
    TEST_MS,
  );

  it(
    'an account page with an image that never answers is still saved',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, { hangingImage: true }, 20);
      const page = await run.cdpOf(onLogin);
      await page.evaluate(go('/do-login'));
      const done = await run.stateWhen((now) => now.saved + now.notices.length > 0);
      expect(done.saved).toBe(1);
      expect(run.posts).toEqual([POST]);
    },
    TEST_MS,
  );

  it(
    'a login page that did not load is said, and the next click loads it again',
    async (test) => {
      const { expect } = test;
      const run = await launch(test, { siteDown: true });
      const failed = await run.stateWhen((now) => now.notices.length > 0);
      expect(failed.notices[0]).toContain('login page did not load (ERR_');
      run.command('open');
      const page = await run.cdpOf(onLogin);
      expect(await page.evaluate('document.body.textContent')).toBe('log in');
    },
    TEST_MS,
  );

  it(
    'a foreign page, redirect and pop-up, and a pop-up of the site itself, are refused before a request and named by host alone',
    async (test) => {
      const { expect } = test;
      const { run, page } = await atLogin(test);
      const { host } = new URL(run.foreign.origin);

      await page.evaluate(go(`${run.foreign.origin}/landing?code=one-time`));
      const first = await run.stateWhen((now) => now.notices.length > 0);
      expect(first.notices[0]).toContain(`did not open ${host}.`);
      await page.evaluate(go('/to-foreign'));
      await vi.waitFor(() => {
        expect(run.site.hits).toContain('/to-foreign');
      }, POLL);
      expect(await page.evaluate(`window.open('${run.foreign.origin}/pop') === null`)).toBe(true);
      expect(await page.evaluate(`window.open('${run.site.origin}/pop') === null`)).toBe(true);
      await vi.waitFor(() => {
        expect(run.log().split(`refused to open ${host}`).length - 1).toBe(3);
      }, POLL);

      const now = run.state();
      expect(now.windows.map((window) => window.url)).toEqual([`${run.site.origin}/login`]);
      expect(run.foreign.hits).toEqual([]);
      expect(run.log()).not.toMatch(/one-time|landing/u);
      expectNoValue(run);
    },
    TEST_MS,
  );

  it(
    'the same refusal is said once within a try and again after a click on the button or the login page shown again',
    async (test) => {
      const { expect } = test;
      const { run, page } = await atLogin(test);
      const { host } = new URL(run.foreign.origin);
      const refuse = async (times: number): Promise<number> => {
        await page.evaluate(`window.open('${run.foreign.origin}/pop') === null`);
        await vi.waitFor(() => {
          expect(run.log().split(`refused to open ${host}`).length - 1).toBe(times);
        }, POLL);
        const before = (await run.stateWhen(() => true)).shown;
        // A state written after the refusal: the click below is counted by it too.
        run.command('open');
        const now = await run.stateWhen((state) => state.shown > before);
        return now.notices.length;
      };
      await page.evaluate(`window.open('${run.foreign.origin}/pop') === null`);
      expect(await refuse(2)).toBe(1);
      expect(await refuse(3)).toBe(2);
      await page.evaluate(`window.open('${run.foreign.origin}/pop') === null`);
      await run.stateWhen((state) => state.notices.length === 3);
      await page.evaluate(go('/login?again'));
      const next = await run.cdpOf((url) => url.endsWith('/login?again'));
      await next.evaluate(`window.open('${run.foreign.origin}/pop') === null`);
      await run.stateWhen((state) => state.notices.length === 4);
      expect(new Set(run.state().notices).size).toBe(1);
    },
    TEST_MS,
  );

  it(
    'a provider opens in the window and in a pop-up that is held to the same places and goes with the window',
    async (test) => {
      const { expect } = test;
      const { run, page } = await atLogin(test);
      await page.evaluate(`window.open('${run.provider.origin}/oauth/pop') === null`);
      const popUp = await run.cdpOf((url) => url.endsWith('/oauth/pop'));
      await popUp.evaluate(go(`${run.foreign.origin}/from-pop-up`));
      const refused = await run.stateWhen((now) => now.notices.length > 0);
      expect(refused.notices[0]).toContain(new URL(run.foreign.origin).host);
      expect(run.foreign.hits).toEqual([]);

      await page.evaluate(go('/to-provider'));
      const there = await run.stateWhen((now) =>
        now.windows.some((window) => window.url.endsWith('/oauth/login')),
      );
      expect(there.windows).toHaveLength(2);
      const { host } = new URL(run.provider.origin);
      expect(there.windows.filter((window) => !window.title.endsWith(` - ${host}`))).toEqual([]);

      const opener = await run.cdpOf((url) => url.endsWith('/oauth/login'));
      await opener.evaluate(go(`${run.site.origin}/do-login`));
      const done = await run.stateWhen((now) => now.saved > 0);
      expect(done.windows).toEqual([]);
    },
    TEST_MS,
  );

  it(
    'the window and its pop-up run sandboxed and isolated with no preload, no Node, no permission, no download and an honest name',
    async (test) => {
      const { expect } = test;
      const { run, page } = await atLogin(test);
      await page.evaluate(`window.open('${run.provider.origin}/oauth/pop') === null`);
      const popUp = await run.cdpOf((url) => url.endsWith('/oauth/pop'));
      const { windows } = await run.stateWhen((now) => now.windows.length === 2);
      expect(windows.map((window) => window.powers)).toEqual([LOCKED, LOCKED]);

      const powers = `(async () => ({ node: [typeof process, typeof require, typeof module], asked: await Notification.requestPermission(), geo: (await navigator.permissions.query({ name: 'geolocation' })).state, honest: navigator.userAgent.includes('Electron/') }))()`;
      const none = {
        node: ['undefined', 'undefined', 'undefined'],
        asked: 'denied',
        geo: 'denied',
        honest: true,
      };
      expect([await page.evaluate(powers), await popUp.evaluate(powers)]).toEqual([none, none]);

      await page.evaluate(go('/file'));
      const asked = await run.stateWhen((now) => now.downloads.length > 0);
      expect(asked.downloads).toEqual([{ name: 'planted.exe', refused: true }]);
    },
    TEST_MS,
  );

  it(
    'R59: an address typed in the bar opens in the window and is shown there; a foreign one is refused before a request; the page starts below the bar',
    async (test) => {
      const { expect } = test;
      const { run, page } = await atLogin(test);
      const margin = 'getComputedStyle(document.documentElement).marginTop';
      await vi.waitFor(async () => {
        expect(await page.evaluate(margin)).toBe('44px');
      }, POLL);
      const bar = await run.cdpOf(onBar);
      await typeAddress(bar, `${run.foreign.origin}/landing?code=one-time`);
      const refused = await run.stateWhen((now) => now.notices.length > 0);
      expect(refused.notices[0]).toContain(`did not open ${new URL(run.foreign.origin).host}.`);
      await typeAddress(bar, ` ${run.site.origin}/reset?code=one-time `);
      await run.cdpOf((url) => url.endsWith('/reset?code=one-time'));
      await vi.waitFor(async () => {
        expect(await bar.evaluate(`document.querySelector('input').value`)).toBe(
          `${run.site.origin}/reset?code=one-time`,
        );
      }, POLL);
      expect(run.site.hits).toContain('/reset?code=one-time');
      expect(run.foreign.hits).toEqual([]);
      expect(run.state().windows).toHaveLength(1);
      expect(run.log()).not.toContain('one-time');
      expect(await bar.evaluate('typeof process + typeof require')).toBe('undefinedundefined');
    },
    TEST_MS,
  );
});
