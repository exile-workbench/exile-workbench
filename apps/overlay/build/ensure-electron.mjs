// The Electron binary the overlay runs: electron 42 has no postinstall, so pnpm install leaves dist/ empty and the
// build runs the package's own install.js. Exports ensureElectron, pure: the file check, path read and runner come in.
import { join } from 'node:path';

/**
 * @typedef {{ readonly code: number | null, readonly error?: string }} InstallRun
 * @typedef {{
 *   readonly dir: string,
 *   readonly exists: (path: string) => boolean,
 *   readonly readText: (path: string) => string | undefined,
 *   readonly install: (script: string) => Promise<InstallRun>,
 * }} EnsureDeps
 * @typedef {{ readonly ok: true, readonly exe: string, readonly installed: boolean }
 *   | { readonly ok: false, readonly reason: string }} EnsureResult
 */

/**
 * The executable electron itself reports: dist/<path.txt>, as its index.js resolves it. Undefined while path.txt is absent.
 * @param {EnsureDeps} deps
 */
const reportedExe = ({ dir, readText }) => {
  const name = readText(join(dir, 'path.txt'))?.trim();
  return name === undefined || name === '' ? undefined : join(dir, 'dist', name);
};

/**
 * @param {EnsureDeps} deps
 * @returns {Promise<EnsureResult>}
 */
export const ensureElectron = async (deps) => {
  const before = reportedExe(deps);
  if (before !== undefined && deps.exists(before)) {
    return { ok: true, exe: before, installed: false };
  }
  const script = join(deps.dir, 'install.js');
  const run = await deps.install(script);
  if (run.error !== undefined || run.code !== 0) {
    const detail = run.error === undefined ? '' : `: ${run.error}`;
    return { ok: false, reason: `${script} failed with exit ${String(run.code)}${detail}` };
  }
  const after = reportedExe(deps);
  if (after === undefined || !deps.exists(after)) {
    return {
      ok: false,
      reason: `${script} exited 0 but ${after ?? join(deps.dir, 'path.txt')} is missing`,
    };
  }
  return { ok: true, exe: after, installed: true };
};
