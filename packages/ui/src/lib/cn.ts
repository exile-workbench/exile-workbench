// cn (S14 HS6): class names joined by clsx, Tailwind conflicts resolved by tailwind-merge (the later wins).
import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// The theme's type scale (text-ew-fs-1..4) is a font size, not a text colour like text-ew-pos.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: { 'font-size': [{ text: ['ew-fs-1', 'ew-fs-2', 'ew-fs-3', 'ew-fs-4'] }] },
  },
});

export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));
