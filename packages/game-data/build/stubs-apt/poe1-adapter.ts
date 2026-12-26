// Stub for the PoE1 mount's imports apt/0008 adds to APT's Config.ts and widget-registry.ts (@ew/poe1-adapter/*), in the
// core bundle (S23 R4, D-S24X-18): the daemon has no overlay, so it registers no quick widget and keeps no quick key,
// and updateConfig upgrades the config exactly as before apt/0008.
type QuickStub = {
  readonly action: () => null;
  readonly upgrade: () => void;
  readonly widget: () => object;
};

/** The mount's quick-price members: no key, no upgrade, an empty widget. */
export const poe1Quick: QuickStub = {
  action: (): null => null,
  upgrade: (): void => undefined,
  widget: (): object => ({}),
} as const;

/** The mount's registration: no host. */
export const registerPoe1 = (): null => null;

/** The quick widget's component (a .vue file the core bundle loads empty). */
const component = {} as const;
// lift-verified 2026-11-29 no-restricted-exports "Exporting 'default' is restricted" fires without it
// eslint-disable-next-line no-restricted-exports -- stands in for a .vue file, whose one export is its default
export default component;
