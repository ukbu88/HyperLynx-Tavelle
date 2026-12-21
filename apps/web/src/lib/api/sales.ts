import type { CustomerActivityItem, Opportunity, Pipeline } from "@tavelle/contracts";
import { api } from "./core";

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
