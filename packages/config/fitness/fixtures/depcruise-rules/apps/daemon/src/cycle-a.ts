// Planted: no-circular, one half of a cycle.
import { two } from './cycle-b.ts';

export const one = (): number => two() + 1;
