// The e2e harness's built extension (S32 R5, R19): the browser-ext-e2e project's globalSetup (packages/config/testing/build-extension.ts) runs wxt build once per run; the harness only reads the folder. Exports builtExtension.
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `apps/browser-ext/.output/chrome-mv3`, built for this run; a folder without manifest.json fails naming the setup that builds it. */
export const builtExtension = async (): Promise<string> => {
  const dir = join(fileURLToPath(new URL('../../', import.meta.url)), '.output', 'chrome-mv3');
  try {
    await access(join(dir, 'manifest.json'));
  } catch (error) {
    throw new Error(
      `did not run: ${dir} holds no manifest.json. The browser-ext-e2e project's globalSetup (packages/config/testing/build-extension.ts) builds it: run the e2e files through that project`,
      { cause: error },
    );
  }
  return dir;
};
