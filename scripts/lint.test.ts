// @layer unit. ADR-0008: `pnpm lint` runs the parts the gate runs, no more at once than fit, and says every finding.
import { describe, expect, it } from 'vitest';
import type { Run } from './gate.mjs';
import { lintTree } from './lint.mjs';
import { lintParts } from './lint-parts.mjs';

const ran = (code: number | null, stdout = ''): Run => ({
  ...{ code, signal: null, error: undefined, stdout, stderr: '' },
});

describe('the whole lint by hand', () => {
  it('runs each part once, two at a time when two fit', async () => {
    const seen: string[] = [];
    const now = { running: 0, most: 0 };
    const end = await lintTree('root', {
      workers: 2,
      exists: () => true,
      lint: async (args) => {
        seen.push(args.join(' '));
        now.running += 1;
        now.most = Math.max(now.most, now.running);
        await Promise.resolve();
        now.running -= 1;
        return ran(0);
      },
    });

    expect(end).toEqual({ code: 0, said: '' });
    expect(now.most).toBe(2);
    expect(seen).toEqual(lintParts('root', () => true).map((part) => part.join(' ')));
  });

  it('a finding is exit 1 with every line of it, a part that did not run exit 2 with why', async () => {
    const long = Array.from({ length: 200 }, (_, i) => `line ${String(i)}`).join('\n');
    const red = await lintTree('root', {
      workers: 1,
      lint: async () => Promise.resolve(ran(1, long)),
    });
    expect(red).toEqual({ code: 1, said: long });

    const died = { ...ran(134), stderr: 'heap out of memory' };
    const lost = await lintTree('root', { workers: 1, lint: async () => Promise.resolve(died) });
    expect(lost.code).toBe(2);
    expect(lost.said).toContain('heap out of memory');
  });
});
