// A plugin whose import never settles (S27 R5, S48 R4): its top-level await hangs before the default export.
// eslint-disable-next-line no-restricted-syntax -- S27 R5: the hang at module load is the case
await new Promise(() => undefined);

// eslint-disable-next-line no-restricted-exports -- S48 D-S48-1: a plugin is its entry's default export
export default { name: 'hanging-plugin' };
