// testHubParts (S14 Task 9): the hub, bus, hubBuild and hubHost members of a hand-built module context, over a real registry and bus with a silent log, no Hub build and no hub host.
import type { Result } from '@exile-workbench/contracts';
import { createBus, type BusContext } from './bus.ts';
import type { HubHost } from './define-module.ts';
import { createScreenRegistry, type HubContext } from './screens-registry.ts';
import type { HubBuild } from './start/hub-build.ts';

export const testHubParts = (
  module = 'test',
): {
  hub: HubContext;
  bus: BusContext;
  hubBuild: Result<HubBuild, string>;
  hubHost: HubHost | null;
} => ({
  hub: createScreenRegistry().contextFor(module),
  bus: createBus({
    nowMs: () => 0,
    log: { warn: () => undefined, info: () => undefined },
  }).contextFor(module),
  hubBuild: { ok: false, error: 'no Hub build in this test' },
  hubHost: null,
});
