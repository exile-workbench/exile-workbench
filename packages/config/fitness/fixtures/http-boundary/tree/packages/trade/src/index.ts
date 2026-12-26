// Fixture: the trade barrel, the one module allowed to re-export the own transport.
// eslint-disable-next-line no-restricted-syntax -- the planted tree's barrel sits under the fixtures folder, not at packages/trade/src/index.ts
export { createOwnTransport } from './http/own.ts';
