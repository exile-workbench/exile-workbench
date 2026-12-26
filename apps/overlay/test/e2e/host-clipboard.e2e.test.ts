// @layer e2e. The user's clipboard is never a test's (21.12.2026): a page's navigator.clipboard write in the hidden overlay
// (PriceBlock.vue's click on an amount) is refused by the e2e wrapper's session handlers, and the run's end names it.
import { loadScaledMs } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { okResponse, overlayPerTest } from './scenario-support.ts';

const TEST_MS = loadScaledMs(120_000);
// A focused page and a click's activation: what a real click on an amount gives navigator.clipboard.
const WRITE_PROBE =
  "navigator.clipboard.writeText('ew-e2e-probe').then(() => 'written', (e) => 'refused ' + e.name)";

// Kept at this level for Electron's own permission handlers refusing the page.
describe('the host clipboard, from the overlay page', () => {
  const start = overlayPerTest();

  it(
    "a page's clipboard write is refused, and the run's end names the permission it asked",
    async (test) => {
      const run = await start({ test, game: 'poe2' }, JSON.stringify(okResponse()));
      await run.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      const answer = await run.cdp.send('Runtime.evaluate', {
        expression: WRITE_PROBE,
        awaitPromise: true,
        userGesture: true,
        returnByValue: true,
      });
      expect(JSON.stringify(answer)).toContain('refused NotAllowedError');
      await expect(run.stop()).rejects.toThrow(
        'the overlay reached the real system clipboard (clipboard-sanitized-write',
      );
    },
    TEST_MS,
  );
});
