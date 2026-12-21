import type {
  AgreementParty,
  AgreementTemplate,
  AgreementTemplateCreateInput,
  CustomerFile,
  CustomerStep,
  Invoice,
  Message,
  MessageLinkKind,
  MessageRequestStatus,
  MessageSendInput,
  OnboardingTemplate,
  PortalAccess,
  PortalHome,
  PortalMe,
  PortalSettings,
  PublicAgreement,
  PublicQuote,
  Signoff,
  SignoffKind,
} from "@tavelle/contracts";
import { api, upload } from "./core";

/* ——— Customer accounts: staff control ——— */

export function listPortalAccess(customerId: string) {
  return api<{ op: string; access: PortalAccess[] }>(
    `/api/customers/${customerId}/portal`,
  );
}

export function invitePortalContact(customerId: string, contactId: string) {
  return api<{ op: string; access: PortalAccess; acceptUrl: string; emailed?: boolean }>(
    `/api/customers/${customerId}/portal/invites`,
    { method: "POST", body: JSON.stringify({ contactId }) },
  );
}

export type ProvisionedCredentials = {
  op: string;
  access: PortalAccess;
  loginUrl: string;
  email: string;
  password: string | null;
  passwordSet?: boolean;
  businessName: string;
  emailed: boolean;
  texted: boolean;
};

export function provisionPortalAccount(
  customerId: string,
  input: {
    contactId?: string;
    name?: string;
    email?: string;
    phone?: string | null;
    password?: string;
    sendEmail?: boolean;
    sendSms?: boolean;
  },
) {
  return api<ProvisionedCredentials>(`/api/customers/${customerId}/portal/provision`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function resetPortalPassword(
  accessId: string,
  input: { password?: string; sendEmail?: boolean; sendSms?: boolean } = {},
) {
  return api<ProvisionedCredentials>(`/api/portal-access/${accessId}/reset-password`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function resendPortalInvite(accessId: string) {
  return api<{ op: string; access: PortalAccess; acceptUrl: string; emailed?: boolean }>(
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

export function getPortalSettings(businessId: string) {
  return api<{ settings: PortalSettings }>(`/api/businesses/${businessId}/portal-settings`);
}

export function savePortalSettings(businessId: string, settings: PortalSettings) {
  return api<{ settings: PortalSettings }>(`/api/businesses/${businessId}/portal-settings`, {
    method: "PUT",
    body: JSON.stringify(settings),
  });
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

/* ——— Checklist and templates (staff) ——— */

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

/* ——— Files and approvals (staff) ——— */

export function staffFileUrl(fileId: string) {
  return `/api/files/${fileId}/download`;
}

/** Opens an image or PDF in the browser; anything else downloads. */
export function staffFileViewUrl(fileId: string) {
  return `/api/files/${fileId}/view`;
}

export function listCustomerFiles(customerId: string) {
  return api<{ op: string; files: CustomerFile[] }>(`/api/customers/${customerId}/files`);
}

export function uploadCustomerFile(
  customerId: string,
  file: File,
  shared: boolean,
  projectId?: string | null,
) {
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
    /** Send a structured signable agreement from a template. */
    agreementTemplateId?: string | null;
  },
) {
  return api<{ op: string; signoff: Signoff }>(`/api/customers/${customerId}/signoffs`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/* ——— Reusable agreement templates ——— */

export function listAgreementTemplates() {
  return api<{ templates: AgreementTemplate[] }>("/api/agreement-templates");
}

export function createAgreementTemplate(input: AgreementTemplateCreateInput) {
  return api<{ template: AgreementTemplate }>("/api/agreement-templates", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAgreementTemplate(id: string, input: AgreementTemplateCreateInput) {
  return api<{ template: AgreementTemplate }>(`/api/agreement-templates/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function removeAgreementTemplate(id: string) {
  return api<{ id: string }>(`/api/agreement-templates/${id}`, {
    method: "DELETE",
  });
}

/* ——— Public agreement signing links ——— */

export function fetchPublicAgreement(token: string) {
  return api<{ agreement: PublicAgreement }>(`/api/public/agreements/${encodeURIComponent(token)}`);
}

export function respondToPublicAgreement(
  token: string,
  input: {
    decision: "approve" | "changes";
    note?: string;
    signedName?: string;
    agree?: boolean;
    clientDetails?: Partial<AgreementParty>;
    signatureDataUrl?: string;
  },
) {
  return api<{ op: string; id: string; fileId: string | null; fileName: string | null }>(
    `/api/public/agreements/${encodeURIComponent(token)}/respond`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function publicAgreementFileUrl(token: string, view = false) {
  return `/api/public/agreements/${encodeURIComponent(token)}/file${view ? "?view=1" : ""}`;
}

export function withdrawSignoff(signoffId: string) {
  return api<{ op: string; id: string }>(`/api/signoffs/${signoffId}/withdraw`, {
    method: "POST",
    body: "{}",
  });
}

export function ensureQuoteShareLink(signoffId: string) {
  return api<{ publicToken: string }>(`/api/signoffs/${signoffId}/share-link`, {
    method: "POST",
    body: "{}",
  });
}

export function fetchPublicQuote(token: string) {
  return api<{ quote: PublicQuote }>(`/api/public/quotes/${encodeURIComponent(token)}`);
}

export function respondToPublicQuote(
  token: string,
  input: { decision: "approve" | "changes"; note?: string; signedName?: string; agree?: boolean },
) {
  return api<{ op: string; id: string }>(`/api/public/quotes/${encodeURIComponent(token)}/respond`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function publicQuoteFileUrl(token: string) {
  return `/api/public/quotes/${encodeURIComponent(token)}/file`;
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

/* ——— Customer actions in the portal ——— */

export function completePortalStep(accessId: string, stepId: string) {
  return api<{ op: string; id: string }>(
    `/api/portal/accounts/${accessId}/steps/${stepId}/complete`,
    { method: "POST", body: "{}" },
  );
}

/** A customer's written reply to a setup step that asks a question. */
export function answerPortalStep(accessId: string, stepId: string, answer: string) {
  return api<{ op: string; id: string }>(
    `/api/portal/accounts/${accessId}/steps/${stepId}/answer`,
    { method: "POST", body: JSON.stringify({ answer }) },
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
  input: {
    decision: "approve" | "changes";
    note?: string;
    signedName?: string;
    agree?: boolean;
    clientDetails?: Partial<AgreementParty>;
    signatureDataUrl?: string;
  },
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

export function markPortalMessagesSeen(accessId: string) {
  return api<{ ok: boolean }>(`/api/portal/accounts/${accessId}/messages/seen`, {
    method: "POST",
    body: "{}",
  });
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
