// The simulator's scenarios as data: a new one is a new entry. `desktop` scenarios need the isolated desktop (isolation.ts),
// `host` scenarios show no window, take no focus and send no key, so they also run on the user's machine.

/** What a scenario drives. */
export type ScenarioKind =
  /** The fake game hidden, Ctrl+C sent into its own page: the copy answer only. */
  | 'copy-answer'
  /** The old-overlay check over the real process list, with and without a dummy "APT Plus.exe". */
  | 'old-overlay-detect'
  /** The whole overlay over the visible fake game, the hotkey pressed through the OS. */
  | 'overlay-price'
  /** The whole overlay with the dummy old overlay running: notice, no hotkey. */
  | 'overlay-old-overlay';

export type Scenario = {
  readonly name: string;
  readonly kind: ScenarioKind;
  readonly desktop: boolean;
  /** The brief's paths this scenario proves (1-6), for the report. */
  readonly proves: readonly number[];
  readonly summary: string;
  /** The item text the fake game copies, repo-relative. */
  readonly item: string;
  /** The case of packages/contracts/fixtures/price/page-price-item-poe2.json the fake daemon answers /price with. */
  readonly answerCase: string;
  /** uiohook-napi key names: every key but the last is held, the last is tapped. Empty for host scenarios. */
  readonly hotkey: readonly string[];
};

const RING = 'packages/game-data/test/fixtures/poe2/tfx/ring-rare.txt';

export const SCENARIOS = [
  {
    name: 'copy-answer',
    kind: 'copy-answer',
    desktop: false,
    proves: [3],
    summary:
      'the fake game, hidden, answers Ctrl+C sent into its own page with the item text on the clipboard',
    item: RING,
    answerCase: 'ringExalted',
    hotkey: [],
  },
  {
    name: 'old-overlay-detect',
    kind: 'old-overlay-detect',
    desktop: false,
    proves: [5],
    summary:
      'guardOldOverlay over the real tasklist answers old-overlay while a dummy "APT Plus.exe" runs and hotkeys once it ended',
    item: RING,
    answerCase: 'ringExalted',
    hotkey: [],
  },
  {
    name: 'price-hold',
    kind: 'overlay-price',
    desktop: true,
    proves: [1, 2, 3, 4, 6],
    summary:
      'Ctrl+D (hold) over the fake game: the overlay attaches and shows, APT presses Ctrl+C, the daemon gets /price, the panel draws ok and auto-copies',
    item: RING,
    answerCase: 'ringExalted',
    hotkey: ['Ctrl', 'D'],
  },
  {
    name: 'price-locked',
    kind: 'overlay-price',
    desktop: true,
    proves: [1, 2, 3, 4, 6],
    summary: 'as price-hold through the locked key Ctrl+Alt+D, the overlay taking focus',
    item: RING,
    answerCase: 'ringExalted',
    hotkey: ['Ctrl', 'Alt', 'D'],
  },
  {
    name: 'old-overlay',
    kind: 'overlay-old-overlay',
    desktop: true,
    proves: [5],
    summary:
      'the dummy "APT Plus.exe" runs: the overlay shows the notice, registers no price hotkey, and Ctrl+D sends no /price',
    item: RING,
    answerCase: 'ringExalted',
    hotkey: ['Ctrl', 'D'],
  },
] as const satisfies readonly Scenario[];

export const scenarioNamed = (name: string): Scenario | undefined =>
  SCENARIOS.find((s) => s.name === name);
