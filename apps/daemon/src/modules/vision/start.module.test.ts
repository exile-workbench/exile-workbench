// @layer module. S39 R8, R20, R24: what the vision module does at the daemon's start: the program's check and why it goes off, and the kept pictures past their age.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DONE, programFiles, scriptedProgram, visionRigs } from './vision.testkit.ts';

describe('the start of the vision module', () => {
  const { start, stopAll } = visionRigs();
  afterEach(stopAll);

  const unstartable = (): ReturnType<typeof scriptedProgram> => ({
    ...scriptedProgram(),
    spawn: () => {
      throw new Error('spawn EPERM');
    },
  });

  it.each([
    ['cannot be started', unstartable, /did not start: .*EPERM/u],
    [
      'has a recogniser that fails',
      () => scriptedProgram(['{"error":"reader-failed","detail":"0x80070005"}']),
      /reader-failed: 0x80070005/u,
    ],
    ['answers what nobody knows', () => scriptedProgram(['hello']), /none of the contract/u],
  ] as const)(
    'goes off with the cause, and logs it, when the program %s (R20)',
    async (_what, program, why) => {
      const rig = await start({ program: program() });
      await vi.waitFor(() => {
        expect(rig.off).toEqual([expect.stringMatching(why)]);
      });

      expect(await rig.ask()).toMatchObject({ kind: 'not-sure', reason: 'off' });
      expect(rig.logged.join('')).toContain('vision.check-failed');
    },
  );

  it('stays on when a read ends the check: that says nothing about the program', async () => {
    const rig = await start({ program: scriptedProgram(null) });
    const answer = rig.ask();
    await vi.waitFor(() => {
      expect(rig.program.reads()).toHaveLength(1);
    });
    rig.program.reads()[0]?.print([DONE]);

    expect(await answer).toMatchObject({ reason: 'no-list' });
    expect(rig.off).toEqual([]);
  });

  it.each([{ enabled: true, keepUnsure: true }, { enabled: true }, {}])(
    'removes the kept pictures past 14 days, with the settings %j and no program (R24)',
    async (settings) => {
      // The rig's clock stands at 15.01.2027 08:00 UTC.
      const old = ['20270101T075959999Z.png', '20261213T063512123Z.png.tmp'];
      const left = ['20270101T080000000Z.png', '20270115T080000000Z.png', 'mine.png'];
      const rig = await start({
        settings,
        pictures: [...old, ...left],
        files: programFiles({ exe: null }),
      });

      expect(rig.picturesLeft()).toEqual(left);
    },
  );
});
