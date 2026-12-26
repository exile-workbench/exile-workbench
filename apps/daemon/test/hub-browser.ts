// The Hub render driver for e2e tests (S14 AC30, S16): a Chromium-family browser headless on a temp profile, windowless, driven by a minimal CDP client of its own. Each profile's name carries the owning test process's pid, so a run first ends and removes the profiles of dead owners; close ends the browser by its profile path, since Edge relaunches under another pid.
// eslint-disable-next-line no-restricted-imports -- the driver owns its temp profile folder and writes the screenshots the checkpoint reads
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import {
  endTrackedBrowser,
  LOOPBACK_TIMEOUT_MS,
  loopbackFetch,
  PROGRAM_MS,
  removeProfile,
  spawnTracked,
  sweepStaleProfiles,
} from '@exile-workbench/config/testing';
import { parseJsonText } from '@exile-workbench/contracts';
import { vi } from 'vitest';
import { WebSocket } from 'ws';
import { createClock } from '../src/adapters/clock.ts';

export type HubBox = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type HubBrowser = {
  readonly kind: 'browser';
  readonly executable: string;
  /** Console errors, uncaught exceptions and error log entries since the page started loading. */
  readonly consoleErrors: () => readonly string[];
  /** The value of a page expression, JSON-serialisable. */
  readonly evaluate: (expression: string) => Promise<unknown>;
  /** The first matching element's bounding box, or null when none matches. */
  readonly box: (selector: string) => Promise<HubBox | null>;
  /** A PNG of the viewport, written to `file`, its folder made when missing. */
  readonly screenshot: (file: string) => Promise<void>;
  readonly close: () => Promise<void>;
};

export type NoBrowser = { readonly kind: 'no-browser'; readonly searched: readonly string[] };

const CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
] as const;

const PROFILE_PREFIX = 'ew-hub-browser-';
const STEP_MS = 25;

const fileExists = async (path: string): Promise<boolean> =>
  readFile(path).then(
    () => true,
    () => false,
  );

const findBrowser = async (): Promise<string | null> => {
  for (const path of CANDIDATES) {
    if (await fileExists(path)) {
      return path;
    }
  }
  return null;
};

// The browser writes DevToolsActivePort once it listens: until then the file is absent, read as no port yet.
const notWrittenYet = (): string => '';

const waitForPort = async (profile: string): Promise<number> => {
  const clock = createClock();
  for (let waited = 0; waited < PROGRAM_MS.browserStart; waited += STEP_MS) {
    const text = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(notWrittenYet);
    const port = Number(text.split(/\r?\n/u)[0]);
    if (Number.isInteger(port) && port > 0) {
      return port;
    }
    await clock.sleep(STEP_MS);
  }
  throw new Error(
    `the browser wrote no DevToolsActivePort in ${String(PROGRAM_MS.browserStart)} ms`,
  );
};

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {};

// A CDP field as text: strings, numbers and booleans as they are, anything else empty.
const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';

const pageSocketUrl = async (port: number): Promise<string> => {
  const response = await loopbackFetch(port, `/json/list`, {
    signal: AbortSignal.timeout(LOOPBACK_TIMEOUT_MS),
  });
  const parsed = parseJsonText(await response.text());
  const targets = parsed.ok && Array.isArray(parsed.value) ? parsed.value : [];
  const page = targets.map(asRecord).find((target) => target['type'] === 'page');
  const url = page?.['webSocketDebuggerUrl'];
  if (typeof url !== 'string') {
    throw new Error('the browser lists no page target');
  }
  return url;
};

type Cdp = {
  readonly send: (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>;
  readonly on: (
    method: string,
    listener: (params: Readonly<Record<string, unknown>>) => void,
  ) => void;
  readonly close: () => void;
};

const connectCdp = async (url: string): Promise<Cdp> => {
  const socket = new WebSocket(url, { perMessageDeflate: false });
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => {
      resolve();
    });
    socket.once('error', reject);
  });
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const listeners = new Map<string, ((params: Readonly<Record<string, unknown>>) => void)[]>();
  const next = { id: 0 };
  socket.on('message', (data: Buffer) => {
    const parsed = parseJsonText(data.toString('utf8'));
    const message = asRecord(parsed.ok ? parsed.value : null);
    const id = message['id'];
    if (typeof id === 'number') {
      const entry = waiting.get(id);
      waiting.delete(id);
      const error = asRecord(message['error']);
      if (typeof error['message'] === 'string') {
        entry?.reject(new Error(`CDP: ${error['message']}`));
      } else {
        entry?.resolve(message['result']);
      }
      return;
    }
    const method = message['method'];
    if (typeof method === 'string') {
      for (const listener of listeners.get(method) ?? []) {
        listener(asRecord(message['params']));
      }
    }
  });
  return {
    send: async (method, params = {}) => {
      next.id += 1;
      const id = next.id;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
    on: (method, listener) => {
      listeners.set(method, [...(listeners.get(method) ?? []), listener]);
    },
    close: () => {
      socket.terminate();
    },
  };
};

const describeConsole = (params: Readonly<Record<string, unknown>>): string => {
  const args = Array.isArray(params['args']) ? params['args'] : [];
  return args
    .map((arg) => {
      const record = asRecord(arg);
      return textOf(record['value'] ?? record['description']);
    })
    .join(' ');
};

const collectErrors = (cdp: Cdp): string[] => {
  const errors: string[] = [];
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params['type'] === 'error') {
      errors.push(`console.error: ${describeConsole(params)}`);
    }
  });
  cdp.on('Runtime.exceptionThrown', (params) => {
    const details = asRecord(params['exceptionDetails']);
    const exception = asRecord(details['exception']);
    errors.push(`exception: ${textOf(exception['description'] ?? details['text'])}`);
  });
  cdp.on('Log.entryAdded', (params) => {
    const entry = asRecord(params['entry']);
    if (entry['level'] === 'error') {
      errors.push(`log: ${textOf(entry['text'])} ${textOf(entry['url'])}`.trim());
    }
  });
  return errors;
};

const loadPage = async (cdp: Cdp, options: OpenOptions): Promise<void> => {
  const loaded = new Promise<void>((resolve) => {
    cdp.on('Page.loadEventFired', () => {
      resolve();
    });
  });
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: options.width,
    height: options.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  if (options.beforeLoad !== undefined) {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: options.beforeLoad });
  }
  await cdp.send('Page.navigate', { url: options.url });
  const timeout = { cancel: (): void => undefined };
  const late = new Promise<never>((_resolve, reject) => {
    timeout.cancel = createClock().setTimer(PROGRAM_MS.pageLoad, () => {
      reject(new Error(`${options.url} fired no load event in ${String(PROGRAM_MS.pageLoad)} ms`));
    });
  });
  try {
    await Promise.race([loaded, late]);
  } finally {
    timeout.cancel();
  }
};

type OpenOptions = {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  /** A script the page runs before its own on every load: a test's fake answers. */
  readonly beforeLoad?: string;
};

const evaluateIn = async (cdp: Cdp, expression: string): Promise<unknown> => {
  const result = asRecord(
    await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
  );
  if (result['exceptionDetails'] !== undefined) {
    throw new Error(`evaluate threw: ${JSON.stringify(result['exceptionDetails'])}`);
  }
  return asRecord(result['result'])['value'];
};

const boxIn = async (cdp: Cdp, selector: string): Promise<HubBox | null> => {
  const value = asRecord(
    await evaluateIn(
      cdp,
      `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (e === null) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`,
    ),
  );
  const { x, y, width, height } = value;
  return typeof x === 'number' &&
    typeof y === 'number' &&
    typeof width === 'number' &&
    typeof height === 'number'
    ? { x, y, width, height }
    : null;
};

const launch = (executable: string, profile: string, options: OpenOptions) =>
  spawnTracked(
    executable,
    [
      '--headless=new',
      `--user-data-dir=${profile}`,
      '--remote-debugging-port=0',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=msImplicitSignin',
      '--disable-extensions',
      '--disable-sync',
      '--disable-background-mode',
      `--window-size=${String(options.width)},${String(options.height)}`,
      'about:blank',
    ],
    // life: tests run side by side, and the child check after one of them ends the browsers of the others.
    { stdio: 'ignore', life: 'driver' },
  );

/** Starts a headless browser on a temp profile at `url` in a `width` x `height` viewport, or names the paths searched. */
export const openHubBrowser = async (options: OpenOptions): Promise<HubBrowser | NoBrowser> => {
  const executable = await findBrowser();
  if (executable === null) {
    return { kind: 'no-browser', searched: CANDIDATES };
  }
  await sweepStaleProfiles(PROFILE_PREFIX);
  const profile = await mkdtemp(join(tmpdir(), `${PROFILE_PREFIX}${String(process.pid)}-`));
  const leaf = basename(profile);
  const child = launch(executable, profile, options);
  const end = async (cdp: Cdp | null): Promise<void> => {
    if (cdp !== null) {
      await cdp.send('Browser.close').catch(() => undefined);
      cdp.close();
    }
    await endTrackedBrowser(child, leaf);
    await removeProfile(profile);
  };
  const opened: { cdp: Cdp | null } = { cdp: null };
  try {
    const cdp = await connectCdp(await pageSocketUrl(await waitForPort(profile)));
    opened.cdp = cdp;
    const errors = collectErrors(cdp);
    await loadPage(cdp, options);
    return {
      kind: 'browser',
      executable,
      consoleErrors: () => [...errors],
      evaluate: async (expression) => evaluateIn(cdp, expression),
      box: async (selector) => boxIn(cdp, selector),
      screenshot: async (file) => {
        const shot = asRecord(await cdp.send('Page.captureScreenshot', { format: 'png' }));
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, Buffer.from(textOf(shot['data']), 'base64'));
      },
      close: async () => end(cdp),
    };
  } catch (error) {
    await end(opened.cdp);
    throw error;
  }
};

/** Reads a page expression until `check` passes on it, and answers that value. */
export const seenIn = async (
  browser: Pick<HubBrowser, 'evaluate'>,
  { expression, timeout }: { readonly expression: string; readonly timeout: number },
  check: (value: unknown) => void,
): Promise<unknown> =>
  vi.waitFor(
    async () => {
      const value = await browser.evaluate(expression);
      check(value);
      return value;
    },
    { timeout, interval: 25 },
  );
