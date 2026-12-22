import type {
  OutreachChannel,
  OutreachMessage,
  OutreachSendInput,
  OutreachStatus,
  OutreachTemplate,
  OutreachTemplateCreateInput,
  OutreachTemplateUpdateInput,
} from "@tavelle/contracts";
import { api } from "./core";

export function listOutreachTemplates() {
  return api<{ op: string; templates: OutreachTemplate[] }>("/api/outreach/templates");
}

export function createOutreachTemplate(input: OutreachTemplateCreateInput) {
  return api<{ op: string; template: OutreachTemplate }>("/api/outreach/templates", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateOutreachTemplate(id: string, input: OutreachTemplateUpdateInput) {
  return api<{ op: string; template: OutreachTemplate }>(`/api/outreach/templates/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteOutreachTemplate(id: string) {
  return api<{ op: string; id: string }>(`/api/outreach/templates/${id}`, {
    method: "DELETE",
  });
}

export function listCustomerOutreach(clientId: string) {
  return api<{ op: string; messages: OutreachMessage[] }>(
    `/api/customers/${clientId}/outreach`,
  );
}

export function sendCustomerOutreach(clientId: string, input: OutreachSendInput) {
  return api<{ op: string; message: OutreachMessage; deliveryStatus: OutreachStatus }>(
    `/api/customers/${clientId}/outreach/send`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export type { OutreachChannel };
