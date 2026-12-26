// @layer e2e. S7 R17a, AC18a: what the built daemon holds as text for its whole life is ASCII, one byte a character, and no core brings Babel's parser.
import { join } from 'node:path';
import { testDaemonDist } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { readDataFile } from '../src/adapters/fs.ts';

const DIST = testDaemonDist();
/** Each core beside the tables it reads: EE2's at the root, APT's in its own folder. */
const CORES = ['ee2-core.mjs', join('apt', 'apt-core.mjs')] as const;
const TABLES = ['', 'apt'].flatMap((dir) =>
  ['items.ndjson', 'stats.ndjson'].map((name) => join(dir, 'data', 'en', name)),
);
const CHUNK = /from "\.\/([\w.-]+\.mjs)"/g;

const textOf = (name: string): string => {
  const bytes = readDataFile(join(DIST, name));
  if (!bytes.ok) {
    throw new Error(`the bundle holds no ${name}`);
  }
  return new TextDecoder().decode(bytes.value);
};

/** The daemon's file and every chunk it imports, by name. */
const daemonChunks = (): ReadonlyMap<string, string> => {
  const texts = new Map<string, string>();
  const queue = ['daemon.mjs'];
  for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
    if (!texts.has(name)) {
      const text = textOf(name);
      texts.set(name, text);
      queue.push(...[...text.matchAll(CHUNK)].flatMap(([, chunk]) => chunk ?? []));
    }
  }
  return texts;
};

describe('the texts of the bundle', () => {
  it('no chunk, core or table holds a character past ASCII, no core a template compiler', () => {
    const chunks = daemonChunks();
    expect(chunks.size).toBeGreaterThan(1);

    const held = [...chunks, ...[...CORES, ...TABLES].map((name) => [name, textOf(name)] as const)];
    const namesOf = (wrong: RegExp): string[] =>
      held.filter(([, text]) => wrong.test(text)).map(([name]) => name);
    expect(namesOf(/[^\0-\x7F]/)).toEqual([]);
    expect(namesOf(/@babel\/parser/)).toEqual([]);
  });
});
