// S34 data and R8, X137: the one archive line of a door call, answer or refusal, for its game's `agent/<door>` stream; no I/O here.
import type { Game, Spend } from '@exile-workbench/contracts';

export type AgentStreamDoor =
  'search' | 'price' | 'rates' | 'ninja' | 'item-filters' | 'characters' | 'builds' | 'build-site';

export type AgentLineInput = {
  readonly door: AgentStreamDoor;
  readonly game: Game;
  /** The parsed body or query. */
  readonly request: unknown;
  /** Null when a build site gave no answer (S43 R21). */
  readonly status: number | null;
  /** The body sent, already scrubbed (`scrubCut`). */
  readonly answer: unknown;
  readonly spend: Spend | null;
  /** Wall ms. */
  readonly ts: number;
  /** Monotonic ms from arrival to the answer, null when not measured. */
  readonly ms: number | null;
};

export type AgentArchiveLine = {
  readonly game: Game;
  readonly stream: `agent/${AgentStreamDoor}`;
  readonly line: {
    readonly v: 1;
    readonly ts: number;
    readonly door: AgentStreamDoor;
    readonly status: number | null;
    readonly request: unknown;
    readonly answer: unknown;
    readonly spend: Spend | null;
    readonly ms: number | null;
  };
};

export const agentLine = (o: AgentLineInput): AgentArchiveLine => ({
  game: o.game,
  stream: `agent/${o.door}`,
  line: {
    v: 1,
    ts: o.ts,
    door: o.door,
    status: o.status,
    request: o.request,
    answer: o.answer,
    spend: o.spend,
    ms: o.ms,
  },
});
