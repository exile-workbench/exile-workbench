// @layer unit. S39 R1, R25: the overlay takes Alt+G from the game only while the daemon's settings.json has the screen reader switched on; an unread or broken file reads as off, the default.
import { describe, expect, it } from 'vitest';
import { isScreenReaderOn } from './screen-switch.ts';

describe('the screen reader switch', () => {
  it.each([
    ['{"vision":{"enabled":true},"daemon":{"port":17860}}', true],
    ['{"vision":{"enabled":false}}', false],
    ['{"vision":{"keepUnsure":true}}', false],
    ['{"daemon":{"port":17860}}', false],
    ['{"vision":{"enabled":"yes"}}', false],
    ['not json', false],
  ])('%s is on: %s', (value, isOn) => {
    expect(isScreenReaderOn({ ok: true, value })).toBe(isOn);
  });

  it('a file that cannot be read is off', () => {
    expect(isScreenReaderOn({ ok: false, error: 'ENOENT' })).toBe(false);
  });
});
