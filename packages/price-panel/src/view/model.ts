// The block's view model (S21 R22, R24): the view's label and tone (S20 R9), the answer a reply holds, and the shown
// block to draw, the provisional's while running. Pure: no Vue.
import {
  parseJson,
  PriceAnswerSchema,
  type PriceAnswer,
  type PriceProgress,
  type ProvisionalShown,
  type Shown,
} from '@exile-workbench/contracts';
import type { PanelView, PriceReply } from '../panel-state.ts';

/** A chip's tone: the kit's Badge variant names (S20 R9). */
export type Tone = 'muted' | 'pos' | 'warn' | 'danger';

export const VIEW_LABELS: Readonly<Record<PanelView, string>> = {
  idle: '',
  running: 'pricing…',
  ok: 'price',
  insufficient: 'no price',
  'no-market': 'none listed',
  candidates: 'which one is it?',
  refused: 'no price',
  starting: 'starting',
  fault: 'no answer',
} as const;

export const VIEW_TONES: Readonly<Record<PanelView, Tone>> = {
  idle: 'muted',
  running: 'muted',
  ok: 'pos',
  insufficient: 'warn',
  'no-market': 'muted',
  candidates: 'warn',
  refused: 'warn',
  // S16 R34: a start to wait out is calm, red stays for a daemon that is down.
  starting: 'muted',
  fault: 'danger',
} as const;

const HTTP_OK = 200;

/** The answer a 200 reply holds, null for every other reply or one that does not parse. */
export const answerOf = (reply: PriceReply | null): PriceAnswer | null => {
  if (reply?.kind !== 'answer' || reply.httpStatus !== HTTP_OK) {
    return null;
  }
  const parsed = parseJson(reply.text, PriceAnswerSchema, 'PriceAnswer');
  return parsed.ok ? parsed.value : null;
};

/** R24: the shown block to draw: the answer's, else the provisional's while running, else none. */
export const shownOf = (
  view: PanelView,
  answer: PriceAnswer | null,
  progress: PriceProgress | null,
): Shown | ProvisionalShown | null => {
  if (answer !== null) {
    return answer.shown;
  }
  return view === 'running' ? (progress?.provisional ?? null) : null;
};
