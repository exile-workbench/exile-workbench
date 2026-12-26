// A double click opens one browser tab (S6 R35), for the Trade button of both games (ee2/0014, apt/0007): the same link again within a second is the same press. Exports createOpenOnce.
const SAME_PRESS_MS = 1000;

export const createOpenOnce = (deps: {
  readonly open: (link: string) => void;
  readonly nowMs: () => number;
}): ((link: string) => void) => {
  let last: { readonly link: string; readonly at: number } | null = null;
  return (link) => {
    const at = deps.nowMs();
    if (last !== null && last.link === link && at - last.at < SAME_PRESS_MS) {
      return;
    }
    last = { link, at };
    deps.open(link);
  };
};
