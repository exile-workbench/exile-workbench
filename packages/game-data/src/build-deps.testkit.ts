// Test kit of the PoE2 build input tests (S6 R14): the build deps over the real EE2 core bundle. Test code only. Exports bundledBuildDeps.
import { bundleReader } from '@exile-workbench/config/testing';
import { ensureEe2CoreBundle } from '../build/ensure-bundle.ts';
import { loadBuildDeps } from './create-game-data.ts';

/** The deps a daemon start loads, its log lines dropped; the bundle is built when its key changed. */
export const bundledBuildDeps = async (): ReturnType<typeof loadBuildDeps> => {
  const bundleUrl = await ensureEe2CoreBundle();
  return loadBuildDeps({ readBytes: bundleReader(bundleUrl), bundleUrl, log: () => undefined });
};
