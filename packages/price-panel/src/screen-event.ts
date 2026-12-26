// What main tells the overlay's page about an Alt+G press (S39 R2-R4): draw an answer or a plain failure at the press's cursor, or take the labels off and confirm it by number: the two event names, screenEventOf, clearedSeqOf.
import { VisionAnswerSchema, type VisionAnswer } from '@exile-workbench/contracts/vision';
import { z } from 'zod';

export const SCREEN_PRICE_EVENT = 'MAIN->CLIENT::ew-screen-price';
export const SCREEN_CLEARED_EVENT = 'CLIENT->MAIN::ew-screen-cleared';

/** What is drawn: the daemon's answer, or why there is none. */
export type ScreenView =
  | { readonly kind: 'answer'; readonly answer: VisionAnswer }
  | { readonly kind: 'failed'; readonly text: string };

/** A point in the game window's client pixels, as the boxes of the rows. */
export type ClientPoint = { readonly x: number; readonly y: number };

export type ScreenPriceEvent =
  | { readonly kind: 'clear'; readonly seq: number }
  | { readonly kind: 'show'; readonly at: ClientPoint; readonly view: ScreenView };

const ClearedSchema = z.strictObject({ seq: z.int().min(0) });

const ScreenPriceEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('clear'), seq: z.int().min(0) }),
  z.strictObject({
    kind: z.literal('show'),
    at: z.strictObject({ x: z.number(), y: z.number() }),
    view: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('answer'), answer: VisionAnswerSchema }),
      z.strictObject({ kind: z.literal('failed'), text: z.string().min(1) }),
    ]),
  }),
]);

/** Main's payload as the event, null when it fails. */
export const screenEventOf = (payload: unknown): ScreenPriceEvent | null =>
  ScreenPriceEventSchema.safeParse(payload).data ?? null;

/** The number the page confirms, null for any other payload. */
export const clearedSeqOf = (payload: unknown): number | null =>
  ClearedSchema.safeParse(payload).data?.seq ?? null;
