import type {
  Business,
  BusinessKind,
  Member,
  MeResponse,
  OrgOverview,
  PendingInvite,
  WorkspaceNote,
} from "@tavelle/contracts";
import { api } from "./core";

export function fetchMe() {
  return api<MeResponse>("/api/me");
}

export function switchOrg(orgId: string) {
  return api<{ activeOrgId: string; activeBusinessId: string | null; role: string }>(
    "/api/orgs/switch",
    {
      method: "POST",
      body: JSON.stringify({ orgId }),
    },
  );
}

export function switchBusiness(businessId: string) {
  return api<{
    op: string;
    activeBusinessId: string;
    business: { id: string; name: string; slug: string };
  }>("/api/businesses/switch", {
    method: "POST",
    body: JSON.stringify({ businessId }),
  });
}

export function listBusinesses() {
  return api<{
    op: string;
    businesses: Array<{
      id: string;
      orgId: string;
      name: string;
      slug: string;
      status: string;
      createdAt: string;
    }>;
    activeBusinessId: string | null;
  }>("/api/businesses");
}

export function createOrg(input: {
  name: string;
  slug: string;
  displayName?: string;
}) {
  return api<{ orgId: string }>("/api/orgs", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function inviteStaff(input: { email: string; role: string }) {
  return api<{
    id: string;
    email: string;
    role: string;
    acceptUrl: string;
    expiresAt: string;
  }>("/api/invites", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function acceptInvite(token: string) {
  return api<{ orgId: string; orgName: string | null; role: string }>(
    "/api/invites/accept",
    {
      method: "POST",
      body: JSON.stringify({ token }),
    },
  );
}

export function seedDemoOrgs() {
  return api<{
    orgIds: string[];
    count: number;
    hyperlynx?: {
      orgId: string;
      businesses: Array<{ id: string; name: string; slug: string }>;
    };
  }>("/api/seed/demo-orgs", {
    method: "POST",
    body: "{}",
  });
}

export function seedHyperlynx() {
  return api<{
    orgId: string;
    businesses: Array<{ id: string; name: string; slug: string }>;
    activeBusinessId: string | null;
    message: string;
  }>("/api/seed/hyperlynx", {
    method: "POST",
    body: "{}",
  });
}

export function listNotes() {
  return api<{ notes: WorkspaceNote[] }>("/api/notes");
}

export function createNote(body: string) {
  return api<WorkspaceNote>("/api/notes", {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

export function getBusinessModules(businessId: string) {
  return api<{
    op: string;
    modules: Array<{ moduleKey: string; enabled: boolean }>;
  }>(`/api/businesses/${businessId}/modules`);
}

/* ——— Organisation management ——— */

export function getOrgOverview() {
  return api<OrgOverview>("/api/org/overview");
}

export function createBusiness(input: {
  name: string;
  kind: BusinessKind;
  modules: string[];
}) {
  return api<{ op: string; business: Business }>("/api/businesses", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateBusiness(
  id: string,
  input: { name?: string; kind?: BusinessKind; status?: "active" | "archived" },
) {
  return api<{ op: string; business: Business }>(`/api/businesses/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function configureBusinessModules(
  id: string,
  modules: Record<string, boolean>,
) {
  return api<{ op: string; business: Business }>(`/api/businesses/${id}/modules`, {
    method: "PUT",
    body: JSON.stringify({ modules }),
  });
}

export function listMembers() {
  return api<{ op: string; members: Member[]; invites: PendingInvite[] }>(
    "/api/members",
  );
}

export function updateMemberRole(id: string, role: "admin" | "member" | "viewer") {
  return api<{ op: string; id: string; role: string }>(`/api/members/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ role }),
  });
}

export function updateMemberBusinesses(id: string, businessIds: string[]) {
  return api<{ op: string; id: string; businessIds: string[] }>(
    `/api/members/${id}/businesses`,
    {
      method: "PUT",
      body: JSON.stringify({ businessIds }),
    },
  );
}

export function getLeadWebhook(businessId: string) {
  return api<{ token: string | null }>(`/api/businesses/${businessId}/lead-webhook`);
}

export function rotateLeadWebhook(businessId: string) {
  return api<{ token: string }>(`/api/businesses/${businessId}/lead-webhook/rotate`, {
    method: "POST",
    body: "{}",
  });
}

export function disableLeadWebhook(businessId: string) {
  return api<{ token: null }>(`/api/businesses/${businessId}/lead-webhook`, {
    method: "DELETE",
  });
}
