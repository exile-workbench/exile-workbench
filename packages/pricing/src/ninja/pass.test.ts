// @layer unit. S8 Task 4 (R5, R6, AC5): the pass under way, its download order and how failures count. S17 R1, R5: over the 21 types.
import { NINJA_EXCHANGE_TYPES, NINJA_TYPES, type NinjaType } from '@exile-workbench/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_TYPE_FAILURES,
  PASS_HOLD_MS,
  TYPE_RETRY_MS,
  missingTypes,
  newPass,
  nextType,
  recordAnswer,
  recordFailure,
} from './pass.ts';

type Pass = ReturnType<typeof newPass>;

const sha = 'a'.repeat(64);

const answer = (pass: Pass, type: NinjaType, monoMs: number): Pass =>
  recordAnswer(pass, { type, monoMs, bodySha256: sha });

/** A pass with every type answered but `except`. */
const answeredBut = (except: NinjaType): Pass =>
  NINJA_TYPES.filter((t) => t !== except).reduce((p, t) => answer(p, t, 0), newPass());

describe('pass', () => {
  it('one failure then an answer counts against its type, two failures running count for none and hold 300000 ms, three counted failures name the type in missing, Currency is never given up', () => {
    expect(TYPE_RETRY_MS).toBe(60000);
    expect(PASS_HOLD_MS).toBe(300000);
    expect(MAX_TYPE_FAILURES).toBe(3);

    // Currency first and alone, then table order.
    const start = newPass();
    expect(nextType(start, 0)).toBe('Currency');
    const withCurrency = answer(start, 'Currency', 0);
    expect(nextType(withCurrency, 0)).toBe('Fragments');

    // One failure, then an answer: the failure is the type's own.
    const oneFailed = recordFailure(withCurrency, 'Fragments', 1000);
    expect(nextType(oneFailed, 1000)).toBe('Abyss');
    const confirmed = answer(oneFailed, 'Abyss', 2000);
    expect(confirmed.counted).toEqual({ Fragments: 1 });
    expect(nextType(confirmed, 2000)).toBe('UncutGems');
    expect(nextType(answeredButFragmentsAfter(confirmed), 60999)).toEqual({
      wait: 'type-wait',
      untilMs: 61000,
    });

    // Two failures running: neither counts, the pass holds 300000 ms, then Currency.
    const second = recordFailure(oneFailed, 'Abyss', 2000);
    expect(nextType(second, 301999)).toEqual({ wait: 'hold', untilMs: 302000 });
    expect(nextType(second, 302000)).toBe('Currency');
    const afterOutage = answer(second, 'Currency', 302000);
    expect(afterOutage.counted).toEqual({});
    expect(nextType(afterOutage, 302000)).toBe('Fragments');

    // One type failing alone 3 times, each confirmed by an answer: given up and named in missing.
    let pass = answeredBut('Fragments');
    for (let i = 0; i < MAX_TYPE_FAILURES; i++) {
      const at = i * 100000;
      expect(nextType(pass, at)).toBe('Fragments');
      pass = recordFailure(pass, 'Fragments', at);
      expect(nextType(pass, at)).toBe('Currency');
      pass = answer(pass, 'Currency', at + 1);
      expect(missingTypes(pass)).toEqual(i < MAX_TYPE_FAILURES - 1 ? [] : ['Fragments']);
      if (i < MAX_TYPE_FAILURES - 1) {
        expect(nextType(pass, at + 1)).toEqual({ wait: 'type-wait', untilMs: at + TYPE_RETRY_MS });
      }
    }
    expect(nextType(pass, 300000)).toBe('complete');

    // Currency failing again and again holds each time and is never given up.
    let down = newPass();
    for (let i = 0; i < 10; i++) {
      const at = i * PASS_HOLD_MS;
      expect(nextType(down, at)).toBe('Currency');
      down = recordFailure(down, 'Currency', at);
      expect(nextType(down, at)).toEqual({ wait: 'hold', untilMs: at + PASS_HOLD_MS });
    }
    expect(missingTypes(down)).toEqual([]);
    down = answer(down, 'Fragments', 0);
    expect(down.counted).toEqual({});
  });

  it('a pass driven by nextType counts exactly the lone failures between answers and completes with Currency', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { maxLength: 200 }), (outcomes) => {
        let pass = newPass();
        let now = 0;
        const events: { readonly type: NinjaType; readonly ok: boolean }[] = [];
        for (const ok of outcomes) {
          const step = nextType(pass, now);
          if (step === 'complete') {
            break;
          }
          if (typeof step === 'object') {
            expect(step.untilMs).toBeGreaterThan(now);
            now = step.untilMs;
            continue;
          }
          const previous = events.at(-1);
          if (previous !== undefined && !previous.ok && events.at(-2)?.ok === false) {
            // Two failures running: only Currency is asked.
            expect(step).toBe('Currency');
          }
          pass = ok ? answer(pass, step, now) : recordFailure(pass, step, now);
          events.push({ type: step, ok });
          now += 1;
        }
        // The model: a non-Currency failure counts when both its neighbours answered (or it opens the pass).
        const expected: Partial<Record<NinjaType, number>> = {};
        events.forEach((e, i) => {
          const before = events[i - 1];
          const after = events[i + 1];
          if (!e.ok && e.type !== 'Currency' && (before?.ok ?? true) && after?.ok === true) {
            expected[e.type] = (expected[e.type] ?? 0) + 1;
          }
        });
        expect(pass.counted).toEqual(expected);
        expect(missingTypes(pass)).not.toContain('Currency');
        for (const n of Object.values(pass.counted)) {
          expect(n).toBeLessThanOrEqual(MAX_TYPE_FAILURES);
        }
        if (nextType(pass, now) === 'complete') {
          expect(pass.answered.Currency).toBeDefined();
          for (const t of NINJA_TYPES) {
            expect(pass.answered[t] !== undefined || missingTypes(pass).includes(t)).toBe(true);
          }
        }
      }),
    );
  });

  it('after Currency the next types follow NINJA_TYPES, UniqueWeapons only after Forgemarks, and the pass is complete once Currency and the 22 others are answered or given up, and a pass of NINJA_EXCHANGE_TYPES asks no unique type and is complete once Currency and the 14 others are answered or given up', () => {
    const asked: NinjaType[] = [];
    let full = newPass();
    for (let step = nextType(full, 0); step !== 'complete'; step = nextType(full, 0)) {
      if (typeof step === 'object') {
        throw new Error('no wait expected');
      }
      asked.push(step);
      full = answer(full, step, 0);
    }
    expect(asked).toEqual([...NINJA_TYPES]);
    expect(asked.indexOf('UniqueWeapons')).toBe(asked.indexOf('Forgemarks') + 1);
    expect(nextType(answeredBut('UniqueTablets'), 0)).toBe('UniqueTablets');

    const click: NinjaType[] = [];
    let fill = newPass(NINJA_EXCHANGE_TYPES);
    for (let step = nextType(fill, 0); step !== 'complete'; step = nextType(fill, 0)) {
      if (typeof step === 'object') {
        throw new Error('no wait expected');
      }
      click.push(step);
      fill = answer(fill, step, 0);
    }
    expect(click).toEqual([...NINJA_EXCHANGE_TYPES]);
    expect(missingTypes(fill)).toEqual([]);
  });

  it('a unique type failing alone 3 times is given up and named by missingTypes in NINJA_TYPES order', () => {
    let pass = NINJA_TYPES.filter((t) => t !== 'UniqueJewels' && t !== 'Runes').reduce(
      (p, t) => answer(p, t, 0),
      newPass(),
    );
    for (let i = 0; i < MAX_TYPE_FAILURES; i++) {
      const at = i * 100000;
      expect(nextType(pass, at)).toBe('Runes');
      pass = recordFailure(pass, 'Runes', at);
      pass = answer(pass, 'Currency', at + 1);
      expect(nextType(pass, at + 2)).toBe('UniqueJewels');
      pass = recordFailure(pass, 'UniqueJewels', at + 2);
      pass = answer(pass, 'Currency', at + 3);
    }
    expect(missingTypes(pass)).toEqual(['Runes', 'UniqueJewels']);
    expect(nextType(pass, 2_000_000)).toBe('complete');
  });
});

/** `confirmed` with every type answered but Fragments, whose retry runs to 61000. */
function answeredButFragmentsAfter(confirmed: Pass): Pass {
  return NINJA_TYPES.filter((t) => t !== 'Fragments').reduce(
    (p, t) => answer(p, t, 2000),
    confirmed,
  );
}
