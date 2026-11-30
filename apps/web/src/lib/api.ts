import type {
  Business,
  BusinessKind,
  ClientNote,
  Contact,
  Customer,
  CustomerActivityItem,
  Member,
  MeResponse,
  CustomerFile,
  DocumentItem,
  DocumentView,
  CustomerJourney,
  CalendarEvent,
  CalendarItem,
  DocNode,
  Page,
  PageKind,
  PageSummary,
  Invoice,
  LockInResult,
  Message,
  MessageLinkKind,
  MessageRequestStatus,
  MessageSendInput,
  Direction,
  FinanceEntry,
  FinanceSummary,
  Frequency,
  Recurring,
  CustomerStep,
  OnboardingTemplate,
  Opportunity,
  OrgOverview,
  Pipeline,
  PendingInvite,
  PortalAccess,
  PortalHome,
  PortalMe,
  PortalSettings,
  Project,
  ProjectStatus,
  Signoff,
  Task,
  SignoffKind,
  WorkspaceNote,
} from "@tavelle/contracts";

/* How many reads are on their way back, so a page can wait for its data. */
let reads = 0;
const readListeners = new Set<() => void>();

export function pendingReads() {
  return reads;
}

/** Calls back whenever a read starts or finishes. Returns how to stop listening. */
export function onReadsChange(listener: () => void) {
  readListeners.add(listener);
  return () => {
    readListeners.delete(listener);
  };
}

function countRead(by: 1 | -1) {
  reads += by;
  for (const listener of readListeners) listener();
}

async function api<T>(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const reading = !init?.method || init.method.toUpperCase() === "GET";
  if (reading) countRead(1);
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: "include",
      headers: {
        "content-type": "application/json",
        ...(init?.headers ?? {}),
      },
      ...init,
    });
  } finally {
    if (reading) countRead(-1);
  }
  const body = (await res.json().catch(() => ({}))) as {
    error?: string;
    message?: string;
  };
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: body.message ?? body.error ?? `HTTP ${res.status}`,
    };
  }
  return { ok: true, data: body as T };
}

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

export function listCustomers() {
  return api<{ op: string; customers: Customer[] }>("/api/customers");
}

export function createCustomer(input: { name: string; status?: string }) {
  return api<{ op: string; customer: Customer }>("/api/customers", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export type CustomerDetailsInput = {
  name?: string;
  status?: string;
  legalName?: string | null;
  customerType?: "company" | "individual";
  abn?: string | null;
  industry?: string | null;
  website?: string | null;
  source?: string | null;
  ownerUserId?: string | null;
  billingAddress?: string | null;
  businessAddress?: string | null;
  tags?: string[];
};

export function updateCustomer(id: string, input: CustomerDetailsInput) {
  return api<{ op: string; customer: Customer }>(`/api/customers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function getCustomer(id: string) {
  return api<{ op: string; customer: Customer }>(`/api/customers/${id}`);
}

export function listContacts(customerId: string) {
  return api<{ op: string; contacts: Contact[] }>(
    `/api/customers/${customerId}/contacts`,
  );
}

export function createContact(input: {
  clientId: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
  isPrimary?: boolean;
}) {
  return api<{ op: string; contact: Contact }>("/api/contacts", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listClientNotes(customerId: string) {
  return api<{ op: string; notes: ClientNote[] }>(
    `/api/customers/${customerId}/notes`,
  );
}

export function createClientNote(input: {
  clientId: string;
  body: string;
  visibility?: "internal" | "customer";
}) {
  return api<{ op: string; note: ClientNote }>("/api/client-notes", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateContact(
  id: string,
  input: {
    name?: string;
    email?: string | null;
    phone?: string | null;
    role?: string | null;
    isPrimary?: boolean;
  },
) {
  return api<{ op: string; contact: Contact }>(`/api/contacts/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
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

export function setClientNoteVisibility(
  id: string,
  visibility: "internal" | "customer",
) {
  return api<{ op: string; note: ClientNote }>(`/api/client-notes/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ visibility }),
  });
}

/* ——— Customer accounts: staff control ——— */

export function listPortalAccess(customerId: string) {
  return api<{ op: string; access: PortalAccess[] }>(
    `/api/customers/${customerId}/portal`,
  );
}

export function invitePortalContact(customerId: string, contactId: string) {
  return api<{ op: string; access: PortalAccess; acceptUrl: string }>(
    `/api/customers/${customerId}/portal/invites`,
    { method: "POST", body: JSON.stringify({ contactId }) },
  );
}

export function resendPortalInvite(accessId: string) {
  return api<{ op: string; access: PortalAccess; acceptUrl: string }>(
    `/api/portal-access/${accessId}/resend`,
    { method: "POST", body: "{}" },
  );
}

export function setPortalAccessStatus(
  accessId: string,
  status: "active" | "suspended",
) {
  return api<{ op: string; access: PortalAccess }>(`/api/portal-access/${accessId}`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export function removePortalAccess(accessId: string) {
  return api<{ op: string; id: string }>(`/api/portal-access/${accessId}`, {
    method: "DELETE",
  });
}

export function previewPortal(customerId: string) {
  return api<{ op: string; home: PortalHome }>(
    `/api/customers/${customerId}/portal/preview`,
  );
}

/* ——— Customer accounts: the customer's own side ——— */

export function fetchPortalMe() {
  return api<PortalMe>("/api/portal/me");
}

export function fetchPortalHome(accessId: string) {
  return api<{ op: string; home: PortalHome }>(
    `/api/portal/accounts/${accessId}/home`,
  );
}

export function acceptPortalInvite(token: string) {
  return api<{ op: string; accessId: string }>("/api/portal/accept", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

/* ——— Checklist, templates, requests, portal settings (staff) ——— */

export function listOnboarding(customerId: string) {
  return api<{ op: string; steps: CustomerStep[] }>(
    `/api/customers/${customerId}/onboarding`,
  );
}

export function createStep(
  customerId: string,
  input: {
    title: string;
    assignee: "business" | "customer";
    kind: "check" | "upload" | "answer";
    customerVisible: boolean;
  },
) {
  return api<{ op: string; step: CustomerStep }>(
    `/api/customers/${customerId}/onboarding`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function updateStep(
  stepId: string,
  input: { title?: string; customerVisible?: boolean; status?: "open" | "done" },
) {
  return api<{ op: string; step: CustomerStep }>(`/api/customer-steps/${stepId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeStep(stepId: string) {
  return api<{ op: string; id: string }>(`/api/customer-steps/${stepId}`, {
    method: "DELETE",
  });
}

export function listTemplates() {
  return api<{ op: string; templates: OnboardingTemplate[] }>(
    "/api/onboarding-templates",
  );
}

export function saveTemplate(name: string, fromCustomerId: string) {
  return api<{ op: string; template: OnboardingTemplate }>("/api/onboarding-templates", {
    method: "POST",
    body: JSON.stringify({ name, fromCustomerId }),
  });
}

export function removeTemplate(id: string) {
  return api<{ op: string; id: string }>(`/api/onboarding-templates/${id}`, {
    method: "DELETE",
  });
}

export function applyTemplate(customerId: string, templateId: string) {
  return api<{ op: string; added: number }>(
    `/api/customers/${customerId}/onboarding/apply-template`,
    { method: "POST", body: JSON.stringify({ templateId }) },
  );
}

export function staffFileUrl(fileId: string) {
  return `/api/files/${fileId}/download`;
}

/* ——— Files and approvals (staff) ——— */

type UploadResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** Multipart upload: the browser sets the content type and boundary itself. */
async function upload<T>(path: string, form: FormData): Promise<UploadResult<T>> {
  const res = await fetch(path, { method: "POST", credentials: "include", body: form });
  const body = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (res.ok) return { ok: true, data: body };
  return { ok: false, error: body.message ?? body.error ?? `HTTP ${res.status}` };
}

export function listCustomerFiles(customerId: string) {
  return api<{ op: string; files: CustomerFile[] }>(`/api/customers/${customerId}/files`);
}

export function uploadCustomerFile(customerId: string, file: File, shared: boolean, projectId?: string | null) {
  const form = new FormData();
  form.append("file", file);
  form.append("shared", shared ? "1" : "0");
  if (projectId) form.append("projectId", projectId);
  return upload<{ op: string; file: CustomerFile }>(`/api/customers/${customerId}/files`, form);
}

export function setFileShared(fileId: string, sharedWithCustomer: boolean) {
  return api<{ op: string; file: CustomerFile }>(`/api/files/${fileId}`, {
    method: "PATCH",
    body: JSON.stringify({ sharedWithCustomer }),
  });
}

/** Put a customer's file on one of their projects, or take it off (null). */
export function setFileProject(fileId: string, projectId: string | null) {
  return api<{ op: string; file: CustomerFile }>(`/api/files/${fileId}`, {
    method: "PATCH",
    body: JSON.stringify({ projectId }),
  });
}

/** Opens an image or PDF in the browser; anything else downloads. */
export function staffFileViewUrl(fileId: string) {
  return `/api/files/${fileId}/view`;
}

/* ——— Documents ——— */

export function listDocuments(
  filter: { view?: DocumentView; customerId?: string; projectId?: string; q?: string } = {},
) {
  const params = new URLSearchParams();
  if (filter.view && filter.view !== "all") params.set("view", filter.view);
  if (filter.customerId) params.set("customerId", filter.customerId);
  if (filter.projectId) params.set("projectId", filter.projectId);
  if (filter.q) params.set("q", filter.q);
  const qs = params.toString();
  return api<{ op: string; documents: DocumentItem[] }>(`/api/documents${qs ? `?${qs}` : ""}`);
}

export function uploadLibraryFile(file: File) {
  const form = new FormData();
  form.append("file", file);
  return upload<{ op: string; document: DocumentItem }>(`/api/documents/library`, form);
}

export function removeLibraryFile(id: string) {
  return api<{ op: string; id: string }>(`/api/documents/library/${id}`, { method: "DELETE" });
}

/** Where a document downloads from, and where it previews. */
export function documentUrls(doc: Pick<DocumentItem, "id" | "source">) {
  return doc.source === "library"
    ? { download: `/api/documents/library/${doc.id}/download`, view: `/api/documents/library/${doc.id}/view` }
    : { download: staffFileUrl(doc.id), view: staffFileViewUrl(doc.id) };
}

export function removeCustomerFile(fileId: string) {
  return api<{ op: string; id: string }>(`/api/files/${fileId}`, { method: "DELETE" });
}

export function listSignoffs(customerId: string) {
  return api<{ op: string; signoffs: Signoff[] }>(`/api/customers/${customerId}/signoffs`);
}

export function createSignoff(
  customerId: string,
  input: {
    kind: SignoffKind;
    title: string;
    body?: string | null;
    linkUrl?: string | null;
    fileId?: string | null;
    /** Quotes only. */
    items?: Array<{ description: string; amountCents: number }>;
    gstIncluded?: boolean;
    validUntil?: string | null;
    opportunityId?: string | null;
    startProject?: boolean;
    /** Sending a new version of something sent before. */
    previousId?: string | null;
  },
) {
  return api<{ op: string; signoff: Signoff }>(`/api/customers/${customerId}/signoffs`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function withdrawSignoff(signoffId: string) {
  return api<{ op: string; id: string }>(`/api/signoffs/${signoffId}/withdraw`, {
    method: "POST",
    body: "{}",
  });
}

/* ——— The conversation with a customer ——— */

type MessageDraft = Pick<MessageSendInput, "fileId" | "about" | "asRequest"> & { body: string };

export function listMessages(customerId: string) {
  return api<{ op: string; messages: Message[] }>(`/api/customers/${customerId}/messages`);
}

export function sendMessage(customerId: string, input: MessageDraft) {
  return api<{ op: string; message: Message }>(`/api/customers/${customerId}/messages`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Make a message a change request, move it along, or (null) make it a plain message again. */
export function setMessageRequest(id: string, requestStatus: MessageRequestStatus | null) {
  return api<{ op: string; message: Message }>(`/api/messages/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ requestStatus }),
  });
}

export function turnMessageInto(id: string, kind: MessageLinkKind) {
  return api<{ op: string; message: Message }>(`/api/messages/${id}/turn-into`, {
    method: "POST",
    body: JSON.stringify({ kind }),
  });
}

/** For each customer: how many of their messages have had no answer. */
export function unansweredCounts(customerIds: string[]) {
  return api<{ counts: Record<string, number> }>(
    `/api/messages/unanswered-counts?ids=${customerIds.map(encodeURIComponent).join(",")}`,
  );
}

export function getPortalSettings(businessId: string) {
  return api<{ settings: PortalSettings }>(`/api/businesses/${businessId}/portal-settings`);
}

export function savePortalSettings(businessId: string, settings: PortalSettings) {
  return api<{ settings: PortalSettings }>(`/api/businesses/${businessId}/portal-settings`, {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/* ——— Customer actions in the portal ——— */

export function completePortalStep(accessId: string, stepId: string) {
  return api<{ op: string; id: string }>(
    `/api/portal/accounts/${accessId}/steps/${stepId}/complete`,
    { method: "POST", body: "{}" },
  );
}

/** Multipart upload: the browser sets the content type and boundary itself. */
export async function uploadPortalFile(
  accessId: string,
  stepId: string,
  file: File,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch(`/api/portal/accounts/${accessId}/steps/${stepId}/files`, {
    method: "POST",
    credentials: "include",
    body: form,
  });
  if (res.ok) return { ok: true };
  const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  return { ok: false, error: body.message ?? body.error ?? `HTTP ${res.status}` };
}

/** A file sent at any time, not tied to a checklist step. */
export function uploadPortalDocument(accessId: string, file: File) {
  const form = new FormData();
  form.append("file", file);
  return upload<{ op: string; id: string }>(`/api/portal/accounts/${accessId}/files`, form);
}

export function respondToSignoff(
  accessId: string,
  signoffId: string,
  input: { decision: "approve" | "changes"; note?: string; signedName?: string; agree?: boolean },
) {
  return api<{ op: string; id: string }>(
    `/api/portal/accounts/${accessId}/signoffs/${signoffId}/respond`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function portalFileUrl(accessId: string, fileId: string) {
  return `/api/portal/accounts/${accessId}/files/${fileId}`;
}

export function portalFileViewUrl(accessId: string, fileId: string) {
  return `/api/portal/accounts/${accessId}/files/${fileId}/view`;
}

export function sendPortalMessage(accessId: string, input: MessageDraft) {
  return api<{ op: string; id: string }>(`/api/portal/accounts/${accessId}/messages`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export type OpenRequest = {
  id: string;
  clientId: string;
  customerName: string;
  authorName: string;
  body: string;
  createdAt: string;
};

/** Customers whose last word in the conversation is still theirs. */
export function listOpenRequests() {
  return api<{ op: string; requests: OpenRequest[] }>("/api/messages/awaiting-reply");
}

/* ——— Relationship layer: history, and editing contacts and notes ——— */

export function listCustomerActivity(customerId: string) {
  return api<{ op: string; activity: CustomerActivityItem[] }>(
    `/api/customers/${customerId}/activity`,
  );
}

export function deleteContact(id: string) {
  return api<{ op: string; id: string }>(`/api/contacts/${id}`, { method: "DELETE" });
}

export function updateClientNote(id: string, body: string) {
  return api<{ op: string; note: ClientNote }>(`/api/client-notes/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ body }),
  });
}

export function deleteClientNote(id: string) {
  return api<{ op: string; id: string }>(`/api/client-notes/${id}`, { method: "DELETE" });
}

/* ——— Sales: pipelines and opportunities ——— */

export function listPipelines() {
  return api<{ op: string; pipelines: Pipeline[] }>("/api/pipelines");
}

export function createPipeline(name: string) {
  return api<{ op: string; pipeline: Pipeline }>("/api/pipelines", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function updatePipeline(
  id: string,
  input: { name?: string; stages?: Array<{ id?: string; name: string }> },
) {
  return api<{ op: string; pipeline: Pipeline }>(`/api/pipelines/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function listOpportunities(filter: { pipelineId?: string; customerId?: string }) {
  const qs = new URLSearchParams();
  if (filter.pipelineId) qs.set("pipelineId", filter.pipelineId);
  if (filter.customerId) qs.set("customerId", filter.customerId);
  return api<{ op: string; opportunities: Opportunity[] }>(`/api/opportunities?${qs}`);
}

export type OpportunityInput = {
  title?: string;
  valueCents?: number;
  ownerUserId?: string | null;
  expectedCloseDate?: string | null;
  nextFollowUp?: string | null;
  stageId?: string;
  status?: "open" | "won" | "lost";
  lostReason?: string | null;
};

export function createOpportunity(
  input: OpportunityInput & { clientId: string; pipelineId: string; title: string },
) {
  return api<{ op: string; opportunity: Opportunity }>("/api/opportunities", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateOpportunity(id: string, input: OpportunityInput) {
  return api<{ op: string; opportunity: Opportunity }>(`/api/opportunities/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function listOpportunityHistory(id: string) {
  return api<{ op: string; history: CustomerActivityItem[] }>(
    `/api/opportunities/${id}/history`,
  );
}

/* ——— Projects ——— */

export function listProjects(filter: { customerId?: string } = {}) {
  const qs = filter.customerId ? `?customerId=${encodeURIComponent(filter.customerId)}` : "";
  return api<{ op: string; projects: Project[] }>(`/api/projects${qs}`);
}

export function createProject(input: {
  customerId: string;
  name: string;
  summary?: string | null;
  dueDate?: string | null;
  customerVisible?: boolean;
  stages?: string[];
}) {
  return api<{ op: string; project: Project }>("/api/projects", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateProject(
  id: string,
  input: {
    name?: string;
    summary?: string | null;
    dueDate?: string | null;
    customerVisible?: boolean;
    status?: ProjectStatus;
    currentStageId?: string;
    stages?: { id?: string; name: string }[];
  },
) {
  return api<{ op: string; project: Project }>(`/api/projects/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeProject(id: string) {
  return api<{ op: string; id: string }>(`/api/projects/${id}`, { method: "DELETE" });
}

/* ——— Finances (owners and admins) ——— */

export type FinanceEntryInput = {
  date: string;
  direction: Direction;
  amountCents: number;
  gstIncluded: boolean;
  category: string;
  description: string;
  customerId: string | null;
  projectId: string | null;
};

export function listFinanceEntries(filter: { from?: string; to?: string; customerId?: string }) {
  const qs = new URLSearchParams();
  if (filter.from) qs.set("from", filter.from);
  if (filter.to) qs.set("to", filter.to);
  if (filter.customerId) qs.set("customerId", filter.customerId);
  return api<{ op: string; entries: FinanceEntry[] }>(`/api/finance/entries?${qs}`);
}

export function createFinanceEntry(input: FinanceEntryInput) {
  return api<{ op: string; entry: FinanceEntry }>("/api/finance/entries", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFinanceEntry(id: string, input: Partial<FinanceEntryInput>) {
  return api<{ op: string; entry: FinanceEntry }>(`/api/finance/entries/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeFinanceEntry(id: string) {
  return api<{ op: string; id: string }>(`/api/finance/entries/${id}`, { method: "DELETE" });
}

export type RecurringInput = {
  name: string;
  direction: Direction;
  amountCents: number;
  gstIncluded: boolean;
  category: string;
  frequency: Frequency;
  nextDue: string;
  customerId: string | null;
};

export function listRecurring() {
  return api<{ op: string; recurring: Recurring[] }>("/api/finance/recurring");
}

export function createRecurring(input: RecurringInput) {
  return api<{ op: string; recurring: Recurring }>("/api/finance/recurring", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateRecurring(id: string, input: Partial<RecurringInput> & { active?: boolean }) {
  return api<{ op: string; recurring: Recurring }>(`/api/finance/recurring/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeRecurring(id: string) {
  return api<{ op: string; id: string }>(`/api/finance/recurring/${id}`, { method: "DELETE" });
}

export function recordRecurring(id: string, input: { date: string; amountCents?: number }) {
  return api<{ op: string; entry: FinanceEntry; nextDue: string }>(
    `/api/finance/recurring/${id}/record`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

/** `today` is the viewer's own date, so "this month" matches their calendar. */
export function getFinanceSummary(today: string, months = 6) {
  return api<{ op: string; summary: FinanceSummary }>(
    `/api/finance/summary?today=${today}&months=${months}`,
  );
}

/* ——— What is waiting, across the business ——— */

export type WaitingSignoff = {
  id: string;
  clientId: string;
  customerName: string;
  kind: string;
  title: string;
  note: string | null;
  createdAt: string;
  respondedAt: string | null;
};

/** An unpaid invoice. Only owners and admins are sent any. */
export type WaitingInvoice = {
  id: string;
  clientId: string;
  customerName: string;
  number: string;
  title: string;
  amountCents: number;
  dueOn: string;
  claimedPaidAt: string | null;
};

export function getWaiting() {
  return api<{
    withCustomer: WaitingSignoff[];
    changesRequested: WaitingSignoff[];
    steps: Array<{ clientId: string; customerName: string; count: number }>;
    invoices: WaitingInvoice[];
    deposits: WaitingDeposit[];
    finals: WaitingFinal[];
  }>("/api/waiting");
}

/** A finished job with a balance still to invoice. Owners and admins only. */
export type WaitingFinal = {
  projectId: string;
  projectName: string;
  clientId: string;
  customerName: string;
  balanceCents: number;
};

/** A customer locked in whose deposit invoice hasn't been raised. Owners and admins only. */
export type WaitingDeposit = {
  clientId: string;
  customerName: string;
  depositCents: number;
  lockedInAt: string | null;
};

/* ——— The customer's path: a new lead, and locking one in ——— */

export function addLead(input: {
  name: string;
  contactName?: string;
  phone?: string;
  email?: string;
  wants?: string;
  valueCents?: number;
  nextFollowUp?: string | null;
  source?: string;
  note?: string;
}) {
  return api<{ op: string; customerId: string; opportunityId: string | null }>("/api/leads", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getJourney(customerId: string) {
  return api<{ journey: CustomerJourney }>(`/api/customers/${customerId}/journey`);
}

export function lockInCustomer(
  customerId: string,
  input: {
    valueCents: number;
    depositPercent: number;
    opportunityId?: string | null;
    inviteContactId?: string | null;
    templateId?: string | null;
    agreement?: { title: string; terms: string; fileId?: string | null } | null;
    projectName?: string | null;
  },
) {
  return api<{ op: string; result: LockInResult; inviteUrl: string | null }>(
    `/api/customers/${customerId}/lock-in`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

/** A customer's written reply to a setup step that asks a question. */
export function answerPortalStep(accessId: string, stepId: string, answer: string) {
  return api<{ op: string; id: string }>(
    `/api/portal/accounts/${accessId}/steps/${stepId}/answer`,
    { method: "POST", body: JSON.stringify({ answer }) },
  );
}

/** The deposit prompt isn't needed: it was invoiced elsewhere, or waived. */
export function markDepositDone(customerId: string) {
  return api<{ op: string }>(`/api/customers/${customerId}/deposit/done`, {
    method: "POST",
    body: "{}",
  });
}

/* ——— Invoices a customer can see and pay ——— */

export function listInvoices(customerId: string) {
  return api<{ op: string; invoices: Invoice[] }>(`/api/customers/${customerId}/invoices`);
}

export function addInvoice(
  customerId: string,
  input: {
    number: string;
    title: string;
    amountCents: number;
    gstIncluded: boolean;
    issuedOn: string;
    dueOn: string;
    fileId?: string | null;
  },
) {
  return api<{ op: string; invoice: Invoice }>(`/api/customers/${customerId}/invoices`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function setInvoiceStatus(
  id: string,
  input:
    | { status: "paid"; paidOn: string; recordInFinances: boolean; category?: string }
    | { status: "due" | "void" },
) {
  return api<{ op: string; invoice: Invoice }>(`/api/invoices/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeInvoice(id: string) {
  return api<{ op: string; id: string }>(`/api/invoices/${id}`, { method: "DELETE" });
}

/** The customer telling the business they have paid. */
export function sayInvoicePaid(accessId: string, invoiceId: string) {
  return api<{ op: string; id: string }>(
    `/api/portal/accounts/${accessId}/invoices/${invoiceId}/paid`,
    { method: "POST", body: "{}" },
  );
}

/* ——— Phone notifications ——— */

/** The key a browser needs to subscribe. Null when notifications aren't set up on the server. */
export function getPushKey() {
  return api<{ publicKey: string | null }>("/api/portal/push/key");
}

export function savePushSubscription(input: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}) {
  return api<{ ok: boolean }>("/api/portal/push/subscribe", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/* ——— Finishing a project: handed over, or kept on to manage ——— */

export function finishProject(
  id: string,
  input: {
    ending: "handover" | "managed";
    note: string;
    url?: string | null;
    fileIds: string[];
    plan?: { name: string; amountCents: number; frequency: Frequency; nextDue: string } | null;
  },
) {
  return api<{ op: string; planStarted: boolean; project: Project }>(`/api/projects/${id}/finish`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** The balance has been invoiced, or doesn't need to be. */
export function markFinalInvoiceDone(projectId: string) {
  return api<{ op: string }>(`/api/projects/${projectId}/final-invoice/done`, {
    method: "POST",
    body: "{}",
  });
}

/* ——— Tasks ——— */

export type TaskInput = {
  title?: string;
  notes?: string;
  dueDate?: string | null;
  assigneeUserId?: string | null;
  customerId?: string | null;
  projectId?: string | null;
  done?: boolean;
};

/** for "me" is mine and nobody's; leave it out for everyone's. */
export function listTasks(filter: { for?: "me"; customerId?: string; done?: boolean } = {}) {
  const qs = new URLSearchParams();
  if (filter.for) qs.set("for", filter.for);
  if (filter.customerId) qs.set("customerId", filter.customerId);
  if (filter.done) qs.set("done", "1");
  return api<{ op: string; tasks: Task[] }>(`/api/tasks?${qs}`);
}

export function createTask(input: TaskInput & { title: string }) {
  return api<{ op: string; task: Task }>("/api/tasks", { method: "POST", body: JSON.stringify(input) });
}

export function updateTask(id: string, input: TaskInput) {
  return api<{ op: string; task: Task }>(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function removeTask(id: string) {
  return api<{ op: string; id: string }>(`/api/tasks/${id}`, { method: "DELETE" });
}

/* ——— Calendar ——— */

export type EventInput = {
  title?: string;
  notes?: string;
  day?: string;
  startTime?: string | null;
  endTime?: string | null;
  place?: string | null;
  customerId?: string | null;
  projectId?: string | null;
  customerVisible?: boolean;
};

/** Everything dated between two days, inclusive. Two months at most. */
export function getCalendar(from: string, to: string) {
  return api<{ op: string; items: CalendarItem[] }>(`/api/calendar?from=${from}&to=${to}`);
}

export function getCalendarEvent(id: string) {
  return api<{ event: CalendarEvent }>(`/api/calendar/events/${id}`);
}

export function createCalendarEvent(input: EventInput & { title: string; day: string }) {
  return api<{ op: string; event: CalendarEvent }>("/api/calendar/events", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateCalendarEvent(id: string, input: EventInput) {
  return api<{ op: string; event: CalendarEvent }>(`/api/calendar/events/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeCalendarEvent(id: string) {
  return api<{ op: string; id: string }>(`/api/calendar/events/${id}`, { method: "DELETE" });
}

/* ——— Pages ——— */

export function listPages(filter: { kind?: PageKind; customerId?: string; projectId?: string; top?: boolean; q?: string } = {}) {
  const qs = new URLSearchParams();
  if (filter.kind) qs.set("kind", filter.kind);
  if (filter.customerId) qs.set("customerId", filter.customerId);
  if (filter.projectId) qs.set("projectId", filter.projectId);
  if (filter.top) qs.set("top", "1");
  if (filter.q) qs.set("q", filter.q);
  return api<{ op: string; pages: PageSummary[] }>(`/api/pages?${qs}`);
}

export function getPage(id: string) {
  return api<{ page: Page }>(`/api/pages/${id}`);
}

export function createPage(input: {
  title?: string;
  kind?: PageKind;
  parentId?: string | null;
  customerId?: string | null;
  projectId?: string | null;
  eventId?: string | null;
}) {
  return api<{ op: string; page: Page }>("/api/pages", { method: "POST", body: JSON.stringify(input) });
}

export function updatePage(
  id: string,
  input: {
    title?: string;
    kind?: PageKind;
    content?: DocNode;
    parentId?: string | null;
    customerId?: string | null;
    projectId?: string | null;
  },
) {
  return api<{ op: string; page: Page }>(`/api/pages/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

/** Open checklist items on the page become tasks. */
export function makePageTasks(id: string) {
  return api<{ op: string; made: number; page: Page }>(`/api/pages/${id}/tasks`, { method: "POST", body: "{}" });
}

export function archivePage(id: string) {
  return api<{ op: string; id: string }>(`/api/pages/${id}`, { method: "DELETE" });
}
