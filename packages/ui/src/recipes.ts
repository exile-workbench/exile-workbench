// The kit's class recipes (S14 HS6, R28): buttonVariants and badgeVariants through cva, cn, and the amount's words. Imports no vue, reka-ui or .vue file, so S20's renderer on Vue 3.2 can read them.
import { cva, type VariantProps } from 'class-variance-authority';

/** @public HS6: a consumer merges its classes through the recipes entry. */
export { cn } from './lib/cn.ts';
/** @public S14 R34 for the price panel, which may read the kit only here (S20 R7). */
export { formatAmount } from './components/price-text/price-format.ts';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-ew-fs-2 font-medium text-ew-text transition-colors duration-(--w-t-micro) disabled:pointer-events-none disabled:text-ew-3 aria-disabled:cursor-progress aria-disabled:text-ew-3 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default:
          'bg-ew-accent text-ew-bg hover:bg-ew-accent/90 disabled:bg-ew-control aria-disabled:bg-ew-control',
        // An action that ends or deletes something, and its armed state.
        danger:
          'bg-ew-neg text-ew-bg hover:bg-ew-neg/90 disabled:bg-ew-control aria-disabled:bg-ew-control',
        outline: 'border border-ew-border-int bg-ew-control hover:bg-ew-hover',
        ghost: 'hover:bg-ew-hover',
        secondary: 'bg-ew-control hover:bg-ew-hover',
      },
      size: {
        default: 'h-7 px-3',
        icon: 'size-7',
        // A text button inside a row or a line: 24 px tall, the least a press needs.
        text: 'h-6 rounded-sm px-1 font-normal',
        // A full-width 32 px list row, flush left and square (the Hub nav).
        row: 'h-8 w-full justify-start rounded-none px-3 font-normal',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);
/** @public HS6 seam for the screens. */
export type ButtonVariants = VariantProps<typeof buttonVariants>;

export const badgeVariants = cva(
  'inline-flex min-h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-full border px-2 text-ew-fs-1 font-medium',
  {
    variants: {
      variant: {
        default: 'border-ew-border bg-ew-control text-ew-text',
        muted: 'border-transparent bg-transparent text-ew-2',
        pos: 'border-ew-pos/40 text-ew-pos',
        warn: 'border-ew-warn/40 text-ew-warn',
        danger: 'border-ew-neg/40 text-ew-neg',
        loud: 'border-transparent bg-ew-accent text-ew-bg',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);
/** @public HS6 seam for the screens. */
export type BadgeVariants = VariantProps<typeof badgeVariants>;

/** A notice's tone (S16 R41, review W6): its border and text colour, one table for the Hub and the price panel. */
export const NOTICE_TONE = {
  quiet: 'border-ew-border text-ew-2',
  info: 'border-ew-accent/40 text-ew-text',
  loud: 'border-ew-neg/50 text-ew-neg',
  ok: 'border-ew-pos/40 text-ew-pos',
} as const;
