// @layer unit. S14 R34: one clear mark on a filled search field.
// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SearchField } from './index.ts';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('a filled search field shows its one clear mark', () => {
  const field = mount(SearchField, { props: { modelValue: 'mirror' } });
  expect(field.findAll('button[aria-label="clear"]')).toHaveLength(1);
});
