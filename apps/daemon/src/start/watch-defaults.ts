// The kept watch switches of an older installation (S12a R2, S12b R23, amended 26.12.2026): where migration 0002 of the store left its mark, a watch section with no `enabled` gets the old default true in settings.json, once. Exports keepWatchDefaults.
import type { SettingsDoc, Store, StoreLogger } from '@exile-workbench/store';

/** Written `keep` by packages/store/migrations/0002-keep-watch-defaults.sql in a file an older build stamped. */
const MARK_KEY = 'settings.watch_defaults';
const PENDING = 'keep';
const DONE = 'kept';
const WATCHES = ['shop-watch', 'market-watch'] as const;

type KeepDeps = {
  readonly meta: Pick<Store['meta'], 'get' | 'putDurable'>;
  readonly settings: Store['settings'];
  readonly logger: Pick<StoreLogger, 'info' | 'warn'>;
};

/** The section with the old default, null when it names `enabled` itself. */
const keptSection = (doc: SettingsDoc, name: string): object | null => {
  const section = doc[name] ?? {};
  return typeof section !== 'object' || Object.hasOwn(section, 'enabled')
    ? null
    : { ...section, enabled: true };
};

/** Before the sections are read at start. The mark goes last: a failed write is tried again at the next start. */
export const keepWatchDefaults = async ({ meta, settings, logger }: KeepDeps): Promise<void> => {
  const mark = meta.get(MARK_KEY);
  if (!mark.ok) {
    logger.warn({ detail: mark.error.detail }, 'settings.watch-defaults-unread');
    return;
  }
  if (mark.value !== PENDING) {
    return;
  }
  for (const name of WATCHES) {
    const next = keptSection(settings.read(), name);
    const written = next === null ? null : await settings.update(name, next);
    if (written?.ok === false) {
      logger.warn(
        { section: name, detail: written.error.detail },
        'settings.watch-defaults-failed',
      );
      return;
    }
  }
  await meta.putDurable(MARK_KEY, DONE).then(
    () => {
      logger.info({ sections: WATCHES }, 'settings.watch-defaults-kept');
    },
    (error: unknown) => {
      logger.warn({ err: error }, 'settings.watch-defaults-failed');
    },
  );
};
