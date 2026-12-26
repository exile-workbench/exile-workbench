// The tape helper: a recorded or synthetic trade2 tape (status, headers, body text) as S2's TransportResponse.
import { parseWith } from '@exile-workbench/contracts';
import { z } from 'zod';
import type { TransportResponse } from '../../bank/types.ts';

const TapeSchema = z.object({
  status: z.int(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
});

/** Pure: takes `status`, `headers` and `body` of a parsed tape, throws on a tape without them. */
export const tapeToResponse = (tape: unknown): TransportResponse => {
  const parsed = parseWith(TapeSchema, 'trade2 tape', tape);
  if (!parsed.ok) {
    throw new Error(
      `not a trade2 tape: ${parsed.error.issues.map((i) => i.message).join('; ')}. Fix: pass a tape with status, headers and a body string.`,
    );
  }
  return {
    status: parsed.value.status,
    headers: parsed.value.headers,
    body: new TextEncoder().encode(parsed.value.body),
  };
};
