// @layer module. S38 R5a, AC17: the import and the delay-load table of a PE file are read, and a package is refused when one of its programs needs a Visual C++ runtime DLL it does not carry, or is no readable program. Planted temp folders and the running node.exe only.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { importsOf, isVisualCRuntime, missingRuntimes } from './imports.mjs';
import { plantedFolders } from './planted.testing.ts';

const plant = plantedFolders();

const PE_AT = 0x40;
const OPTIONAL_AT = PE_AT + 24;
const OPTIONAL_SIZE = 240;
const SECTION_AT = OPTIONAL_AT + OPTIONAL_SIZE;
const RAW = 0x200;
const ADDRESS = 0x1000;
const DELAYED_AT = 0x200;
const NAMES_AT = 0x400;

/** The smallest 64-bit PE file whose import table names `imports` and whose delay-load table names `delayed`. */
const program = (imports: readonly string[], delayed: readonly string[] = []): Buffer => {
  const bytes = Buffer.alloc(0x1000);
  bytes.write('MZ', 0, 'latin1');
  bytes.writeUInt32LE(PE_AT, 0x3c);
  bytes.write('PE', PE_AT, 'latin1');
  bytes.writeUInt16LE(1, PE_AT + 6);
  bytes.writeUInt16LE(OPTIONAL_SIZE, PE_AT + 20);
  bytes.writeUInt16LE(0x20b, OPTIONAL_AT);
  bytes.writeUInt32LE(ADDRESS, SECTION_AT + 12);
  bytes.writeUInt32LE(0xe00, SECTION_AT + 16);
  bytes.writeUInt32LE(RAW, SECTION_AT + 20);
  let name = NAMES_AT;
  const table = (
    dlls: readonly string[],
    { at, entry, nameAt }: Readonly<Record<'at' | 'entry' | 'nameAt', number>>,
  ) => {
    for (const [n, dll] of dlls.entries()) {
      bytes.writeUInt32LE(ADDRESS + name, RAW + at + n * entry + nameAt);
      bytes.write(dll, RAW + name, 'latin1');
      name += dll.length + 1;
    }
  };
  const directory = (n: number) => OPTIONAL_AT + 112 + n * 8;
  bytes.writeUInt32LE(ADDRESS, directory(1));
  table(imports, { at: 0, entry: 20, nameAt: 12 });
  if (delayed.length > 0) {
    bytes.writeUInt32LE(ADDRESS + DELAYED_AT, directory(13));
    table(delayed, { at: DELAYED_AT, entry: 32, nameAt: 4 });
  }
  return bytes;
};

describe('the imports of a program', () => {
  it('names the DLLs of both tables, and those of the node.exe that runs this test', () => {
    expect(importsOf(program(['KERNEL32.dll', 'VCRUNTIME140.dll'], ['MSVCP140.dll']))).toEqual([
      'KERNEL32.dll',
      'VCRUNTIME140.dll',
      'MSVCP140.dll',
    ]);
    const own = importsOf(readFileSync(process.execPath)).map((dll) => dll.toLowerCase());
    expect(own).toContain('kernel32.dll');
  });

  it('tells the Visual C++ runtime from the parts of Windows', () => {
    const runtime = [
      ...['VCRUNTIME140.dll', 'vcruntime140_1.dll', 'MSVCP140.dll', 'msvcr120.dll', 'mfc140u.dll'],
      ...['mfcm140u.dll', 'vcamp140.dll', 'atl110.dll', 'vcomp140.dll', 'libomp140.x86_64.dll'],
      ...['ucrtbased.dll', 'vcruntime140d.dll'],
    ];
    const windows = [
      'api-ms-win-crt-heap-l1-1-0.dll',
      'ucrtbase.dll',
      'msvcrt.dll',
      'atl.dll',
      'KERNEL32.dll',
    ];
    expect(runtime.filter(isVisualCRuntime)).toEqual(runtime);
    expect(windows.filter(isVisualCRuntime)).toEqual([]);
  });

  it('refuses a program whose runtime the package does not carry beside it, and one it cannot read', () => {
    const dir = plant({
      'bin/clean.exe': program(['KERNEL32.dll', 'api-ms-win-crt-heap-l1-1-0.dll']),
      'daemon/needs.exe': program(['VCRUNTIME140.dll']),
      'daemon/addon.node': program(['KERNEL32.dll'], ['MSVCP140.dll']),
      'carried/tool.exe': program(['VCRUNTIME140.dll']),
      'carried/vcruntime140.dll': program(['KERNEL32.dll']),
      'daemon/text.js': 'VCRUNTIME140.dll',
    });
    const found = missingRuntimes(dir);
    expect(found).toHaveLength(2);
    expect(found).toEqual(
      expect.arrayContaining([
        { file: 'daemon/needs.exe', kind: 'needs VCRUNTIME140.dll, which a clean PC lacks' },
        { file: 'daemon/addon.node', kind: 'needs MSVCP140.dll, which a clean PC lacks' },
      ]),
    );
    for (const broken of ['MZ', program(['A.dll']).subarray(0, RAW)]) {
      expect(() => missingRuntimes(plant({ 'daemon/short.dll': broken }))).toThrow(
        'daemon/short.dll: its imports were not read',
      );
    }
  });
});
