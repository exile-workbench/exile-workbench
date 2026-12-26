// The DevTools switch of a test's hidden Electron (S6 R46): with port 0 Chromium may open one Node's WebSocket refuses (6697 was met), and no test attaches. Exports devtoolsFlag.
import { createServer } from 'node:http';
import { listenForPage } from '../src/main/page-port.ts';

const throwIt = (error: Error): never => {
  throw error;
};

/** `--remote-debugging-port=<n>` on a port the OS just gave and the test can connect to. */
export const devtoolsFlag = async (): Promise<string> => {
  const server = createServer();
  const port = await listenForPage(server, { port: 0, host: '127.0.0.1' }, throwIt);
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  return `--remote-debugging-port=${String(port)}`;
};
