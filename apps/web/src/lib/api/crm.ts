import type {
  ClientNote,
  Contact,
  Customer,
  CustomerActivityItem,
  CustomerJourney,
  LockInResult,
} from "@tavelle/contracts";
import { api } from "./core";

export function listCustomers() {
  return api<{ op: string; customers: Customer[] }>("/api/customers");
}

export function createCustomer(input: {
  name: string;
  status?: string;
  customerType?: "company" | "individual";
}) {
  return api<{ op: string; customer: Customer }>("/api/customers", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export type CustomerImportRowInput = {
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  status?: "prospect" | "active" | "archived";
  source?: string;
  note?: string;
};

export function importCustomers(rows: CustomerImportRowInput[]) {
  return api<{ op: string; imported: number; customerIds: string[] }>("/api/customers/import", {
    method: "POST",
    body: JSON.stringify({ rows }),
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
  websiteStatus?: string | null;
  priority?: string | null;
  instagram?: string[];
  linkedin?: string[];
  otherLinks?: string[];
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

export function deleteContact(id: string) {
  return api<{ op: string; id: string }>(`/api/contacts/${id}`, { method: "DELETE" });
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

export function setClientNoteVisibility(
  id: string,
  visibility: "internal" | "customer",
) {
  return api<{ op: string; note: ClientNote }>(`/api/client-notes/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ visibility }),
  });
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

export function listCustomerActivity(customerId: string) {
  return api<{ op: string; activity: CustomerActivityItem[] }>(
    `/api/customers/${customerId}/activity`,
  );
}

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

/** The deposit prompt isn't needed: it was invoiced elsewhere, or waived. */
export function markDepositDone(customerId: string) {
  return api<{ op: string }>(`/api/customers/${customerId}/deposit/done`, {
    method: "POST",
    body: "{}",
  });
}
