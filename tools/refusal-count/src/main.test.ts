// @layer unit. S19 R15, AC16: main over a fake read-only store prints the group lines and answers its exit codes.
import { describe, expect, it } from 'vitest';
import { main, type MainDeps } from './main.ts';

const RING = 'Item Class: Rings\nRarity: Rare\nDoom Loop\n';
const TABLET = 'Item Class: Tablet\nRarity: Unique\nThe Grand Project\n';

type Answers = Readonly<Record<string, unknown>>;

type Fake = {
  readonly deps: MainDeps;
  readonly out: string[];
  readonly err: string[];
  readonly calls: { name: string; params: unknown }[];
  readonly closed: () => number;
  readonly writes: string[];
};

const fake = (answers: Answers, opts: { readonly open: 'ok' | 'fails' } = { open: 'ok' }): Fake => {
  const out: string[] = [];
  const err: string[] = [];
  const calls: { name: string; params: unknown }[] = [];
  const writes: string[] = [];
  let closes = 0;
  const deps: MainDeps = {
    openReadOnly: (o) =>
      opts.open === 'ok'
        ? {
            ok: true,
            value: {
              reads: {
                run: async (name, params) => {
                  calls.push({ name, params });
                  await Promise.resolve();
                  return name in answers
                    ? { ok: true, value: answers[name] }
                    : { ok: false, error: { code: 'store.read', detail: `no ${name}` } };
                },
              },
              close: () => {
                closes += 1;
              },
            },
          }
        : { ok: false, error: { code: 'store.open', detail: `${o.dataDir}: absent` } },
    writeFile: async (path) => {
      writes.push(path);
      await Promise.resolve();
    },
    appendFile: async (path) => {
      writes.push(path);
      await Promise.resolve();
    },
    readFile: async () => {
      await Promise.resolve();
      return '| File |\n';
    },
    unlink: async (path) => {
      writes.push(`unlink ${path}`);
      await Promise.resolve();
    },
    stdout: (text) => {
      out.push(text);
    },
    stderr: (text) => {
      err.push(text);
    },
  };
  return { deps, out, err, calls, closed: () => closes, writes };
};

const row = (id: number, refusal: string | null, itemText: string): unknown => ({
  id,
  ts: 1_000 + id,
  refusal,
  itemText,
});

// A price.check-text answer: the row with its price_checks kind.
const checkRow = (kind: string, id: number, refusal: string | null): unknown => ({
  id,
  ts: 1_000 + id,
  kind,
  refusal,
  itemText: RING,
});

const DATA = ['--data-dir', 'T:\\fake-data'] as const;

describe('main', () => {
  it('over a fake read-only store main prints the group lines and answers 0, 10000 rows print the limit line, an open failure answers 2 naming the path, an answer its schema refuses answers 2 naming the read, --add of an unknown id answers 1', async () => {
    const three = fake({
      'price.refused-checks': [
        row(3, 'not ported', RING),
        row(2, 'not ported', RING),
        row(1, 'unique tablet', TABLET),
      ],
    });
    expect(await main(DATA, three.deps)).toBe(0);
    expect(three.calls).toEqual([{ name: 'price.refused-checks', params: { limit: 10_000 } }]);
    expect(three.out.join('')).toBe(
      '2  not ported  [Rings / Rare]\n1  unique tablet  [Tablet / Unique]\n',
    );
    expect(three.closed()).toBe(1);

    const full = fake({
      'price.refused-checks': Array.from({ length: 10_000 }, (_, i) => row(i + 1, 'r', RING)),
    });
    expect(await main(DATA, full.deps)).toBe(0);
    expect(full.out.join('')).toContain(
      'limit reached: the 10000 newest refused rows were counted\n',
    );
    const under = fake({
      'price.refused-checks': Array.from({ length: 9_999 }, (_, i) => row(i + 1, 'r', RING)),
    });
    expect(await main(DATA, under.deps)).toBe(0);
    expect(under.out.join('')).not.toContain('limit reached');

    const shut = fake({}, { open: 'fails' });
    expect(await main(DATA, shut.deps)).toBe(2);
    expect(shut.err.join('')).toContain('T:\\fake-data\\state-poe2.db');
    expect(shut.err.join('')).toContain('store.open');

    const malformed = fake({ 'price.refused-checks': [{ id: 'one', ts: 1 }] });
    expect(await main(DATA, malformed.deps)).toBe(2);
    expect(malformed.err.join('')).toContain('price.refused-checks');
    expect(malformed.closed()).toBe(1);

    const failing = fake({});
    expect(await main(DATA, failing.deps)).toBe(2);
    expect(failing.err.join('')).toContain('store.read');
    expect(failing.closed()).toBe(1);

    const unknown = fake({ 'price.check-text': null });
    expect(await main([...DATA, '--add', '77', '--corpus', 'T:\\fake-corpus'], unknown.deps)).toBe(
      1,
    );
    expect(unknown.calls).toEqual([{ name: 'price.check-text', params: { id: 77 } }]);
    expect(unknown.err.join('')).toContain('77');
    expect(unknown.writes).toEqual([]);
    expect(unknown.closed()).toBe(1);
  });

  it('--add of a known id writes through the fakes, a bad argument answers 1 and opens nothing, a malformed check-text answers 2', async () => {
    const known = fake({ 'price.check-text': checkRow('refused', 5, 'not ported') });
    expect(await main([...DATA, '--add', '5', '--corpus', 'T:\\fake-corpus'], known.deps)).toBe(0);
    expect(known.writes).toEqual([
      'T:\\fake-corpus\\price-checks-5.txt',
      'T:\\fake-corpus\\SOURCE.md',
    ]);

    for (const argv of [
      [],
      ['--add', '5'],
      [...DATA, '--add', 'x'],
      [...DATA, '--add', '0'],
      [...DATA, '--bogus'],
    ]) {
      const bad = fake({});
      expect(await main(argv, bad.deps)).toBe(1);
      expect(bad.calls).toEqual([]);
    }

    const odd = fake({ 'price.check-text': { id: 5 } });
    expect(await main([...DATA, '--add', '5', '--corpus', 'T:\\fake-corpus'], odd.deps)).toBe(2);
    expect(odd.err.join('')).toContain('price.check-text');
  });

  it('--add of a check whose kind is run, replay or hung_up answers 1 with a not-refused error naming the id and the kind, and writes nothing', async () => {
    for (const kind of ['run', 'replay', 'hung_up']) {
      const plain = fake({ 'price.check-text': checkRow(kind, 9, null) });
      expect(await main([...DATA, '--add', '9', '--corpus', 'T:\\fake-corpus'], plain.deps)).toBe(
        1,
      );
      expect(plain.err.join('')).toBe(
        `not-refused: price_checks row 9 is a ${kind} check, not a refusal, nothing written\n`,
      );
      expect(plain.writes).toEqual([]);
      expect(plain.out).toEqual([]);
      expect(plain.closed()).toBe(1);
    }
  });
});
