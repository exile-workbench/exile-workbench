// What the login window may show (S16 R51, R52): the trade site, its login page and the sign-in providers its login redirects to, and the one test of a URL against them. Pure; it sends nothing (A22).

/** Exact origins: scheme, host and port. */
export type LoginPlaces = {
  /** The origin the session is read for and the account is asked on. */
  readonly site: string;
  readonly loginUrl: string;
  readonly siteOrigins: readonly string[];
  readonly providerOrigins: readonly string[];
};

/** Each provider's evidence is in S16 R52. */
export const TRADE_LOGIN = {
  site: 'https://www.pathofexile.com',
  loginUrl: 'https://www.pathofexile.com/login',
  siteOrigins: ['https://www.pathofexile.com', 'https://pathofexile.com'],
  providerOrigins: ['https://steamcommunity.com', 'https://www.epicgames.com'],
} as const satisfies LoginPlaces;

/** The home account's site session (S16 R51): without `persist:` it lives in memory, so no file holds its cookies. */
export const HOME_PARTITION = 'ew-trade-login-home';

const urlOf = (raw: string): URL | null => (URL.canParse(raw) ? new URL(raw) : null);

// Not `url.origin`: a `blob:` address carries the origin of the page that made it.
const placeOf = (url: URL): string => `${url.protocol}//${url.host}`;

const isOn = (origins: readonly string[], raw: string): boolean => {
  const url = urlOf(raw);
  return (
    url !== null && url.username === '' && url.password === '' && origins.includes(placeOf(url))
  );
};

/** A page the window's top frame may show. */
export const mayShow = (places: LoginPlaces, url: string): boolean =>
  isOn([...places.siteOrigins, ...places.providerOrigins], url);

/**
 * The address typed in the bar (S16 R59): with no scheme it is an https one, and a link of an old mail with http is read as
 * https where only that is a place. `mayShow` still judges it.
 */
export const typedAddress = (places: LoginPlaces, typed: string): string => {
  const text = typed.trim();
  const url = /^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `https://${text}`;
  return mayShow(places, url) ? url : url.replace(/^http:/iu, 'https:');
};

/** A page a pop-up may open on: a provider's only. */
export const mayPopUp = (places: LoginPlaces, url: string): boolean =>
  isOn(places.providerOrigins, url);

/** A page of the site a signed-in owner can be on: never the login page itself, where the cookie is a visitor's. */
export const isPastLogin = (places: LoginPlaces, raw: string): boolean => {
  const url = urlOf(raw);
  return url !== null && placeOf(url) === places.site && !/^\/login(?:\/|$)/iu.test(url.pathname);
};

/** The login page itself, shown again or for the first time. */
export const isLogin = (places: LoginPlaces, raw: string): boolean => {
  const url = urlOf(raw);
  return url !== null && placeOf(url) === places.site && !isPastLogin(places, raw);
};

/** The host alone: a path or a query can carry a one-time token. */
export const hostOf = (raw: string): string => {
  const host = urlOf(raw)?.host ?? '';
  return host === '' ? 'an address without a host' : host;
};
