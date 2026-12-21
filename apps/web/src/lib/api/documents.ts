import type { DocumentItem, DocumentView } from "@tavelle/contracts";
import { api, upload } from "./core";
import { staffFileUrl, staffFileViewUrl } from "./portal";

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
  return upload<{ op: string; document: DocumentItem }>("/api/documents/library", form);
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
