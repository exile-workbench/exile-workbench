// The tray's launcher actions (S16 R11, R12) and the game switch (S24 R10, R22), read by patches/apt/0006-tray-launcher.patch at each click. The one module-level holder the patch boundary needs: APT builds its tray before mountEw starts (patches/apt/0001-mount-ew-main.patch), so mount sets the actions, the switch and the notice later.

/** The two launcher actions, set once the launch settled. */
export type LauncherActions = { readonly configure: () => void; readonly openHub: () => void };

/** The game switch's two tray members, set once the start took its profile (S24 R22). */
type GameSwitchActions = { readonly switchGame: () => void; readonly switchLabel: () => string };

export type TrayActions = LauncherActions & GameSwitchActions;

/** S48 R40: one item per identity a ready plugin offers a sign-in for, after Open Hub. */
export type TraySignIn = { readonly label: string; readonly click: () => void };

const STARTING = 'the daemon is still starting';
const NO_SWITCH = 'the game choice is not taken yet';

// eslint-disable-next-line no-restricted-syntax -- the patch boundary's one holder (header): APT's tray exists before mount can hand it anything
const holder: {
  actions: LauncherActions | null;
  gameSwitch: GameSwitchActions | null;
  notice: (text: string) => void;
  signIns: readonly TraySignIn[];
  rebuild: () => void;
} = {
  actions: null,
  gameSwitch: null,
  notice: () => undefined,
  signIns: [],
  rebuild: () => undefined,
};

const noticeActions = (text: string): LauncherActions => ({
  configure: () => {
    holder.notice(text);
  },
  openHub: () => {
    holder.notice(text);
  },
});

const noSwitch = (): GameSwitchActions => ({
  switchGame: () => {
    holder.notice(NO_SWITCH);
  },
  switchLabel: () => 'Switch game',
});

/** R11: what a tray click runs now; before the launch settled, R12's still-starting notice. */
export const trayActions = (): TrayActions => ({
  ...(holder.actions ?? noticeActions(STARTING)),
  ...(holder.gameSwitch ?? noSwitch()),
});

/** Mount's hand-over once the launch settled. */
export const setTrayActions = (actions: LauncherActions): void => {
  holder.actions = actions;
};

/** S24 R22: mount's hand-over of the switch once the start took its profile, before ready. */
export const setTraySwitch = (gameSwitch: GameSwitchActions): void => {
  holder.gameSwitch = gameSwitch;
};

/** R12: where a notice goes (set by mount before the launch settles). */
export const setTrayNotice = (notice: (text: string) => void): void => {
  holder.notice = notice;
};

/** R12: the actions after a failed launch, each naming the reason. */
export const notRunningActions = (reason: string): LauncherActions =>
  noticeActions(`the daemon is not running: ${reason}`);

/** S48 R40: the sign-in items the patch's menu holds now. */
export const traySignIns = (): readonly TraySignIn[] => holder.signIns;

/** S48 R40: new items, and the menu built again with them. */
export const setTraySignIns = (signIns: readonly TraySignIn[]): void => {
  holder.signIns = signIns;
  holder.rebuild();
};

/** The patch's own menu build, handed over each time it builds. */
export const setTrayRebuild = (rebuild: () => void): void => {
  holder.rebuild = rebuild;
};
