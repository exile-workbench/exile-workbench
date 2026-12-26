// The Jobs screen's read of GET /settings and its lock per owner (S15a R27): one read at a time, a read asked for meanwhile runs after it, and an owner's switches stay held from a press until a read begun after its write lands, since each write sends the whole section.
import { SettingsAnswerSchema, type SettingsAnswer } from '@exile-workbench/contracts';
import { onMounted, ref, type Ref } from 'vue';
import { readErrorText } from '../../shell/api.ts';
import { useBus, useResync } from '../../shell/bus.ts';
import type { HubDeps } from '../../shell/deps.ts';
import { usePoll } from '../../shell/poll.ts';

type SwitchSettings = {
  readonly settings: Ref<SettingsAnswer | null>;
  readonly failure: Ref<string | null>;
  /** Reads the settings again now. */
  readonly start: () => void;
  /** The owners whose switches take no press now. */
  readonly held: Ref<readonly string[]>;
  /** Runs one owner's write under its lock, nothing when that owner is held; `send` answers whether it was written. */
  readonly hold: (owner: string, send: () => Promise<boolean>) => Promise<void>;
};

// The held owners, and those of them whose write ended: the next read that lands shows it. `reread` asks for one.
const ownerLock = (reread: () => void) => {
  const held = ref<readonly string[]>([]);
  const written = ref<readonly string[]>([]);
  const release = (owners: readonly string[]): void => {
    held.value = held.value.filter((o) => !owners.includes(o));
    written.value = written.value.filter((o) => !owners.includes(o));
  };
  const settle = (owner: string, wrote: 'written' | 'refused'): void => {
    if (wrote === 'refused') {
      release([owner]);
      return;
    }
    written.value = [...written.value, owner];
    reread();
  };
  const hold: SwitchSettings['hold'] = async (owner, send) => {
    if (held.value.includes(owner)) {
      return;
    }
    held.value = [...held.value, owner];
    let wrote = false;
    try {
      wrote = await send();
    } finally {
      settle(owner, wrote ? 'written' : 'refused');
    }
  };
  return { held, written, release, hold };
};

export const useSwitchSettings = (deps: HubDeps, pollMs: number): SwitchSettings => {
  const settings = ref<SettingsAnswer | null>(null);
  const failure = ref<string | null>(null);
  const inFlight = ref(false);
  const asked = ref(false);
  const takeAsked = (): boolean => {
    const was = asked.value;
    asked.value = false;
    return was;
  };

  const readOnce = async (): Promise<void> => {
    const shown = lock.written.value;
    const r = await deps.read('/settings', SettingsAnswerSchema);
    if (r.kind === 'ok') {
      settings.value = r.value;
      failure.value = null;
      lock.release(shown);
    } else {
      failure.value = readErrorText(r);
    }
  };
  const read = async (): Promise<void> => {
    if (inFlight.value) {
      asked.value = true;
      return;
    }
    inFlight.value = true;
    try {
      do {
        await readOnce();
      } while (takeAsked());
    } finally {
      inFlight.value = false;
    }
  };
  const start = (): void => {
    read().catch((error: unknown) => {
      failure.value = error instanceof Error ? error.message : String(error);
    });
  };
  const lock = ownerLock(start);

  onMounted(start);
  useResync(start);
  useBus('settings.changed', start);
  // A read that failed after a write leaves its owner held: asked again until one lands.
  usePoll(() => {
    if (lock.written.value.length > 0) {
      start();
    }
  }, pollMs);

  return { settings, failure, start, held: lock.held, hold: lock.hold };
};
