// Main's one bus subscription (S21 R16, X34): Adapter of a `ws` socket to the Hub's socket-agnostic core
// (`@exile-workbench/contracts/hub/bus-client`). The token comes from the daemon client's one TokenCache, a 4401 close
// clears it, and only the daemon's hello, `price.progress` telemetry frames and the telemetry of a kind a listener names
// (S48 R43) go on; the price-progress relay and that listener parse their data.
import { PRICE_PROGRESS_KIND, type JsonObject } from '@exile-workbench/contracts';
import { createBusConnection, type SocketLike } from '@exile-workbench/contracts/hub/bus-client';
import type { TokenCache } from './token-cache.ts';

/** The daemon's code for a refused auth frame (`apps/daemon/src/modules/hub/bus-route.ts`). */
const AUTH_REFUSED = 4401;

/** The part of a `ws` WebSocket the adapter uses. */
export type WsLike = {
  readonly send: (text: string) => void;
  readonly close: () => void;
  readonly on: (
    event: 'open' | 'message' | 'close' | 'error',
    listener: (...args: readonly unknown[]) => void,
  ) => unknown;
};

/** One `price.progress` telemetry frame: its bus `seq` and its data, not yet parsed. */
export type ProgressFrame = { readonly seq: number; readonly data: JsonObject };

export type DaemonBus = {
  readonly start: () => void;
  readonly stop: () => void;
  readonly onProgress: (listener: (frame: ProgressFrame) => void) => () => void;
  /** Each hello of the daemon (and a gap in its frames): what main's pages read of it may have changed. */
  readonly onReady: (listener: () => void) => () => void;
  /** S48 R43: one kind's telemetry frames, their data not yet parsed. */
  readonly onTelemetry: (kind: string, listener: (data: JsonObject) => void) => () => void;
};

export type DaemonBusDeps = {
  /** `ws://127.0.0.1:<port>/bus`, read once when the bus is made (after the launcher reported ready). */
  readonly url: () => string;
  readonly tokens: TokenCache;
  readonly random: () => number;
  readonly setTimer: (run: () => void, ms: number) => number;
  readonly clearTimer: (id: number) => void;
  readonly log: (line: string) => void;
  /** Opens a socket with no Origin header (the daemon passes one without it). */
  readonly socket: (url: string) => WsLike;
};

// A text frame as the core reads it; a binary frame is no bus frame.
const textOf = (data: unknown, isBinary: unknown): string | null => {
  if (isBinary === true) {
    return null;
  }
  if (typeof data === 'string') {
    return data;
  }
  return Buffer.isBuffer(data) ? data.toString('utf8') : null;
};

const adapt = (ws: WsLike, deps: DaemonBusDeps): SocketLike => {
  const socket: SocketLike = {
    send: (text) => {
      ws.send(text);
    },
    close: () => {
      ws.close();
    },
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.on('open', () => socket.onopen?.());
  ws.on('message', (data, isBinary) => socket.onmessage?.({ data: textOf(data, isBinary) }));
  ws.on('close', (code) => {
    // The client's 401 rule (client.ts): the next open reads the token file once again.
    if (code === AUTH_REFUSED) {
      deps.tokens.clear();
      deps.log('daemon-bus: auth refused (4401), token file re-read at the next open');
    }
    socket.onclose?.();
  });
  // A failed connect closes next: the core reconnects on its backoff.
  ws.on('error', () => undefined);
  return socket;
};

export const createDaemonBus = (deps: DaemonBusDeps): DaemonBus => {
  const listeners = new Set<(frame: ProgressFrame) => void>();
  const connection = createBusConnection(
    {
      url: deps.url(),
      token: () => {
        const token = deps.tokens.get();
        return token.ok ? token.value : null;
      },
      open: (url) => adapt(deps.socket(url), deps),
      setTimer: deps.setTimer,
      clearTimer: deps.clearTimer,
      hidden: () => false,
      random: deps.random,
    },
    () => undefined,
  );
  connection.on(PRICE_PROGRESS_KIND, (frame) => {
    if (frame.type !== 'telemetry') {
      return;
    }
    for (const listener of [...listeners]) {
      listener({ seq: frame.seq, data: frame.data });
    }
  });
  return {
    start: connection.start,
    stop: connection.stop,
    onReady: connection.onResync,
    onTelemetry: (kind, listener) =>
      connection.on(kind, (frame) => {
        if (frame.type === 'telemetry') {
          listener(frame.data);
        }
      }),
    onProgress: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};
