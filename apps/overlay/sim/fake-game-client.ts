// The driver's side of the fake game (fake-game/main.cjs): listens on a loopback port the game connects to, sends one
// JSON command per line and reads its JSON events. Focus is refused outside the isolated desktop (isolation.ts).
import { spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseJson } from '@exile-workbench/contracts';
import { z } from 'zod';
import { createClock } from '../src/adapters/clock.ts';
import { assertIsolated, type Env } from './isolation.ts';

export type Spawn = (cmd: string, args: readonly string[], opts: SpawnOptions) => ChildProcess;

const GameEventSchema = z.looseObject({
  event: z.string(),
  id: z.number().optional(),
  ok: z.boolean().optional(),
});
export type GameEvent = z.infer<typeof GameEventSchema>;

export type Bounds = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type FakeGame = {
  readonly pid: number;
  readonly events: readonly GameEvent[];
  readonly command: (cmd: string, args?: Readonly<Record<string, unknown>>) => Promise<GameEvent>;
  /** Raises the window to the foreground: isolated desktop only. */
  readonly focus: () => Promise<boolean>;
  readonly clipboard: () => Promise<string>;
  readonly stop: () => Promise<void>;
};

export type FakeGameOptions = {
  readonly spawn: Spawn;
  readonly electron: string;
  readonly title: string;
  readonly itemText: string;
  readonly bounds: Bounds;
  readonly hidden: boolean;
  readonly env: Env;
};

const READY_MS = 30_000;
const REPLY_MS = 15_000;
const POLL_MS = 50;
const TASKKILL = 'C:\\Windows\\System32\\taskkill.exe';

/** Resolves with the first non-null answer of `probe`, or null after `ms`. */
export const poll = async <T>(
  probe: () => T | null | Promise<T | null>,
  ms: number,
): Promise<T | null> => {
  const clock = createClock();
  const end = clock.monoMs() + ms;
  for (;;) {
    const value = await probe();
    if (value !== null || clock.monoMs() > end) {
      return value;
    }
    await clock.wait(POLL_MS);
  }
};

const listen = async (): Promise<{ readonly server: Server; readonly port: number }> => {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the command socket has no TCP address');
  }
  return { server, port: address.port };
};

/** One pending reply per command id over the game's socket. */
const channel = (socket: Socket, events: GameEvent[]) => {
  const clock = createClock();
  const waiters = new Map<number, (e: GameEvent) => void>();
  createInterface({ input: socket }).on('line', (line) => {
    const parsed = parseJson(line, GameEventSchema, 'fake game event');
    if (!parsed.ok) {
      return;
    }
    events.push(parsed.value);
    const id = parsed.value.id;
    if (parsed.value.event === 'reply' && id !== undefined) {
      waiters.get(id)?.(parsed.value);
      waiters.delete(id);
    }
  });
  let next = 0;
  return async (cmd: string, args: Readonly<Record<string, unknown>> = {}): Promise<GameEvent> => {
    next += 1;
    const id = next;
    const reply = new Promise<GameEvent>((resolve) => {
      waiters.set(id, resolve);
    });
    socket.write(`${JSON.stringify({ ...args, cmd, id })}\n`);
    const late = clock.wait(REPLY_MS).then(() => null);
    const event = await Promise.race([reply, late]);
    waiters.delete(id);
    if (event === null) {
      throw new Error(`the fake game did not answer ${cmd}`);
    }
    if (event.ok !== true) {
      throw new Error(`fake game ${cmd}: ${String(event['error'])}`);
    }
    return event;
  };
};

const spawnGame = (opts: FakeGameOptions, port: number, userData: string): ChildProcess =>
  opts.spawn(opts.electron, [join(import.meta.dirname, 'fake-game')], {
    stdio: 'ignore',
    env: {
      ...opts.env,
      EW_SIM_GAME: JSON.stringify({
        title: opts.title,
        itemText: opts.itemText,
        bounds: opts.bounds,
        hidden: opts.hidden,
        port,
        userData,
      }),
    },
  });

/** Starts the fake game and waits for its window; a start that fails ends the process and removes its folder. */
export const startFakeGame = async (opts: FakeGameOptions): Promise<FakeGame> => {
  if (!opts.hidden) {
    // A shown window is the sandbox's only.
    assertIsolated(opts.env);
  }
  const clock = createClock();
  const userData = mkdtempSync(join(tmpdir(), 'ew-sim-game-'));
  const { server, port } = await listen();
  const connected = new Promise<Socket>((resolve) => server.once('connection', resolve));
  const child = spawnGame(opts, port, userData);
  const exited = new Promise<void>((resolve) => {
    child.once('exit', () => {
      resolve();
    });
    child.once('error', () => {
      resolve();
    });
  });
  const kill = async (): Promise<void> => {
    if (child.pid !== undefined && child.exitCode === null) {
      spawnSync(TASKKILL, ['/F', '/T', '/PID', String(child.pid)], {
        windowsHide: true,
        stdio: 'ignore',
      });
    }
    await Promise.race([exited, clock.wait(5000)]);
    server.close();
    rmSync(userData, { recursive: true, force: true });
  };
  const events: GameEvent[] = [];
  const socket = await Promise.race([connected, clock.wait(READY_MS).then(() => null)]);
  socket?.setEncoding('utf8');
  // The channel listens before the wait: the ready event arrives on it.
  const command = socket === null ? null : channel(socket, events);
  const ready =
    socket === null
      ? null
      : await poll(
          () => events.find((e) => e.event === 'ready' || e.event === 'crash') ?? null,
          READY_MS,
        );
  if (socket === null || command === null || ready?.event !== 'ready' || child.pid === undefined) {
    await kill();
    throw new Error(`the fake game did not start: ${JSON.stringify(ready)}`);
  }
  socket.on('error', () => undefined);
  return {
    pid: child.pid,
    events,
    command,
    focus: async () => {
      assertIsolated(opts.env);
      return (await command('focus'))['focused'] === true;
    },
    clipboard: async () => String((await command('clip'))['text']),
    stop: async () => {
      socket.end();
      await Promise.race([exited, clock.wait(3000)]);
      await kill();
    },
  };
};
