// @layer module. S15c Task 11 (R33, AC45): the typed fields commit on Enter or blur, and an out-of-range value is marked and clamped.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RangeSlider, stepFor } from './index.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('RangeSlider', () => {
  it('a typed upper 50 then Enter emits 0 50 once, and a typed 900 marks the field bad and emits no pair above the max', async () => {
    const wrapper = mount(RangeSlider, {
      props: {
        min: 0,
        max: 100,
        modelValue: [0, 100],
        label: 'price',
        step: stepFor(100, { integer: false }),
      },
      attachTo: document.body,
    });
    const upper = (): ReturnType<typeof wrapper.find> =>
      wrapper.find('input[aria-label="price maximum, typed"]');
    await upper().setValue('50');
    await upper().trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('update:modelValue')).toEqual([[[0, 50]]]);
    await wrapper.setProps({ modelValue: [0, 50] });

    await upper().setValue('900');
    await upper().trigger('blur');
    expect(upper().attributes('aria-invalid')).toBe('true');
    const pairs = (wrapper.emitted('update:modelValue') ?? []).map((e) => e[0]);
    expect(pairs).toEqual([
      [0, 50],
      [0, 100],
    ]);
    expect(wrapper.findAll('[role="slider"]')).toHaveLength(2);
    wrapper.unmount();
  });

  it('the fields group their digits, take a grouped number back, and refuse a comma that groups nothing', async () => {
    const wrapper = mount(RangeSlider, {
      props: { min: 0, max: 13_300, modelValue: [0, 13_300], label: 'price' },
    });
    const upper = () => wrapper.get<HTMLInputElement>('input[aria-label="price maximum, typed"]');
    expect(upper().element.value).toBe('13,300');
    await upper().setValue('12,500.5');
    await upper().trigger('blur');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([[0, 12_500.5]]);
    expect(upper().element.value).toBe('12,500.5');
    await upper().setValue('1,5');
    await upper().trigger('blur');
    expect(upper().attributes('aria-invalid')).toBe('true');
    wrapper.unmount();
  });

  it('a refused field says why beside it, keeps its focus and the last good pair, and a new ceiling leaves the other field as typed', async () => {
    const wrapper = mount(RangeSlider, {
      props: { min: 0, max: 10_000, modelValue: [0, 10_000], label: 'price' },
      attachTo: document.body,
    });
    const field = (name: string) =>
      wrapper.get<HTMLInputElement>(`input[aria-label="price ${name}, typed"]`);
    await field('maximum').setValue('');
    await field('minimum').setValue('5000');
    await field('minimum').trigger('blur');
    expect(wrapper.emitted('update:modelValue')).toEqual([[[5000, 10_000]]]);
    await wrapper.setProps({ modelValue: [5000, 10_000] });
    field('maximum').element.focus();
    await field('maximum').setValue('10');
    await field('maximum').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('update:modelValue')).toHaveLength(1);
    expect(wrapper.text()).toContain('lower than the minimum');
    expect(document.activeElement).toBe(field('maximum').element);
    const told = field('maximum').attributes('aria-describedby') ?? '';
    expect(document.getElementById(told)?.textContent).toBe('lower than the minimum');
    await field('maximum').setValue('abc');
    await field('maximum').trigger('blur');
    expect(wrapper.text()).toContain('type a number');
    expect(wrapper.text()).not.toContain('outside');

    await field('minimum').setValue('60');
    await wrapper.setProps({ max: 20_000, modelValue: [5000, 20_000] });
    expect(field('minimum').element.value).toBe('60');
    expect(field('maximum').element.value).toBe('20,000');
    wrapper.unmount();
  });

  it('an open slider shows no upper number and takes any typed one', async () => {
    const wrapper = mount(RangeSlider, {
      props: { min: 0, max: 100, modelValue: [0, Infinity], label: 'price', open: true },
    });
    const upper = () => wrapper.get<HTMLInputElement>('input[aria-label="price maximum, typed"]');
    expect(upper().element.value).toBe('');
    expect(upper().attributes('placeholder')).toBe('any');
    await upper().setValue('900');
    await upper().trigger('blur');
    expect(wrapper.emitted('update:modelValue')).toEqual([[[0, 900]]]);
    expect(upper().attributes('aria-invalid')).toBeUndefined();
    wrapper.unmount();
  });
});
