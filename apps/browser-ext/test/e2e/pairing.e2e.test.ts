// @layer e2e. S32 R6, R7, R16, AC5: Pair on the temp daemon's own Hub page reaches the built extension, which proves the daemon and stores only a pending pairing; Confirm in the popup writes ew.pairing with the daemon's 127.0.0.1 origin and its token; the token never shows in the Hub's text or the daemon's log.
import { AxeBuilder } from '@axe-core/playwright';
import { describe, it } from 'vitest';
import { BARE_LEFT_CONFLICT } from '../../src/lib/settings/bind.ts';
import { builtExtension } from '../harness/build.ts';
import { withTempDaemon } from '../harness/daemon.ts';
import { withExtension } from '../harness/launch.ts';
import { loadScaledMs, slotPerTest } from '@exile-workbench/config/testing';

const TEST_MS = loadScaledMs(90_000);
const STEP_MS = 15_000;
const CONFIRM_TEXT = "Confirm in the Exile Workbench extension's popup";
// axe's tags for WCAG 2.0, 2.1 and 2.2 at levels A and AA.
const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;
// Runs in the popup: 'ring ' or 'none ' (is an outline drawn), then the focused control's name (aria-label, else its label's or its own text).
const FOCUSED = `(() => {
  const el = document.activeElement;
  const name = el?.getAttribute('aria-label') ?? el?.labels?.[0]?.textContent?.trim() ?? (el?.closest('label') ?? el)?.textContent?.trim() ?? '';
  const ring = el !== null && getComputedStyle(el).outlineStyle !== 'none' && getComputedStyle(el).outlineWidth !== '0px';
  return (ring ? 'ring ' : 'none ') + name;
})()`;

// Each test's own expect: vitest's shared one loses its test, and its poll with it, when a test beside it ends.
// Kept at this level for the built extension, its worker and popup against the real Hub page.
describe.concurrent('pairing', () => {
  slotPerTest();
  it(
    "Pair on the temp daemon's Hub shows the confirm text and leaves ew.pairing absent, Confirm in the popup writes it with the 127.0.0.1 origin and a 64-hex token, and neither the daemon log nor the Hub's DOM text holds the token",
    async ({ expect }) => {
      const extensionDir = await builtExtension();
      await withTempDaemon(async (daemon) => {
        await withExtension(
          { extensionDir, hostMap: {}, ownPorts: [daemon.port] },
          async ({ context, extensionId }) => {
            const origin = `127.0.0.1:${String(daemon.port)}`;
            const hub = await context.newPage();
            await hub.goto(`http://${origin}/hub/`);
            await hub.getByRole('link', { name: 'About' }).click();
            await hub.getByRole('button', { name: 'Pair the browser extension' }).click();
            await hub.getByText(CONFIRM_TEXT, { exact: true }).waitFor({ timeout: STEP_MS });

            const popup = await context.newPage();
            await popup.goto(`chrome-extension://${extensionId}/popup.html`);
            const stored = async (): Promise<unknown> =>
              popup.evaluate(
                "chrome.storage.local.get('ew.pairing').then((r) => r['ew.pairing'] ?? null)",
              );
            expect(await stored()).toBeNull();

            await popup
              .getByRole('button', { name: `Confirm pairing with ${origin}` })
              .click({ timeout: STEP_MS });
            await expect.poll(stored, { timeout: STEP_MS }).toEqual({
              origin: `http://${origin}`,
              token: daemon.token,
            });
            expect(daemon.token).toMatch(/^[0-9a-f]{64}$/u);
            await expect
              .poll(async () => popup.getByText('Paired', { exact: true }).isVisible(), {
                timeout: STEP_MS,
              })
              .toBe(true);

            expect(await hub.locator('body').innerText()).not.toContain(daemon.token);
            expect(daemon.log()).not.toContain(daemon.token);
          },
        );
      });
    },
    TEST_MS,
  );

  it(
    'the popup unpaired, with a pair request, paired, with the settings form open and recording a click binding has no axe violation (WCAG 2.2 AA) in the light and the dark theme, and a keyboard-only walk reaches Reject, Confirm, the form, its switch, the click binding and Unpair with a visible focus ring and works them with Enter, Space and Esc',
    async ({ expect }) => {
      const extensionDir = await builtExtension();
      await withTempDaemon(async (daemon) => {
        await withExtension(
          { extensionDir, hostMap: {}, ownPorts: [daemon.port] },
          async ({ context, extensionId }) => {
            const address = `127.0.0.1:${String(daemon.port)}`;
            const popup = await context.newPage();
            await popup.goto(`chrome-extension://${extensionId}/popup.html`);
            const headline = popup.locator('#headline');
            const shows = async (text: string): Promise<void> => {
              await expect
                .poll(async () => headline.textContent(), { timeout: STEP_MS })
                .toBe(text);
            };
            const scan = async (): Promise<readonly string[]> => {
              const found: string[] = [];
              for (const colorScheme of ['light', 'dark'] as const) {
                await popup.emulateMedia({ colorScheme });
                const result = await new AxeBuilder({ page: popup })
                  .withTags([...WCAG_22_AA])
                  .analyze();
                found.push(...result.violations.map((v) => `${colorScheme}: ${v.id}`));
              }
              await popup.emulateMedia({ colorScheme: 'light' });
              return found;
            };
            // Tab until the focused control has `name`; answers whether its focus ring is drawn.
            const tabTo = async (name: string): Promise<boolean> => {
              for (let step = 0; step < 24; step += 1) {
                await popup.keyboard.press('Tab');
                const focused: unknown = await popup.evaluate(FOCUSED);
                if (typeof focused === 'string' && focused.slice(5) === name) {
                  return focused.startsWith('ring ');
                }
              }
              throw new Error(`Tab never reached ${name}`);
            };
            const pairFromHub = async (): Promise<void> => {
              const hub = await context.newPage();
              await hub.goto(`http://${address}/hub/`);
              await hub.getByRole('link', { name: 'About' }).click();
              await hub.getByRole('button', { name: 'Pair the browser extension' }).click();
              await hub.getByText(CONFIRM_TEXT, { exact: true }).waitFor({ timeout: STEP_MS });
              await hub.close();
            };
            const stored = async (
              key: string,
              area: 'local' | 'sync' = 'local',
            ): Promise<unknown> =>
              popup.evaluate(
                `chrome.storage.${area}.get('${key}').then((r) => r['${key}'] ?? null)`,
              );

            await shows('Not paired');
            // Unpaired, the popup looks at the default port, which the harness aborts: never the live daemon.
            await expect
              .poll(async () => popup.getByText('Down', { exact: true }).count(), {
                timeout: STEP_MS,
              })
              .toBe(1);
            expect(await scan()).toEqual([]);

            await pairFromHub();
            await shows('Pairing requested');
            expect(await scan()).toEqual([]);
            expect(await tabTo('Reject')).toBe(true);
            await popup.keyboard.press('Enter');
            await shows('Not paired');

            await pairFromHub();
            await shows('Pairing requested');
            await popup.locator('body').click({ position: { x: 1, y: 1 } });
            expect(await tabTo(`Confirm pairing with ${address}`)).toBe(true);
            await popup.keyboard.press('Enter');
            await shows('Paired');
            expect(await scan()).toEqual([]);

            // The settings form (S33 R10) opens from its summary, closed by default; scanned open.
            expect(await tabTo('Settings')).toBe(true);
            await popup.keyboard.press('Enter');
            await popup.getByLabel('Listing type').waitFor({ timeout: STEP_MS });
            expect(await scan()).toEqual([]);

            expect(await tabTo('Auto-expand trade filters')).toBe(true);
            await popup.keyboard.press('Enter');
            await expect
              .poll(async () => stored('ew.settings', 'sync'), { timeout: STEP_MS })
              .toEqual({ autoExpandFilters: false });
            await shows('Paired');
            // The re-render keeps the form open and the keyboard focus, ring included, on the new switch.
            await expect
              .poll(async () => popup.evaluate(FOCUSED), { timeout: STEP_MS })
              .toBe('ring Auto-expand trade filters');
            await popup.keyboard.press('Space');
            await expect
              .poll(async () => stored('ew.settings', 'sync'), { timeout: STEP_MS })
              .toEqual({ autoExpandFilters: true });
            // The write lands before the re-render; tabbing while it runs meets disabled controls and a moving focus.
            await shows('Paired');

            // The click binding: Enter on Change starts a recording, a bare left click shows its conflict and saves
            // nothing, Esc ends it; Enter on Cancel ends the next one.
            const binding = popup.locator('#setting-clickBind-value');
            expect(await tabTo('Change click binding')).toBe(true);
            await popup.keyboard.press('Enter');
            await expect
              .poll(async () => binding.textContent(), { timeout: STEP_MS })
              .toBe('Press the click you want');
            await popup.locator('h1').click();
            await popup
              .getByText(BARE_LEFT_CONFLICT, { exact: true })
              .waitFor({ timeout: STEP_MS });
            expect(await scan()).toEqual([]);
            await popup.keyboard.press('Escape');
            await expect
              .poll(async () => binding.textContent(), { timeout: STEP_MS })
              .toBe('Middle');
            await popup.keyboard.press('Enter');
            await popup.getByRole('button', { name: 'Cancel' }).waitFor({ timeout: STEP_MS });
            await popup.keyboard.press('Enter');
            await popup
              .getByRole('button', { name: 'Change click binding' })
              .waitFor({ timeout: STEP_MS });
            expect(await binding.textContent()).toBe('Middle');
            expect(await stored('ew.settings', 'sync')).toEqual({ autoExpandFilters: true });

            await popup.locator('body').click({ position: { x: 1, y: 1 } });
            expect(await tabTo('Unpair')).toBe(true);
            await popup.keyboard.press('Space');
            await shows('Not paired');
            expect(await stored('ew.pairing')).toBeNull();
          },
        );
      });
    },
    TEST_MS,
  );

  it(
    'a second pair from another Hub while the popup is open replaces the shown request at once, and Confirm stores the address on screen, never the first one',
    async ({ expect }) => {
      const extensionDir = await builtExtension();
      await withTempDaemon(async (first) => {
        await withTempDaemon(async (second) => {
          await withExtension(
            { extensionDir, hostMap: {}, ownPorts: [first.port, second.port] },
            async ({ context, extensionId }) => {
              const pairFrom = async (port: number): Promise<void> => {
                const hub = await context.newPage();
                await hub.goto(`http://127.0.0.1:${String(port)}/hub/`);
                await hub.getByRole('link', { name: 'About' }).click();
                await hub.getByRole('button', { name: 'Pair the browser extension' }).click();
                await hub.getByText(CONFIRM_TEXT, { exact: true }).waitFor({ timeout: STEP_MS });
              };
              const confirmName = (port: number): string =>
                `Confirm pairing with 127.0.0.1:${String(port)}`;

              await pairFrom(first.port);
              const popup = await context.newPage();
              await popup.goto(`chrome-extension://${extensionId}/popup.html`);
              await popup
                .getByRole('button', { name: confirmName(first.port) })
                .waitFor({ timeout: STEP_MS });

              await pairFrom(second.port);
              // No reload: the open popup follows the pending entry.
              await popup
                .getByRole('button', { name: confirmName(second.port) })
                .waitFor({ timeout: STEP_MS });
              expect(
                await popup.getByRole('button', { name: confirmName(first.port) }).count(),
              ).toBe(0);

              await popup.getByRole('button', { name: confirmName(second.port) }).click();
              await expect
                .poll(
                  async () =>
                    popup.evaluate(
                      "chrome.storage.local.get('ew.pairing').then((r) => r['ew.pairing'] ?? null)",
                    ),
                  { timeout: STEP_MS },
                )
                .toEqual({
                  origin: `http://127.0.0.1:${String(second.port)}`,
                  token: second.token,
                });
            },
          );
        });
      });
    },
    TEST_MS,
  );
});
