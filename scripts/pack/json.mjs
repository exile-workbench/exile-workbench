// The pack's one JSON reader: files other tools wrote (package manifests, settings.json, cargo's output), read as plain records. Exports isRecord, parseRecord, readRecord.
import { readFileSync } from 'node:fs';
import { parseJsonText } from '../../packages/contracts/src/json.ts';

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Anything but a JSON object throws. @param {string} text @returns {Record<string, unknown>} */
export const parseRecord = (text) => {
  const parsed = parseJsonText(text);
  if (!parsed.ok || !isRecord(parsed.value)) {
    throw new Error(`not a JSON object: ${parsed.ok ? typeof parsed.value : parsed.error}`);
  }
  return parsed.value;
};

/** @param {string} path */
export const readRecord = (path) => parseRecord(readFileSync(path, 'utf8'));
