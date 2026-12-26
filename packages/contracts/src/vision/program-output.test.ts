// @layer unit. S39 "The program's contract": every stdout line of the shared fixture parses, every invalid line is refused and the error codes are the fixture's, in its order.
import { readFixture } from '@exile-workbench/config/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseJson } from '../common/parse.ts';
import { VISION_PROGRAM_ERRORS, VisionProgramLineSchema } from './program-output.ts';

const FixtureSchema = z.object({
  cases: z.array(z.object({ name: z.string(), stdout: z.array(z.string()) })),
  errors: z.array(z.object({ error: z.string() })),
  invalidLines: z.array(z.string()),
});

const fixture = () => {
  const parsed = parseJson(
    readFixture('packages/contracts/fixtures/vision/program-output.json'),
    FixtureSchema,
    'program-output',
  );
  if (!parsed.ok) {
    throw new Error('program-output.json does not parse');
  }
  return parsed.value;
};

const parseLine = (line: string) => parseJson(line, VisionProgramLineSchema, 'VisionProgramLine');

describe('VisionProgramLineSchema', () => {
  it('parses every line the program prints and keeps its members', () => {
    const lines = fixture().cases.flatMap((c) => c.stdout);

    expect(lines.length).toBeGreaterThan(5);
    expect(lines.filter((line) => !parseLine(line).ok)).toEqual([]);
    expect(parseLine('{"done":true,"w":2560,"h":1440}')).toEqual({
      ok: true,
      value: { done: true, w: 2560, h: 1440 },
    });
  });

  it('refuses every invalid line', () => {
    const { invalidLines } = fixture();

    expect(invalidLines.length).toBeGreaterThan(0);
    expect(invalidLines.filter((line) => parseLine(line).ok)).toEqual([]);
  });

  it('holds the error codes of the fixture in its order', () => {
    expect([...VISION_PROGRAM_ERRORS]).toEqual(fixture().errors.map((e) => e.error));
  });
});
