// The Hub page's bus client (S14 HS4, R24): the Vue wrapper over the shared core of `@exile-workbench/contracts/hub/bus-client`. Factory: createBusClient(deps) over a socket and timers; useBus, useResync and useLive register on the one page-wide client.
import type { BusFrame } from '@exile-workbench/contracts';
import {
  createBusConnection,
  type BusClientDeps,
  type BusConnection,
  type BusState,
  type SocketLike,
} from '@exile-workbench/contracts/hub/bus-client';
import { computed, onUnmounted, readonly, ref, type ComputedRef, type Ref } from 'vue';
import { useHubDeps } from './deps.ts';
import { readToken } from './token.ts';

export type BusClient = BusConnection & { readonly state: Readonly<Ref<BusState>> };

export const createBusClient = (deps: BusClientDeps): BusClient => {
  const state = ref<BusState>('reconnecting');
  const connection = createBusConnection(deps, (next) => {
    state.value = next;
  });
  return { ...connection, state: readonly(state) };
};

// The one page-wide client, made on first use from the page's own host and the document's token.
const page: { client: BusClient | null } = { client: null };

// Adapter: the browser's WebSocket as a SocketLike.
const browserSocket = (url: string): SocketLike => {
  const ws = new WebSocket(url);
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
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event: MessageEvent) => socket.onmessage?.({ data: event.data });
  ws.onclose = () => socket.onclose?.();
  return socket;
};

/** The page's bus client: App.vue starts it and hands its on and onResync to HUB_DEPS. */
export const pageBus = (): BusClient => {
  if (page.client === null) {
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const client = createBusClient({
      url: `${scheme}//${location.host}/bus`,
      token: () => readToken(document),
      open: browserSocket,
      setTimer: (run, ms) => window.setTimeout(run, ms),
      clearTimer: (id) => {
        window.clearTimeout(id);
      },
      hidden: () => document.hidden,
      random: () => Math.random(),
    });
    document.addEventListener('visibilitychange', client.visibility);
    page.client = client;
  }
  return page.client;
};

/**
 * Runs `handler` for every frame of `kind` while the calling component is mounted.
 * @public S15a-d screens call it (HS4).
 */
export const useBus = (kind: string, handler: (frame: BusFrame) => void): void => {
  const off = useHubDeps().on(kind, handler);
  onUnmounted(off);
};

/**
 * Runs `read` on every hello and every gap while the calling component is mounted.
 * @public S15a-d screens call it (HS4).
 */
export const useResync = (read: () => void): void => {
  const off = useHubDeps().onResync(read);
  onUnmounted(off);
};

/**
 * True while the page's bus is live (after hello).
 * @public S15a-d screens call it (HS4).
 */
export const useLive = (): ComputedRef<boolean> => {
  const client = pageBus();
  return computed(() => client.state.value === 'live');
};
