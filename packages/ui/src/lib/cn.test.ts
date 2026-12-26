// @layer unit. S14 HS6: cn joins classes and lets the later of two conflicting Tailwind classes win.
import { describe, expect, it } from 'vitest';
import { cn } from './cn.ts';

describe('cn', () => {
  it('merges conflicting Tailwind classes, the later winning', () => {
    expect(cn('px-2 h-7', 'px-4')).toBe('h-7 px-4');
    expect(cn('text-ew-text', false, 'text-ew-pos')).toBe('text-ew-pos');
    // The type scale is a font size, so it never drops a text colour.
    expect(cn('text-ew-fs-2 text-ew-pos')).toBe('text-ew-fs-2 text-ew-pos');
    expect(cn('text-ew-fs-1', 'text-ew-fs-3')).toBe('text-ew-fs-3');
  });
});
