// @layer unit. S32 R6, AC5 (the Hub part): the pair row sends kind pair with the held token to EXTENSION_ID, shows the extension's answer, and never shows or logs the token.
// @vitest-environment happy-dom
import { EXTENSION_ID, type PairMessage } from '@exile-workbench/contracts/browser-ext';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nowMs } from '../../adapters/clock.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import AboutScreen from './AboutScreen.vue';
import {
  ABSENT_TEXT,
  CONFIRM_TEXT,
  pairExtension,
  type PairClock,
  type PairRuntime,
} from './pair-extension.ts';

const TOKEN = 'ab'.repeat(32);
const NOW = Date.UTC(2026, 11, 9, 17, 40);

type Sent = { readonly id: string; readonly message: PairMessage };

// A fake chrome.runtime: records each send, answers with `reply` (undefined = no listener, as Chrome does) or never when `reply` is 'never'.
const fakeRuntime = (reply: unknown): PairRuntime & { readonly sent: Sent[] } => {
  const sent: Sent[] = [];
  return {
    sent,
    sendMessage: (id, message, answer) => {
      sent.push({ id, message });
      if (reply !== 'never') {
        queueMicrotask(() => {
          answer(reply);
        });
      }
    },
  };
};

const clock = (): PairClock => ({
  setTimer: (run, ms) => window.setTimeout(run, ms),
  clearTimer: (id) => {
    window.clearTimeout(id);
  },
  nowMs,
});

const noDeps = (): HubDeps => ({
  read: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
  fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
  on: () => () => undefined,
  onResync: () => () => undefined,
});

const mountAbout = (): ReturnType<typeof mount> =>
  mount(AboutScreen, {
    props: { game: 'poe2', query: {} },
    global: { provide: { [HUB_DEPS]: noDeps() } },
  });

// The Pair button by its accessible text (the visible verb plus its screen-reader words).
const pairButton = (
  wrapper: ReturnType<typeof mount>,
): ReturnType<ReturnType<typeof mount>['get']> => {
  const button = wrapper.findAll('button').find((b) => b.text() === 'Pair the browser extension');
  if (button === undefined) {
    throw new Error('no Pair button');
  }
  return button;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.head.replaceChildren();
});

describe('pair extension', () => {
  it('with a fake chrome.runtime it sends kind pair with the held token to EXTENSION_ID and shows the confirm text', async () => {
    const runtime = fakeRuntime({ ok: true });
    const shown = await pairExtension({ runtime, token: () => TOKEN, clock: clock() });
    expect(runtime.sent).toEqual([{ id: EXTENSION_ID, message: { kind: 'pair', token: TOKEN } }]);
    expect(shown).toEqual({ ok: true, text: CONFIRM_TEXT, atMs: NOW });
    expect(CONFIRM_TEXT).toBe("Confirm in the Exile Workbench extension's popup");
  });

  it('with no chrome.runtime it shows extension not installed or not enabled in this browser', async () => {
    const shown = await pairExtension({ runtime: undefined, token: () => TOKEN, clock: clock() });
    expect(shown).toEqual({ ok: false, text: ABSENT_TEXT, atMs: NOW });
    expect(ABSENT_TEXT).toBe('Extension not installed or not enabled in this browser');
  });

  it('with no answer in 10000 ms (fake clock) the same', async () => {
    const runtime = fakeRuntime('never');
    const settled: { value: unknown } = { value: 'still waiting' };
    const pending = pairExtension({ runtime, token: () => TOKEN, clock: clock() }).then((shown) => {
      settled.value = shown;
      return shown;
    });
    await vi.advanceTimersByTimeAsync(9999);
    expect(settled.value).toBe('still waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, text: ABSENT_TEXT, atMs: NOW + 10000 });
  });

  it('an answer with no listener (undefined, lastError set) shows the extension absent', async () => {
    const runtime = fakeRuntime(undefined);
    const shown = await pairExtension({ runtime, token: () => TOKEN, clock: clock() });
    expect(shown.text).toBe(ABSENT_TEXT);
  });

  it('a send that throws shows the extension absent', async () => {
    const runtime: PairRuntime = {
      sendMessage: () => {
        throw new Error('Invalid extension id');
      },
    };
    const shown = await pairExtension({ runtime, token: () => TOKEN, clock: clock() });
    expect(shown.text).toBe(ABSENT_TEXT);
  });

  it('a refusal shows its reason', async () => {
    const reasons = {
      'bad-message': 'The extension did not understand the request: update the extension',
      'foreign-origin': 'The extension refused this address: open the Hub on 127.0.0.1',
      'no-daemon': 'The extension could not reach the daemon on this port',
      'token-refused': "The daemon refused this page's token: reload the page and pair again",
      timeout: 'The daemon did not answer the extension in time: pair again',
      'storage-failed': 'The browser refused to save the pairing: pair again',
    } as const;
    for (const [reason, text] of Object.entries(reasons)) {
      const shown = await pairExtension({
        runtime: fakeRuntime({ ok: false, reason }),
        token: () => TOKEN,
        clock: clock(),
      });
      expect(shown).toEqual({ ok: false, text, atMs: NOW });
    }
  });

  it('an answer the schema refuses shows that the answer was not understood', async () => {
    const shown = await pairExtension({
      runtime: fakeRuntime({ ok: true, token: TOKEN }),
      token: () => TOKEN,
      clock: clock(),
    });
    expect(shown).toEqual({
      ok: false,
      text: "The extension's answer was not understood: update the extension",
      atMs: NOW,
    });
  });

  it('with no token on the page it sends nothing and says to reload', async () => {
    const runtime = fakeRuntime({ ok: true });
    const shown = await pairExtension({ runtime, token: () => null, clock: clock() });
    expect(runtime.sent).toEqual([]);
    expect(shown.text).toBe("The page's token is stale: reload the page");
  });

  it('the token never reaches the DOM text, a log line or page storage', async () => {
    const meta = document.createElement('meta');
    meta.name = 'ew-token';
    meta.content = TOKEN;
    document.head.append(meta);
    const runtime = fakeRuntime({ ok: true });
    vi.stubGlobal('chrome', { runtime });
    const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level),
    );
    const wrapper = mountAbout();
    await pairButton(wrapper).trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(runtime.sent).toEqual([{ id: EXTENSION_ID, message: { kind: 'pair', token: TOKEN } }]);
    expect(wrapper.text()).toContain(CONFIRM_TEXT);
    expect(wrapper.html()).not.toContain(TOKEN);
    expect(document.documentElement.outerHTML).not.toContain(TOKEN);
    expect(JSON.stringify(logs.flatMap((spy) => spy.mock.calls))).not.toContain(TOKEN);
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(window.location.href).not.toContain(TOKEN);
  });

  it('a second click while the first send waits sends nothing more', async () => {
    const runtime = fakeRuntime('never');
    vi.stubGlobal('chrome', { runtime });
    const wrapper = mountAbout();
    const button = pairButton(wrapper);
    await button.trigger('click');
    await button.trigger('click');
    expect(runtime.sent).toHaveLength(1);
    expect(button.attributes('disabled')).toBeDefined();
    expect(wrapper.get('[role="status"]').text()).toBe('Waiting for the extension');
    await vi.advanceTimersByTimeAsync(10000);
    expect(wrapper.get('[role="status"]').text()).toBe(ABSENT_TEXT);
    expect(button.attributes('disabled')).toBeUndefined();
  });

  it('the row shows when the answer came, as DD.MM.YYYY HH:mm', async () => {
    vi.stubGlobal('chrome', { runtime: fakeRuntime({ ok: true }) });
    const wrapper = mountAbout();
    await pairButton(wrapper).trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    const at = new Date(NOW);
    const pad = (n: number): string => String(n).padStart(2, '0');
    expect(wrapper.get('time').text()).toBe(
      `${pad(at.getDate())}.${pad(at.getMonth() + 1)}.${String(at.getFullYear())} ${pad(at.getHours())}:${pad(at.getMinutes())}`,
    );
  });
});
