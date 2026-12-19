// Test helpers for web component tests: the app at a URL with a stubbed fetch (no network) and no query retries.
import { QueryClient } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { AppProviders, AppRoutes } from './App.js';
import { createApiClient, type FetchLike } from './api/client.js';
import { createI18n } from './i18n.js';

export const json = (status: number, body: unknown): FetchLike => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const INDEX_CURRENT = {
  districtCode: 'UP-LKO',
  indexedAt: '2026-12-19T10:00:00Z',
  orderCount: 2,
  verdictEligibleCount: 2,
  isStale: false,
  notice: 'Results compare your notice with saved copies of official orders.',
};

export function renderApp(path: string, fetch: FetchLike = json(200, INDEX_CURRENT)) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(
    <AppProviders i18n={createI18n()} api={createApiClient({ fetch })} queryClient={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  );
}
