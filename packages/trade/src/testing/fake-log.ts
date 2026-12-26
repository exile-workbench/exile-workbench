// A BankLog that keeps every line for assertions (R32).
import type { BankLog } from '../bank/types.ts';

export type FakeLogLine = {
  readonly level: 'info' | 'warn';
  readonly fields: Readonly<Record<string, unknown>>;
};

export type FakeLog = BankLog & { readonly lines: readonly FakeLogLine[] };

export const createFakeLog = (): FakeLog => {
  const lines: FakeLogLine[] = [];
  return {
    lines,
    info: (fields) => {
      lines.push({ level: 'info', fields });
    },
    warn: (fields) => {
      lines.push({ level: 'warn', fields });
    },
  };
};
