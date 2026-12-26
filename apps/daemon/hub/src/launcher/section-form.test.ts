// @layer module. S16 R18 (as launcher.test.ts, D-S16-X8): a field that may hold nothing looks off while it does.
// @vitest-environment happy-dom
import type { SettingsSection } from '@exile-workbench/contracts';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeDaemon, ok } from '../hub-daemon.testing.ts';
import { HUB_DEPS } from '../shell/deps.ts';
import SectionForm from './SectionForm.vue';

const FILE = 'C:\\pob2\\Settings.xml';
const INPUT = 'input[aria-label="PoB2 settings file"]';

const agent = (value: SettingsSection['value']): SettingsSection => ({
  name: 'agent',
  schema: {
    type: 'object',
    properties: { pob2Settings: { anyOf: [{ type: 'string' }, { type: 'null' }] } },
  },
  value,
  restartNeeded: false,
});

const open = (section: SettingsSection) => {
  const bodies: unknown[] = [];
  const { deps } = fakeDaemon((_path, init) => {
    bodies.push(init.body);
    return ok({ ok: true, restartNeeded: false });
  });
  const wrapper = mount(SectionForm, {
    props: { section, leagues: null, nowMs: () => 0 },
    global: { provide: { [HUB_DEPS]: deps } },
  });
  return {
    bodies,
    wrapper,
    toggle: async () => wrapper.get('[role="switch"]').trigger('click'),
    save: async () => {
      await wrapper
        .findAll('button')
        .find((button) => button.text() === 'Save')
        ?.trigger('click');
    },
    seen: () => ({
      on: wrapper.get('[role="switch"]').attributes('aria-checked') === 'true',
      none: wrapper.text().includes('none'),
      input: wrapper.find(INPUT).exists(),
    }),
  };
};

const OFF = { on: false, none: true, input: false } as const;
const ON = { on: true, none: false, input: true } as const;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a field that may hold nothing', () => {
  it.each([
    { stored: 'null', value: { pob2Settings: null }, seen: OFF },
    { stored: 'no key at all', value: {}, seen: OFF },
    { stored: 'a path', value: { pob2Settings: FILE }, seen: ON },
  ])('with $stored shows $seen', ({ value, seen }) => {
    const { wrapper, seen: now } = open(agent(value));
    expect(now()).toEqual(seen);
    wrapper.unmount();
  });

  it('turned on it takes a value and saves it, turned off it saves null', async () => {
    const unset = open(agent({ pob2Settings: null }));
    await unset.toggle();
    expect(unset.seen()).toEqual(ON);
    await unset.wrapper.get(INPUT).setValue(FILE);
    await unset.save();
    expect(unset.bodies).toEqual([{ pob2Settings: FILE }]);
    unset.wrapper.unmount();

    const held = open(agent({ pob2Settings: FILE }));
    await held.toggle();
    expect(held.seen()).toEqual(OFF);
    await held.save();
    expect(held.bodies).toEqual([{ pob2Settings: null }]);
    held.wrapper.unmount();
  });
});
