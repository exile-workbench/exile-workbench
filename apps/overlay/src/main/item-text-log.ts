// The item-text log (F3b, Decorator over APT main's event pipe): each `MAIN->CLIENT::item-text` APT main sends
// is written to the main log with its target and the item's class and name, then sent unchanged. It tells a stale
// clipboard (main sent the earlier item) from a renderer that asked again.
import { itemHead } from './ew-routes.ts';

const ITEM_TEXT = 'MAIN->CLIENT::item-text';

type PipeEvent = { readonly name: string; readonly payload?: unknown };

/** APT main's `eventPipe`, the member the log wraps (its `ServerEvents`, written out: the type lives in the vendor tree). */
export type EventPipe = {
  /** `except`: the page a broadcast skips (patch apt/0005, S6 R51). */
  sendEventTo: (
    target: 'last-active' | 'any' | 'broadcast',
    event: PipeEvent,
    except?: object,
  ) => void;
};

const field = (payload: unknown, name: string): string => {
  const value: unknown = Reflect.get(Object(payload), name);
  return typeof value === 'string' ? value : '';
};

/** Replaces `pipe.sendEventTo` with one that logs item-text events first. APT's Shortcuts reads the member at each send. */
export const logItemText = (pipe: EventPipe, log: (line: string) => void): void => {
  const send = pipe.sendEventTo;
  // lift-verified 2026-10-28 no-param-reassign fires without it
  // eslint-disable-next-line no-param-reassign -- the decorator replaces the member in place: APT's Shortcuts holds this object
  pipe.sendEventTo = (target, event, except) => {
    if (event.name === ITEM_TEXT) {
      const { payload } = event;
      log(
        `ew: item-text target=${field(payload, 'target')} item=${itemHead(field(payload, 'clipboard'))}`,
      );
    }
    send(target, event, except);
  };
};
