// Providers and routes (FRONTEND 2, 6). Declarative React Router; the URL is the source of truth for a result.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { i18n } from 'i18next';
import { useState, type ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Route, Routes, useLocation } from 'react-router';
import { AppShell } from './components/AppShell.js';
import { RouteErrorBoundary } from './components/RouteErrorBoundary.js';
import { NotFoundPage } from './pages/NotFoundPage.js';
import { PlaceholderPage } from './pages/PlaceholderPage.js';

/** Route table: [path, page title key]. Every listed route exists in FRONTEND 2; `*` is the not-found page. */
export const ROUTES = [
  ['/', 'page.home'],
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
          {ROUTES.map(([path, titleKey]) => (
            <Route key={path} path={path} element={<PlaceholderPage titleKey={titleKey} />} />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </RouteErrorBoundary>
    </AppShell>
  );
}

export function AppProviders({ i18n, children }: { i18n: i18n; children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }));
  return (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </I18nextProvider>
  );
}
