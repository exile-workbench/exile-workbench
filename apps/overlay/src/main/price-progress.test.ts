// @layer unit. S21 R17, R18, AC15: the relay broadcasts each valid price.progress frame as seq and progress only, drops an
// invalid one with one line, and no payload carries the daemon token.
import { PRICE_PROGRESS_EVENT } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import type { ProgressFrame } from './daemon-client/bus.ts';
import type { EventPipe } from './item-text-log.ts';
import { startPriceProgress } from './price-progress.ts';

const TOKEN = 'cd'.repeat(32);

const PROGRESS = {
  ask: '0123456789abcdef',
  phase: 'searching',
  search: { n: 2, of: 5 },
  wait: { family: 'search', ms: 32000 },
  provisional: null,
} as const;

/** The relay over a hand-driven bus: every broadcast and log line kept. */
const relay = () => {
  const listeners: ((frame: ProgressFrame) => void)[] = [];
  const sent: unknown[] = [];
  const lines: string[] = [];
  const events: EventPipe = {
    sendEventTo: (target, event) => {
      sent.push([target, event]);
    },
  };
  const stop = startPriceProgress({
    bus: {
      onReady: () => () => undefined,
      onProgress: (listener) => {
        listeners.push(listener);
        return () => {
          listeners.splice(listeners.indexOf(listener), 1);
        };
      },
    },
    events,
    log: (line) => {
      lines.push(line);
    },
  });
  const deliver = (frame: ProgressFrame): void => {
    for (const listener of [...listeners]) {
      listener(frame);
    }
  };
  return { sent, lines, stop, deliver };
};

describe('price progress relay', () => {
  it('broadcasts a valid frame once as seq and progress only', () => {
    const r = relay();

    r.deliver({ seq: 7, data: { ...PROGRESS } });

    // toEqual is exact on defined members: the payload holds seq and progress, nothing else.
    expect(r.sent).toEqual([
      ['broadcast', { name: PRICE_PROGRESS_EVENT, payload: { seq: 7, progress: PROGRESS } }],
    ]);
    expect(r.lines).toEqual([]);
  });

  it('drops a frame whose data carries a member the frame does not allow (a planted token) whole, with one line', () => {
    const r = relay();

    r.deliver({ seq: 8, data: { ...PROGRESS, token: TOKEN } });

    expect(r.sent).toEqual([]);
    expect(r.lines).toEqual(['ew: price progress dropped']);
  });

  it('drops a frame with search n above of with one line', () => {
    const r = relay();

    r.deliver({ seq: 9, data: { ...PROGRESS, search: { n: 6, of: 5 } } });

    expect(r.sent).toEqual([]);
    expect(r.lines).toEqual(['ew: price progress dropped']);
  });

  it('broadcasts nothing after stop', () => {
    const r = relay();

    r.stop();
    r.deliver({ seq: 10, data: { ...PROGRESS } });

    expect(r.sent).toEqual([]);
  });
});
