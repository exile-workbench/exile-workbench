// @layer unit. S16 R28 (amended 09.12.2026): a Windows exit code reads as hex with its NTSTATUS name when known, as hex alone for another NTSTATUS, as a number otherwise.
import { describe, expect, it } from 'vitest';
import { exitCodeText } from './exit-code.ts';

describe('exit code text', () => {
  it('names a known NTSTATUS, hexes an unknown one, keeps a small code and a missing one readable', () => {
    expect(exitCodeText(3_221_225_477)).toBe('0xC0000005 (STATUS_ACCESS_VIOLATION)');
    expect(exitCodeText(-1_073_741_819)).toBe('0xC0000005 (STATUS_ACCESS_VIOLATION)');
    expect(exitCodeText(3_221_226_505)).toBe('0xC0000409 (STATUS_STACK_BUFFER_OVERRUN)');
    expect(exitCodeText(0xc0001234)).toBe('0xC0001234');
    expect(exitCodeText(1)).toBe('1');
    expect(exitCodeText(null)).toBe('none (the process was killed)');
  });
});
