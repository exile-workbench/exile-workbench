// The plugins family's schema cases (S48 R1, R11): a plugin manifest, a GET /v1/plugins row and its answer, with their mutation tables.
import { parseWith } from '../src/common/parse.ts';
import { parsePluginManifest, PluginManifestSchema } from '../src/plugins/manifest.ts';
import { PluginPanelsAnswerSchema } from '../src/plugins/panels.ts';
import { PluginRowSchema, PluginsAnswerSchema } from '../src/plugins/row.ts';
import { PluginsSettingsSchema } from '../src/plugins/settings.ts';
import {
  PluginSignInAskSchema,
  PluginSignInListSchema,
  PluginSignInPreparedSchema,
  PluginSignInSavedSchema,
  PluginSignInSessionSchema,
} from '../src/plugins/sign-in.ts';
import type { SchemaCase } from './mutate.ts';

const PLUGINS = 'packages/contracts/fixtures/plugins/plugins.json';

const manifestCase: SchemaCase = {
  name: 'PluginManifest',
  schema: PluginManifestSchema,
  parse: parsePluginManifest,
  fixtures: [
    { file: `${PLUGINS}#/manifest`, label: 'full' },
    { file: `${PLUGINS}#/manifestBare`, label: 'bare' },
  ],
  mutations: [
    { fixture: 'bare', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'bare', label: 'name upper case', path: ['name'], op: 'set', value: 'Bare' },
    { fixture: 'bare', label: 'version not semver', path: ['version'], op: 'set', value: '1.0' },
    { fixture: 'bare', label: 'api zero', path: ['api'], op: 'set', value: 0 },
    { fixture: 'bare', label: 'entry outside', path: ['entry'], op: 'set', value: '../x.mjs' },
    { fixture: 'bare', label: 'entry drive', path: ['entry'], op: 'set', value: 'C:/x.mjs' },
    { fixture: 'bare', label: 'entry not mjs', path: ['entry'], op: 'set', value: 'index.js' },
    { fixture: 'bare', label: 'no entry', path: ['entry'], op: 'delete' },
    {
      fixture: 'full',
      label: 'hub section other',
      path: ['hub', 'section'],
      op: 'set',
      value: 'admin',
    },
    {
      fixture: 'full',
      label: 'slot of no built-in screen',
      path: ['slots', 0, 'slot'],
      op: 'set',
      value: 'market.item',
    },
  ],
} as const;

const rowCase: SchemaCase = {
  name: 'PluginRow',
  schema: PluginRowSchema,
  parse: (raw) => parseWith(PluginRowSchema, 'PluginRow', raw),
  fixtures: [{ file: `${PLUGINS}#/row`, label: 'ready' }],
  mutations: [
    { fixture: 'ready', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'ready', label: 'state starting', path: ['state'], op: 'set', value: 'starting' },
    { fixture: 'ready', label: 'writes negative', path: ['writes'], op: 'set', value: -1 },
    {
      fixture: 'ready',
      label: 'hub page off the Hub origin',
      path: ['hub', 'page'],
      op: 'set',
      value: 'https://example.com/page.js',
    },
    { fixture: 'ready', label: 'no dataDir', path: ['dataDir'], op: 'delete' },
    {
      fixture: 'ready',
      label: 'slot page off the Hub origin',
      path: ['slots', 0, 'page'],
      op: 'set',
      value: 'https://example.com/meta.js',
    },
    {
      fixture: 'ready',
      label: 'slot taken by no plugin name',
      path: ['slots', 0, 'takenBy'],
      op: 'set',
      value: 'Sample Plugin',
    },
  ],
} as const;

const answerCase: SchemaCase = {
  name: 'PluginsAnswer',
  schema: PluginsAnswerSchema,
  parse: (raw) => parseWith(PluginsAnswerSchema, 'PluginsAnswer', raw),
  fixtures: [{ file: `${PLUGINS}#/answer`, label: 'one failed' }],
  mutations: [
    { fixture: 'one failed', label: 'ok false', path: ['ok'], op: 'set', value: false },
    {
      fixture: 'one failed',
      label: 'overlay games empty',
      path: ['plugins', 0, 'overlay', 'games'],
      op: 'set',
      value: [],
    },
  ],
} as const;

const settingsCase: SchemaCase = {
  name: 'PluginsSettings',
  schema: PluginsSettingsSchema,
  parse: (raw) => parseWith(PluginsSettingsSchema, 'PluginsSettings', raw),
  fixtures: [{ file: `${PLUGINS}#/settings`, label: 'safe start' }],
  mutations: [
    { fixture: 'safe start', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    {
      fixture: 'safe start',
      label: 'name not a plugin name',
      path: ['enabled', 'Not A Name'],
      op: 'set',
      value: { version: '1.0.0' },
    },
    {
      fixture: 'safe start',
      label: 'atUtc not a time',
      path: ['safeStart', 'atUtc'],
      op: 'set',
      value: 'soon',
    },
  ],
} as const;

const panelsCase: SchemaCase = {
  name: 'PluginPanelsAnswer',
  schema: PluginPanelsAnswerSchema,
  parse: (raw) => parseWith(PluginPanelsAnswerSchema, 'PluginPanelsAnswer', raw),
  fixtures: [{ file: `${PLUGINS}#/panels`, label: 'one panel' }],
  mutations: [
    { fixture: 'one panel', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    {
      fixture: 'one panel',
      label: 'hash not 12 hex',
      path: ['panels', 0, 'panel', 'hash'],
      op: 'set',
      value: 'abc',
    },
    {
      fixture: 'one panel',
      label: 'name not a plugin name',
      path: ['panels', 0, 'name'],
      op: 'set',
      value: 'Sample Plugin',
    },
  ],
} as const;

// S48 R40 to R43: a plugin identity's sign-in list, `prepare` and `session` answers, the `session` body and the bus ask.
const signInListCase: SchemaCase = {
  name: 'PluginSignInList',
  schema: PluginSignInListSchema,
  parse: (raw) => parseWith(PluginSignInListSchema, 'PluginSignInList', raw),
  fixtures: [{ file: `${PLUGINS}#/signInList`, label: 'one' }],
  mutations: [
    { fixture: 'one', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'one', label: 'id own', path: ['identities', 0, 'id'], op: 'set', value: 'own' },
    {
      fixture: 'one',
      label: 'id not a plugin name',
      path: ['identities', 0, 'id'],
      op: 'set',
      value: 'Second',
    },
    {
      fixture: 'one',
      label: 'title empty',
      path: ['identities', 0, 'title'],
      op: 'set',
      value: '',
    },
  ],
} as const;

const signInPreparedCase: SchemaCase = {
  name: 'PluginSignInPrepared',
  schema: PluginSignInPreparedSchema,
  parse: (raw) => parseWith(PluginSignInPreparedSchema, 'PluginSignInPrepared', raw),
  fixtures: [
    { file: `${PLUGINS}#/signInPrepared`, label: 'ready' },
    { file: `${PLUGINS}#/signInRefused`, label: 'refused' },
  ],
  mutations: [
    { fixture: 'ready', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'ready', label: 'port zero', path: ['proxyPort'], op: 'set', value: 0 },
    { fixture: 'ready', label: 'port too high', path: ['proxyPort'], op: 'set', value: 65_536 },
    {
      fixture: 'ready',
      label: 'account too long',
      path: ['account'],
      op: 'set',
      value: 'a'.repeat(65),
    },
    { fixture: 'ready', label: 'no account', path: ['account'], op: 'delete' },
    { fixture: 'refused', label: 'why empty', path: ['why'], op: 'set', value: '' },
  ],
} as const;

const signInSessionCase: SchemaCase = {
  name: 'PluginSignInSession',
  schema: PluginSignInSessionSchema,
  parse: (raw) => parseWith(PluginSignInSessionSchema, 'PluginSignInSession', raw),
  fixtures: [{ file: `${PLUGINS}#/signInSession`, label: 'cookie' }],
  mutations: [
    { fixture: 'cookie', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'cookie', label: 'value too short', path: ['value'], op: 'set', value: '0123' },
    {
      fixture: 'cookie',
      label: 'value not hex',
      path: ['value'],
      op: 'set',
      value: 'g'.repeat(32),
    },
  ],
} as const;

const signInSavedCase: SchemaCase = {
  name: 'PluginSignInSaved',
  schema: PluginSignInSavedSchema,
  parse: (raw) => parseWith(PluginSignInSavedSchema, 'PluginSignInSaved', raw),
  fixtures: [{ file: `${PLUGINS}#/signInSaved`, label: 'stored' }],
  mutations: [
    { fixture: 'stored', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'stored', label: 'ok not boolean', path: ['ok'], op: 'set', value: 'yes' },
  ],
} as const;

const signInAskCase: SchemaCase = {
  name: 'PluginSignInAsk',
  schema: PluginSignInAskSchema,
  parse: (raw) => parseWith(PluginSignInAskSchema, 'PluginSignInAsk', raw),
  fixtures: [{ file: `${PLUGINS}#/signInAsk`, label: 'second' }],
  mutations: [
    { fixture: 'second', label: 'unknown member', path: ['extra'], op: 'set', value: 1 },
    { fixture: 'second', label: 'identity own', path: ['identity'], op: 'set', value: 'own' },
    { fixture: 'second', label: 'no identity', path: ['identity'], op: 'delete' },
  ],
} as const;

export const pluginsCases: readonly SchemaCase[] = [
  manifestCase,
  rowCase,
  answerCase,
  settingsCase,
  panelsCase,
  signInListCase,
  signInPreparedCase,
  signInSessionCase,
  signInSavedCase,
  signInAskCase,
] as const;
