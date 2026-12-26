// @layer unit. S15a R27, AC28 (the switch part): one PUT per press with the other members kept, the restart note while pending, a refusal as the banner with the switch on.
// @vitest-environment happy-dom
import type { SettingsSection, WorkerRow } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { HubInit, HubRead } from '../../shell/api.ts';
import { HUB_DEPS, type HubDeps } from '../../shell/deps.ts';
import JobSwitch from './JobSwitch.vue';

const row = ({ enabled }: { readonly enabled: boolean }): WorkerRow => ({
  name: 'ninja-poe2',
  game: 'poe2',
  enabled,
  lastTick: null,
  nextTick: null,
  lastOutcome: null,
  consecutiveFailures: 0,
  standDownUntilMs: null,
  degraded: false,
  kind: 'in-process',
  progress: null,
});

const section = (value: unknown): SettingsSection => ({
  name: 'ninja',
  schema: { type: 'object', properties: { enabled: { type: 'boolean' } } },
  value,
  restartNeeded: true,
});

type Call = { readonly path: string; readonly init: HubInit | undefined };

const fakeDeps = (answer: () => unknown, status = 200): HubDeps & { calls: Call[] } => {
  const calls: Call[] = [];
  return {
    read: async <T>(path: string, schema: z.ZodType<T>, init?: HubInit): Promise<HubRead<T>> => {
      calls.push({ path, init });
      if (status !== 200) {
        return Promise.resolve({
          kind: 'refused',
          status,
          error: { code: 'bad_request', message: 'the ninja settings did not parse' },
        });
      }
      const parsed = schema.safeParse(answer());
      return Promise.resolve(
        parsed.success
          ? { kind: 'ok', status: 200, value: parsed.data }
          : { kind: 'unparsed', detail: parsed.error.message },
      );
    },
    fetch: async () => Promise.resolve({ kind: 'down', cause: 'not used' }),
    on: () => () => undefined,
    onResync: () => () => undefined,
    calls,
  };
};

/** The screen's hold: it runs the write and keeps what the write answered. */
const holding = () => {
  const wrote: boolean[] = [];
  return {
    wrote,
    hold: async (send: () => Promise<boolean>): Promise<void> => {
      wrote.push(await send());
    },
  };
};

const mountWith = (
  deps: HubDeps,
  value: unknown,
  o: { readonly enabled: boolean; readonly hold: ReturnType<typeof holding>['hold'] },
) =>
  mount(JobSwitch, {
    props: {
      owner: 'ninja',
      section: section(value),
      trade: undefined,
      row: row(o),
      disabled: false,
      hold: o.hold,
    },
    global: { provide: { [HUB_DEPS]: deps } },
    attachTo: document.body,
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('JobSwitch', () => {
  it('a press sends one PUT /settings/ninja with enabled false and the other members and answers written, pending shows applies after the daemon restarts, and a 400 shows the banner sentence with the switch on', async () => {
    const deps = fakeDeps(() => ({ ok: true, restartNeeded: true }));
    const good = holding();
    const wrapper = mountWith(deps, { enabled: true, every: 5 }, { enabled: true, ...good });
    const toggle = wrapper.get('[role="switch"]');
    expect(toggle.attributes('aria-checked')).toBe('true');
    expect(wrapper.text()).not.toContain('applies after the daemon restarts');

    await toggle.trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.calls).toEqual([
      { path: '/settings/ninja', init: { method: 'PUT', body: { enabled: false, every: 5 } } },
    ]);
    expect(good.wrote).toEqual([true]);

    await wrapper.setProps({ section: section({ enabled: false, every: 5 }) });
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false');
    expect(wrapper.text()).toContain('applies after the daemon restarts');

    const refusing = fakeDeps(() => null, 400);
    const bad = holding();
    const refused = mountWith(refusing, { enabled: true }, { enabled: true, ...bad });
    await refused.get('[role="switch"]').trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(refusing.calls).toHaveLength(1);
    expect(bad.wrote).toEqual([false]);
    expect(refused.get('[role="alert"]').text()).toBe('the ninja settings did not parse');
    expect(refused.get('[role="switch"]').attributes('aria-checked')).toBe('true');
  });

  it("a press on a PoE1 row writes poe1Enabled and leaves PoE2's enabled alone, and a press on the PoE2 row the other way round", async () => {
    const boolean = { type: 'boolean' } as const;
    const both = {
      ...section({ enabled: true, poe1Enabled: false }),
      name: 'sales-watch',
      schema: { properties: { enabled: boolean, poe1Enabled: boolean } },
    };
    const pressed = async (game: 'poe1' | 'poe2', running: { readonly enabled: boolean }) => {
      const deps = fakeDeps(() => ({ ok: true, restartNeeded: true }));
      const wrapper = mount(JobSwitch, {
        props: {
          owner: 'sales-watch',
          section: both,
          trade: undefined,
          hold: holding().hold,
          row: { ...row(running), name: `sales-watch-${game}`, game },
          disabled: false,
        },
        global: { provide: { [HUB_DEPS]: deps } },
      });
      expect(wrapper.text()).not.toContain('applies after the daemon restarts');
      await wrapper.get('[role="switch"]').trigger('click');
      await vi.advanceTimersByTimeAsync(0);
      return deps.calls.map(({ init }) => init?.body);
    };

    expect(await pressed('poe1', { enabled: false })).toEqual([
      { enabled: true, poe1Enabled: true },
    ]);
    expect(await pressed('poe2', { enabled: true })).toEqual([
      { enabled: false, poe1Enabled: false },
    ]);
  });

  it('a disabled switch sends nothing, and a section with no boolean enabled renders no switch', async () => {
    const deps = fakeDeps(() => ({ ok: true, restartNeeded: true }));
    const off = mount(JobSwitch, {
      props: {
        owner: 'ninja',
        section: section({ enabled: true }),
        trade: undefined,
        hold: holding().hold,
        row: row({ enabled: true }),
        disabled: true,
      },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    await off.get('[role="switch"]').trigger('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.calls).toEqual([]);

    const none = mount(JobSwitch, {
      props: {
        owner: 'bank',
        section: { name: 'bank', schema: null, value: {}, restartNeeded: true },
        trade: undefined,
        hold: holding().hold,
        row: row({ enabled: true }),
        disabled: false,
      },
      global: { provide: { [HUB_DEPS]: deps } },
    });
    expect(none.find('[role="switch"]').exists()).toBe(false);
  });
});

it('a switch whose write is under way keeps the focus and takes no second press', async () => {
  const deps = fakeDeps(() => ({ ok: true, restartNeeded: false }));
  const wrapper = mountWith(deps, { enabled: true }, { enabled: true, hold: holding().hold });
  const control = wrapper.get<HTMLButtonElement>('[role="switch"]');
  control.element.focus();
  await wrapper.setProps({ disabled: true });
  expect(control.element.disabled).toBe(false);
  expect(control.attributes('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(control.element);
  await control.trigger('click');
  expect(deps.calls).toEqual([]);
  wrapper.unmount();
});
