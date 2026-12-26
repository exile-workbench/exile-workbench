// @layer unit. S6 R46, AC46: the overlay's page server never keeps a port Chromium refuses to open a page on.
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { listenForPage, type PageServer } from './page-port.ts';

/** A server the OS gives `ports` one after another, each listen and close kept. */
const serverOn = (ports: readonly number[]) => {
  const calls: string[] = [];
  let at = -1;
  const server: PageServer = {
    listen: ({ port }, listening) => {
      at += 1;
      calls.push(`listen ${String(port)}`);
      listening();
    },
    once: () => undefined,
    off: () => undefined,
    on: () => undefined,
    address: () => ({ port: ports[at] ?? 0 }),
    close: (closed) => {
      calls.push('close');
      closed();
    },
  };
  return { server, calls };
};

describe('listenForPage', () => {
  it('lets a refused port go and takes the next one', async () => {
    const { server, calls } = serverOn([5060, 5061, 49_152]);

    expect(await listenForPage(server, { port: 0, host: '127.0.0.1' }, () => undefined)).toBe(
      49_152,
    );
    expect(calls).toEqual(['listen 0', 'close', 'listen 0', 'close', 'listen 0']);
  });

  it('keeps a port named by --listen, whatever it is', async () => {
    const { server, calls } = serverOn([5060]);

    expect(await listenForPage(server, { port: 5060, host: '127.0.0.1' }, () => undefined)).toBe(
      5060,
    );
    expect(calls).toEqual(['listen 5060']);
  });

  it('a listen that fails is the error', async () => {
    const { server } = serverOn([]);
    const failing: PageServer = {
      ...server,
      listen: () => undefined,
      once: (_event, failed) => {
        failed(new Error('EADDRINUSE'));
      },
    };

    await expect(
      listenForPage(failing, { port: 0, host: '127.0.0.1' }, () => undefined),
    ).rejects.toThrow('EADDRINUSE');
  });

  it('an error of the listening server is told, never thrown', async () => {
    const errors = new EventEmitter();
    const server: PageServer = {
      ...serverOn([49_152]).server,
      once: (event, failed) => errors.once(event, failed),
      off: (event, failed) => errors.off(event, failed),
      on: (event, heard) => errors.on(event, heard),
    };
    const told: string[] = [];
    await listenForPage(server, { port: 0, host: '127.0.0.1' }, (error) => {
      told.push(error.message);
    });
    // An 'error' nobody listens to is thrown by its emitter.
    errors.emit('error', new Error('EMFILE'));
    errors.emit('error', new Error('ENOBUFS'));

    expect(told).toEqual(['EMFILE', 'ENOBUFS']);
  });
});
