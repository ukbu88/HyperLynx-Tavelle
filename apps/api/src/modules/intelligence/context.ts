import { and, eq, isNull } from "drizzle-orm";
import { businesses, clients, organisations, pages, type TavelleDb } from "@tavelle/db";
import type {
  AgentMemory,
  AgentReminder,
  Permission,
  StaffRole,
  UiContextSnapshot,
} from "@tavelle/contracts";
import { ROLE_PERMISSIONS } from "@tavelle/contracts";
import type { AppSessionUser, BusinessTenantContext } from "../../env.js";
import { listUserMemories } from "./memory.js";
import { listReminders } from "./reminders.js";

export type ResolvedIntelligenceContext = {
  orgId: string;
  orgName: string;
  businessId: string;
  businessName: string;
  businessKind: string;
  enabledModules: readonly string[];
  user: AppSessionUser;
  role: StaffRole;
  membershipId?: string;
  permissions: readonly Permission[];
  today: string;
  ui: UiContextSnapshot;
  activeTab: string | null;
  activeFilter: string | null;
  focusedRecord: string | null;
  activeCustomer: { id: string; name: string; status: string } | null;
  activePage: { id: string; title: string; kind: string } | null;
  memories: AgentMemory[];
  upcomingReminders: AgentReminder[];
};

/** Extract entity IDs from Tavelle workspace URLs when not explicitly supplied. */
export function inferUiIds(ui?: UiContextSnapshot): {
  customerId: string | null;
  pageId: string | null;
} {
  if (!ui?.pathname) return { customerId: null, pageId: null };
  const custMatch = ui.pathname.match(/^\/app\/customers\/([^/?#]+)/);
  const pageMatch = ui.pathname.match(/^\/app\/pages\/([^/?#]+)/);
  const previewMatch =
    ui.pathname === "/portal" && ui.search
      ? new URLSearchParams(ui.search).get("preview")
      : null;
  return {
    customerId: ui.customerId ?? custMatch?.[1] ?? previewMatch ?? null,
    pageId: ui.pageId ?? pageMatch?.[1] ?? null,
  };
}

/**
 * Resolves verified server-side workspace, permissions, and active UI entities
 * so natural-language questions automatically understand who/what is on screen.
 */
export async function resolveIntelligenceContext(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  user: AppSessionUser,
  ui?: UiContextSnapshot,
): Promise<ResolvedIntelligenceContext | null> {
  const [org, biz] = await Promise.all([
    db.select().from(organisations).where(eq(organisations.id, tenant.orgId)).get(),
    db
      .select()
      .from(businesses)
      .where(and(eq(businesses.id, tenant.businessId), eq(businesses.orgId, tenant.orgId)))
      .get(),
  ]);
  if (!org || !biz) return null;

  const { customerId, pageId } = inferUiIds(ui);

  const [activeCustomer, activePage, memories, upcomingReminders] = await Promise.all([
    customerId && tenant.modules.includes("crm")
      ? db
          .select({ id: clients.id, name: clients.name, status: clients.status })
          .from(clients)
          .where(
            and(
              eq(clients.id, customerId),
              eq(clients.orgId, tenant.orgId),
              eq(clients.businessId, tenant.businessId),
              isNull(clients.deletedAt),
            ),
          )
          .get()
      : Promise.resolve(undefined),
    pageId && tenant.modules.includes("pages")
      ? db
          .select({ id: pages.id, title: pages.title, kind: pages.kind })
          .from(pages)
          .where(
            and(
              eq(pages.id, pageId),
              eq(pages.orgId, tenant.orgId),
              eq(pages.businessId, tenant.businessId),
              isNull(pages.archivedAt),
            ),
          )
          .get()
      : Promise.resolve(undefined),
    listUserMemories(db, {
      orgId: tenant.orgId,
      userId: user.id,
      businessId: tenant.businessId,
      limit: 30,
    }),
    listReminders(db, {
      orgId: tenant.orgId,
      businessId: tenant.businessId,
      userId: user.id,
      status: "open",
      limit: 8,
    }),
  ]);

  const activeTab =
    ui?.activeTab ?? (ui?.search ? new URLSearchParams(ui.search).get("tab") : null);
  const activeFilter = ui?.activeFilter ?? null;
  const focusedRecord = ui?.focusedRecord ?? null;

  return {
    orgId: org.id,
    orgName: org.name,
    businessId: biz.id,
    businessName: biz.name,
    businessKind: biz.kind,
    enabledModules: tenant.modules,
    user,
    role: tenant.role,
    membershipId: tenant.membershipId,
    permissions: ROLE_PERMISSIONS[tenant.role],
    today: new Date().toISOString().slice(0, 10),
    ui: ui ?? { pathname: "/app", env: "business" },
    activeTab,
    activeFilter,
    focusedRecord,
    activeCustomer: activeCustomer ?? null,
    activePage: activePage ?? null,
    memories,
    upcomingReminders,
  };
}
