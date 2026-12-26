// @layer unit. S6 R44, AC44: what the trade list says for each failed search.
import { describe, expect, it } from 'vitest';
import { tradeErrorText } from './trade-answer.ts';

const UNREADABLE = 'The trade site sent an answer that could not be read: search again.';
const NO_SERVICE =
  'The price service does not answer: search again, or restart Exile Workbench if it stays so.';

describe('tradeErrorText', () => {
  it.each([
    [new TypeError('Failed to fetch'), NO_SERVICE],
    [new Error('daemon unavailable: connect ECONNREFUSED 127.0.0.1:17860'), NO_SERVICE],
    [new Error('fetch failed'), NO_SERVICE],
    [new SyntaxError('Unexpected token < in JSON at position 0'), UNREADABLE],
    [new TypeError("Cannot read properties of undefined (reading 'length')"), UNREADABLE],
    [new SyntaxError('no result'), UNREADABLE],
    // The daemon's one word for a search that failed on its way (error-map.ts).
    [new Error('shape'), UNREADABLE],
    [new Error('too-large'), UNREADABLE],
    [
      new Error('network'),
      'The trade site cannot be reached: check the internet connection, then search again.',
    ],
    [new Error('timeout'), 'The trade site did not answer in time: search again.'],
    [
      new Error('challenge'),
      'The trade site asks for a check only a browser can pass: press Browser to search there, or search here again in a few minutes.',
    ],
    [new Error('http'), 'The trade site has a fault of its own: search again in a few minutes.'],
    [new Error('aborted'), 'The search was stopped: search again.'],
    [new Error('service stopping'), NO_SERVICE],
    [new Error('Retry after 5 seconds'), 'Too many searches at once: search again in 5 seconds.'],
    [new Error('Invalid query'), 'The trade site refused the search: Invalid query'],
    [new Error('Query is too complex. Remove a filter.'), 'Query is too complex. Remove a filter.'],
  ])('%s', (error, said) => {
    expect(tradeErrorText(error)).toBe(said);
  });
});
