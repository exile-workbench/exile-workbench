// The overlay's build facts (S6 R10, S16 R33): the tray title (tray-title.ts), the version APT's renderer
// shows (patch apt/0015's /config) and mount.ts's launch log read them here, never Electron's version.

import { updateText } from './installed/update-check.ts';

// build-overlay.mjs defines EW_OVERLAY_VERSION as the root package.json's version (S38 R4) and EW_OVERLAY_BUILD as the checkout's
// revision in the daemon's EW_BUILD form: unpackaged, app.getVersion() answers Electron's. A source run has neither, and
// names itself as the daemon's main.ts does (0.0.0, source).
declare const EW_OVERLAY_VERSION: string | undefined;
declare const EW_OVERLAY_BUILD: { readonly revision: string } | undefined;

const OVERLAY_VERSION = typeof EW_OVERLAY_VERSION === 'undefined' ? '0.0.0' : EW_OVERLAY_VERSION;

/**
 * The build object, null in a source run. It is kept whole so the bundle keeps its `revision:` key, the form
 * apps/overlay/build/start-check.mjs reads.
 */
const OVERLAY_BUILD: { readonly revision: string } | null =
  typeof EW_OVERLAY_BUILD === 'undefined' ? null : EW_OVERLAY_BUILD;

/** The build revision, `source` in a source run. */
export const overlayRevision = (): string => OVERLAY_BUILD?.revision ?? 'source';

/** The product's version. */
export const overlayVersion = (): string => OVERLAY_VERSION;

/** The version APT's renderer gets in its host state (its About page): ours, the build revision and the update check's state (S38 R14). */
export const hostVersion = (): string =>
  `${OVERLAY_VERSION} (${overlayRevision()}), ${updateText(null)}`;
