// The active display locale for dates and names (FRONTEND 11): `en-IN` or `hi-IN`, always with Western digits and in
// India time. Set by the language switch (i18n.ts); the formatters read it, so they stay plain functions.
export type Lang = 'en' | 'hi';

let lang: Lang = 'en';

export const currentLang = (): Lang => lang;
export const setCurrentLang = (l: Lang) => {
  lang = l;
};
/** Intl locale for the active language; `-u-nu-latn` keeps digits Western as in the documents. */
export const dateLocale = () => (lang === 'hi' ? 'hi-IN-u-nu-latn' : 'en-IN');
