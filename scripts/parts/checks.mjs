// What a part must pass before it is published: what its own CI runs with pnpm, read from its workflow. Exports CI, checksOf, realPnpm, runChecks.
import process from 'node:process';
import { run, tailOf } from '../gate.mjs';
import { Refused } from './list.mjs';
import { settled } from './settled.mjs';

/** @typedef {import('../gate.mjs').Run} Run */
/** @typedef {(args: readonly string[], cwd: string) => Promise<Run>} Pnpm */
/** @typedef {{ readonly pnpm: Pnpm, readonly say: (line: string) => void }} Ports */
/** One pnpm command. @typedef {readonly string[]} Check */
/** `first` alone, then every chain beside the others, each in its order. @typedef {{ readonly first: Check, readonly chains: readonly (readonly Check[])[] }} Checks */

export const CI = '.github/workflows/ci.yml';
const RUN = /^[ -]+run: pnpm (.+)$/gmu;
const INSTALL = 'install --frozen-lockfile';
/** A test may start what the build made. */
const IN_ORDER = Object.freeze(['run build', 'run test']);
const CHECK_LIMIT_MS = 1_800_000;

/** @param {string} workflow @returns {Checks} */
export const checksOf = (workflow) => {
  const runs = [...workflow.matchAll(RUN)].map((found) => (found[1] ?? '').trim());
  for (const needed of [INSTALL, ...IN_ORDER]) {
    if (!runs.includes(needed)) {
      throw new Error(`${CI} of the part runs no pnpm ${needed}`);
    }
  }
  const others = runs.filter((line) => line !== INSTALL && !IN_ORDER.includes(line));
  const chains = [IN_ORDER, ...others.map((line) => [line])];
  return {
    first: INSTALL.split(' '),
    chains: chains.map((chain) => chain.map((line) => line.split(/\s+/u))),
  };
};

/** pnpm through cmd.exe on Windows: its entry on PATH is a batch file there. @type {Pnpm} */
export const realPnpm = async (args, cwd) =>
  process.platform === 'win32'
    ? run('cmd.exe', ['/d', '/c', 'pnpm', ...args], { cwd, limitMs: CHECK_LIMIT_MS })
    : run('pnpm', args, { cwd, limitMs: CHECK_LIMIT_MS });

/** @param {string} stage @param {readonly Check[]} chain @param {Ports} ports */
const inTurn = async (stage, chain, { pnpm, say }) => {
  for (const args of chain) {
    const named = `pnpm ${args.join(' ')}`;
    say(`publish: ${named}`);
    const r = await pnpm(args, stage);
    if (r.error !== undefined || r.code === null) {
      throw new Error(`${named} did not run: ${r.error ?? 'no exit code'}`);
    }
    if (r.code !== 0) {
      throw new Refused(`${named} is red:\n${tailOf(r).join('\n')}`);
    }
  }
};

/** @param {string} stage @param {Checks} checks @param {Ports} ports */
export const runChecks = async (stage, { first, chains }, ports) => {
  // cmd.exe answers 1 for a program it cannot find, as a red check does.
  const there = await ports.pnpm(['--version'], stage);
  if (there.error !== undefined || there.code !== 0) {
    throw new Error(`pnpm is not on PATH:\n${tailOf(there).join('\n')}`);
  }
  await inTurn(stage, [first], ports);
  await settled(chains.map(async (chain) => inTurn(stage, chain, ports)));
};
