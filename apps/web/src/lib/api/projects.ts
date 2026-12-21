import type { Frequency, Project, ProjectStatus } from "@tavelle/contracts";
import { api } from "./core";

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
  agreedCents?: number | null;
  depositCents?: number | null;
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
