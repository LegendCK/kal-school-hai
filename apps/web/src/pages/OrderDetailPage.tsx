// One saved order `/orders/:orderId` (FRONTEND 4.4). Order detail with provenance is M6.
// Lazy-loaded route (App.tsx), so its code stays out of the initial bundle.
import { PlaceholderPage } from './PlaceholderPage.js';

export function OrderDetailPage() {
  return <PlaceholderPage titleKey="page.order" />;
}
