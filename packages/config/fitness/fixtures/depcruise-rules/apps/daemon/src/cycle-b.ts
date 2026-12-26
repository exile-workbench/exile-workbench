// Planted: no-circular, the other half.
import { one } from './cycle-a.ts';

export const two = (): number => (one.length > 0 ? 1 : 0);
