// Official-order endpoints (API_SPECIFICATION 4.1, 4.2, 4.4). Loaded only by the result and saved-orders pages.
import type { ApiClient } from './client.js';
import { OrderPublic, OrdersList, Superseding } from './schemas.js';

export function ordersApi(client: ApiClient) {
  return {
    /** Every saved order for the district: verdict-eligible `orders` and informational `knownLeads`. */
    districtOrders: (districtCode = 'UP-LKO', init?: RequestInit) => client.apiFetch(`/districts/${encodeURIComponent(districtCode)}/orders`, OrdersList, init),
    /** One saved order (API 4.2), for the order detail page. */
    order: (orderId: string, init?: RequestInit) => client.apiFetch(`/orders/${encodeURIComponent(orderId)}`, OrderPublic, init),
    /** Saved orders that record a relation to this one (API 4.4). */
    superseding: (orderId: string, init?: RequestInit) => client.apiFetch(`/orders/${encodeURIComponent(orderId)}/superseding`, Superseding, init),
  };
}
