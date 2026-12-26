// The M1 status fixture's `status` member as a plain record, for the Status tests that vary one member of it. Test code only.
import { readFixture } from '@exile-workbench/config/testing';
import { parseJsonText } from '../src/json.ts';

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const m1Status = (): Readonly<Record<string, unknown>> => {
  const m1 = parseJsonText(readFixture('packages/contracts/fixtures/status/m1.json'));
  const status = m1.ok && isRecord(m1.value) ? m1.value['status'] : undefined;
  if (!isRecord(status)) {
    throw new Error('the m1 status fixture is not an object');
  }
  return status;
};
