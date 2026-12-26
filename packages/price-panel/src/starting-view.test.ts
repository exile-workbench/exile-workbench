// @layer unit. S16 R34, AC36 (amended 09.12.2026): main's 502 with a starting or restarting daemon is the calm starting view (a muted chip, a line from the typed state), a failed one stays the red fault view.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PriceBlock from './PriceBlock.vue';
import { reduceAnswer, type PriceReply } from './panel-state.ts';
import type { DoorOutcome } from './price-door.ts';

const down = (daemon: object): PriceReply => ({
  kind: 'answer',
  httpStatus: 502,
  text: JSON.stringify({
    ok: false,
    error: 'The daemon stopped. Press the price key again to start it.',
    detail: 'last: exit code 1',
    daemon,
  }),
});
const outcomeOf = (reply: PriceReply): DoorOutcome => ({
  view: reduceAnswer(reply),
  reply,
  canRefresh: false,
  progress: null,
});
const draw = (reply: PriceReply) =>
  mount(PriceBlock, { props: { outcome: outcomeOf(reply), unitName: (u: string) => u } });

// The block's one-second clock never runs here; Vue's scheduler stays off the real timers.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('starting view', () => {
  it('a starting daemon draws the muted starting chip and its seconds, a restarting one its attempt, and neither the fault line', () => {
    const starting = draw(down({ state: 'starting', elapsedSec: 23, attempt: null, of: null }));
    const restarting = draw(down({ state: 'restarting', elapsedSec: 4, attempt: 2, of: 3 }));

    expect(starting.classes()).toContain('ew-view-starting');
    expect(starting.find('.ew-starting').text()).toBe('The price service is starting, 23 s so far');
    expect(starting.find('.ew-fault').exists()).toBe(false);
    expect(starting.find('.ew-status .ew-view').classes()).toContain('text-ew-2');
    expect(restarting.find('.ew-starting').text()).toBe(
      'The price service is restarting, try 2 of 3',
    );
    expect(starting.find('.ew-status .ew-view').text()).toBe('starting');
    expect(restarting.find('.ew-status .ew-view').text()).toBe('restarting');
  });

  it("a failed daemon stays the fault view with main's sentence, its cause on a muted line that can be selected", () => {
    const failed = draw(down({ state: 'failed', elapsedSec: 0, attempt: null, of: null }));

    expect(failed.classes()).toContain('ew-view-fault');
    expect(failed.find('.ew-starting').exists()).toBe(false);
    expect(failed.find('.ew-fault').text()).toBe(
      'The daemon stopped. Press the price key again to start it.',
    );
    expect(failed.find('.ew-detail').text()).toBe('last: exit code 1');
    expect(failed.find('.ew-detail').classes()).toContain('select-text');
  });
});
