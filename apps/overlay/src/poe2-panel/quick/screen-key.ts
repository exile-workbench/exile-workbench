// The screen price key (S39 R1): its default, its host action (marked, so main reads the screen in place of the copy), the player's binding it never takes, and its row in the key settings; and the keys that do copy, for its messages. Both games and main use it, so no Vue here.

/** The price-check widget's member that holds the key; null = the player cleared it, no key is registered. */
const SCREEN_KEY = 'screenPriceKey';
export const DEFAULT_SCREEN_KEY = 'Alt + G';
const LABEL = 'Price from the screen';

type ScreenAction = {
  readonly shortcut: string;
  readonly action: {
    readonly type: 'copy-item';
    readonly target: 'price-check';
    readonly ewScreen: true;
  };
};

const member = (of: unknown, name: string): unknown =>
  typeof of === 'object' && of !== null ? Reflect.get(of, name) : undefined;

const keyOf = (priceCheck: unknown, name = SCREEN_KEY): string | null => {
  const key = member(priceCheck, name);
  return typeof key === 'string' && key !== '' ? key : null;
};

/** R1, R2: APT has no action of this kind, so it goes to main as a marked copy, which main answers with a picture alone. */
export const screenAction = (priceCheck: object): ScreenAction | null => {
  const shortcut = keyOf(priceCheck);
  return shortcut === null
    ? null
    : { shortcut, action: { type: 'copy-item', target: 'price-check', ewScreen: true } };
};

/** Whether APT main's shortcut action is the screen price key's. */
export const isScreenAction = (action: unknown): boolean => member(action, 'ewScreen') === true;

/**
 * The host's shortcuts without the screen key when another action has the same one, and that key. APT drops every
 * action of a shared shortcut, so ours would take the player's own binding away with it.
 */
export const withoutTakenKey = (
  shortcuts: readonly unknown[],
): { readonly shortcuts: readonly unknown[]; readonly taken: string | null } => {
  const isOurs = (entry: unknown): boolean => isScreenAction(member(entry, 'action'));
  const others = shortcuts.filter((entry) => !isOurs(entry));
  const key = member(shortcuts.find(isOurs), 'shortcut');
  return typeof key === 'string' && others.some((entry) => member(entry, 'shortcut') === key)
    ? { shortcuts: others, taken: key }
    : { shortcuts, taken: null };
};

/** The price key of a widget, stored in two members. */
const heldKeyOf = (widget: unknown): string =>
  `${String(member(widget, 'hotkeyHold'))} + ${String(member(widget, 'hotkey'))}`;

/** The keys that price a copied item, as the player set them: the quick key and the price key, a cleared one left out. */
export const copyKeysOf = (priceCheck: unknown): readonly string[] =>
  [
    keyOf(priceCheck, 'suggestQuickKey'),
    keyOf(priceCheck, 'hotkey') === null ? null : heldKeyOf(priceCheck),
  ].filter((key) => key !== null);

/** Every value a stored config holds but the screen key's own. */
const bindingsIn = (value: unknown): readonly unknown[] =>
  typeof value !== 'object' || value === null
    ? [value]
    : [
        heldKeyOf(value),
        ...Object.entries(value).flatMap(([name, held]) =>
          name === SCREEN_KEY ? [] : bindingsIn(held),
        ),
      ];

/** The row's name in the key settings; it says so when the key is another action's, which keeps it. */
export const screenKeyLabel = (config: object, priceCheck: object): string => {
  const key = keyOf(priceCheck);
  return key !== null && bindingsIn(config).includes(key)
    ? `${LABEL} (off, ${key} is another action's key)`
    : LABEL;
};
