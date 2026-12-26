// The APT core bundle's command (S23 R4, R5): node packages/game-data/build/bundle-apt-core.ts builds
// packages/game-data/generated/apt/apt-core.mjs when it is missing or its key changed and prints its URL.
// Exit 0 built or current, 1 a patch does not apply (named), 2 did not run (vendor/apt not checked out).
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AptBundleError, ensureAptCoreBundle } from './ensure-apt-bundle.ts';

const run = async (): Promise<void> => {
  const url = await ensureAptCoreBundle();
  process.stdout.write(`apt core: ${url.href}\n`);
};

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  run().catch((error: unknown) => {
    process.stderr.write(`apt core: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = error instanceof AptBundleError ? error.code : 2;
  });
}
