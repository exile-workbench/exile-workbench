// A Windows exit code in words (S16 R28, amended 09.12.2026): an NTSTATUS crash code as hex with its name when known, as hex alone otherwise, any other code as its number. Exports exitCodeText.

/** The NTSTATUS codes a crashed Node process ends with most often (ntstatus.h). */
const NTSTATUS_NAMES = {
  0xc0000005: 'STATUS_ACCESS_VIOLATION',
  0xc000001d: 'STATUS_ILLEGAL_INSTRUCTION',
  0xc0000017: 'STATUS_NO_MEMORY',
  0xc00000fd: 'STATUS_STACK_OVERFLOW',
  0xc000013a: 'STATUS_CONTROL_C_EXIT',
  0xc0000135: 'STATUS_DLL_NOT_FOUND',
  0xc0000142: 'STATUS_DLL_INIT_FAILED',
  0xc0000374: 'STATUS_HEAP_CORRUPTION',
  0xc0000409: 'STATUS_STACK_BUFFER_OVERRUN',
} as const satisfies Readonly<Record<number, string>>;

/** The severity bits of an error NTSTATUS (0xC0000000 and up). */
const NTSTATUS_ERROR = 0xc0000000;

export const exitCodeText = (code: number | null): string => {
  if (code === null) {
    return 'none (the process was killed)';
  }
  // Node reports the code unsigned; a signed 32-bit form is the same code.
  const unsigned = code >>> 0;
  if (unsigned < NTSTATUS_ERROR) {
    return String(code);
  }
  const hex = `0x${unsigned.toString(16).toUpperCase().padStart(8, '0')}`;
  const names: Readonly<Record<number, string>> = NTSTATUS_NAMES;
  const name = names[unsigned];
  return name === undefined ? hex : `${hex} (${name})`;
};
