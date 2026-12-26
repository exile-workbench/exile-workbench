// @layer module. TS-TOOL-7: every restricted entry and own-rule message of the ESLint config states its fix, read from the repo's flat config and a planted one.
import { describe, expect, it } from 'vitest';
import config from '../../../eslint.config.js';
import { configMessages, messageViolations } from './custom-rule-messages.ts';

describe('fitness: every restricted entry and own-rule message states its fix', () => {
  it('every message of the repo config ends in "Fix: <how>.", every rule read', () => {
    const messages = configMessages(config);
    const where = messages.map((message) => message.where.split(' ')[0] ?? '');

    // A walk that found nothing would pass vacuously: each restricted rule and the own rule are known members.
    expect(new Set(where)).toEqual(
      new Set([
        'no-restricted-syntax',
        'no-restricted-imports',
        'no-restricted-properties',
        'no-restricted-globals',
        'local/unit-layer-io',
      ]),
    );
    expect(messageViolations(config)).toEqual([]);
  });

  it('an entry with no message, a string entry, a message without its fix, an import path and pattern without one and an own-rule message without one are each named; an off rule and worded entries pass', () => {
    const planted = [
      {
        rules: {
          'no-restricted-syntax': [
            'error',
            { selector: 'WithStatement', message: 'With hides scope. Fix: name the object.' },
            { selector: 'ForInStatement' },
            'LabeledStatement',
            { selector: 'DebuggerStatement', message: 'No debugger.' },
          ],
          'no-restricted-imports': [
            'error',
            {
              paths: [{ name: 'lodash', message: 'One library per job. Fix: use the platform.' }],
              patterns: [{ group: ['fs'], message: 'Use the adapter' }],
            },
          ],
          'no-restricted-properties': ['error', { object: 'Math', property: 'random' }],
          'no-restricted-globals': ['off', 'event'],
        },
        plugins: {
          local: {
            rules: {
              rogue: { meta: { messages: { one: 'Bad. Fix: good.', two: 'Bad, no fix' } } },
            },
          },
        },
      },
    ];

    expect(messageViolations(planted)).toEqual([
      'TS-TOOL-7: no-restricted-syntax ForInStatement has no message. Fix: word it "<why>. Fix: <how>."',
      'TS-TOOL-7: no-restricted-syntax LabeledStatement has no message. Fix: word it "<why>. Fix: <how>."',
      'TS-TOOL-7: no-restricted-syntax DebuggerStatement says "No debugger.". Fix: word it "<why>. Fix: <how>."',
      'TS-TOOL-7: no-restricted-imports ["fs"] says "Use the adapter". Fix: word it "<why>. Fix: <how>."',
      'TS-TOOL-7: no-restricted-properties Math.random has no message. Fix: word it "<why>. Fix: <how>."',
      'TS-TOOL-7: local/rogue message two says "Bad, no fix". Fix: word it "<why>. Fix: <how>."',
    ]);
  });
});
