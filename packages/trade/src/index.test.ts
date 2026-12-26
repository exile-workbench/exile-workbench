// @layer unit. The package barrel (S2 R20, S3 Task 14, S8 Task 20, S22 Task 3, S23 W8): the bank, client and poe.ninja transport factories and the poe.ninja archive-line helpers reach consumers through it.
import { describe, expect, it } from 'vitest';
import * as trade from './index.ts';

const s2Factories = (): Readonly<Record<string, unknown>> => ({
  createBank: trade.createBank,
  createBankPersistence: trade.createBankPersistence,
  withInvalidAnswers: trade.withInvalidAnswers,
  // S2 R35: the client refusal a refused credential is, for the doors' tests.
  bankRefusalReason: trade.bankRefusalReason,
  refusalLine: trade.refusalLine,
  // S48 R23: the family table the bank reads, a plugin's families declared into it.
  createFamilyTable: trade.createFamilyTable,
});

const s2Constants = (): Readonly<Record<string, unknown>> => ({
  BANK_ROUTE_BODY_CAP_BYTES: trade.BANK_ROUTE_BODY_CAP_BYTES,
  // S48 review W4: the bank's own stopped grant, which a plugin's acquire answers with no bank.
  STOPPED_GRANT: trade.STOPPED_GRANT,
});

const s3Factories = (): Readonly<Record<string, unknown>> => ({
  createTrade2Client: trade.createTrade2Client,
  createSessionStore: trade.createSessionStore,
  createKoffiDpapi: trade.createKoffiDpapi,
  createOwnTransport: trade.createOwnTransport,
  createGlobalHttp: trade.createGlobalHttp,
  userAgentOf: trade.userAgentOf,
});

const s8Factories = (): Readonly<Record<string, unknown>> => ({
  createNinjaTransport: trade.createNinjaTransport,
});

const s8Constants = (): Readonly<Record<string, unknown>> => ({
  NINJA_MAX_BODY_BYTES: trade.NINJA_MAX_BODY_BYTES,
  NINJA_TIMEOUT_MS: trade.NINJA_TIMEOUT_MS,
  // S37 R2: the PoE CDN's host beside NINJA_HOST; the daemon's start step imports it.
  CDN_HOST: trade.CDN_HOST,
});

const s22Factories = (): Readonly<Record<string, unknown>> => ({
  createTradeClient: trade.createTradeClient,
});

/** S23 (W8): the archive-line helpers both poe.ninja jobs share. */
const s23Helpers = (): Readonly<Record<string, unknown>> => ({
  keptNinjaHeaders: trade.keptNinjaHeaders,
  exactUtf8: trade.exactUtf8,
});

/** S27 R2, R4: the local-module id rule, and the one own id, session file name, bounded send, its abort reasons and the account page read. */
const s27Values = (): Readonly<Record<string, unknown>> => ({
  LOCAL_ID: trade.LOCAL_ID,
  isLocalIdentityId: trade.isLocalIdentityId,
  OWN_ID: trade.OWN_ID,
  SESSION_FILE: trade.SESSION_FILE,
  sendTimed: trade.sendTimed,
  SEND_ABORT: trade.SEND_ABORT,
  accountPageOf: trade.accountPageOf,
  accountRead: trade.accountRead,
});

/** S34 R3-R9, S35 R5, R7, R8 (M3d): the agent doors' shared layer and each door's entry. */
const m3dAgent = (): Readonly<Record<string, unknown>> => ({
  AGENT_BODY_CAPS: trade.AGENT_BODY_CAPS,
  AGENT_PREFIX: trade.AGENT_PREFIX,
  readAgentBody: trade.readAgentBody,
  readAgentQuery: trade.readAgentQuery,
  gameOf: trade.gameOf,
  toAgentAnswer: trade.toAgentAnswer,
  scrubCut: trade.scrubCut,
  AGENT_DEADLINE_MS: trade.AGENT_DEADLINE_MS,
  withDeadline: trade.withDeadline,
  agentLine: trade.agentLine,
  createHourCounter: trade.createHourCounter,
  runAgentSearch: trade.runAgentSearch,
  runAgentPrice: trade.runAgentPrice,
  readAgentRates: trade.readAgentRates,
  readAgentNinja: trade.readAgentNinja,
  readAgentItemFilters: trade.readAgentItemFilters,
  // S42: an item as GGG's JSON, written as the game's copy text.
  itemCopyOf: trade.itemCopyOf,
  runAgentCharacter: trade.runAgentCharacter,
  runAgentCharacters: trade.runAgentCharacters,
  createOAuthTransport: trade.createOAuthTransport,
  createCharacterAllowance: trade.createCharacterAllowance,
  poe1CharacterDepsOf: trade.poe1CharacterDepsOf,
  // S46: the daemon renews PoB2's expired GGG pass while PoB2 is closed.
  createPob2Renewer: trade.createPob2Renewer,
  // S40 R31: the sentences of an ended login and of each renewal outcome.
  POB2_LOGIN_TEXT: trade.POB2_LOGIN_TEXT,
  POB2_RENEW_TEXT: trade.POB2_RENEW_TEXT,
});

/** S43 R15, R18, R21: the link door, its link reader, its waits and its transport. */
const s43Factories = (): Readonly<Record<string, unknown>> => ({
  createBuildSiteDoor: trade.createBuildSiteDoor,
  createBuildSiteTransport: trade.createBuildSiteTransport,
  createWaits: trade.createWaits,
  readLink: trade.readLink,
  sameTarget: trade.sameTarget,
});

/** S42: the site's host in the link of a search. */
const s42Constants = (): Readonly<Record<string, unknown>> => ({
  TRADE_HOST: trade.TRADE_HOST,
});

/** D1 W4: the trade cache's freshness, which bounds the price guard's held stats list. */
const d1Values = (): Readonly<Record<string, unknown>> => ({
  MEMO_FRESH_MS: trade.MEMO_FRESH_MS,
});

const expectFunctions = (values: Readonly<Record<string, unknown>>): void => {
  for (const [name, value] of Object.entries(values)) {
    expect(typeof value, name).toBe('function');
  }
};

/** No value export beyond the listed ones: types are erased, so the runtime surface is exactly this set. */
const expectExactSurface = (): void => {
  expect(new Set(Object.keys(trade))).toEqual(
    new Set([
      ...Object.keys(s2Factories()),
      ...Object.keys(s2Constants()),
      ...Object.keys(s3Factories()),
      ...Object.keys(s8Factories()),
      ...Object.keys(s8Constants()),
      ...Object.keys(s22Factories()),
      ...Object.keys(s23Helpers()),
      ...Object.keys(s27Values()),
      ...Object.keys(m3dAgent()),
      ...Object.keys(s42Constants()),
      ...Object.keys(s43Factories()),
      ...Object.keys(d1Values()),
    ]),
  );
};

describe('exports', () => {
  it('the barrel exposes createBank and createBankPersistence as functions', () => {
    expectFunctions(s2Factories());
    expect(s2Constants()).toEqual({
      BANK_ROUTE_BODY_CAP_BYTES: 65536,
      STOPPED_GRANT: { kind: 'stopped' },
    });
    expectExactSurface();
  });

  it("the barrel exposes createTrade2Client, createSessionStore, createKoffiDpapi, createOwnTransport and createGlobalHttp as functions beside S2's values", () => {
    expectFunctions(s3Factories());
    expectExactSurface();
  });

  it("the barrel exposes createNinjaTransport as a function beside S2's and S3's values", () => {
    expectFunctions(s8Factories());
    expect(s8Constants()).toEqual({
      NINJA_MAX_BODY_BYTES: 8388608,
      NINJA_TIMEOUT_MS: 30000,
      CDN_HOST: 'https://web.poecdn.com',
    });
    expectExactSurface();
  });

  it("the barrel exposes createTradeClient, the client per game, as a function beside S2's, S3's and S8's values", () => {
    expectFunctions(s22Factories());
    expectExactSurface();
  });

  it('the barrel exposes keptNinjaHeaders, which keeps the four archive headers lower-cased and drops set-cookie, and exactUtf8', () => {
    expectFunctions(s23Helpers());
    expect(
      trade.keptNinjaHeaders({
        'Content-Type': 'application/json',
        Date: 'Sun, 29 Nov 2026 03:00:00 GMT',
        'Set-Cookie': 'a=b',
        'CF-Mitigated': 'challenge',
      }),
    ).toEqual({
      'content-type': 'application/json',
      date: 'Sun, 29 Nov 2026 03:00:00 GMT',
      'cf-mitigated': 'challenge',
    });
    expectExactSurface();
  });

  it("the barrel exposes the agent doors' shared layer and each door's entry beside the earlier values", () => {
    const constants = new Set([
      'AGENT_BODY_CAPS',
      'AGENT_PREFIX',
      'AGENT_DEADLINE_MS',
      'POB2_LOGIN_TEXT',
      'POB2_RENEW_TEXT',
    ]);
    expectFunctions(
      Object.fromEntries(Object.entries(m3dAgent()).filter(([name]) => !constants.has(name))),
    );
    expect(trade.AGENT_BODY_CAPS.search).toBe(65536);
    expect(trade.AGENT_DEADLINE_MS.search).toBe(85000);
    expect(trade.AGENT_PREFIX.search).toBe('bad agent search: ');
    expectExactSurface();
  });

  it('the barrel exposes the build-site door, its link reader, its waits and its transport', () => {
    expectFunctions(s43Factories());
    expectExactSurface();
  });

  it("the barrel exposes the trade cache's freshness the price guard is bounded by (D1 W4)", () => {
    expect(trade.MEMO_FRESH_MS).toBeGreaterThan(0);
    expectExactSurface();
  });
});
