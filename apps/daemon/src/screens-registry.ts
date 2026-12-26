// createScreenRegistry (S14 HS1, R8): the run's Hub screens in registration order, each with its module. A module registers inside its register; the root closes the list after the register loop.
import { HubScreenSchema, type HubScreen } from '@exile-workbench/contracts';

export type RegisteredScreen = HubScreen & { readonly module: string };

/** A module's `ctx.hub`. */
export type HubContext = {
  readonly screen: (screen: HubScreen) => void;
  readonly screens: () => readonly RegisteredScreen[];
};

export type ScreenRegistry = {
  readonly contextFor: (module: string) => HubContext;
  readonly close: () => void;
  readonly screens: () => readonly RegisteredScreen[];
};

export const createScreenRegistry = (): ScreenRegistry => {
  const list: RegisteredScreen[] = [];
  const state = { closed: false };
  const screens = (): readonly RegisteredScreen[] => [...list];
  return {
    contextFor: (module) => ({
      screen: (raw) => {
        if (state.closed) {
          throw new Error(`module ${module} registered a Hub screen after the register loop ended`);
        }
        const parsed = HubScreenSchema.safeParse(raw);
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          throw new Error(
            `module ${module} registered a bad Hub screen: ${issue?.path.join('.') ?? ''} ${issue?.message ?? ''}`,
            { cause: parsed.error },
          );
        }
        const screen = parsed.data;
        if (list.some((known) => known.id === screen.id)) {
          throw new Error(`the Hub screen ${screen.id} is already registered`);
        }
        list.push({ ...screen, module });
      },
      screens,
    }),
    close: () => {
      state.closed = true;
    },
    screens,
  };
};
