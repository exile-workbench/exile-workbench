// The adapter seam (S21 "The adapter seam", D12): what a game's mount hands the panel. The package builds no request
// body, unit word or host of its own; PoE2's mount is `apps/overlay/src/poe2-panel/`, PoE1's S24's at M3a.
import {
  PriceProgressSchema,
  type PriceProgress,
  type PriceRequest,
  type ShownUnit,
} from '@exile-workbench/contracts';
import { z } from 'zod';

/** The fetch the door needs: a path on main's own origin, never a URL with a host. `fetch` meets it. */
export type DoorFetch = (
  path: string,
  init: {
    readonly method: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: string;
    readonly signal?: AbortSignal;
  },
) => Promise<{ readonly status: number; text: () => Promise<string> }>;

/** The item a block prices; `unidUnique` is the game parser's resolved unique or the user's candidate pick. */
export type PanelItem = {
  readonly itemText: string;
  readonly unidUnique?: string;
};

/** One relayed progress frame (S21 R8, R17): main's `seq` and the frame. */
export type ProgressEvent = {
  readonly seq: number;
  readonly progress: PriceProgress;
};

const ProgressEventSchema = z.strictObject({
  seq: z.int().min(0),
  progress: PriceProgressSchema,
});

/**
 * A relayed payload as the door's event, null when it fails: main parsed the frame already, but the IPC hop is still a
 * boundary. Every game adapter's `onProgress` calls it.
 */
export const progressEventOf = (payload: unknown): ProgressEvent | null => {
  const parsed = ProgressEventSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
};

/** The game renderer's IPC as the panel uses it (EE2's or APT's `MainProcess`). */
export type PanelHost = {
  readonly fetch: DoorFetch;
  readonly setClipboard: (text: string) => void;
  readonly autoCopy: () => boolean;
  /** Subscribes to main's progress relay; the returned function unsubscribes. */
  readonly onProgress: (listener: (event: ProgressEvent) => void) => () => void;
};

/** One game's mount of the panel: the whole request body, the unit words and the host. */
export type PriceGameAdapter = {
  /** The whole body from the item and the game's own unit setting; the package only adds `refresh`. */
  readonly requestOf: (item: PanelItem) => PriceRequest;
  readonly unitName: (unit: ShownUnit) => string;
  /** S20 R33: a price stands in the largest unit it reaches, the smaller ones in brackets; absent = as `shown` has it. */
  readonly converts?: true;
  readonly host: PanelHost;
};
