// Fixture: a module reaching its own internals.
import { label } from './label.ts';

export const status = { name: label } as const;
