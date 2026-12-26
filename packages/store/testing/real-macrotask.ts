// The real macrotask hop for @layer module store tests and helpers: StoreClocks.yieldMacrotask as the daemon wires it.
// eslint-disable-next-line no-restricted-imports -- the one real hop of the store's tests
import { setImmediate } from 'node:timers/promises';

export const realMacrotask = async (): Promise<void> => setImmediate();
