// The price progress relay (S21 R17, R18): each `price.progress` frame main's bus hands on is parsed by
// PriceProgressSchema and broadcast to the renderers as `{ seq, progress }`, nothing else; a frame that fails is dropped.
// The daemon's hello is broadcast beside them, with no payload (S48 R14).
import { PRICE_PROGRESS_EVENT, PriceProgressSchema } from '@exile-workbench/contracts';
import type { DaemonBus } from './daemon-client/bus.ts';
import type { EventPipe } from './item-text-log.ts';

/** The daemon is (re)connected, so its plugins may be others: the plugin panel host reads its list again. */
const DAEMON_READY_EVENT = 'MAIN->CLIENT::ew-daemon-ready';

/** Starts the relay; the returned function stops it. */
export const startPriceProgress = (deps: {
  readonly bus: Pick<DaemonBus, 'onProgress' | 'onReady'>;
  readonly events: EventPipe;
  readonly log: (line: string) => void;
}): (() => void) => {
  const stopReady = deps.bus.onReady(() => {
    deps.events.sendEventTo('broadcast', { name: DAEMON_READY_EVENT, payload: {} });
  });
  const stopProgress = deps.bus.onProgress((frame) => {
    const parsed = PriceProgressSchema.safeParse(frame.data);
    if (!parsed.success) {
      deps.log('ew: price progress dropped');
      return;
    }
    deps.events.sendEventTo('broadcast', {
      name: PRICE_PROGRESS_EVENT,
      payload: { seq: frame.seq, progress: parsed.data },
    });
  });
  return () => {
    stopReady();
    stopProgress();
  };
};
