// Providers and routes (FRONTEND 2, 6). Declarative React Router; the URL is the source of truth for a result.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { i18n } from 'i18next';
import { useState, type ReactNode } from 'react';
import { ApiClientProvider } from './api/context.js';
import { createApiClient, type ApiClient } from './api/client.js';
import { I18nextProvider } from 'react-i18next';
import { Route, Routes, useLocation } from 'react-router';
import { AppShell } from './components/AppShell.js';
import { RouteErrorBoundary } from './components/RouteErrorBoundary.js';
import { LandingPage } from './pages/LandingPage.js';
import { NotFoundPage } from './pages/NotFoundPage.js';
import { PlaceholderPage } from './pages/PlaceholderPage.js';

/** Routes still served by a placeholder: [path, page title key]. With `/` (landing) and `*` (not found) these are
 * the FRONTEND 2 routes. */
export const ROUTES = [
  ['/check', 'page.check'],
  ['/check/:verificationId', 'page.result'],
  ['/orders', 'page.orders'],
  ['/orders/:orderId', 'page.order'],
  ['/about', 'page.about'],
  ['/privacy', 'page.privacy'],
] as const;

export function AppRoutes() {
  const { pathname } = useLocation();
  return (
    <AppShell>
      <RouteErrorBoundary resetKey={pathname}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          {ROUTES.map(([path, titleKey]) => (
            <Route key={path} path={path} element={<PlaceholderPage titleKey={titleKey} />} />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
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
