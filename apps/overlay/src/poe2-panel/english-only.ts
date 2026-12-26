// English only (S6 R8): the daemon parses English only, so a stored config naming another language loads as en; ee2/0006 calls this at the end of EE2's upgradeConfig.

/** The members of EE2's Config that pick the data language and the trade site. */
type LanguageFields = {
  readonly language: string;
  readonly realm: string;
  readonly preferredTradeSite: string;
};

/** The config itself when it is en, else a copy with language en, realm pc-ggg and the default trade site. */
export const normalizeLanguage = <T extends LanguageFields>(config: T): T =>
  config.language === 'en'
    ? config
    : { ...config, language: 'en', realm: 'pc-ggg', preferredTradeSite: 'default' };
