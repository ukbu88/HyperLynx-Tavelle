import { Hono } from "hono";
import type { AppVariables, BusinessTenantContext, Env } from "../../../env.js";
import { getDb } from "../../../lib/db.js";
import { resolvePublicOrigin } from "../../../lib/origin.js";
import { guardBusiness, type BusinessGuardResult } from "../../../middleware/guards.js";
import { requireSessionUser } from "../../../middleware/session.js";
import type { Permission } from "../../permissions/can.js";
import { tellCustomer, type CustomerEvent } from "../notify.js";
import type { CustomerScope } from "../onboarding.js";
import { listAccountsForUser } from "../service.js";

export type PortalRouterEnv = { Bindings: Env; Variables: AppVariables };

export function createPortalRouter() {
  return new Hono<PortalRouterEnv>();
}

export const CHECKLIST = { portal: false } as const;

export const sectionOff = {
  error: "section_off",
  message: "This isn’t available in your portal.",
} as const;

export function scopeOf(tenant: BusinessTenantContext, clientId: string): CustomerScope {
  return { orgId: tenant.orgId, businessId: tenant.businessId, clientId };
}

export function acceptUrlFor(env: Env, requestUrl: string, rawToken: string) {
  const base = resolvePublicOrigin(env, requestUrl);
  return `${base}/portal/accept?token=${rawToken}`;
}

/**
 * Tells the customer about something that was just sent, after the response
 * has gone back, so a slow phone network never holds up the person sending.
 */
export function tellLater(
  c: {
    env: Env;
    req: { url: string; header: (name: string) => string | undefined };
    executionCtx: { waitUntil: (work: Promise<unknown>) => void };
  },
  scope: CustomerScope,
  event: CustomerEvent,
) {
  // The address people use to reach the app, which links in a notice are built on.
  const origin = resolvePublicOrigin(c.env, c.req.url);
  const work = tellCustomer(c.env, getDb(c.env), scope, event, origin);
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // No background context (tests): the work still runs, it just isn't waited for.
    void work;
  }
}

/**
 * Session + active business + Customers on + role permission, and (unless
 * `portal: false`) the Client portal feature on. The checklist is useful to
 * staff on its own, so it only needs Customers.
 */
export function staffGuard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  permission: Permission,
  opts: { portal: boolean } = { portal: true },
): BusinessGuardResult {
  const modules = [
    { key: "crm", message: "Customers is turned off for this business." },
    ...(opts.portal
      ? [{ key: "portal", message: "Client portal is turned off for this business." }]
      : []),
  ];
  return guardBusiness(c, { permission, modules });
}

/** Invoices and deposit actions: portal + financials + finance:manage. */
export function moneyGuard(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
): BusinessGuardResult {
  return guardBusiness(c, {
    permission: "finance:manage",
    modules: [
      { key: "crm", message: "Customers is turned off for this business." },
      { key: "portal", message: "Client portal is turned off for this business." },
      { key: "financials", message: "Finances is turned off for this business." },
    ],
    forbiddenMessage: "Only owners and admins can manage invoices.",
  });
}

export type CustomerCtx = {
  user: NonNullable<AppVariables["sessionUser"]>;
  scope: CustomerScope;
  personName: string;
};

/** Resolve customer portal account strictly from the active session. */
export async function customerGuard(c: {
  env: Env;
  get: <K extends keyof AppVariables>(key: K) => AppVariables[K];
  req: { param: (name: string) => string };
}): Promise<CustomerCtx | { status: 401 | 404; body: { error: string } }> {
  const user = requireSessionUser(c);
  if (!user) return { status: 401, body: { error: "unauthorized" } };
  const account = (await listAccountsForUser(getDb(c.env), user.id)).find(
    (a) => a.accessId === c.req.param("accessId"),
  );
  // Suspended, removed, another person's account or a made-up id all look the same.
  if (!account) return { status: 404, body: { error: "not_found" } };
  return {
    user,
    scope: { orgId: account.orgId, businessId: account.businessId, clientId: account.clientId },
    personName: account.personName,
  };
}

const messageProblems: Record<string, string> = {
  file_not_found: "That file isn’t on this customer’s account.",
  about_not_found: "What this message is about couldn’t be found.",
  already_linked: "This message has already been turned into something.",
  no_pipeline: "Add a pipeline first, then try again.",
  customer_not_found: "That customer couldn’t be found.",
};

export function messageProblemFor(code: string | undefined) {
  return code ? messageProblems[code] : undefined;
}
