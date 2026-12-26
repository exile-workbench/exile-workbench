// How long each test file took, as vitest keeps it for its next run's order, longest first. Exports timesCache, fileTimes, withTimes.
import { join } from 'node:path';
import { parseJsonText } from '../../packages/contracts/src/json.ts';
import { fieldsOf } from '../build-inputs.mjs';

/** Where vitest keeps them: the folder is the SHA-1 of the config's name, none here. @param {string} root */
export const timesCache = (root) =>
  join(root, 'node_modules/.vite/vitest/da39a3ee5e6b4b0d3255bfef95601890afd80709/results.json');

/** @param {string | undefined} text */
const kept = (text) => {
  const json = parseJsonText(text ?? '');
  const fields = fieldsOf(json.ok ? json.value : undefined);
  return { fields, projects: fieldsOf(fields.get('projects')) };
};

/** One project's times in ms, none for a text that is no such file. @param {string | undefined} text @param {string} project @returns {Record<string, number>} @public */
export const fileTimes = (text, project) => {
  /** @type {Record<string, number>} */ const times = {};
  for (const [file, value] of fieldsOf(fieldsOf(kept(text).projects.get(project)).get('files'))) {
    const ms = fieldsOf(value).get('duration');
    if (typeof ms === 'number') {
      times[file] = Math.round(ms);
    }
  }
  return times;
};

/**
 * The kept text with one project's times from another machine: vitest reads their order alone, and that is the same on both.
 * @param {string} text @param {string} project @param {Readonly<Record<string, number>>} times @public
 */
export const withTimes = (text, project, times) => {
  const { fields, projects } = kept(text);
  /** @type {Record<string, { failed: boolean, duration: number }>} */ const files = {};
  for (const [file, duration] of Object.entries(times)) {
    files[file] = { failed: false, duration };
  }
  if (fields.size === 0 || Object.keys(files).length === 0) {
    return text;
  }
  projects.set(project, { files });
  fields.set('projects', Object.fromEntries(projects));
  return JSON.stringify(Object.fromEntries(fields));
};
