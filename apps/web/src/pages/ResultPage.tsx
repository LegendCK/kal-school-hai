// Result `/check/:verificationId` (FRONTEND 4.3): progress, then the result. Built in a later M5 slice.
// Lazy-loaded route (App.tsx), so its code stays out of the initial bundle.
import { PlaceholderPage } from './PlaceholderPage.js';

export function ResultPage() {
  return <PlaceholderPage titleKey="page.result" />;
}
