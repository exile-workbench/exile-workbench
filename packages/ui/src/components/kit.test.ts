// @layer unit. S14 AC31, R28: every HS6 primitive mounts under happy-dom with no Vue warning, no hex colour leaves theme.css, and the theme and recipes keep their shape.
// @vitest-environment happy-dom
import { readdirSync, readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- reads only: the package's own sources are the subject, no fixture
import { join } from 'node:path';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { cn } from '../lib/cn.ts';
import { Badge, badgeVariants } from './badge/index.ts';
import { Button, buttonVariants } from './button/index.ts';
import { Input } from './input/index.ts';
import { Popover, PopoverContent, PopoverTrigger } from './popover/index.ts';
import { Select } from './select/index.ts';
import { Separator } from './separator/index.ts';
import { Switch } from './switch/index.ts';
import { ToggleGroup, ToggleGroupItem } from './toggle-group/index.ts';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip/index.ts';

const SRC = join(import.meta.dirname, '..');
const HEX = /#[0-9a-fA-F]{3,8}\b/u;

// Every file under packages/ui/src, by its path relative to src.
const walk = (dir: string, prefix = ''): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );

// Vue's dev build arms a devtools timer at its first mount, Reka's popper and focus guards timers of their own.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('kit', () => {
  it('every HS6 primitive mounts under happy-dom with no Vue warning, Badge in all six variants and Button in every variant and size mount, no file under packages/ui/src but theme.css holds a hex colour, theme.css holds no @import, no @layer base and one @theme inline block with the three --w-cat tokens, and recipes.ts imports no vue, reka-ui or .vue', async () => {
    const warnings: string[] = [];
    const global = {
      config: {
        warnHandler: (message: string) => {
          warnings.push(message);
        },
      },
    };
    const slots = { default: 'x' };

    for (const variant of ['default', 'outline', 'ghost', 'secondary', 'danger'] as const) {
      for (const size of ['default', 'icon', 'row', 'text'] as const) {
        const button = mount(Button, { props: { variant, size }, slots, global });
        expect(button.attributes('class')).toBe(cn(buttonVariants({ variant, size })));
      }
    }
    for (const variant of ['default', 'muted', 'pos', 'warn', 'danger', 'loud'] as const) {
      const badge = mount(Badge, { props: { variant }, slots, global });
      expect(badge.attributes('class')).toBe(cn(badgeVariants({ variant })));
    }
    expect(mount(Separator, { props: { orientation: 'vertical' }, global }).classes()).toContain(
      'w-px',
    );

    // The segmented control: the pick is pressed, a press on it keeps it, a press on another moves it.
    const game = ref('poe2');
    const seg = mount(
      defineComponent({
        setup: () => () =>
          h(
            ToggleGroup,
            {
              modelValue: game.value,
              // eslint-disable-next-line @typescript-eslint/naming-convention -- Vue's v-model event prop name
              'onUpdate:modelValue': (v: string) => (game.value = v),
              ariaLabel: 'game',
            },
            () => [
              h(ToggleGroupItem, { value: 'poe1' }, () => 'PoE1'),
              h(ToggleGroupItem, { value: 'poe2' }, () => 'PoE2'),
            ],
          ),
      }),
      { global },
    );
    const items = (): { text: string; pressed: string | undefined }[] =>
      seg.findAll('button').map((b) => ({ text: b.text(), pressed: b.attributes('aria-pressed') }));
    expect(items()).toEqual([
      { text: 'PoE1', pressed: 'false' },
      { text: 'PoE2', pressed: 'true' },
    ]);
    await seg.findAll('button')[1]?.trigger('click');
    expect(game.value).toBe('poe2');
    await seg.findAll('button')[0]?.trigger('click');
    expect(game.value).toBe('poe1');
    expect(items()[0]?.pressed).toBe('true');

    const input = mount(Input, { props: { modelValue: 'a', name: 'q' }, global });
    expect(input.classes()).toContain('h-8');
    await input.setValue('ab');
    expect(input.emitted('update:modelValue')).toEqual([['ab']]);

    const select = mount(Select, {
      props: {
        modelValue: 'a',
        options: [
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ],
        ariaLabel: 'pick',
      },
      global,
    });
    expect(select.find('button').classes()).toContain('h-8');
    expect(select.find('button svg[aria-hidden="true"]').exists()).toBe(true);

    const on = mount(Switch, { props: { modelValue: false, ariaLabel: 'auto' }, global });
    await on.find('button').trigger('click');
    expect(on.emitted('update:modelValue')).toEqual([[true]]);

    mount(
      defineComponent({
        setup: () => () =>
          h(TooltipProvider, null, () =>
            h(Tooltip, { defaultOpen: true }, () => [
              h(TooltipTrigger, null, () => 'hover'),
              h(TooltipContent, null, () => 'the tip'),
            ]),
          ),
      }),
      { global, attachTo: document.body },
    );
    mount(
      defineComponent({
        setup: () => () =>
          h(Popover, { defaultOpen: true }, () => [
            h(PopoverTrigger, null, () => 'open'),
            h(PopoverContent, null, () => 'the popover'),
          ]),
      }),
      { global, attachTo: document.body },
    );
    await vi.runOnlyPendingTimersAsync();
    expect(document.body.textContent).toContain('the tip');
    expect(document.body.textContent).toContain('the popover');
    expect(warnings).toEqual([]);

    const files = walk(SRC);
    expect(files).toContain('theme.css');
    const hexed = files.filter(
      (file) => file !== 'theme.css' && HEX.test(readFileSync(join(SRC, file), 'utf8')),
    );
    expect(hexed).toEqual([]);

    const theme = readFileSync(join(SRC, 'theme.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '');
    expect(theme).not.toContain('@import');
    expect(theme).not.toMatch(/@layer\s+base/u);
    expect(theme.match(/@theme/gu)).toEqual(['@theme']);
    expect(theme).toMatch(/@theme inline\s*\{/u);
    for (const token of ['--w-cat-cyan', '--w-cat-blue', '--w-cat-slate']) {
      expect(theme).toContain(`${token}:`);
    }

    const recipes = readFileSync(join(SRC, 'recipes.ts'), 'utf8');
    const specs = [...recipes.matchAll(/from '([^']+)'/gu)].map((m) => m[1] ?? '');
    expect(specs).toContain('class-variance-authority');
    expect(specs.filter((s) => s === 'vue' || s === 'reka-ui' || s.endsWith('.vue'))).toEqual([]);
  });
});
