// Stub for APT's @/web/background/Leagues in the core bundle (S23 R4): the daemon's league is S25's `leagueOf`.
export const PERMANENT_SC = ['Standard'] as const;

/** APT's useLeagues: no league selected, nothing loads. */
export const useLeagues = () =>
  ({
    selectedId: { value: undefined },
    selected: { value: undefined },
    list: { value: [] },
    isLoading: { value: false },
    error: { value: null },
    load: async (): Promise<void> => Promise.resolve(),
  }) as const;
