// @layer unit. S7 R8, R9: the process hooks drive the stop and fatal paths until the daemon has exited, then leave the emitter as they found it.
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { StopReason } from '../define-module.ts';
import { installProcessHooks } from './process-hooks.ts';

const EVENTS = ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection'] as const;

// A fake life: every stop and fatal recorded, the exit settled by the test.
const fakeLife = () => {
  const stops: StopReason[] = [];
  const fatals: Error[] = [];
  const exit = Promise.withResolvers<number>();
  return {
    stops,
    fatals,
    exit: exit.resolve,
    life: {
      stop: (reason: StopReason) => {
        stops.push(reason);
      },
      fatal: (error: Error) => {
        fatals.push(error);
      },
      exited: exit.promise,
    },
  };
};

const counts = (events: EventEmitter): number[] =>
  EVENTS.map((event) => events.listenerCount(event));

describe('process hooks', () => {
  it('a signal takes the stop path once, an uncaught exception and a rejection the fatal path with an Error', () => {
    const events = new EventEmitter();
    const fake = fakeLife();
    installProcessHooks(events, fake.life);
    const thrown = new Error('planted');

    events.emit('SIGINT');
    events.emit('SIGTERM');
    events.emit('SIGINT');
    events.emit('uncaughtException', thrown);
    events.emit('unhandledRejection', 'a bare reason');

    expect(fake.stops).toEqual(['signal', 'signal']);
    expect(fake.fatals.map((error) => error.message)).toEqual(['planted', 'a bare reason']);
    expect(fake.fatals[0]).toBe(thrown);
    expect(counts(events)).toEqual([0, 0, 1, 1]);
  });

  it('a fatal during a stop still reaches the fatal path while the daemon has not exited', async () => {
    const events = new EventEmitter();
    const fake = fakeLife();
    installProcessHooks(events, fake.life);

    events.emit('SIGTERM');
    await Promise.resolve();
    events.emit('uncaughtException', new Error('during stop'));

    expect(fake.stops).toEqual(['signal']);
    expect(fake.fatals.map((error) => error.message)).toEqual(['during stop']);
  });

  it('once the daemon has exited, every hook is gone and a later event reaches neither path', async () => {
    const events = new EventEmitter();
    const before = counts(events);
    const fake = fakeLife();
    installProcessHooks(events, fake.life);
    expect(counts(events)).toEqual([1, 1, 1, 1]);

    fake.exit(0);
    await fake.life.exited;
    events.emit('SIGINT');
    events.emit('unhandledRejection', new Error('after exit'));

    expect(counts(events)).toEqual(before);
    expect(fake.stops).toEqual([]);
    expect(fake.fatals).toEqual([]);
  });
});
