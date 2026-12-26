// Fixture: the market-watch module importing the store barrel (allowed) and a store source file (refused).
import { runsTable as viaBarrel } from '../../../../../packages/store/src/index.ts';
import { runsTable } from '../../../../../packages/store/src/market-watch/runs.ts';

export const marketWatch = { name: runsTable, barrel: viaBarrel } as const;
