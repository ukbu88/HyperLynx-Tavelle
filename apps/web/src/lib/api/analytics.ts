import type { WebsiteAnalyticsSummary } from "@tavelle/contracts";
import { api } from "./core";

export function getWebsiteAnalytics(days: 7 | 30 = 30) {
  return api<WebsiteAnalyticsSummary>(`/api/analytics/website?days=${days}`);
}

export function getAnalyticsKey(businessId: string) {
  return api<{ key: string | null }>(`/api/businesses/${businessId}/analytics-key`);
}

export function rotateAnalyticsKey(businessId: string) {
  return api<{ key: string }>(`/api/businesses/${businessId}/analytics-key/rotate`, {
    method: "POST",
    body: "{}",
  });
}

export function disableAnalyticsKey(businessId: string) {
  return api<{ key: null }>(`/api/businesses/${businessId}/analytics-key`, {
    method: "DELETE",
  });
}
