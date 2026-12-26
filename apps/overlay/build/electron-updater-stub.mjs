// APT main's `electron-updater`, aliased here by build-overlay.mjs: the overlay never checks, downloads or installs an
// upstream APT release. AppUpdater.ts sets autoDownload, listens to events and calls these two methods, nothing more.
const noop = () => undefined;

// Sealed, as electron-updater's own export is one shared instance: AppUpdater may set autoDownload, nothing is added.
export const autoUpdater = Object.seal({
  autoDownload: false,
  on: noop,
  checkForUpdates: async () => Promise.resolve(null),
  quitAndInstall: noop,
});
