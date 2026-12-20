// Page-specific English copy that loads with its page chunk instead of the initial bundle (FRONTEND 11, 12: the
// 150 kB initial budget). Added to the `common` namespace once, so keys read the same as always-loaded ones.
import { useTranslation } from 'react-i18next';
import resultCopy from '../locales/en/result.json';

/** Call first in a page component that uses the result, order, progress, privacy, sample or orders copy. */
export function usePageCopy() {
  const { i18n } = useTranslation();
  if (!i18n.hasResourceBundle('en', 'common') || i18n.getResource('en', 'common', 'result.whyTitle') === undefined) {
    i18n.addResourceBundle('en', 'common', resultCopy, true, false);
  }
}
