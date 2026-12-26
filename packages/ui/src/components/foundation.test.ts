// @layer unit. S14 R28, HS6: the kit's button, separator and badge mount in every variant with no Vue warning, the theme and recipes keep their shape, and the weakest text colour reads at 4.5:1 on every surface.
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'; // eslint-disable-line no-restricted-imports, local/unit-layer-io -- a read only: the theme and recipes sources are the subject, no fixture
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cn } from '../lib/cn.ts';
import { Badge, badgeVariants } from './badge/index.ts';
import { Button, buttonVariants } from './button/index.ts';
import { Separator } from './separator/index.ts';

// Vue's dev build arms a devtools timer at its first mount.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('kit foundation', () => {
  it('Button in variants default, outline, ghost, secondary and sizes default, icon, row, Separator horizontal and vertical, Badge default, muted, pos, warn, danger, loud mount under happy-dom with no Vue warning', () => {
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
    expect(mount(Button, { props: { size: 'row' }, slots, global }).classes()).toEqual(
      expect.arrayContaining(['h-8', 'w-full', 'justify-start']),
    );
    expect(mount(Button, { slots, global }).classes()).toContain('h-7');

    for (const orientation of ['horizontal', 'vertical'] as const) {
      const rule = mount(Separator, { props: { orientation }, global });
      expect(rule.classes()).toContain(orientation === 'horizontal' ? 'h-px' : 'w-px');
    }

    for (const variant of ['default', 'muted', 'pos', 'warn', 'danger', 'loud'] as const) {
      const badge = mount(Badge, { props: { variant }, slots, global });
      expect(badge.attributes('class')).toBe(cn(badgeVariants({ variant })));
    }
    expect(mount(Badge, { props: { variant: 'pos' }, slots, global }).classes()).toContain(
      'text-ew-pos',
    );
    expect(warnings).toEqual([]);
  });
});

describe('a button under a held key', () => {
  it('takes the first Enter only, whatever its tag, and leaves a held Tab alone', () => {
    const held = (key: string) =>
      new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
    for (const as of ['button', 'a'] as const) {
      const element: unknown = mount(Button, { props: { as }, slots: { default: 'x' } }).element;
      if (!(element instanceof HTMLElement)) {
        throw new Error(as);
      }
      const first = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      const again = held('Enter');
      const tab = held('Tab');
      for (const event of [first, again, tab]) {
        element.dispatchEvent(event);
      }
      expect([first, again, tab].map((e) => e.defaultPrevented)).toEqual([false, true, false]);
    }
  });
});

describe('kit theme', () => {
  it('theme.css holds no @import, no @layer base and one @theme inline block with --w-cat-cyan, --w-cat-blue, --w-cat-slate, and recipes.ts imports no vue, reka-ui or .vue', () => {
    const theme = source('../theme.css').replace(/\/\*[\s\S]*?\*\//gu, '');
    expect(theme).not.toContain('@import');
    expect(theme).not.toMatch(/@layer\s+base/u);
    expect(theme.match(/@theme inline\s*\{/gu)).toHaveLength(1);
    expect(theme.match(/@theme/gu)).toHaveLength(1);
    for (const token of ['--w-cat-cyan', '--w-cat-blue', '--w-cat-slate']) {
      expect(theme).toMatch(new RegExp(`${token}:\\s*#[0-9a-f]{6};`, 'u'));
    }

    const imports = [...source('../recipes.ts').matchAll(/from '([^']+)'/gu)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(0);
    expect(
      imports.filter(
        (spec) => spec === 'vue' || spec === 'reka-ui' || spec?.endsWith('.vue') === true,
      ),
    ).toEqual([]);
  });
});

// WCAG 2's relative luminance of a token's colour.
const luminance = (token: string): number => {
  const hex =
    new RegExp(`--w-${token}:\\s*#([0-9a-f]{6});`, 'u').exec(source('../theme.css'))?.[1] ?? '';
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (ink: string, surface: string): number => {
  const [low = 0, high = 0] = [luminance(ink), luminance(surface)].toSorted((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};

describe('theme contrast', () => {
  it('text-3 reads at 4.5:1 on the page, the panel, a control and a hovered row, and is weaker than text-2', () => {
    const surfaces = ['bg', 'panel', 'control', 'hover'];
    for (const surface of surfaces) {
      expect(contrast('text-3', surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast('text-2', 'panel') / contrast('text-3', 'panel')).toBeGreaterThan(1.3);
  });

  it('a selected fill stands out of the control fill and carries text-2 at 4.5:1', () => {
    expect(contrast('selected', 'control')).toBeGreaterThan(1.4);
    expect(contrast('text-2', 'selected')).toBeGreaterThanOrEqual(4.5);
  });

  it('a disabled button of any variant takes a solid weak ink, never a faded one', () => {
    for (const variant of ['default', 'danger', 'outline', 'ghost', 'secondary'] as const) {
      const classes = buttonVariants({ variant }).split(' ');
      expect(classes).toContain('disabled:text-ew-3');
      expect(classes.filter((name) => name.includes('opacity'))).toEqual([]);
    }
  });
});
