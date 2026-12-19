// Server state for index freshness (FRONTEND 6: key ['index', district]; 60 s stale time).
import { useQuery } from '@tanstack/react-query';
import { useApiClient } from '../api/context.js';

export const INDEX_STATUS_REFETCH_MS = 5 * 60_000;

export function useIndexStatus(districtCode = 'UP-LKO') {
  const api = useApiClient();
  return useQuery({
    queryKey: ['index', districtCode],
    queryFn: () => api.indexStatus(districtCode),
    staleTime: 60_000,
    refetchInterval: INDEX_STATUS_REFETCH_MS,
  });
}
