// What a plugin's transports answer is checked against (S27 R4, kept by S48 R4): strict shapes, each failed check a fixed rule, the checked identity frozen.
import {
  isLocalIdentityId,
  type LocalModuleParts,
  type TradeTransport,
  type TransportChooser,
} from '@exile-workbench/trade';
import { z } from 'zod';
import { broken, type Step } from './attempt.ts';

const MAX_TRANSPORTS = 8;

export type ReadyModule = {
  readonly name: string;
  readonly transports: readonly TradeTransport[];
  readonly chooser: TransportChooser | null;
  readonly stop: () => Promise<void>;
};

const isFunction = (value: unknown): boolean => typeof value === 'function';

const hasSend = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && isFunction(Reflect.get(value, 'send'));

const StopSchema = z.object({ stop: z.custom<LocalModuleParts['stop']>(isFunction, 'stop') });

// R4: each failed check is named by what it broke.
const IdentitySchema = z.strictObject(
  {
    id: z.string('identity id').refine(isLocalIdentityId, 'identity id'),
    account: z.string('identity account').min(1, 'identity account'),
    exit: z.literal('proxied', 'identity exit'),
  },
  'identity members',
);

const PartsSchema = z.strictObject(
  {
    // Kept as handed: a transport's send may need its own object.
    transports: z
      .array(z.custom<TradeTransport>(hasSend, 'transport shape'), 'transports')
      .max(MAX_TRANSPORTS, 'more than 8 transports'),
    // Taken and never asked: a plugin built before 26.12.2026 hands the policy of the guard that is gone.
    policy: z.unknown().optional(),
    chooser: z.custom<TransportChooser>(isFunction, 'chooser').optional(),
    stop: StopSchema.shape.stop,
  },
  'parts members',
);

const ruleOf = (error: z.ZodError): string => error.issues[0]?.message ?? 'parts';

// The identity is read once and frozen: what the bank and the client see is what was checked.
const checkedTransport = (transport: TradeTransport): Step<TradeTransport> => {
  const identity = IdentitySchema.safeParse(transport.identity);
  const userAgent: unknown = transport.userAgent;
  return identity.success
    ? {
        ok: true,
        value: {
          identity: Object.freeze(identity.data),
          ...(typeof userAgent === 'string' ? { userAgent } : {}),
          send: async (req, signal) => transport.send(req, signal),
        },
      }
    : broken(ruleOf(identity.error));
};

export const checkedParts = (name: string, value: unknown): Step<ReadyModule> => {
  const parts = PartsSchema.safeParse(value);
  if (!parts.success) {
    return broken(ruleOf(parts.error));
  }
  const transports: TradeTransport[] = [];
  for (const transport of parts.data.transports) {
    const checked = checkedTransport(transport);
    if (!checked.ok) {
      return checked;
    }
    if (transports.some((t) => t.identity.id === checked.value.identity.id)) {
      return broken('identity id repeated');
    }
    transports.push(checked.value);
  }
  const { chooser, stop } = parts.data;
  return { ok: true, value: { name, transports, chooser: chooser ?? null, stop } };
};

/** S48 D-S48-13 (review C1): the one ownership check, whether an identity is one a plugin's `transports` handed. */
export const holdsIn =
  (held: ReadonlyMap<string, readonly string[]>) =>
  (plugin: string) =>
  (identity: string): boolean =>
    held.get(plugin)?.includes(identity) ?? false;

/** Runs the background call and drops its answer: a throw or a rejection changes nothing here. */
export const dropped = (run: () => unknown): void => {
  const call = async (): Promise<void> => {
    await run();
  };
  call().then(
    () => undefined,
    () => undefined,
  );
};

// R5: parts that arrived of a module that is not ready are stopped once; nothing waits for it.
export const stopArrived = (value: unknown): void => {
  dropped(async () => {
    const parts = StopSchema.safeParse(value);
    if (parts.success) {
      await parts.data.stop();
    }
  });
};
