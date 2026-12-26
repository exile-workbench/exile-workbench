// The start's real ports (S24 R19-R21, S6 R28): this process's arguments, the open windows, the choice file's disk, the process list and Electron's question box. Exports systemStartPorts.
import electron from 'electron';
import { builtKoffi, createOpenWindows } from '../../adapters/open-windows.ts';
import { GAME_WINDOW_NAMES } from '../host-config.ts';
import { systemProcesses } from '../old-overlay.ts';
import { nodeDisk } from './choice.ts';
import { gameOfAnswer, gameQuestion, type StartPorts } from './start-choice.ts';

export const systemStartPorts = (): StartPorts => ({
  args: process.argv.slice(1),
  // GAME_WINDOW_NAMES.poe1 also starts PoE2's title.
  windows: createOpenWindows(GAME_WINDOW_NAMES.poe1, builtKoffi),
  disk: nodeDisk(),
  processes: systemProcesses,
  askGame: async () =>
    gameOfAnswer((await electron.dialog.showMessageBox(gameQuestion())).response),
});
