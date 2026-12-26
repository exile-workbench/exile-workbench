// @layer module. S39 R25: the pack's smoke of the screen reader refuses an exe its hash does not name before it runs, a read that fails and a read of nothing; a PC without the English recogniser did not run it, never a pass.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { plantedFolders } from './planted.testing.ts';
import { DidNotRun, smokeVision } from './smoke-vision.mjs';

const DONE = '{"done":true,"w":800,"h":600}\n';
const LINE =
  '{"x":1,"y":1,"w":9,"h":9,"words":[{"x":1,"y":1,"w":9,"h":9,"text":"Artificer\'s"}]}\n';

describe("the pack's screen reader smoke", () => {
  const plant = plantedFolders();
  /** A packed daemon folder with a stand-in exe and the sha256 of `named`. */
  const packed = (named = 'the exe'): string =>
    plant({
      'ew-vision.exe': 'the exe',
      'ew-vision.sha256': `${createHash('sha256').update(named).digest('hex')}\n`,
    });

  it('runs the exe its hash names, and refuses another one before it runs', () => {
    const ran: string[] = [];
    const run = (exe: string) => {
      ran.push(exe);
      return { stdout: LINE + DONE, status: 0 };
    };
    const dir = packed();
    smokeVision(dir, run);
    expect(ran).toEqual([join(dir, 'ew-vision.exe')]);

    expect(() => {
      smokeVision(packed('another exe'), run);
    }).toThrow('ew-vision.exe is not the file ew-vision.sha256 names');
    expect(ran).toHaveLength(1);
  });

  it.each([
    { ran: { stdout: DONE, status: 0 }, why: 'read no line' },
    { ran: { stdout: '', status: null }, why: 'no single end' },
    {
      ran: { stdout: '{"error":"bad-picture","detail":"flat"}\n', status: 1 },
      why: 'bad-picture: flat',
    },
  ])('a read that answers "$why" fails the pack', ({ ran, why }) => {
    expect(() => {
      smokeVision(packed(), () => ran);
    }).toThrow(why);
  });

  it('a PC without the English recogniser did not run it', () => {
    expect(() => {
      smokeVision(packed(), () => ({
        stdout: '{"error":"no-english-ocr","detail":"en-US is not installed"}\n',
        status: 2,
      }));
    }).toThrow(DidNotRun);
  });
});
