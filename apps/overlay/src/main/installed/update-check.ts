// The update check's seam (S38 R14, O2): the repo is private and nothing is published, so no source is configured and nothing is requested. Exports updateText.

/** Where the newest release is named; the first one comes with the public repo (M7). */
type UpdateSource = { readonly name: string };

/** What the version line says of the check. */
export const updateText = (source: UpdateSource | null): string =>
  source === null ? 'update check off' : `updates from ${source.name}`;
