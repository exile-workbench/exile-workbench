// @layer unit. S21 R13, R15: one flight's progress snapshot: a frame per waiting ask id at each change and none for an
// unchanged one, a joiner gets the snapshot at once, a closed or left ask gets nothing, and a throwing publish or
// provisional is logged once per flight and never thrown. No bus, a fake clock.
import type { PriceProgress, ProvisionalShown } from '@exile-workbench/contracts';
import { describe, expect, it } from 'vitest';
import { createProgressBoard, type EnteredFlight, type FlightProgress } from './progress.ts';

const A = 'aaaaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbbbb';
const KEY = '["Dawn","r0"]';

const PROVISIONAL = {
  unit: 'exalted',
  price: 3,
  band: null,
  info: null,
} as const satisfies ProvisionalShown;

const rig = (publish?: (data: PriceProgress) => void) => {
  const frames: PriceProgress[] = [];
  const warned: string[] = [];
  const clock = { now: 0 };
  const board = createProgressBoard(
    {
      publish:
        publish ??
        ((data) => {
          frames.push(data);
        }),
      warn: (_fields, msg) => {
        warned.push(msg);
      },
    },
    () => clock.now,
  );
  return { board, frames, warned, clock };
};

/** Owns the entered flight with a run held open until `done` settles it. */
const owning = (entered: EnteredFlight, cancel: AbortSignal) => {
  const held: { progress: FlightProgress | null; release: () => void } = {
    progress: null,
    release: () => undefined,
  };
  const ran = entered.own(
    cancel,
    async (progress) =>
      new Promise<void>((resolve) => {
        held.progress = progress;
        held.release = resolve;
      }),
  );
  const { progress } = held;
  if (progress === null) {
    throw new Error('own ran no run');
  }
  return {
    progress,
    done: async () => {
      held.release();
      await ran;
    },
  };
};

const line = (f: PriceProgress): string =>
  `${f.ask.slice(0, 1)} ${f.phase} ${String(f.search?.n)}/${String(f.search?.of)} wait=${
    f.wait === null ? '-' : `${f.wait.family}:${String(f.wait.ms)}`
  } prov=${f.provisional === null ? '-' : String(f.provisional.price)}`;

describe('flight progress', () => {
  it('publishes each change once per waiting ask, nothing for an unchanged snapshot, the snapshot at once to a joiner, and nothing after the flight is done', async () => {
    const r = rig();
    const gone = new AbortController();
    const first = r.board.enter(KEY, { askId: A, gone: gone.signal });
    const flight = owning(first, new AbortController().signal);
    const { progress } = flight;
    const search = progress.hooksFor('search');
    const fetch = progress.hooksFor('fetch');

    progress.onCall({ family: 'search', searchN: 1, budget: 5 });
    search.onAdmitted(0);
    search.onGranted();
    progress.onCall({ family: 'fetch', searchN: 1, budget: 5 });
    fetch.onAdmitted(0);
    progress.onPage(() => PROVISIONAL);
    progress.onPage(() => PROVISIONAL);
    progress.onPage(() => null);
    // A joiner while the flight runs: the current snapshot at once, under its own id.
    const second = r.board.enter(KEY, { askId: B, gone: new AbortController().signal });
    progress.onCall({ family: 'search', searchN: 2, budget: 5 });
    search.onAdmitted(31_999.2);
    search.onGranted();
    // The first ask leaves: only the joiner hears the next change.
    gone.abort();
    progress.onCall({ family: 'fetch', searchN: 2, budget: 5 });
    await flight.done();
    progress.onCall({ family: 'search', searchN: 3, budget: 5 });
    first.leave();
    second.leave();

    expect(r.frames.map(line)).toEqual([
      'a searching 1/5 wait=- prov=-',
      'a fetching 1/5 wait=- prov=-',
      'a fetching 1/5 wait=- prov=3',
      'b fetching 1/5 wait=- prov=3',
      'a searching 2/5 wait=- prov=3',
      'b searching 2/5 wait=- prov=3',
      'a searching 2/5 wait=search:32000 prov=3',
      'b searching 2/5 wait=search:32000 prov=3',
      'a searching 2/5 wait=- prov=3',
      'b searching 2/5 wait=- prov=3',
      'b fetching 2/5 wait=- prov=3',
    ]);
    expect(r.warned).toEqual([]);
  });

  it("a search asked ahead of its phase keeps its wait to itself: the page's countdown stays, and the search's shows what is left of it", () => {
    const r = rig();
    const entered = r.board.enter(KEY, { askId: A, gone: new AbortController().signal });
    const { progress } = owning(entered, new AbortController().signal);
    const search = progress.hooksFor('search');
    const fetch = progress.hooksFor('fetch');

    progress.onCall({ family: 'fetch', searchN: 1, budget: 5 });
    fetch.onAdmitted(8000);
    search.onAdmitted(20_000);
    r.clock.now = 5000;
    fetch.onGranted();
    progress.onCall({ family: 'search', searchN: 2, budget: 5 });
    search.onGranted();
    // The next guess is granted at once while its page waits.
    progress.onCall({ family: 'fetch', searchN: 2, budget: 5 });
    fetch.onAdmitted(9000);
    search.onAdmitted(0);
    search.onGranted();

    expect(r.frames.map(line)).toEqual([
      'a fetching 1/5 wait=- prov=-',
      'a fetching 1/5 wait=fetch:8000 prov=-',
      'a fetching 1/5 wait=- prov=-',
      'a searching 2/5 wait=search:15000 prov=-',
      'a searching 2/5 wait=- prov=-',
      'a fetching 2/5 wait=- prov=-',
      'a fetching 2/5 wait=fetch:9000 prov=-',
    ]);
  });

  it('a cancelled flight publishes nothing more and leaves the key free, an ask with no id gets nothing, and a new flight of the key starts fresh', () => {
    const r = rig();
    const cancel = new AbortController();
    const entered = r.board.enter(KEY, { gone: new AbortController().signal });
    const { progress } = owning(entered, cancel.signal);
    const listener = r.board.enter(KEY, { askId: A, gone: new AbortController().signal });
    progress.onCall({ family: 'search', searchN: 1, budget: 5 });
    cancel.abort();
    progress.onCall({ family: 'fetch', searchN: 1, budget: 5 });
    listener.leave();
    entered.leave();

    const fresh = r.board.enter(KEY, { askId: B, gone: new AbortController().signal });
    const next = owning(fresh, new AbortController().signal);
    next.progress.onCall({ family: 'search', searchN: 1, budget: 10 });

    expect(r.frames.map(line)).toEqual([
      'a searching 1/5 wait=- prov=-',
      'b searching 1/10 wait=- prov=-',
    ]);
  });

  it('a publish that throws on every frame and a provisional that throws log price.progress-failed once for the flight and never throw', () => {
    const r = rig(() => {
      throw new Error('over 16384 bytes');
    });
    const entered = r.board.enter(KEY, { askId: A, gone: new AbortController().signal });
    const { progress } = owning(entered, new AbortController().signal);

    // Each call returns normally: a throw here fails the test.
    progress.onCall({ family: 'search', searchN: 1, budget: 5 });
    progress.hooksFor('search').onAdmitted(5000);
    progress.hooksFor('search').onGranted();
    progress.onPage(() => {
      throw new Error('summarise failed');
    });
    progress.onCall({ family: 'fetch', searchN: 1, budget: 5 });

    expect(r.frames).toEqual([]);
    expect(r.warned).toEqual(['price.progress-failed']);
  });
});
