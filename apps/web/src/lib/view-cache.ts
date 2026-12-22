import {
  getOcpOverview,
  getWebsiteAnalytics,
  listCustomers,
  listMembers,
  listOpportunities,
  listPipelines,
  listPublications,
  listRepairs,
  listTasks,
  listWebsiteConnections,
} from "./api";

/**
 * Lightweight business-scoped stale-while-revalidate view cache with in-flight
 * request deduplication and idle workspace prefetching.
 *
 * Keeps last-known data and selected UI state in memory so switching tabs
 * renders immediately on Frame 0 with zero layout snap, while background
 * refreshes keep data current.
 *
 * Always cleared on business switch, organisation switch, and sign-out.
 */
const store = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();
let generation = 0;

function cacheKey(businessId: string, key: string): string {
  return `${businessId}:${key}`;
}

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string };

export function getViewCache<T>(businessId: string, key: string): T | undefined {
  return store.get(cacheKey(businessId, key)) as T | undefined;
}

export function setViewCache<T>(businessId: string, key: string, value: T): void {
  store.set(cacheKey(businessId, key), value);
}

export function clearViewCache(): void {
  generation += 1;
  store.clear();
  inflight.clear();
}

export function invalidateViewCache(businessId: string, keyPrefix?: string): void {
  const prefix = keyPrefix ? `${businessId}:${keyPrefix}` : `${businessId}:`;
  for (const key of store.keys()) {
    if (key.startsWith(prefix)) store.delete(key);
  }
  for (const key of inflight.keys()) {
    if (key.startsWith(prefix)) inflight.delete(key);
  }
}

/**
 * Deduplicates concurrent in-flight calls for the same business-scoped key and
 * caches the resolved value if the cache generation has not changed.
 */
export function fetchCached<T>(
  businessId: string,
  key: string,
  fetcher: () => Promise<T>,
  opts?: { shouldCache?: (val: T) => boolean; force?: boolean },
): Promise<T> {
  const fullKey = cacheKey(businessId, key);
  if (!opts?.force) {
    const existing = inflight.get(fullKey) as Promise<T> | undefined;
    if (existing) return existing;
  }
  const gen = generation;
  const promise = fetcher()
    .then((val) => {
      if (gen === generation && (opts?.shouldCache ? opts.shouldCache(val) : true)) {
        store.set(fullKey, val);
      }
      return val;
    })
    .finally(() => {
      if (inflight.get(fullKey) === promise) inflight.delete(fullKey);
    });
  inflight.set(fullKey, promise);
  return promise;
}

/**
 * Wraps an API call returning `{ ok, data } | { ok: false, ... }`:
 * - deduplicates concurrent in-flight calls for `(businessId, key)`
 * - stores unwrapped `res.data` (or `map(res.data)`) under `(businessId, key)` on `res.ok`
 * - returns the full `ApiResult<T>` to callers for normal error handling.
 */
export function fetchApiCached<T, C = T>(
  businessId: string,
  key: string,
  fetcher: () => Promise<ApiResult<T>>,
  opts?: { force?: boolean; map?: (data: T) => C },
): Promise<ApiResult<T>> {
  const fullKey = cacheKey(businessId, key);
  const reqKey = `req:${fullKey}`;
  if (!opts?.force) {
    const existing = inflight.get(reqKey) as Promise<ApiResult<T>> | undefined;
    if (existing) return existing;
  }
  const gen = generation;
  const promise = fetcher()
    .then((res) => {
      if (gen === generation && res.ok) {
        store.set(fullKey, opts?.map ? opts.map(res.data) : res.data);
      }
      return res;
    })
    .finally(() => {
      if (inflight.get(reqKey) === promise) inflight.delete(reqKey);
    });
  inflight.set(reqKey, promise);
  return promise;
}

/**
 * Warms primary workspace endpoints on idle right after app boot so switching
 * dock tabs hits Frame 0 immediately without waiting on network round trips.
 */
export function prefetchWorkspaceData(business: { id: string; modules: string[] }): void {
  const bid = business.id;
  const modules = business.modules;
  const hasCrm = modules.includes("crm");
  const hasSales = hasCrm && modules.includes("sales");
  const hasPublishing = modules.includes("publishing");
  const hasTasks = modules.includes("tasks");

  if (hasCrm) {
    if (getViewCache(bid, "customers") === undefined) {
      void fetchApiCached(bid, "customers", listCustomers, {
        map: (d) => d.customers,
      }).catch(() => {});
    }
    if (getViewCache(bid, "overview:website:30") === undefined) {
      void fetchApiCached(bid, "overview:website:30", () => getWebsiteAnalytics(30)).catch(() => {});
    }
    const ovKey = "ocp:overview:30:all:all:all:";
    if (getViewCache(bid, ovKey) === undefined) {
      void fetchApiCached(bid, ovKey, () =>
        getOcpOverview({ days: 30, device: "all", channel: "all" }),
      ).catch(() => {});
    }
  }

  if (hasSales) {
    const needPipelines = getViewCache(bid, "jobs:pipelines") === undefined;
    const needOpps = getViewCache(bid, "jobs:allOpps") === undefined;
    if (needPipelines || needOpps) {
      const pReq = needPipelines
        ? fetchApiCached(bid, "jobs:pipelines", listPipelines, { map: (d) => d.pipelines })
        : Promise.resolve(null);
      const oReq = needOpps
        ? fetchApiCached(bid, "jobs:allOpps", () => listOpportunities({}), {
            map: (d) => d.opportunities,
          })
        : Promise.resolve(null);
      void Promise.all([pReq, oReq])
        .then(([pRes, oRes]) => {
          const pipelines = pRes && pRes.ok ? pRes.data.pipelines : getViewCache<Array<{ id: string }>>(bid, "jobs:pipelines");
          const allOpps = oRes && oRes.ok ? oRes.data.opportunities : getViewCache<Array<{ pipelineId: string }>>(bid, "jobs:allOpps");
          const first = pipelines?.[0];
          if (first && allOpps && getViewCache(bid, `jobs:opps:${first.id}`) === undefined) {
            setViewCache(
              bid,
              `jobs:opps:${first.id}`,
              allOpps.filter((o) => o.pipelineId === first.id),
            );
          }
        })
        .catch(() => {});
    }
  }

  if (hasPublishing) {
    if (getViewCache(bid, "publishing:repairs") === undefined) {
      void fetchApiCached(bid, "publishing:repairs", listRepairs, {
        map: (d) => d.repairs,
      }).catch(() => {});
    }
    if (getViewCache(bid, "publishing:publications") === undefined) {
      void fetchApiCached(bid, "publishing:publications", listPublications, {
        map: (d) => d.publications,
      }).catch(() => {});
    }
    if (getViewCache(bid, "publishing:connections") === undefined) {
      void fetchApiCached(bid, "publishing:connections", listWebsiteConnections, {
        map: (d) => d.connections,
      }).catch(() => {});
    }
  }

  if (hasTasks) {
    if (getViewCache(bid, "tasks:me") === undefined) {
      void fetchApiCached(bid, "tasks:me", () => listTasks({ for: "me", done: true }), {
        map: (d) => d.tasks,
      }).catch(() => {});
    }
  }

  if (getViewCache(bid, "org:members") === undefined) {
    void fetchApiCached(bid, "org:members", listMembers, {
      map: (d) => d.members,
    }).catch(() => {});
  }
}
