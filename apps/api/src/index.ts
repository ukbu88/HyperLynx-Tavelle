import { Hono } from "hono";
import type { AppVariables, Env } from "./env.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
import { securityHeadersMiddleware } from "./middleware/security-headers.js";
import { createRateLimiter } from "./middleware/rate-limit.js";
import { sessionMiddleware } from "./middleware/session.js";
import { devSessionPayload, isDevAuthBypass } from "./middleware/dev-auth.js";
import { tenantMiddleware } from "./middleware/tenant.js";
import { createAuth } from "./modules/identity/auth.js";
import { healthRoutes } from "./modules/health/routes.js";
import { orgRoutes } from "./modules/orgs/routes.js";
import { membershipRoutes } from "./modules/memberships/routes.js";
import { noteRoutes } from "./modules/notes/routes.js";
import { crmRoutes } from "./modules/crm/routes.js";
import { businessRoutes } from "./modules/businesses/routes.js";
import { seedRoutes } from "./modules/seed/routes.js";
import { portalRoutes } from "./modules/portal/routes.js";
import { salesRoutes } from "./modules/sales/routes.js";
import { projectRoutes } from "./modules/projects/routes.js";
import { financeRoutes } from "./modules/finance/routes.js";
import { taskRoutes } from "./modules/tasks/routes.js";
import { calendarRoutes } from "./modules/calendar/routes.js";
import { pageRoutes } from "./modules/pages/routes.js";
import { getDb, pruneExpiredRateLimits } from "./lib/db.js";
import { processUnseenMessageNudges } from "./modules/portal/message-nudges.js";
import { documentRoutes } from "./modules/documents/routes.js";
import { intelligenceRoutes } from "./modules/intelligence/routes.js";
import { processAgentWatcher } from "./modules/intelligence/watcher.js";
import { publishingRoutes } from "./modules/publishing/routes.js";
import { processScheduledPublications } from "./modules/publishing/connector.js";
import { mockWebsiteRoutes } from "./modules/publishing/mock-receiver.js";
import { analyticsRoutes } from "./modules/analytics/routes.js";
import { outreachRoutes } from "./modules/outreach/routes.js";
import { ocpRegistryRoutes } from "./ocp/registry/routes.js";
import { ocpIngestRoutes } from "./ocp/ingest/routes.js";
import { ocpObservabilityRoutes } from "./ocp/observability/routes.js";
import { ocpMonitoringRoutes } from "./ocp/monitoring/routes.js";
import { ocpLifecycleRoutes } from "./ocp/lifecycle/routes.js";
import { processOcpMonitoringCron } from "./ocp/monitoring/service.js";
import { pruneExpiredOcpRawEvents } from "./ocp/ingest/service.js";
import { pruneExpiredHandshakeReplays } from "./ocp/registry/service.js";

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.use("*", requestIdMiddleware);
app.use("*", securityHeadersMiddleware);
app.use("/api/*", sessionMiddleware);
app.use("/api/*", tenantMiddleware);

app.use(
  "/api/auth/*",
  createRateLimiter({ bucket: "auth", limit: 20, windowSeconds: 60, methods: ["POST"] }),
);
app.use(
  "/api/public/*",
  createRateLimiter({ bucket: "public", limit: 30, windowSeconds: 60 }),
);
app.use(
  "/api/inbound/*",
  createRateLimiter({ bucket: "inbound", limit: 20, windowSeconds: 60, methods: ["POST"] }),
);
app.use(
  "/api/collect/*",
  createRateLimiter({ bucket: "collect", limit: 120, windowSeconds: 60, methods: ["POST"] }),
);
app.use(
  "/api/ocp/v1/events/*",
  createRateLimiter({ bucket: "ocp_ingest", limit: 240, windowSeconds: 60, methods: ["POST"] }),
);
app.use(
  "/api/ocp/v1/handshake",
  createRateLimiter({ bucket: "ocp_handshake", limit: 30, windowSeconds: 60, methods: ["POST"] }),
);
app.use(
  "/api/intelligence/turn*",
  createRateLimiter({
    bucket: "intelligence",
    limit: 20,
    windowSeconds: 60,
    keyBy: "user",
    methods: ["POST"],
  }),
);

// Local dev bypass: tell the SPA's auth client it has a session (see middleware/dev-auth.ts).
app.get("/api/auth/get-session", async (c, next) => {
  const user = c.get("sessionUser");
  if (!user || !isDevAuthBypass(c.env, c.req.url)) return next();
  return c.json(devSessionPayload(user));
});

app.all("/api/auth/*", (c) => {
  const auth = createAuth(c.env);
  return auth.handler(c.req.raw);
});

app.route("/api", healthRoutes);
app.route("/api", orgRoutes);
app.route("/api", membershipRoutes);
app.route("/api", noteRoutes);
app.route("/api", businessRoutes);
app.route("/api", crmRoutes);
app.route("/api", portalRoutes);
app.route("/api", salesRoutes);
app.route("/api", projectRoutes);
app.route("/api", financeRoutes);
app.route("/api", taskRoutes);
app.route("/api", calendarRoutes);
app.route("/api", pageRoutes);
app.route("/api", documentRoutes);
app.route("/api", intelligenceRoutes);
app.route("/api", publishingRoutes);
app.route("/api", mockWebsiteRoutes);
app.route("/api", analyticsRoutes);
app.route("/api", outreachRoutes);
app.route("/api", ocpRegistryRoutes);
app.route("/api", ocpIngestRoutes);
app.route("/api", ocpObservabilityRoutes);
app.route("/api", ocpMonitoringRoutes);
app.route("/api", ocpLifecycleRoutes);
app.route("/api", seedRoutes);

app.notFound(async (c) => {
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "not_found" }, 404);
  }
  if (!c.env.ASSETS) {
    return c.json({ error: "not_found" }, 404);
  }
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const wantsAppManifest =
    c.req.path === "/app" ||
    c.req.path.startsWith("/app/") ||
    c.req.path === "/capture" ||
    c.req.path.startsWith("/capture/");
  const contentType = res.headers.get("content-type") ?? "";
  if (wantsAppManifest && contentType.includes("text/html")) {
    const html = (await res.text()).replace(
      'href="/portal.webmanifest"',
      'href="/app.webmanifest"',
    );
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    return new Response(html, {
      status: res.status,
      statusText: res.statusText,
      headers,
    });
  }
  return res;
});

app.onError((err, c) => {
  console.error("unhandled", c.get("requestId"), err);
  return c.json({ error: "internal_error", requestId: c.get("requestId") }, 500);
});

export { app };

export default {
  fetch: app.fetch,
  scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    const db = getDb(env);
    ctx.waitUntil(
      Promise.all([
        processUnseenMessageNudges(env, db),
        processScheduledPublications(env, db),
        processAgentWatcher(env, db),
        processOcpMonitoringCron(env, db),
        pruneExpiredOcpRawEvents(db),
        pruneExpiredHandshakeReplays(db),
        pruneExpiredRateLimits(db),
      ]),
    );
  },
};
