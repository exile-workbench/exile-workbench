// LABELS, labelOf, titleOf (S16 R21): the Configure page's English section titles, and its label and hint per `<section>.<property path>`, for every section GET /settings lists on the plan's base; an unmapped property shows its key, and the daemon's settings/section-labels.test.ts fails on one.

import { jobWords } from '@exile-workbench/contracts/watch-off';

type Label = { readonly label: string; readonly hint?: string };

const LABELS: Readonly<Record<string, Label>> = {
  'plugins.enabled': {
    label: 'Enabled plugins',
    hint: 'each with the version it was enabled at; the Plugins screen turns them on and off',
  },
  'plugins.crashed': {
    label: 'Held off after a crash',
    hint: 'each plugin a crash named, with when; its Enable on the Plugins screen clears it',
  },
  'plugins.safeStart': {
    label: 'Safe start',
    hint: 'set after a crash soon after a start with plugins: the next start loads none',
  },
  'daemon.port': {
    label: 'Daemon port',
    hint: 'the port the daemon listens on, 1024 to 65535',
  },
  'daemon.keepRunning': {
    label: 'Keep the daemon running',
    hint: 'the daemon keeps running after the overlay quits',
  },
  'bank.background': { label: 'Background requests' },
  'bank.background.enabled': {
    label: 'Background requests on',
    hint: 'requests to the trade site and GGG nobody clicked for; poe.ninja prices load either way',
  },
  'trade.contact': {
    label: 'Contact',
    hint: 'your e-mail; without it nothing is sent to the trade site or to poe.ninja',
  },
  'trade.poe2League': {
    label: 'PoE2 league',
    hint: 'the league every PoE2 price and trade search uses',
  },
  'trade.poe1League': {
    label: 'PoE1 league',
    hint: 'the league every PoE1 price and trade search uses',
  },
  'trade.ownAccounts': {
    label: 'Own accounts',
    // R20's full hint shows only while the list is empty (SectionForm), so the field keeps a short one (AC22).
    hint: 'as Name#1234',
  },
  'ninja.enabled': { label: 'PoE2 poe.ninja downloads' },
  'ninja-poe1.enabled': { label: 'PoE1 poe.ninja downloads' },
  'rates-fallback.enabled': {
    label: 'Rates fallback',
    hint: 'PoE2 rates from GGG when poe.ninja has none for the league',
  },
  'grading.enabled': {
    label: 'Price grading',
    hint: 'once a day while the game is closed, checks past price suggestions against the market',
  },
  'backup.enabled': { label: 'Backups' },
  'backup.dir': { label: 'Backup folder' },
  'price.trade': { label: 'Trade query' },
  'price.trade.collapse': {
    label: 'Trade query collapse',
    hint: 'applies to the next price check, no restart',
  },
  'price.trade.currency': { label: 'Trade query currency' },
  'price.trade.listed': { label: 'Listed within' },
  'vision.enabled': {
    label: 'Read prices from the screen (Alt+G)',
    hint: 'for names the game does not copy; applies after a restart',
  },
  'vision.keepUnsure': {
    label: 'Keep the pictures the screen reader was not sure of',
    hint: 'the last 100 of at most 14 days, in vision\\unsure of the data folder; nothing sends them',
  },
  'pob.enabled': {
    label: 'Path of Building',
    hint: 'answers the numbers of a build when asked; applies after a restart',
  },
  'pob.maxEngines': {
    label: 'Path of Building: most engines at once',
    hint: 'auto, or 1 to 16 in settings.json: fewer run while the game does or memory is short; applies at once',
  },
  'pob.buildsFolder': { label: 'Path of Building: folders of builds' },
  'pob.buildsFolder.poe1': {
    label: 'PoE1 folder of builds',
    hint: 'where Path of Building lists them, for saves of this module; empty = its data folder; applies after a restart',
  },
  'pob.buildsFolder.poe2': {
    label: 'PoE2 folder of builds',
    hint: 'as above, for Path of Building PoE2',
  },
  'characters.enabled': {
    label: 'Read the characters from the game logs',
    // modules/characters/index.ts isAsked says when, game-data's SeenCharacterSchema what is kept.
    hint: "PoE2's log is read while Path of Building or a plugin is on, PoE1's while a plugin is on; of a log only the name, class, level, league and time of each character it names are kept; applies after a restart",
  },
  'characters.clientLog': { label: 'Game log files' },
  'characters.clientLog.poe1': {
    label: 'PoE1 game log (Client.txt)',
    hint: 'only for a game installed without Steam; empty = found by itself; applies after a restart',
  },
  'characters.clientLog.poe2': {
    label: 'PoE2 game log (Client.txt)',
    hint: 'as above, for PoE2',
  },
  'shop-watch.enabled': { label: 'PoE2 shop watch' },
  'shop-watch.poe1Enabled': { label: 'PoE1 shop watch' },
  'market-watch.enabled': { label: 'PoE2 market watch' },
  'market-watch.poe1Enabled': { label: 'PoE1 market watch' },
  'market-watch.cutPercent': { label: 'Cut percent' },
  'market-watch.cutHours': { label: 'Cut hours' },
  'scanner.poe1Enabled': { label: 'PoE1 listing scanner' },
  'sales-watch.enabled': { label: 'PoE2 sales watch' },
  'sales-watch.poe1Enabled': { label: 'PoE1 sales watch' },
  'agent.pob2Settings': {
    label: 'PoB2 settings file',
    hint: "the full path to Path of Building 2's Settings.xml; once set, the program signs in to the Path of Exile API with Path of Building 2's own login to read your PoE2 characters. It renews that login when it has expired and writes the new one back into this file",
  },
  'stash.poe1Enabled': { label: 'PoE1 stash snapshots' },
  'stash.onlyWhilePoe1Runs': {
    label: 'Only while PoE1 runs',
    hint: 'a scheduled snapshot skips while PoE1 is known to be closed',
  },
} as const;

/** The sections whose name says too little. The others are named as their job is on every page (jobWords). */
const TITLES: Readonly<Record<string, string>> = {
  daemon: 'Background program (the daemon)',
  bank: 'Requests to the trade site',
  trade: 'Trade site',
  ninja: 'PoE2 poe.ninja prices',

  'ninja-poe1': 'PoE1 poe.ninja prices',
  price: 'Price search',
  vision: 'Prices from the screen',
  pob: 'Path of Building',
  agent: 'Path of Building 2 settings',
  stash: 'Stash snapshots',
} as const;

/** The title of a section's panel. */
export const titleOf = (section: string): string =>
  Object.hasOwn(TITLES, section) ? (TITLES[section] ?? section) : jobWords(section);

/** R21: the mapped label and hint, else the property's key as its label. */
export const labelOf = (section: string, path: readonly string[]): Label => {
  const key = `${section}.${path.join('.')}`;
  return Object.hasOwn(LABELS, key)
    ? (LABELS[key] ?? { label: key })
    : { label: path.at(-1) ?? section };
};
