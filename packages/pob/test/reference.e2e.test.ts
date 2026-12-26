// @layer e2e. S41 R3: the reference files are the corpus's, and a real engine of each game proves itself on them before its first request.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeClock, loadScaledMs, spawnTracked } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { createNodeStart } from '../src/engine/node-process.ts';
import { createPool } from '../src/engine/pool.ts';
import { differingOutputs, readReferences } from '../src/engine/reference.ts';
import { expectedOutputs, xmlOf } from './corpus.testkit.ts';

const ENGINE_MS = loadScaledMs(60_000);
const ENGINE = join(import.meta.dirname, '../src/engine');
const CASES = [
  { game: 'poe2', build: 'p2-made-two-sets' },
  { game: 'poe1', build: 'p1-vortex' },
] as const;

const references = () =>
  readReferences((file) => readFileSync(join(ENGINE, 'lua/reference', file), 'utf8'));
const unix = (text: string): string => text.replaceAll('\r\n', '\n');

/** The pool of production with at most one engine, over real processes. `sent` counts what they were asked. */
const pool = () => {
  const time = fakeClock();
  const vendor = (name: string): string => join(import.meta.dirname, '../../../vendor', name);
  const start = createNodeStart(join(ENGINE, 'child.ts'), (file, args, options) =>
    spawnTracked(process.execPath, [file, ...args], options),
  );
  const sent: string[] = [];
  const warned: unknown[] = [];
  const engines = createPool({
    start: (dir, events) => {
      const engine = start(dir, events);
      return {
        ...engine,
        send: (message) => {
          sent.push(message.request.op);
          engine.send(message);
        },
      };
    },
    clock: { monoMs: time.clock.now, setTimer: time.clock.setTimer },
    log: { warn: (fields) => warned.push(fields) },
    dirs: { poe1: vendor('pob1'), poe2: vendor('pob2') },
    references: references(),
    machine: {
      logicalProcessors: 16,
      freeBytes: () => 0,
      gameRunning: () => null,
      onGameChange: () => () => undefined,
      maxEngines: () => 1,
    },
  });
  return { engines, sent, warned };
};

describe('the reference build', () => {
  it.each(CASES)('of $game is the corpus build $build, word for word', ({ game, build }) => {
    const reference = references()[game];

    expect(unix(reference.xml)).toBe(unix(xmlOf(build)));
    expect(reference.outputs.size).toBeGreaterThan(700);
    expect(differingOutputs(reference.outputs, expectedOutputs(build))).toEqual([]);
  });

  it.each(CASES)(
    'proves a real engine of $game, which then takes its request',
    async ({ game }) => {
      const t = pool();
      const answer = await t.engines.ask(
        game,
        { op: 'options' },
        { signal: new AbortController().signal },
      );
      await t.engines.stop();

      expect(answer.ok).toBe(true);
      expect([t.sent, t.warned]).toEqual([['measure', 'options'], []]);
    },
    ENGINE_MS,
  );
});
