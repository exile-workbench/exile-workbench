// @layer unit. S16 R12, AC15: a tray click before the launch settled shows the daemon is still starting, after a failed launch that it is not running with its reason, and the set actions once the launch runs.
import { describe, expect, it } from 'vitest';
import {
  notRunningActions,
  setTrayActions,
  setTrayNotice,
  setTrayRebuild,
  setTraySignIns,
  setTraySwitch,
  trayActions,
  traySignIns,
} from './tray-actions.ts';

describe('tray actions', () => {
  it('before the launch settled a click shows the daemon is still starting, after a failed launch the daemon is not running with its reason', () => {
    const notices: string[] = [];
    const calls: string[] = [];
    setTrayNotice((text) => notices.push(text));

    trayActions().configure();
    trayActions().openHub();
    setTrayActions(notRunningActions('daemon.port-taken: 17860 is in use'));
    trayActions().configure();
    trayActions().openHub();
    setTrayActions({
      configure: () => calls.push('configure'),
      openHub: () => calls.push('openHub'),
    });
    trayActions().configure();
    trayActions().openHub();

    expect(notices).toEqual([
      'the daemon is still starting',
      'the daemon is still starting',
      'the daemon is not running: daemon.port-taken: 17860 is in use',
      'the daemon is not running: daemon.port-taken: 17860 is in use',
    ]);
    expect(calls).toEqual(['configure', 'openHub']);
  });

  it('S24 R22: before the start took its profile the switch shows a notice, after it the set switch runs and names its line', () => {
    const notices: string[] = [];
    const calls: string[] = [];
    setTrayNotice((text) => notices.push(text));

    trayActions().switchGame();
    const before = trayActions().switchLabel();
    setTraySwitch({
      switchGame: () => calls.push('switchGame'),
      switchLabel: () => 'Switch to PoE2',
    });
    trayActions().switchGame();

    expect(before).toBe('Switch game');
    expect(trayActions().switchLabel()).toBe('Switch to PoE2');
    expect(notices).toEqual(['the game choice is not taken yet']);
    expect(calls).toEqual(['switchGame']);
  });

  it('S48 R40: new sign-in items build the menu again with them', () => {
    const built: string[][] = [];
    setTrayRebuild(() => built.push(traySignIns().map((item) => item.label)));

    setTraySignIns([{ label: 'Sign in: second', click: () => undefined }]);
    setTraySignIns([]);

    expect(built).toEqual([['Sign in: second'], []]);
  });
});
