// The id EE2 gives a config's next widget (its `create`), for the widgets our upgrades add to a stored config. Exports nextWmId.

/** One over the highest id; a widget whose id is no number counts as 0. */
export const nextWmId = (widgets: readonly Readonly<Record<string, unknown>>[]): number =>
  Math.max(0, ...widgets.map((w) => (typeof w['wmId'] === 'number' ? w['wmId'] : 0))) + 1;
