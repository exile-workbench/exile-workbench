// Fixture: module a reaches past the index of module b.
import { inner } from '../b/inner.ts';

export const a = { name: inner } as const;
