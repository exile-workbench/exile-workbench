// @layer budget (one patched EE2 tree and one esbuild bundle of its widget registry: over the module cap by the tree copy).
// S6 R13, R31 on the patched EE2 tree: ee2/0003's widget registry hands ew-price-panel its host (setPanelHost), whose auto-copy goes through MainProcess.sendEvent as a set-clipboard user action IpcUserAction carries.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bundleFrom, type BundledModule } from '../harness/bundle-ee2-module.ts';
import { applyPatches } from '../harness/patched-tree.ts';
import { loadScaledMs } from '@exile-workbench/config/testing';

/** EE2's IPC for the bundle: every event main is sent lands in `sent`. */
const IPC_STUB = [
  `export const sent: unknown[] = [];`,
  `export const subscriptions: AbortController[] = [];`,
  `export const MainProcess = {`,
  `  sendEvent: (event: unknown) => { sent.push(event); },`,
  `  onEvent: () => { const c = new AbortController(); subscriptions.push(c); return c; },`,
  `};`,
  `export const Host = MainProcess;`,
  '',
].join('\n');

/** EE2's Config for the bundle: the registry reads AppConfig only when the host's settings are asked. */
const CONFIG_STUB = `export const AppConfig = () => ({});\n`;

/** The entry: 0003's registry loaded for its side effects, the registered panel host and the stub's sent events. */
const ENTRY = [
  `export { registry } from '@/web/overlay/widget-registry';`,
  `export { panelHost } from '@ew/poe2-panel/quick/quick-config';`,
  `export { sent, subscriptions } from '@/web/background/IPC';`,
  '',
].join('\n');

const hostSchema = z.looseObject({
  setClipboard: z.custom<(text: string) => void>((value) => typeof value === 'function'),
});

const registrySchema = z.looseObject({
  // bundleFrom loads EE2's own .vue widgets empty: only the quick widget carries a spec.
  widgets: z.array(z.looseObject({ widget: z.looseObject({ type: z.string() }).optional() })),
});

describe('ee2 0003 wiring', () => {
  let tree = '';
  let mod: BundledModule = {};

  beforeAll(async () => {
    tree = await applyPatches('ee2');
    const stub = join(tree, 'renderer', 'src', 'ew-ipc-stub.ts');
    writeFileSync(stub, IPC_STUB);
    const config = join(tree, 'renderer', 'src', 'ew-config-stub.ts');
    writeFileSync(config, CONFIG_STUB);
    const entry = 'renderer/src/ew-wiring-entry.ts';
    writeFileSync(join(tree, entry), ENTRY);
    mod = await bundleFrom(tree, entry, {
      '@/web/background/IPC': stub,
      '@/web/Config': config,
    });
  }, loadScaledMs(180_000));

  afterAll(() => {
    if (tree !== '') {
      rmSync(tree, { recursive: true, force: true });
    }
  });

  /** The panel host 0003 registered, as panelHost() answers it. */
  const registeredHost = (): unknown => {
    const panelHost = mod['panelHost'];
    if (typeof panelHost !== 'function') {
      throw new Error('the bundle exports no panelHost');
    }
    const host: unknown = Reflect.apply(panelHost, undefined, []);
    return host;
  };

  it('loading the registry registers the panel host, the quick widget and My Market (S20 R29) beside it', () => {
    const host = registeredHost();
    const types = registrySchema
      .parse(mod['registry'])
      .widgets.map((component) => component.widget?.type);

    expect(hostSchema.safeParse(host).success).toBe(true);
    expect(types).toContain('price-suggest-quick');
    expect(types.filter((type) => type === 'ew-my-market')).toHaveLength(1);
    // The stored config's upgrade is called on every load.
    const config = readFileSync(join(tree, 'renderer', 'src', 'web', 'Config.ts'), 'utf8');
    expect(config).toMatch(/^ {2}upgradeMyMarket\(config /mu);
  });

  it('ee2 0016: the host carries the deadly search, and the button and the hotkey send the one text (S6 R53)', () => {
    const host = z.looseObject({ deadly: z.object({ value: z.unknown() }) });
    const sourceOf = (...path: readonly string[]): string =>
      readFileSync(join(tree, 'renderer', 'src', 'web', ...path), 'utf8');

    expect(host.safeParse(registeredHost()).data?.deadly.value).toMatchObject({
      deadly: { name: 'Deadly mods: avoid' },
      safe: { name: 'No deadly mods' },
    });
    expect(sourceOf('Config.ts')).toContain(
      'action: { type: "stash-search", text: shownSearch(entry).text }',
    );
    expect(sourceOf('stash-search', 'WidgetStashSearch.vue')).toContain(
      '@click="stashSearch(shownSearch(entry).text)"',
    );
  });

  it("the panel host's auto-copy sends main one set-clipboard user action with the text", () => {
    const host = hostSchema.parse(registeredHost());
    host.setClipboard('40 exalted');

    expect(mod['sent']).toEqual([
      {
        name: 'CLIENT->MAIN::user-action',
        payload: { action: 'set-clipboard', text: '40 exalted' },
      },
    ]);
  });

  it("the host's onItemText returns an unsubscribe that aborts EE2's item-text subscription", () => {
    const host = z
      .looseObject({
        onItemText: z.custom<(listener: () => void) => unknown>(
          (value) => typeof value === 'function',
        ),
      })
      .parse(registeredHost());
    const subscriptions = z.array(z.instanceof(AbortController));
    const before = subscriptions.parse(mod['subscriptions']).length;

    const stop = z
      .custom<() => void>((value) => typeof value === 'function')
      .parse(host.onItemText(() => undefined));
    const subscription = subscriptions.parse(mod['subscriptions'])[before];
    expect(subscription?.signal.aborted).toBe(false);
    stop();
    expect(subscription?.signal.aborted).toBe(true);
  });

  it('IpcUserAction carries the set-clipboard action with its text', () => {
    const types = readFileSync(join(tree, 'ipc', 'types.ts'), 'utf8');
    const userAction = /type IpcUserAction = Event<([\s\S]*?)\n>;/.exec(types)?.[1] ?? '';

    expect(userAction).toMatch(
      /\{\s*(?:\/\/[^\n]*\n\s*)?action: "set-clipboard";\s*text: string;\s*\}/,
    );
  });
});
