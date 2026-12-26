// Fixture: the registry misses the rogue module.
import { status } from './modules/status/index.ts';

export const modules = [status] as const;
