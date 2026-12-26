// @layer unit. S15a R6, S3 R3: the Status page says why nothing is sent.
import { CONTACT_WAITS_ERROR, NO_CONTACT_ERROR } from '@exile-workbench/contracts/status';
import { describe, expect, it } from 'vitest';
import { statusOf } from '../../hub-daemon.testing.ts';
import { statusRows } from './status-view.ts';

const sending = (error: string | null) =>
  statusRows(
    { ...statusOf({}), modules: [{ name: 'trade', state: 'off', error }] },
    0,
    'poe2',
  ).find(({ label }) => label === 'Sending');

describe('the Sending row', () => {
  it.each([NO_CONTACT_ERROR, CONTACT_WAITS_ERROR])('says nothing is sent: %s', (note) => {
    expect(sending(note)).toEqual({
      ...{ label: 'Sending', value: 'nothing is sent', variant: 'warn' },
      note,
    });
  });

  it('is not there for a trade module off for another reason or for none', () => {
    expect([sending('session store: locked'), sending(null)]).toEqual([undefined, undefined]);
  });
});
