// The scenario e2e's page side: a Chrome DevTools Protocol client for the overlay page (send, evaluate with awaited
// promises, every waiter failed when the socket closes) and the page scripts and main events the scenarios use.
import { get } from 'node:http';
import { parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';

/** A JSON text parsed by `schema`, or a throw naming what failed. */
export const parsed = <T>(text: string, schema: z.ZodType<T>, name: string): T => {
  const value = parseJson(text, schema, name);
  if (!value.ok) {
    throw new Error(`${name}: ${value.error.issues.map((i) => i.message).join('; ')}`);
  }
  return value.value;
};

const Targets = z.array(
  z.looseObject({ type: z.string(), url: z.string(), webSocketDebuggerUrl: z.string() }),
);
const CdpReply = z.looseObject({
  id: z.number().optional(),
  result: z.looseObject({}).optional(),
  error: z.looseObject({ message: z.string() }).optional(),
});
const Evaluated = z.looseObject({
  result: z.looseObject({ value: z.unknown().optional() }),
  exceptionDetails: z.looseObject({ text: z.string() }).optional(),
});

const httpText = async (url: string): Promise<string> =>
  new Promise((resolve, reject) => {
    get(url, (response) => {
      response.setEncoding('utf8');
      let text = '';
      response.on('data', (chunk: string) => {
        text += chunk;
      });
      response.on('end', () => {
        resolve(text);
      });
      response.on('error', reject);
    }).on('error', reject);
  });

/** The DevTools socket URL of the page whose address `isIt` takes; throws while there is none. */
export const pageSocket = async (port: string, isIt: (url: string) => boolean): Promise<string> => {
  const targets = parsed(await httpText(`http://127.0.0.1:${port}/json/list`), Targets, 'targets');
  const found = targets.find((t) => t.type === 'page' && isIt(t.url));
  if (found === undefined) {
    throw new Error('the page is not loaded yet');
  }
  return found.webSocketDebuggerUrl;
};

/** The overlay page's DevTools socket URL (APT main's /index.html); throws while the page is not loaded. */
export const overlayPageSocket = async (port: string): Promise<string> =>
  pageSocket(port, (url) => url.endsWith('/index.html'));

export type Cdp = {
  readonly send: (method: string, params?: Readonly<Record<string, unknown>>) => Promise<unknown>;
  /** Evaluates in the page; a promise is awaited, the value returned by value; a throw in the page rejects. */
  readonly evaluate: (expression: string) => Promise<unknown>;
  readonly close: () => void;
};

type Waiter = { readonly resolve: (v: unknown) => void; readonly reject: (e: Error) => void };

const openSocket = async (url: string): Promise<WebSocket> => {
  const socket = new WebSocket(url);
  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
      socket.addEventListener(
        'close',
        (event) => {
          reject(
            new Error(`the DevTools socket closed before it opened: code ${String(event.code)}`),
          );
        },
        { once: true },
      );
    });
  } catch (e) {
    socket.close();
    throw e;
  }
  return socket;
};

/** Routes each reply to its command's waiter; a socket that closes fails every waiter, never leaves one hanging. */
const routeReplies = (socket: WebSocket, pending: Map<number, Waiter>): void => {
  socket.addEventListener('message', (event) => {
    const reply = parsed(String(event.data), CdpReply, 'cdp reply');
    const waiter = reply.id === undefined ? undefined : pending.get(reply.id);
    if (waiter === undefined || reply.id === undefined) {
      return;
    }
    pending.delete(reply.id);
    if (reply.error) {
      waiter.reject(new Error(reply.error.message));
    } else {
      waiter.resolve(reply.result);
    }
  });
  socket.addEventListener('close', (event) => {
    for (const waiter of pending.values()) {
      waiter.reject(new Error(`the DevTools socket closed: code ${String(event.code)}`));
    }
    pending.clear();
  });
};

/** CDP over the page target's socket: one pending reply per command id. */
export const connectCdp = async (url: string): Promise<Cdp> => {
  const socket = await openSocket(url);
  const pending = new Map<number, Waiter>();
  routeReplies(socket, pending);
  let next = 0;
  const send = async (method: string, params: Readonly<Record<string, unknown>> = {}) =>
    new Promise<unknown>((resolve, reject) => {
      next += 1;
      pending.set(next, { resolve, reject });
      socket.send(JSON.stringify({ id: next, method, params }));
    });
  return {
    send,
    evaluate: async (expression) => {
      const result = Evaluated.parse(
        await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }),
      );
      if (result.exceptionDetails !== undefined) {
        throw new Error(`page threw: ${result.exceptionDetails.text}`);
      }
      return result.result.value;
    },
    close: () => {
      socket.close();
    },
  };
};

/**
 * Keeps each page socket so a test can deliver main's event on the socket main writes to (APT server.ts sendEventTo),
 * and the name of every event the page sends to main.
 */
export const KEEP_SOCKETS =
  'window.__ewSockets = []; window.__ewSent = []; const NativeSocket = window.WebSocket; window.WebSocket = class extends NativeSocket { constructor(...args) { super(...args); window.__ewSockets.push(this); } send(data) { try { window.__ewSent.push(JSON.parse(data).name); } catch {} return super.send(data); } };';

/** True once the page's socket is open and EE2's overlay mounted: it sends this after its widgets subscribed. */
export const PAGE_READY =
  "Array.isArray(window.__ewSockets) && window.__ewSockets.some((s) => s.readyState === 1) && window.__ewSent.includes('CLIENT->MAIN::update-host-config')";

export const PAGE_STATE =
  '({ url: location.href, sockets: (window.__ewSockets ?? []).map((s) => s.readyState), sent: window.__ewSent ?? null })';

/** The webfonts loaded: a capture before that has no icons. */
export const FONTS_READY = 'document.fonts.ready.then(() => true)';

/** The event APT main's copy-item action sends once the clipboard holds the copied item (Shortcuts.ts, 'copy-item'). */
export const copyItemEvent = (
  text: string,
  opts: { readonly target?: string; readonly x?: number; readonly y?: number } = {},
): string =>
  JSON.stringify({
    name: 'MAIN->CLIENT::item-text',
    payload: {
      target: opts.target ?? 'price-check',
      clipboard: text,
      position: { x: opts.x ?? 400, y: opts.y ?? 300 },
      focusOverlay: true,
    },
  });

/** Main's broadcast after a settings save (APT ConfigStore.ts): the whole config again. */
export const configChangedEvent = (contents: string): string =>
  JSON.stringify({ name: 'MAIN->CLIENT::config-changed', payload: { contents } });

/** Delivers one main event on the page's last socket, as main's write would arrive. */
export const deliver = (event: string): string =>
  `(() => { const s = window.__ewSockets.at(-1); s.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(event)} })); return true; })()`;

export const PANEL_VIEW =
  "(() => { const p = document.querySelector('.ew-price-panel'); if (p === null) return null; const r = p.getBoundingClientRect(); return { classes: p.className, text: p.textContent, drawn: p.checkVisibility() && r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth && r.top < window.innerHeight }; })()";

export const Panel = z
  .object({ classes: z.string(), text: z.string(), drawn: z.boolean() })
  .nullable();
