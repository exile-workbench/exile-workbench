// A plugin whose import never settles: its top-level await hangs before the default export.
// eslint-disable-next-line no-restricted-syntax -- the hang at module load is the case
await new Promise(() => undefined);

// eslint-disable-next-line no-restricted-exports -- a plugin is its entry's default export
export default { name: 'hanging-plugin' };
