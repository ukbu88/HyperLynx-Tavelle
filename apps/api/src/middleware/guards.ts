import type { AppVariables, BusinessTenantContext } from "../env.js";
import { can, type Permission } from "../modules/permissions/can.js";
import { requireSessionUser } from "./session.js";
import { hasModule, requireBusinessTenant } from "./tenant.js";

export type BusinessGuardResult =
  | { tenant: BusinessTenantContext }
  | { status: 400 | 401 | 403; body: { error: string; message?: string } };

export type ModuleRequirement = {
  key: string;
  message: string;
};

export type BusinessGuardOptions = {
  permission: Permission;
  modules?: readonly ModuleRequirement[];
  forbiddenMessage?: string;
};

/**
 * Shared guard for business-scoped staff routes:
 * session → active business → required module flags → role permission.
 */
export function guardBusiness(
  c: { get: <K extends keyof AppVariables>(key: K) => AppVariables[K] },
  opts: BusinessGuardOptions,
): BusinessGuardResult {
  if (!requireSessionUser(c)) {
    return { status: 401, body: { error: "unauthorized" } };
  }
  const tenant = requireBusinessTenant(c);
  if (!tenant) {
    return { status: 400, body: { error: "no_active_business" } };
  }
  if (opts.modules) {
    for (const mod of opts.modules) {
      if (!hasModule(tenant, mod.key)) {
        return {
          status: 403,
          body: { error: "module_disabled", message: mod.message },
        };
      }
    }
  }
  if (!can(tenant.role, opts.permission)) {
    return {
      status: 403,
      body: opts.forbiddenMessage
        ? { error: "forbidden", message: opts.forbiddenMessage }
        : { error: "forbidden" },
    };
  }
  return { tenant };
}
