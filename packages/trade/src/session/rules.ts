// S3 R4: the session value rule, the one definition the client and the session route use.

const FIRST_PRINTABLE = 0x21;
const LAST_PRINTABLE = 0x7e;

/** The R4 rule `value` breaks (`empty`, `character`, `semicolon`), or null. Never names the value. */
export const sessionValueProblem = (value: string): string | null => {
  if (value.length === 0) {
    return 'empty';
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < FIRST_PRINTABLE || code > LAST_PRINTABLE) {
      return 'character';
    }
  }
  return value.includes(';') ? 'semicolon' : null;
};
