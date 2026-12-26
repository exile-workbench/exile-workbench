// The daemon token (S7 R4, data `daemon-token`): kept while it reads as 64 hex, created once with a user-only ACL; one that others may read is written anew with the same value. No message here carries the token.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { userInfo } from 'node:os';
import { createFsAdapter, describeFsError, type FsAdapter } from '../adapters/fs.ts';
import { startError, type StartStep } from './flags.ts';

export type TokenDeps = {
  readonly fs: FsAdapter;
  /** The account icacls grants full control to: the current user. */
  readonly account: string;
  /** 32 random bytes as lower-case hex. */
  readonly newToken: () => string;
};

const TOKEN_FILE = 'daemon-token';
const TOKEN_LENGTH = 64;
const TOKEN_BYTES = 32;
const DIGIT_0 = 0x30;
const DIGIT_9 = 0x39;
const LOWER_A = 0x61;
const LOWER_F = 0x66;

const isHexByte = (byte: number): boolean =>
  (byte >= DIGIT_0 && byte <= DIGIT_9) || (byte >= LOWER_A && byte <= LOWER_F);

// Byte-exact: no BOM, no newline, no upper case, no whitespace.
const isToken = (bytes: Uint8Array): boolean =>
  bytes.length === TOKEN_LENGTH && bytes.every(isHexByte);

const tokenError = <T>(detail: string): StartStep<T> => startError('token', detail);

export const createTokenDeps = (): TokenDeps => ({
  fs: createFsAdapter(),
  account: userInfo().username,
  newToken: () => randomBytes(TOKEN_BYTES).toString('hex'),
});

const readExisting = async (path: string, fs: FsAdapter): Promise<StartStep<string>> => {
  let bytes: Uint8Array;
  try {
    bytes = await fs.readBytes(path);
  } catch (error) {
    return tokenError(`cannot read ${path}: ${describeFsError(error)}`);
  }
  if (!isToken(bytes)) {
    return tokenError(
      `${path} does not hold exactly 64 lower-case hex characters; it is kept: delete it to rotate the token`,
    );
  }
  return { ok: true, value: Buffer.from(bytes).toString('ascii') };
};

type Paths = { readonly temp: string; readonly token: string };

/** The last step: a new token is linked (fails when one exists, so none is lost), the same one replaces its open file. */
type Place = 'linkNoReplace' | 'replaceFile';

// Create empty, set the ACL, write, read back and compare, then give it the final name.
const writeTemp = async (
  paths: Paths,
  bytes: Buffer,
  { deps, place }: { readonly deps: TokenDeps; readonly place: Place },
): Promise<StartStep<undefined>> => {
  let step = 'create';
  try {
    await deps.fs.createEmpty(paths.temp);
    step = 'set the ACL of';
    await deps.fs.restrictToUser(paths.temp, deps.account);
    step = 'write';
    await deps.fs.writeBytes(paths.temp, bytes);
    step = 'read back';
    if (!bytes.equals(await deps.fs.readBytes(paths.temp))) {
      return tokenError(`${paths.temp} read back differs from what was written`);
    }
    step = 'rename';
    await deps.fs[place](paths.temp, paths.token);
    return { ok: true, value: undefined };
  } catch (error) {
    return tokenError(`cannot ${step} ${paths.temp}: ${describeFsError(error)}`);
  }
};

// The temp file goes on every exit. A failed delete refuses the start: the next start deletes it.
const writeToken = async (
  paths: Paths,
  token: string,
  how: { readonly deps: TokenDeps; readonly place: Place },
): Promise<StartStep<string>> => {
  const bytes = Buffer.from(token, 'ascii');
  if (!isToken(bytes)) {
    return tokenError('the token source did not give 64 lower-case hex characters');
  }
  const written = await writeTemp(paths, bytes, how);
  try {
    await how.deps.fs.removeFile(paths.temp);
  } catch (error) {
    const before = written.ok ? '' : `${written.error.detail}; then `;
    return tokenError(`${before}cannot delete ${paths.temp}: ${describeFsError(error)}`);
  }
  return written.ok ? { ok: true, value: token } : written;
};

// The paired clients hold the value, so it stays when the rights are wrong.
const keepExisting = async (paths: Paths, deps: TokenDeps): Promise<StartStep<string>> => {
  const held = await readExisting(paths.token, deps.fs);
  if (!held.ok) {
    return held;
  }
  try {
    if (await deps.fs.isUserAlone(paths.token, deps.account)) {
      return held;
    }
  } catch (error) {
    return tokenError(`cannot read the rights of ${paths.token}: ${describeFsError(error)}`);
  }
  return writeToken(paths, held.value, { deps, place: 'replaceFile' });
};

/**
 * Reads `<dataDir>\daemon-token`, or creates it when absent. Any refusal is `token` (S7 R4). Another per-install secret
 * (S2 R35's `bank-refused-key`) takes the same path under its own file name.
 */
export const loadOrCreateToken = async (
  dataDir: string,
  deps: TokenDeps,
  file: string = TOKEN_FILE,
): Promise<StartStep<string>> => {
  const paths = { temp: join(dataDir, `${file}.tmp`), token: join(dataDir, file) };
  try {
    await deps.fs.removeFile(paths.temp);
  } catch (error) {
    return tokenError(`cannot delete the leftover ${paths.temp}: ${describeFsError(error)}`);
  }
  let kind: Awaited<ReturnType<FsAdapter['kind']>>;
  try {
    kind = await deps.fs.kind(paths.token);
  } catch (error) {
    return tokenError(`cannot read ${paths.token}: ${describeFsError(error)}`);
  }
  // An if-chain, not a switch: eslint-plugin-vue 10.11.1 `require-render-return` crashes on a switch
  // in a .ts file under the repo config.
  if (kind === 'file') {
    return keepExisting(paths, deps);
  }
  if (kind === 'absent') {
    return writeToken(paths, deps.newToken(), { deps, place: 'linkNoReplace' });
  }
  return tokenError(`${paths.token} is not a file; it is kept`);
};
