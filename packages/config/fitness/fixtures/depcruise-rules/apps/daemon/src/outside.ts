// Planted: outside-only-through-index, code outside the modules reaching past an index.
import { inner } from './modules/b/inner.ts';

export const outside = inner;
