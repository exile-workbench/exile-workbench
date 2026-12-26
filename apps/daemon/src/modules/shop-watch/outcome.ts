// The tick outcome of a shop-watch walk (S12a R3): a first page the bank, the guard or the archive refused yields,
// GGG's rate limit yields, every other first-page failure fails, and a written poll is changed by its stock hash.
import type { ClientError } from '@exile-workbench/trade';
import { clientErrorYields } from '../../client-error.ts';

export const firstPageOutcome = (error: ClientError): 'yielded' | 'failed' =>
  clientErrorYields(error) ? 'yielded' : 'failed';

/** R3: changed when the stock differs from the newest earlier poll's of the same (league, account), or none exists. */
export const pollOutcome = (
  stockHash: string,
  previousHash: string | null,
): 'changed' | 'unchanged' => (stockHash === previousHash ? 'unchanged' : 'changed');
