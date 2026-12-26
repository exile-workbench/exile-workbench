// The DLLs a Windows binary asks for (S38 R5a): the import and the delay-load table of a PE file, and which of them are parts of the Visual C++ runtime, which a clean PC lacks. Exports importsOf, isVisualCRuntime, missingRuntimes.
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { filesUnder } from './layout.mjs';

/** @typedef {import('node:buffer').Buffer} Buffer */

const PE_OFFSET_AT = 0x3c;
const PE_MAGIC = 'PE\0\0';
const OPTIONAL_AT = 24;
const PE32_PLUS = 0x20b;
const SECTION_SIZE = 40;

/** Each table: its index among the data directories, the size of one entry and where the entry holds its DLL's name. */
const TABLES = Object.freeze([
  Object.freeze({ directory: 1, entry: 20, nameAt: 12 }),
  Object.freeze({ directory: 13, entry: 32, nameAt: 4 }),
]);

/**
 * The Visual C++ runtime comes with its own installer, never with Windows. The `api-ms-win-crt-*` names are the
 * Universal CRT, a part of Windows 10 and later; `ucrtbased.dll` is its debug build, which is not.
 * @param {string} dll
 */
export const isVisualCRuntime = (dll) =>
  /^(?:(?:vcruntime|vccorlib|msvcp|msvcr|concrt|vcomp|vcamp|mfcm?|atl|libomp)\d[\w.]*|ucrtbased)\.dll$/iu.test(
    dll,
  );

/**
 * The places of a PE file: its sections, and where its data directories start.
 * @param {Buffer} bytes
 */
const headerOf = (bytes) => {
  const pe = bytes.readUInt32LE(PE_OFFSET_AT);
  if (bytes.toString('latin1', pe, pe + PE_MAGIC.length) !== PE_MAGIC) {
    throw new Error('no PE signature');
  }
  const optional = pe + OPTIONAL_AT;
  const sections = optional + bytes.readUInt16LE(pe + 20);
  return {
    directories: optional + (bytes.readUInt16LE(optional) === PE32_PLUS ? 112 : 96),
    sections: Array.from({ length: bytes.readUInt16LE(pe + 6) }, (_, n) => {
      const at = sections + n * SECTION_SIZE;
      return {
        start: bytes.readUInt32LE(at + 12),
        size: bytes.readUInt32LE(at + 16),
        raw: bytes.readUInt32LE(at + 20),
      };
    }),
  };
};

/**
 * Every DLL name in the import and the delay-load table of the PE file `bytes`. A file that is no PE or is cut short
 * throws: it was not read, which is never "imports nothing".
 * @param {Buffer} bytes
 * @returns {readonly string[]}
 */
export const importsOf = (bytes) => {
  const { directories, sections } = headerOf(bytes);
  /** An address in memory as a place in the file. @param {number} address */
  const placeOf = (address) => {
    const section = sections.find((s) => address >= s.start && address < s.start + s.size);
    if (section === undefined) {
      throw new Error('an import table points outside the file');
    }
    return address - section.start + section.raw;
  };
  return TABLES.flatMap(({ directory, entry, nameAt }) => {
    const table = bytes.readUInt32LE(directories + directory * 8);
    /** @type {string[]} */ const names = [];
    if (table === 0) {
      return names;
    }
    for (let at = placeOf(table); ; at += entry) {
      const name = bytes.readUInt32LE(at + nameAt);
      if (name === 0) {
        return names;
      }
      const start = placeOf(name);
      names.push(bytes.toString('latin1', start, bytes.indexOf(0, start)));
    }
  });
};

const PROGRAM = /\.(?:exe|dll|node)$/iu;

/**
 * R5a: every program file of the package that needs a part of the Visual C++ runtime the package does not carry beside
 * it. One whose imports cannot be read throws, naming it.
 * @param {string} dir
 * @returns {{ readonly file: string, readonly kind: string }[]}
 */
export const missingRuntimes = (dir) => {
  const files = filesUnder(dir);
  const carried = new Set(files.map((file) => file.toLowerCase()));
  return files
    .filter((file) => PROGRAM.test(file))
    .flatMap((file) => {
      try {
        return importsOf(readFileSync(join(dir, file)))
          .filter(isVisualCRuntime)
          .filter((dll) => !carried.has(posix.join(posix.dirname(file), dll).toLowerCase()))
          .map((dll) => ({ file, kind: `needs ${dll}, which a clean PC lacks` }));
      } catch (cause) {
        throw new Error(`${file}: its imports were not read`, { cause });
      }
    });
};
