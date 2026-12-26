// The overlay's daemon client on a fake daemon, its token file in a temp folder of its own.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDaemonClient } from '../src/main/daemon-client/client.ts';
import type { FakeDaemon } from './fake-daemon.ts';

type FakeDaemonClient = {
  readonly client: ReturnType<typeof createDaemonClient>;
  /** Stops the fake and removes the folder. */
  readonly close: () => Promise<void>;
};

export const clientOnFake = (fake: FakeDaemon): FakeDaemonClient => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ew-fake-client-'));
  writeFileSync(join(dataDir, 'daemon-token'), fake.token);
  return {
    client: createDaemonClient({
      dataDir,
      port: fake.port,
      log: () => undefined,
      readText: (path) => ({ ok: true, value: readFileSync(path, 'utf8') }),
    }),
    close: async () => {
      await fake.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
};
