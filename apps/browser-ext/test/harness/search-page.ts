// E2E harness: what the pobb.in search tests read and do: the bank grants the temp daemon received (through the recording proxy), the toast's two live regions as a screen reader reads them, a binding click repeated until the content script answers, and the browser's tabs through chrome.tabs. Exports grants, toastRegions, regionsLine, clickUntilToast, tabsOf.
import { BankGrantRequestSchema, parseJsonText } from '@exile-workbench/contracts';
import type { Locator, Page } from 'playwright';
import { expect } from 'vitest';
import { liveRegions } from './ax-text.ts';
import type { RecordingProxy } from './recording-proxy.ts';

const STEP_MS = 15_000;

/** Every POST /bank/grant the daemon answered, parsed as the contract's request (the raw body when it is not one). */
export const grants = (proxy: RecordingProxy) =>
  proxy.calls
    .filter((c) => c.method === 'POST' && c.path === '/bank/grant')
    .map((c) => {
      const parsed = parseJsonText(c.body);
      return BankGrantRequestSchema.safeParse(parsed.ok ? parsed.value : null).data ?? c.body;
    });

/** The toast's text, as a screen reader reads its two live regions. */
export const toastRegions = async (page: Page) =>
  liveRegions(await page.context().newCDPSession(page));

/** The same as one line, "status: <text>| alert: <text>", for a pattern match. */
export const regionsLine = async (page: Page): Promise<string> =>
  (await toastRegions(page)).map((r) => `${r.role}: ${r.text}`).join('| ');

/**
 * The content script arms after its hello is answered: a middle click before that passes to the page untouched, so the
 * click repeats until a toast's text shows; the armed click is the one search.
 */
export const clickUntilToast = async (page: Page, target: Locator): Promise<void> => {
  await expect
    .poll(
      async () => {
        await target.click({ button: 'middle' });
        return (await toastRegions(page)).some((r) => r.text !== '');
      },
      { timeout: STEP_MS },
    )
    .toBe(true);
};

type TabRow = {
  readonly url?: string;
  readonly pendingUrl?: string;
  readonly index: number;
  readonly active: boolean;
};

/** Every tab as the browser holds it, read through chrome.tabs from an extension page. */
export const tabsOf = async (extensionPage: Page): Promise<readonly TabRow[]> =>
  extensionPage.evaluate(
    'chrome.tabs.query({}).then((tabs) => tabs.map((t) => ({ url: t.url, pendingUrl: t.pendingUrl, index: t.index, active: t.active })))',
  );
