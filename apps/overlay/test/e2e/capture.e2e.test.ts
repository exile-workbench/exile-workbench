// @layer e2e. The hidden overlay's capture shows what the page held when it was asked, also when the page
// paints that late: an older frame gave scenarios.e2e a quick widget without its price.
import { loadScaledMs, slotPerTest, testRunId } from '@exile-workbench/config/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { BUILD_MS, buildOverlay, launchOverlay } from './overlay-app.ts';
import { expectNothingShown, okResponse, priceDaemon } from './scenario-support.ts';

const TEST_MS = loadScaledMs(120_000);
// At the capture's own mark the page draws a box over a quarter of itself, then is busy for 2000 ms before it can paint.
const LATE_BOX = `(() => {
  const log = console.log;
  console.log = (...args) => {
    console.log = log;
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:0;top:0;width:50vw;height:50vh;margin:4px;background:#804020';
    document.body.append(box);
    log(...args);
    const end = performance.now() + 2000;
    while (performance.now() < end);
  };
  return true;
})()`;

describe('the hidden capture', () => {
  slotPerTest();
  beforeAll(async () => {
    expect(await buildOverlay(testRunId())).toBe(0);
  }, BUILD_MS);

  it(
    'a box the page draws right when the capture is asked and paints 2 s later is in the capture',
    async () => {
      const { daemon } = await priceDaemon(JSON.stringify(okResponse()));
      const run = await launchOverlay(daemon);
      try {
        const before = await run.capture('late-paint-before');
        await run.cdp.evaluate(LATE_BOX);
        const after = await run.capture('late-paint');

        expect((after.drawn - before.drawn) / after.pixels).toBeGreaterThan(0.2);
        await expectNothingShown(run);
      } finally {
        await run.stop();
        await daemon.close();
      }
    },
    TEST_MS,
  );
});
