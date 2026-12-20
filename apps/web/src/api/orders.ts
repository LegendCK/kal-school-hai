// Official-order endpoints (API_SPECIFICATION 4.1). Loaded only by the result and saved-orders pages.
import type { ApiClient } from './client.js';
import { OrdersList } from './schemas.js';

export function ordersApi(client: ApiClient) {
  return {
    /** Every saved order for the district: verdict-eligible `orders` and informational `knownLeads`. */
    districtOrders: (districtCode = 'UP-LKO', init?: RequestInit) => client.apiFetch(`/districts/${encodeURIComponent(districtCode)}/orders`, OrdersList, init),
  };
}
