// The overlay main's one file read (TS-DATA-1): a text file, or why it is unread, never a throw.
import { readFileSync } from 'node:fs';
import type { ReadText } from './daemon-client/token-cache.ts';
import { failureOf } from './error-text.ts';

export const readText: ReadText = (path) => {
  try {
    return { ok: true, value: readFileSync(path, 'utf8') };
  } catch (error) {
    return failureOf(error);
  }
};
