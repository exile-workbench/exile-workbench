// missingOf (S38 R16): what pricing in the chosen game still lacks, one line each with the place on this page to add it; gameOf reads the game the overlay opened the page for. Pure.
import { isPlainEmail, type Game } from '@exile-workbench/contracts';
import { CONTACT_WAITS_ERROR } from '@exile-workbench/contracts/status';
import { SESSION_LOGIN_QUERY } from '@exile-workbench/contracts/session-login';

/** The overlay's `?game=`; null for a page opened without one. */
export const gameOf = (search: string): Game | null => {
  const game = new URLSearchParams(search).get('game');
  return game === 'poe1' || game === 'poe2' ? game : null;
};

/** S16 R50: the overlay opened the page and can show the trade site's login window. */
export const canLogIn = (search: string): boolean =>
  new URLSearchParams(search).get(SESSION_LOGIN_QUERY) === '1';

const CONTACT_TEXT =
  'Your e-mail: type it under Trade site, Contact, and press Save. The trade site asks every tool for a contact.';
const SESSION_TEXT =
  'Your sign-in to the trade site: sign in on the Path of Exile website in your browser, copy the POESESSID cookie into Trade session, and press Save.';
const SESSION_LOGIN_TEXT = 'Your sign-in to the trade site: press Log in under Trade session.';
const RESTART_TEXT = `A restart: ${CONTACT_WAITS_ERROR}. Press Stop daemon in the Hub, then quit Exile Workbench from its tray icon and start it again.`;
const NAMES = { poe1: 'PoE1', poe2: 'PoE2' } as const satisfies Readonly<Record<Game, string>>;
const leagueText = (game: Game): string =>
  `Your ${NAMES[game]} league: it fills by itself once the e-mail and the sign-in are saved, or set it under Trade site, ${NAMES[game]} league.`;

/** The stored member of a section's value as text, '' when absent. */
const textAt = (value: unknown, key: string): string => {
  const found: unknown =
    typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
  return typeof found === 'string' ? found : '';
};

/** D-S16-X11: the trade module starts only with a plain e-mail (S3 R3). */
export const hasContact = (trade: unknown): boolean => isPlainEmail(textAt(trade, 'contact'));

export const missingOf = (has: {
  /** The trade section's value. */
  readonly trade: unknown;
  /** /status.session, null while unread. */
  readonly session: boolean | null;
  readonly game: Game | null;
  /** The page can open the login window (canLogIn). */
  readonly login: boolean;
  /** league-switch's: why the daemon sends nothing. */
  readonly unsent: string | null;
}): readonly string[] => [
  ...(hasContact(has.trade) ? [] : [CONTACT_TEXT]),
  ...(has.unsent === CONTACT_WAITS_ERROR ? [RESTART_TEXT] : []),
  ...(has.session === false ? [has.login ? SESSION_LOGIN_TEXT : SESSION_TEXT] : []),
  ...(has.game !== null && textAt(has.trade, `${has.game}League`) === ''
    ? [leagueText(has.game)]
    : []),
];
