// @layer unit. Admission (R15, R17): AC16 a max 0 window, AC27 the background wait and gate, AC31 the click wait bound with the queue ahead.
import type { BankRequest } from './types.ts';
import { describe, expect, it } from 'vitest';
import { admit, type AdmissionState } from './admission.ts';
import { createBackgroundCeiling } from './background-ceiling.ts';
import { capacityFor } from './capacity.ts';
import { estimateWait } from './estimate.ts';
import { refusalText } from './refusal.ts';
import { createWindow, type LimitWindow, type WindowSpec } from './window.ts';

const COLD_SEED: WindowSpec = { rule: '', max: 1, periodMs: 5000, timeoutMs: 5000 } as const;

const request = (
  priority: BankRequest['priority'],
  family: BankRequest['family'] = 'search',
): BankRequest => ({ identity: 'own', family, priority, origin: 'test' });

const stateOf = (
  windows: readonly LimitWindow[],
  more: Partial<Pick<AdmissionState, 'gateUntilMs' | 'aheadCount'>> = {},
): AdmissionState => ({
  windows,
  foreignBurns: [],
  gateUntilMs: more.gateUntilMs ?? 0,
  aheadCount: more.aheadCount ?? 0,
  ceiling: createBackgroundCeiling(),
});

// A self window of max 1 (no pad) whose one slot frees `waitMs` after t=0.
const busyFor = (waitMs: number): LimitWindow =>
  createWindow({ rule: 'self', max: 1, periodMs: waitMs, timeoutMs: waitMs }, [waitMs]);

// The cold seed holding one grant settled at t=0: its slot frees at 5500.
const fullSeed = (): LimitWindow => createWindow(COLD_SEED, [5500]);

describe('admission', () => {
  it('a max 0 window has capacity 0 and estimate 21600000 and refuses a background request background-wait, and the lone cold seed gives background capacity 1', () => {
    const windows = [createWindow({ rule: 'Ip', max: 0, periodMs: 60000, timeoutMs: 60000 })];
    const input = { priority: 'background', foreignBurns: [], nowMs: 0 } as const;

    expect(capacityFor(windows, input)).toEqual([0]);
    expect(estimateWait(windows, { ...input, count: 1, gateLeftMs: 0 })).toBe(21600000);
    expect(admit(request('background'), stateOf(windows), 0)).toEqual({
      kind: 'refused',
      reason: 'background-wait',
      retryAfterMs: 21600000,
    });
    expect(admit(request('click'), stateOf(windows), 0)).toMatchObject({ reason: 'wait-bound' });
    expect(capacityFor([createWindow(COLD_SEED)], input)).toEqual([1]);
  });

  it('background is admitted at a 1000 ms wait, refused background-wait with text Retry after 2 seconds at 2000 ms, refused on the cold seed one grant after the last, and refused gated with the gate left', () => {
    const at2000 = admit(request('background'), stateOf([busyFor(2000)]), 0);

    expect(admit(request('background'), stateOf([busyFor(1000)]), 0)).toEqual({
      kind: 'admitted',
      deadline: null,
    });
    expect(at2000).toEqual({ kind: 'refused', reason: 'background-wait', retryAfterMs: 2000 });
    expect(at2000.kind === 'refused' ? refusalText(at2000.retryAfterMs) : '').toBe(
      'Retry after 2 seconds',
    );
    expect(admit(request('background'), stateOf([fullSeed()]), 0)).toEqual({
      kind: 'refused',
      reason: 'background-wait',
      retryAfterMs: 5500,
    });
    expect(
      admit(
        request('background'),
        stateOf([createWindow(COLD_SEED)], { gateUntilMs: 61000 }),
        1000,
      ),
    ).toEqual({ kind: 'refused', reason: 'gated', retryAfterMs: 60000 });
  });

  it('a click at a projected wait of 30001 ms is refused wait-bound and at 30000 ms admitted, and on a full cold seed 5 queued clicks refuse a new one at 33000 ms and 4 queued admit it at 27500 ms', () => {
    const free = (): readonly LimitWindow[] => [createWindow(COLD_SEED)];

    expect(admit(request('click'), stateOf(free(), { gateUntilMs: 30001 }), 0)).toEqual({
      kind: 'refused',
      reason: 'wait-bound',
      retryAfterMs: 30001,
    });
    expect(admit(request('click'), stateOf(free(), { gateUntilMs: 30000 }), 0)).toEqual({
      kind: 'admitted',
      deadline: 30000,
    });
    expect(admit(request('click'), stateOf([fullSeed()], { aheadCount: 5 }), 0)).toEqual({
      kind: 'refused',
      reason: 'wait-bound',
      retryAfterMs: 33000,
    });
    expect(admit(request('click'), stateOf([fullSeed()], { aheadCount: 4 }), 0)).toEqual({
      kind: 'admitted',
      deadline: 30000,
    });
  });

  it('an agent waits like a click on background capacity and skips the gated refusal and the ceiling', () => {
    const ceiling = createBackgroundCeiling();
    ceiling.seedClosed(0);
    const state = { ...stateOf([createWindow(COLD_SEED)], { gateUntilMs: 12000 }), ceiling };

    expect(admit(request('agent'), state, 2000)).toEqual({ kind: 'admitted', deadline: 32000 });
    expect(admit(request('background'), { ...state, gateUntilMs: 0 }, 2000)).toMatchObject({
      reason: 'background-ceiling',
    });
  });

  it('the ceiling binds only background search: a background fetch is admitted on a closed ceiling', () => {
    const ceiling = createBackgroundCeiling();
    ceiling.seedClosed(0);
    const state = { ...stateOf([createWindow(COLD_SEED)]), ceiling };

    expect(admit(request('background', 'fetch'), state, 0)).toEqual({
      kind: 'admitted',
      deadline: null,
    });
  });
});
