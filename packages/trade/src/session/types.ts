// The session pieces' shapes: the DPAPI seam and the session source the client reads.
import type { Result } from '@exile-workbench/contracts';

/** DPAPI user scope. `unprotect` answers null for a blob it cannot decrypt. */
export type Dpapi = {
  readonly protect: (plain: Uint8Array) => Uint8Array;
  readonly unprotect: (blob: Uint8Array) => Uint8Array | null;
};

/** The POESESSID, read fresh on every call (ADR-0009 secrets). */
export type SessionSource = () => Promise<Result<string, 'missing'>>;
