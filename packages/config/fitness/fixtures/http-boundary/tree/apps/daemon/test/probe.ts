// Fixture: a test helper under test/ importing the test-support loopback helper, which the rule lets through.
import { loopbackFetch } from '../../../packages/config/testing/loopback.ts';

export const probe = loopbackFetch;
