// createBus (S14 HS4, R15, R16): the daemon's one frame counter and its lossy fan-out. A frame is checked and serialized once; each sink holds at most 64 frames not yet flushed and loses the rest until one flushes; in-process listeners get every frame. Imports no socket library: the hub module adapts sockets to BusSink.
import { BUS_KIND, type BusFrame, type JsonObject } from '@exile-workbench/contracts';
import type { PluginBus } from '@exile-workbench/plugin-api';
import type { FastifyBaseLogger } from 'fastify';

/** A module's `ctx.bus`, the shape a plugin's is too. `kind` = `<calling module name>.<name>`. A publisher writes first and publishes second (CR6). */
export type BusContext = PluginBus;

/** One socket as the fan-out sees it: `flushed` runs once the frame left. */
export type BusSink = {
  readonly id: string;
  readonly send: (text: string, flushed: () => void) => void;
};

export type Bus = {
  readonly contextFor: (module: string) => BusContext;
  readonly attach: (sink: BusSink) => () => void;
  /** The last published seq, 0 before any. */
  readonly seq: () => number;
};

const IN_FLIGHT = 64;
const MAX_FRAME_BYTES = 16384;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// Throws naming the first value that is not JSON: plain objects, arrays, strings, finite numbers, booleans, null.
const checkJson = (value: unknown, path: string, seen: Set<object>): void => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`bus data ${path} is not a finite number`);
    }
    return;
  }
  if (typeof value !== 'object') {
    throw new Error(`bus data ${path} is a ${typeof value}, not a JSON value`);
  }
  if (seen.has(value)) {
    throw new Error(`bus data ${path} is a cycle`);
  }
  if (!Array.isArray(value) && !isPlainObject(value)) {
    throw new Error(`bus data ${path} is not a plain object`);
  }
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    checkJson(child, `${path}.${key}`, seen);
  }
  seen.delete(value);
};

type BusLog = Pick<FastifyBaseLogger, 'warn' | 'info'>;

/** One sink's window: at most IN_FLIGHT frames not yet flushed, the rest lost, one warning per dropping run. */
type SinkFeed = { readonly offer: (text: string) => void; readonly lost: () => number };

const feedOf = (sink: BusSink, log: BusLog): SinkFeed => {
  let inFlight = 0;
  let lost = 0;
  let dropping = false;
  return {
    offer: (text) => {
      if (inFlight >= IN_FLIGHT) {
        lost += 1;
        if (!dropping) {
          dropping = true;
          log.warn({ socket: sink.id }, 'hub.bus-dropped');
        }
        return;
      }
      inFlight += 1;
      dropping = false;
      sink.send(text, () => {
        inFlight -= 1;
      });
    },
    lost: () => lost,
  };
};

// Throws when the kind is not `<module>.<name>` or the data is not a JSON object.
const checkPublish = (module: string, kind: string, data: JsonObject): void => {
  if (!BUS_KIND.test(kind) || !kind.startsWith(`${module}.`)) {
    throw new Error(`module ${module} published kind ${kind}: a kind is ${module}.<name>`);
  }
  if (!isPlainObject(data)) {
    throw new Error(`module ${module} published ${kind} with data that is not a JSON object`);
  }
  checkJson(data, 'data', new Set());
};

// Calls each in-process listener, a throwing one logged and never stopping the next.
const notify = (listeners: Set<(frame: BusFrame) => void>, frame: BusFrame, log: BusLog): void => {
  const kind = frame.type === 'hello' ? null : frame.kind;
  for (const listener of [...listeners]) {
    try {
      listener(frame);
    } catch (error) {
      log.warn({ err: error, kind }, 'hub.bus-listener-failed');
    }
  }
};

export const createBus = (deps: { readonly nowMs: () => number; readonly log: BusLog }): Bus => {
  const feeds = new Set<SinkFeed>();
  const listeners = new Set<(frame: BusFrame) => void>();
  let seq = 0;

  const emitFor =
    (module: string, type: 'event' | 'telemetry') =>
    (kind: string, data: JsonObject): void => {
      checkPublish(module, kind, data);
      const frame: BusFrame = { type, seq: seq + 1, at: deps.nowMs(), kind, data };
      const text = JSON.stringify(frame);
      if (Buffer.byteLength(text, 'utf8') > MAX_FRAME_BYTES) {
        throw new Error(`module ${module} published ${kind} over ${String(MAX_FRAME_BYTES)} bytes`);
      }
      seq = frame.seq;
      for (const feed of [...feeds]) {
        feed.offer(text);
      }
      notify(listeners, frame, deps.log);
    };

  return {
    contextFor: (module) => ({
      publish: emitFor(module, 'event'),
      telemetry: emitFor(module, 'telemetry'),
      subscribe: (onFrame) => {
        listeners.add(onFrame);
        return () => {
          listeners.delete(onFrame);
        };
      },
    }),
    attach: (sink) => {
      const feed = feedOf(sink, deps.log);
      feeds.add(feed);
      return () => {
        if (feeds.delete(feed)) {
          deps.log.info({ socket: sink.id, lost: feed.lost() }, 'hub.bus-closed');
        }
      };
    },
    seq: () => seq,
  };
};
