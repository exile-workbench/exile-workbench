// Which end of a send on a non-home identity is asked once more on home (S27 R17). Pure.
import { isForeignAnswer } from './classify.ts';
import type { Sent } from './send-timed.ts';

/**
 * The transport was not ready and sent nothing, it was lost before an answer, or the answer is not GGG's. Never a timeout (GGG may
 * have counted the request), an abort or any answer of GGG's.
 */
export const retriesOnHome = (sent: Sent): boolean => {
  if (sent.ok) {
    return isForeignAnswer(sent.value);
  }
  const { cause, status } = sent.error;
  return cause === 'one-sender' || (cause === 'network' && status === null);
};
