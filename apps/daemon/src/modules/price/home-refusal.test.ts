// @layer module. S27 R17, S4 R44: a search sent on another identity and lost, with home's bank refusing the retry, is paid spend and never waited for and sent again. Real GameData input, S4 and S3's client.
import { readFixture } from '@exile-workbench/config/testing';
import type { TransportRequest } from '@exile-workbench/trade';
import { beforeAll, describe, expect, it } from 'vitest';
import { BELT_FIXTURE, beltInput, rigOf } from './cancel-testing.ts';

const FOUND = '{"id":"q1","result":[],"total":0}';
const LOST = {
  ok: false,
  error: {
    kind: 'transport',
    cause: 'network',
    status: null,
    detail: 'lost',
    retryAfterMs: null,
  },
} as const;

/** The rig whose searches go on a-1, answering the first `answered` of them, and whose home grants are refused for 5 ms. */
const lostAfter = (answered: number) => {
  const sent: TransportRequest[] = [];
  const rig = rigOf({
    other: {
      transport: {
        identity: { id: 'a-1', account: 'x#1', exit: 'proxied' },
        send: async (req) => {
          sent.push(req);
          return Promise.resolve(
            sent.length > answered
              ? LOST
              : {
                  ok: true,
                  value: {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                    body: new TextEncoder().encode(FOUND),
                  },
                },
          );
        },
      },
      acquire: async (req) =>
        Promise.resolve(
          req.identity === 'own'
            ? { kind: 'refused', reason: 'gated', retryAfterMs: 5 }
            : { kind: 'granted' },
        ),
    },
  });
  return { rig, sent };
};

describe('home refuses the retry of a lost search', () => {
  let built: Awaited<ReturnType<typeof beltInput>> | null = null;

  beforeAll(async () => {
    built = await beltInput(readFixture(BELT_FIXTURE));
  }, 120_000);

  it.each([
    ['first search: one search of spend', 0],
    ['second search: two searches of spend, no refusal wait and no resend', 1],
  ] as const)('%s', async (_name, answered) => {
    if (built === null) {
      throw new Error('no input');
    }
    const { rig, sent } = lostAfter(answered);
    const asked = await rig.paid({
      unit: 'exalted',
      refresh: false,
      ...built,
      gone: new AbortController().signal,
    });
    expect(asked.ok).toBe(false);
    expect(sent).toHaveLength(answered + 1);
    expect(rig.ggg.calls).toEqual([]);
    expect(rig.slept).toEqual([]);
    expect(rig.store.rows).toMatchObject([{ kind: 'refused', searches: answered + 1, fetches: 0 }]);
  });
});
