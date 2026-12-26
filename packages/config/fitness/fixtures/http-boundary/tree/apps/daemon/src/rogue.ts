// Fixture: an app module reaching the own transport by path.
// eslint-disable-next-line no-restricted-syntax -- planted for the dependency-cruiser fitness test
import { createOwnTransport } from '../../../packages/trade/src/http/own.ts';

export const rogue = createOwnTransport;
