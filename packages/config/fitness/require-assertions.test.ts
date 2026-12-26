// @layer module. TS-TEST-7: the root vitest config requires an assertion in every test and every project inherits it, read from the repo's config and planted ones.
import { describe, expect, it } from 'vitest';
import config from '../../../vitest.config.ts';
import { projectNames, requireAssertionsProblems } from './vitest-config.ts';

describe('fitness: every test makes an assertion (TS-TEST-7)', () => {
  it('the root config sets requireAssertions and every project extends it, every project read', () => {
    // A config read with no project would pass the project half vacuously: the main project is a known member.
    expect(projectNames(config)).toEqual(expect.arrayContaining(['overlay-vue', 'own-legs']));
    expect(requireAssertionsProblems(config)).toEqual([]);
  });

  it('a root without requireAssertions, a project that does not extend and a project that turns it off are each named', () => {
    const planted = {
      test: {
        expect: { requireAssertions: false },
        projects: [
          { extends: true, test: { name: 'good' } },
          { test: { name: 'loose' } },
          { extends: true, test: { name: 'off', expect: { requireAssertions: false } } },
        ],
      },
    };

    expect(requireAssertionsProblems(planted)).toEqual([
      'TS-TEST-7: vitest.config.ts test.expect.requireAssertions is not true. Fix: set expect: { requireAssertions: true } in the root test block',
      'TS-TEST-7: vitest project loose does not extend the root config. Fix: add extends: true',
      'TS-TEST-7: vitest project off sets requireAssertions false. Fix: delete the override',
    ]);
  });
});
