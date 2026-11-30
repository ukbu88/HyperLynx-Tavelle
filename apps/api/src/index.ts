import { Hono } from "hono";
import type { AppVariables, Env } from "./env.js";
import { requestIdMiddleware } from "./middleware/request-id.js";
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
import { documentRoutes } from "./modules/documents/routes.js";

const app = new Hono<{ Bindings: Env; Variables: AppVariables }>();

app.use("*", requestIdMiddleware);
app.use("/api/*", sessionMiddleware);
app.use("/api/*", tenantMiddleware);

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
app.route("/api", seedRoutes);

app.notFound((c) => {
  if (c.req.path.startsWith("/api/")) {
    return c.json({ error: "not_found" }, 404);
  }
  return c.env.ASSETS
    ? c.env.ASSETS.fetch(c.req.raw)
    : c.json({ error: "not_found" }, 404);
});

app.onError((err, c) => {
  console.error("unhandled", c.get("requestId"), err);
  return c.json({ error: "internal_error", requestId: c.get("requestId") }, 500);
});

export default app;
