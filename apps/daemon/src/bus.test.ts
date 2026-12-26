// @layer unit. S14 AC18, AC19, R15, R16: publish refuses a foreign kind and non-JSON data, seq rises by one per frame, and the fan-out never waits: a stuck sink loses frames past 64 while the others get every one.
import { parseJsonText } from '@exile-workbench/contracts';
import type { FastifyBaseLogger } from 'fastify';
import { describe, expect, it } from 'vitest';
import { createBus, type BusSink } from './bus.ts';

type Line = { level: 'warn' | 'info'; fields: unknown; message: string | undefined };

const harness = (): { bus: ReturnType<typeof createBus>; lines: Line[] } => {
  const lines: Line[] = [];
  const log: Pick<FastifyBaseLogger, 'warn' | 'info'> = {
    warn: (fields: unknown, message?: string) => {
      lines.push({ level: 'warn', fields, message });
    },
    info: (fields: unknown, message?: string) => {
      lines.push({ level: 'info', fields, message });
    },
  };
  const bus = createBus({ nowMs: () => 1_000, log });
  return { bus, lines };
};

const seqOf = (text: string): number => {
  const parsed = parseJsonText(text);
  const value = parsed.ok ? parsed.value : null;
  return typeof value === 'object' &&
    value !== null &&
    'seq' in value &&
    typeof value.seq === 'number'
    ? value.seq
    : -1;
};

describe('bus publish', () => {
  it('throws on another module kind, a kind outside the grammar, an array, undefined, a function, a BigInt, a cycle, Infinity and a frame over 16384 bytes, and seq rises by 1 across events and telemetry', () => {
    const { bus } = harness();
    const ninja = bus.contextFor('ninja');
    const frames: unknown[] = [];
    ninja.subscribe((frame) => {
      frames.push(frame);
    });

    expect(() => {
      ninja.publish('bank.state', {});
    }).toThrow(/ninja\./u);
    expect(() => {
      ninja.publish('ninja', {});
    }).toThrow();
    expect(() => {
      ninja.publish('ninja.Bad', {});
    }).toThrow();
    expect(() => {
      // @ts-expect-error -- an array is no JSON object
      ninja.publish('ninja.passed', [1]);
    }).toThrow();
    expect(() => {
      ninja.publish('ninja.passed', { a: undefined });
    }).toThrow();
    expect(() => {
      ninja.publish('ninja.passed', { f() {} });
    }).toThrow(/function/u);
    expect(() => {
      ninja.publish('ninja.passed', { n: 1n });
    }).toThrow();
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    expect(() => {
      ninja.publish('ninja.passed', cyclic);
    }).toThrow(/cycle/u);
    expect(() => {
      ninja.publish('ninja.passed', { x: Infinity });
    }).toThrow();
    expect(() => {
      ninja.publish('ninja.passed', { big: 'x'.repeat(16384) });
    }).toThrow(/16384/u);
    expect(bus.seq()).toBe(0);
    expect(frames).toEqual([]);

    ninja.publish('ninja.passed', { n: 1 });
    ninja.telemetry('ninja.tick', { at: 2 });
    ninja.publish('ninja.passed', { n: [1, 'x', null, true, { y: 2 }] });
    expect(bus.seq()).toBe(3);
    expect(frames).toEqual([
      { type: 'event', seq: 1, at: 1_000, kind: 'ninja.passed', data: { n: 1 } },
      { type: 'telemetry', seq: 2, at: 1_000, kind: 'ninja.tick', data: { at: 2 } },
      {
        type: 'event',
        seq: 3,
        at: 1_000,
        kind: 'ninja.passed',
        data: { n: [1, 'x', null, true, { y: 2 }] },
      },
    ]);
  });
});

describe('bus handler isolation (TS-MOD-22)', () => {
  it('a throwing listener is logged as hub.bus-listener-failed with its error and the frame kind, the listeners before and after it hear the frame and the next publish still reaches the sink', () => {
    const { bus, lines } = harness();
    const sent: number[] = [];
    bus.attach({
      id: 'tab-1',
      send: (text, flushed) => {
        sent.push(seqOf(text));
        flushed();
      },
    });
    const ctx = bus.contextFor('log');
    const heard: string[] = [];
    const broken = new Error('a broken listener');
    ctx.subscribe(() => heard.push('before'));
    ctx.subscribe(() => {
      throw broken;
    });
    ctx.subscribe(() => heard.push('after'));

    ctx.telemetry('log.line', { i: 1 });
    ctx.telemetry('log.line', { i: 2 });

    expect(heard).toEqual(['before', 'after', 'before', 'after']);
    expect(sent).toEqual([1, 2]);
    expect(lines.filter((line) => line.message === 'hub.bus-listener-failed')).toEqual([
      {
        level: 'warn',
        fields: { err: broken, kind: 'log.line' },
        message: 'hub.bus-listener-failed',
      },
      {
        level: 'warn',
        fields: { err: broken, kind: 'log.line' },
        message: 'hub.bus-listener-failed',
      },
    ]);
  });
});

describe('bus fan-out', () => {
  it('a sink that never flushes gets frames 1 to 64, a flushing one all 100, publish returns before any flush, one hub.bus-dropped line, a listener hears every frame', () => {
    const { bus, lines } = harness();
    const stuck: number[] = [];
    const flowing: number[] = [];
    const pending: (() => void)[] = [];
    const stuckSink: BusSink = { id: 'tab-1', send: (text) => stuck.push(seqOf(text)) };
    const flowingSink: BusSink = {
      id: 'tab-2',
      send: (text, flushed) => {
        flowing.push(seqOf(text));
        pending.push(flushed);
      },
    };
    const detachStuck = bus.attach(stuckSink);
    bus.attach(flowingSink);
    const ctx = bus.contextFor('log');
    const heard: number[] = [];
    ctx.subscribe((frame) => heard.push(frame.type === 'hello' ? -1 : frame.seq));

    for (let i = 0; i < 100; i += 1) {
      ctx.telemetry('log.line', { i });
      // The flowing sink flushes only after publish returned: publish never waited for it.
      expect(flowing).toHaveLength(i + 1);
      pending.shift()?.();
    }

    expect(stuck).toEqual(Array.from({ length: 64 }, (_, i) => i + 1));
    expect(flowing).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(heard).toHaveLength(100);
    const drops = lines.filter((line) => line.message === 'hub.bus-dropped');
    expect(drops).toEqual([
      { level: 'warn', fields: { socket: 'tab-1' }, message: 'hub.bus-dropped' },
    ]);

    detachStuck();
    expect(lines.at(-1)).toEqual({
      level: 'info',
      fields: { socket: 'tab-1', lost: 36 },
      message: 'hub.bus-closed',
    });
  });
});
