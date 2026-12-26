// Fixture: both modules registered.
import { a } from './modules/a/index.ts';
import { b } from './modules/b/index.ts';

export const modules = [a, b] as const;
