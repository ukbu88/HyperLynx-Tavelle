import type {
  ContentItem,
  ContentLifecycleStatus,
  ContentUpdateInput,
  Publication,
  RepairCreateInput,
  RepairMedia,
  RepairMediaRole,
  RepairRecord,
  WebsiteConnection,
  WebsiteConnectionCreateInput,
} from "@tavelle/contracts";
import { api, upload } from "./core";

/* ——— Repairs & private media ——— */

export function listRepairs() {
  return api<{ op: string; repairs: RepairRecord[] }>("/api/repairs");
}

export function getRepair(id: string) {
  return api<{ op: string; repair: RepairRecord; contentItems: ContentItem[] }>(
    `/api/repairs/${encodeURIComponent(id)}`,
  );
}

export function createRepair(input: RepairCreateInput) {
  return api<{ op: string; repair: RepairRecord }>("/api/repairs", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function uploadRepairMedia(
  repairId: string,
  file: File,
  role: RepairMediaRole,
) {
  const form = new FormData();
  form.append("file", file);
  form.append("role", role);
  return upload<{ op: string; media: RepairMedia }>(
    `/api/repairs/${encodeURIComponent(repairId)}/media`,
    form,
  );
}

export function deleteRepairMedia(repairId: string, mediaId: string) {
  return api<{ op: string; id: string }>(
    `/api/repairs/${encodeURIComponent(repairId)}/media/${encodeURIComponent(mediaId)}`,
    { method: "DELETE" },
  );
}

/* ——— Content drafts & approvals ——— */

export function listContent(status?: ContentLifecycleStatus) {
  const q = status ? `?status=${encodeURIComponent(status)}` : "";
  return api<{ op: string; items: ContentItem[] }>(`/api/content${q}`);
}

export function getContent(id: string) {
  return api<{ op: string; item: ContentItem }>(
    `/api/content/${encodeURIComponent(id)}`,
  );
}

export function generateContentDraft(repairId: string) {
  return api<{ op: string; item: ContentItem }>(
    `/api/repairs/${encodeURIComponent(repairId)}/generate-content`,
    { method: "POST" },
  );
}

export function updateContent(id: string, patch: ContentUpdateInput) {
  return api<{ op: string; item: ContentItem }>(
    `/api/content/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
}

export function approveContent(id: string) {
  return api<{ op: string; item: ContentItem }>(
    `/api/content/${encodeURIComponent(id)}/approve`,
    { method: "POST" },
  );
}

export function rejectContent(id: string, reason: string) {
  return api<{ op: string; item: ContentItem }>(
    `/api/content/${encodeURIComponent(id)}/reject`,
    {
      method: "POST",
      body: JSON.stringify({ reason }),
    },
  );
}

/* ——— Website connections ——— */

export function listWebsiteConnections() {
  return api<{
    op: string;
    connections: WebsiteConnection[];
    mockReceiverAvailable: boolean;
  }>("/api/website-connections");
}

export function createWebsiteConnection(input: WebsiteConnectionCreateInput) {
  return api<{
    op: string;
    connection: WebsiteConnection;
    secret: string;
  }>("/api/website-connections", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function revokeWebsiteConnection(id: string) {
  return api<{ op: string; connection: WebsiteConnection }>(
    `/api/website-connections/${encodeURIComponent(id)}/revoke`,
    { method: "POST" },
  );
}

/* ——— Publications ——— */

export function listPublications(contentItemId?: string) {
  const q = contentItemId
    ? `?contentItemId=${encodeURIComponent(contentItemId)}`
    : "";
  return api<{ op: string; publications: Publication[] }>(
    `/api/publications${q}`,
  );
}

export function publishContent(contentId: string, websiteConnectionId: string) {
  return api<{
    op: string;
    publication: Publication;
    item: ContentItem;
  }>(`/api/content/${encodeURIComponent(contentId)}/publish`, {
    method: "POST",
    body: JSON.stringify({ websiteConnectionId }),
  });
}

export function unpublishContent(
  contentId: string,
  websiteConnectionId: string,
) {
  return api<{
    op: string;
    publication: Publication;
    item: ContentItem;
  }>(`/api/content/${encodeURIComponent(contentId)}/unpublish`, {
    method: "POST",
    body: JSON.stringify({ websiteConnectionId }),
  });
}

export function retryPublication(publicationId: string) {
  return api<{
    op: string;
    publication: Publication;
    item: ContentItem;
  }>(`/api/publications/${encodeURIComponent(publicationId)}/retry`, {
    method: "POST",
  });
}
