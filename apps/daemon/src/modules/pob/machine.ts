// What the pool of engines reads of this PC (Adapter, S41 R29, R30): its processors and free memory, whether the game runs, and the setting.
import { availableParallelism, freemem } from 'node:os';
import type { Machine } from '@exile-workbench/pob';
import type { BaseContext } from '../../define-module.ts';
import { maxEnginesNow, type PobSettings } from './settings.ts';

/** The presence record tells nobody of a change, so it is looked at. Between two looks the pool reads it itself after each row. */
const LOOK_MS = 5000;

type MachineContext = Pick<BaseContext, 'peers' | 'clock' | 'settingsFile'> & {
  readonly settings: Pick<PobSettings, 'maxEngines'>;
};

export const createMachine = ({
  peers,
  clock,
  settingsFile,
  settings,
}: MachineContext): Machine => {
  const gameRunning = (): boolean | null => peers.game().running;
  return {
    logicalProcessors: availableParallelism(),
    freeBytes: freemem,
    gameRunning,
    maxEngines: () => maxEnginesNow(settingsFile.read()['pob'], settings.maxEngines),
    onGameChange: (fn) => {
      let last = gameRunning();
      let cancel: () => void = () => undefined;
      const look = (): void => {
        const now = gameRunning();
        const changed = now !== last;
        last = now;
        cancel = clock.setTimer(LOOK_MS, look);
        if (changed) {
          fn();
        }
      };
      cancel = clock.setTimer(LOOK_MS, look);
      return () => {
        cancel();
      };
    },
  };
};
