// The waystone card's ask (S20 R32): one POST /ew/waystone per copy, apart from the price's, and again while his character is imported anew; a newer copy or the unmount ends it and its answer is dropped. Exports useWaystone.
import { WaystoneDangerSchema, type WaystoneDanger } from '@exile-workbench/contracts/pob';
import type { DoorFetch, PanelItem } from '@exile-workbench/price-panel/adapter';
import { onUnmounted, shallowRef, watch, type Ref } from 'vue';
import type { Clock } from '../../adapters/clock.ts';
import { readReply } from '../../adapters/my-market-read.ts';
import { isFollowed } from './waystone-view.ts';

const PATH = '/ew/waystone';
/** Until the next ask while the daemon imports the character he plays (S40 R31). */
const AGAIN_MS = 3000;
const NO_ANSWER = 'It could not be measured. Copy the waystone again.';

/** Null while it is measured. */
export type Answered = { readonly danger: WaystoneDanger; readonly atMs: number } | null;

const dangerFrom = async (
  fetch: DoorFetch,
  { itemText }: PanelItem,
  signal: AbortSignal,
): Promise<WaystoneDanger> => {
  const headers = { 'content-type': 'application/json' } as const;
  const body = JSON.stringify({ itemText });
  const read = await readReply(
    async () => fetch(PATH, { method: 'POST', headers, body, signal }),
    PATH,
    WaystoneDangerSchema,
  );
  switch (read.kind) {
    case 'ok':
      return read.value;
    case 'down':
      return { status: 'failed', reason: read.cause };
    case 'refused':
    case 'unparsed':
      return { status: 'failed', reason: NO_ANSWER };
  }
};

/** Called in a component's setup. A new item object is a new copy, the same text included. */
export const useWaystone = (
  item: () => PanelItem,
  deps: { readonly fetch: DoorFetch; readonly clock: Pick<Clock, 'nowMs' | 'after'> },
): Readonly<Ref<Answered>> => {
  const answered = shallowRef<Answered>(null);
  const { nowMs, after } = deps.clock;
  let asking = new AbortController();
  const ask = (copied: PanelItem, signal: AbortSignal): void => {
    dangerFrom(deps.fetch, copied, signal).then(
      (danger) => {
        // A later ask that failed takes nothing of an answer away.
        if (signal.aborted || (danger.status === 'failed' && answered.value !== null)) {
          return;
        }
        answered.value = { danger, atMs: nowMs() };
        if (danger.status === 'ok' && isFollowed(danger.build)) {
          const cancel = after(AGAIN_MS, () => {
            ask(copied, signal);
          });
          signal.addEventListener('abort', cancel, { once: true });
        }
      },
      // readReply answers its failures; this one keeps a defect on the card.
      () => {
        answered.value = { danger: { status: 'failed', reason: NO_ANSWER }, atMs: nowMs() };
      },
    );
  };
  watch(
    item,
    (copied) => {
      asking.abort();
      asking = new AbortController();
      answered.value = null;
      ask(copied, asking.signal);
    },
    { immediate: true },
  );
  onUnmounted(() => {
    asking.abort();
  });
  return answered;
};
