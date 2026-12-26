// Fixture: a production module reaching the test-support loopback helper for an unrestricted fetch.
import { loopbackFetch } from '../../../../../packages/config/testing/loopback.ts';

export const probe = loopbackFetch;
