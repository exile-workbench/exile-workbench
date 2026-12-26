// @layer module. S23 R9, AC7: the PoE1 first refusals: empty and 1048577 bytes bad-request, a plain copy not-advanced,
// an unreadable line line-not-read naming that line.
import { beforeAll, describe, expect, it } from 'vitest';
import type { AptCore } from '../apt/core.ts';
import { itemText, loadAptCore } from './apt-core.testkit.ts';
import { routePoe1 } from './route.ts';

describe('PoE1 first refusals', () => {
  let core: AptCore | null = null;
  beforeAll(async () => {
    core = await loadAptCore();
  }, 120_000);

  const refusal = (text: string) => {
    if (core === null) {
      throw new Error('no APT core');
    }
    const routed = routePoe1(core, { itemText: text, unidUnique: null }, []);
    return routed.ok ? null : routed.error;
  };

  it('empty and 1048577 bytes refuse bad-request, a copy without advanced descriptions not-advanced, and an unreadable line line-not-read with that line', () => {
    const plain = itemText('11-rare')
      .split('\n')
      .filter((line) => !line.startsWith('{ '))
      .join('\n');
    const unreadable = itemText('11-rare').replace('Two-Toned Boots', 'No Such Boots');
    expect([
      refusal('')?.reason,
      refusal('x'.repeat(1_048_577))?.reason,
      refusal(plain)?.reason,
      refusal(unreadable),
    ]).toEqual([
      'bad-request',
      'bad-request',
      'not-advanced',
      { reason: 'line-not-read', error: 'line not read: No Such Boots' },
    ]);
  });
});
