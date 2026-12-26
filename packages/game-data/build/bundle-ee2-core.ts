// The EE2 core bundle's command (S6 R14): node packages/game-data/build/bundle-ee2-core.ts builds packages/game-data/generated/ee2-core.mjs when it is missing or its key changed, and prints its URL.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureEe2CoreBundle } from './ensure-bundle.ts';

const run = async (): Promise<void> => {
  const url = await ensureEe2CoreBundle();
  process.stdout.write(`ee2 core: ${url.href}\n`);
};

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  run().catch((error: unknown) => {
    process.stderr.write(
      `ee2 core: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
