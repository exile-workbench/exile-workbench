// @layer unit. S40 R29, R31: which build a waystone is measured on, whether an older Path of Building imported it, and its estimated resistance penalty.
import { describe, expect, it } from 'vitest';
import { waystoneBuildOf } from './waystone-build.ts';
import { build, buildsMeasuredBy, buildsOf, IMPORT } from './waystone.testkit.ts';

const held = build('b1', IMPORT, 1);

describe('the build of a waystone', () => {
  it('is of an older Path of Building when its import was measured on another commit', async () => {
    const isOlder = async (builds: ReturnType<typeof buildsOf>) =>
      (await waystoneBuildOf(builds, 'new'))?.isOfOlderPob;
    expect(await isOlder(buildsMeasuredBy('old', held))).toBe(true);
    expect(await isOlder(buildsMeasuredBy('new', held))).toBe(false);
    // Another command measured it since: the import is still the old one's.
    const measuredAnew = buildsMeasuredBy('new', { ...held, importedWith: 'old' });
    expect(await isOlder(measuredAnew)).toBe(true);
    // Nobody wrote down what it was measured with.
    expect(await isOlder(buildsOf(held))).toBe(false);
  });

  it('has the penalty its config holds', async () => {
    const builds = buildsOf(held);
    const withInput = {
      ...builds,
      get: async (id: string) => {
        const found = await builds.get(id);
        const input = '<Config><Input name="resistancePenalty" number="-20"/></Config>';
        return found === null
          ? null
          : { ...found, xml: found.xml.replace('<Import', `${input}<Import`) };
      },
    };
    expect((await waystoneBuildOf(withInput, 'new'))?.shown.penaltyEstimate).toBe(-20);
    expect((await waystoneBuildOf(builds, 'new'))?.shown.penaltyEstimate).toBe(-60);
  });
});
