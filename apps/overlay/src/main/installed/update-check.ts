// The update check's seam: no source of releases is configured, so nothing is requested. Exports updateText.

/** Where the newest release is named. */
type UpdateSource = { readonly name: string };

/** What the version line says of the check. */
export const updateText = (source: UpdateSource | null): string =>
  source === null ? 'update check off' : `updates from ${source.name}`;
