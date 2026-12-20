// Providers and routes (FRONTEND 2, 6). Declarative React Router; the URL is the source of truth for a result.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { i18n } from 'i18next';
import { Suspense, lazy, useState, type ComponentType, type ReactNode } from 'react';
import { ApiClientProvider } from './api/context.js';
import { createApiClient, type ApiClient } from './api/client.js';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { Route, Routes, useLocation } from 'react-router';
import { AppShell } from './components/AppShell.js';
import { RouteErrorBoundary } from './components/RouteErrorBoundary.js';
import { LandingPage } from './pages/LandingPage.js';
import { NotFoundPage } from './pages/NotFoundPage.js';

// Route-level code splitting (FRONTEND 6): the landing page and the shell load at once; the check, result and
// saved-orders pages (and what only they import: forms, PDF handling, verification schemas) load on first visit.
const lazyPage = (load: () => Promise<Record<string, ComponentType>>, name: string) => lazy(() => load().then((m) => ({ default: m[name]! })));
const CheckPage = lazyPage(() => import('./pages/CheckPage.js'), 'CheckPage');
const ResultPage = lazyPage(() => import('./pages/ResultPage.js'), 'ResultPage');
const OrdersPage = lazyPage(() => import('./pages/OrdersPage.js'), 'OrdersPage');
const OrderDetailPage = lazyPage(() => import('./pages/OrderDetailPage.js'), 'OrderDetailPage');
const AboutPage = lazyPage(() => import('./pages/AboutPage.js'), 'AboutPage');
const PrivacyPage = lazyPage(() => import('./pages/PrivacyPage.js'), 'PrivacyPage');

/** FRONTEND 2 routes besides `/` (landing) and `*` (not found): [path, h1 key, page, lazy?]. */
export const ROUTES = [
  ['/check', 'page.check', CheckPage, true],
  ['/check/:verificationId', 'page.result', ResultPage, true],
  ['/orders', 'page.orders', OrdersPage, true],
  ['/orders/:orderId', 'page.order', OrderDetailPage, true],
  ['/about', 'page.about', AboutPage, true],
  ['/privacy', 'page.privacy', PrivacyPage, true],
] as const;

function PageLoading() {
  const { t } = useTranslation();
  return (
    <p role="status" aria-busy="true" className="text-muted">
      {t('page.loading')}
    </p>
  );
}

export function AppRoutes() {
  const { pathname } = useLocation();
  return (
    <AppShell>
      <RouteErrorBoundary resetKey={pathname}>
        <Suspense fallback={<PageLoading />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            {ROUTES.map(([path, , Page]) => (
              <Route key={path} path={path} element={<Page />} />
            ))}
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </AppShell>
  );
}

export function AppProviders({ i18n, api, queryClient, children }: { i18n: i18n; api?: ApiClient; queryClient?: QueryClient; children: ReactNode }) {
  const [qc] = useState(() => queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }));
  const [client] = useState(() => api ?? createApiClient());
  return (
    <I18nextProvider i18n={i18n}>
      <ApiClientProvider client={client}>
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      </ApiClientProvider>
    </I18nextProvider>
  );
}
