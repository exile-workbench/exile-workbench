// A minimal Chrome DevTools Protocol client for the overlay page (as test/e2e/start.e2e.test.ts): the page target from
// /json/list, then Runtime.evaluate over its socket, one pending reply per command id.
import { get } from 'node:http';
import { parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';

export type Cdp = {
  readonly evaluate: (expression: string) => Promise<unknown>;
  readonly close: () => void;
};

const Targets = z.array(
  z.looseObject({ type: z.string(), url: z.string(), webSocketDebuggerUrl: z.string().optional() }),
);
const Reply = z.looseObject({
  id: z.number().optional(),
  result: z.looseObject({ result: z.looseObject({ value: z.unknown() }).optional() }).optional(),
  error: z.looseObject({ message: z.string() }).optional(),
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

/** The overlay's page target (APT main's /index.html), or null while it is not loaded. */
export const overlayPageSocket = async (port: string): Promise<string | null> => {
  const list = parseJson(await httpText(`http://127.0.0.1:${port}/json/list`), Targets, 'targets');
  if (!list.ok) {
    return null;
  }
  const page = list.value.find((t) => t.type === 'page' && t.url.endsWith('/index.html'));
  return page?.webSocketDebuggerUrl ?? null;
};

export const connectCdp = async (url: string): Promise<Cdp> => {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  socket.addEventListener('message', (event) => {
    const reply = parseJson(String(event.data), Reply, 'cdp reply');
    if (!reply.ok || reply.value.id === undefined) {
      return;
    }
    const waiter = pending.get(reply.value.id);
    pending.delete(reply.value.id);
    if (reply.value.error) {
      waiter?.reject(new Error(reply.value.error.message));
    } else {
      waiter?.resolve(reply.value.result?.result?.value);
    }
  });
  let next = 0;
  return {
    evaluate: async (expression) =>
      new Promise((resolve, reject) => {
        next += 1;
        pending.set(next, { resolve, reject });
        socket.send(
          JSON.stringify({
            id: next,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true },
          }),
        );
      }),
    close: () => {
      socket.close();
    },
  };
};
