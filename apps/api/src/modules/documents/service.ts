import { and, desc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import {
  clients,
  customerFiles,
  customerSignoffs,
  libraryFiles,
  projects,
  user,
  type TavelleDb,
} from "@tavelle/db";
import {
  MAX_LIBRARY_FILES,
  fileKindOf,
  previewTypeOf,
  type DocumentItem,
  type DocumentView,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";
import { fileBlocker, safeFileName, sha256OfBytes } from "../portal/onboarding.js";

type Where = { orgId: string; businessId: string };
type LibraryRow = typeof libraryFiles.$inferSelect;

/** The most a list returns; search narrows it. */
const LIST_LIMIT = 500;

export type DocumentFilter = {
  view: DocumentView;
  customerId?: string;
  projectId?: string;
  q?: string;
};

/** Which of the customers' files a view keeps. */
function customerViewWhere(view: DocumentView): SQL | undefined {
  switch (view) {
    case "from_customers":
      return eq(customerFiles.uploadedByKind, "customer");
    case "shared":
      return and(eq(customerFiles.uploadedByKind, "staff"), eq(customerFiles.sharedWithCustomer, true));
    case "private":
      return and(eq(customerFiles.uploadedByKind, "staff"), eq(customerFiles.sharedWithCustomer, false));
    default:
      return undefined;
  }
}

/** Library files only appear when nothing narrows the list to a customer or a shared state. */
export function includesLibrary(filter: DocumentFilter) {
  return (filter.view === "all" || filter.view === "library") && !filter.customerId && !filter.projectId;
}

export function includesCustomerFiles(filter: DocumentFilter) {
  return filter.view !== "library";
}

/** Every file the business holds that matches, newest first. */
export async function listDocuments(db: TavelleDb, where: Where, filter: DocumentFilter): Promise<DocumentItem[]> {
  const q = filter.q?.trim().toLowerCase() || undefined;
  const items: DocumentItem[] = [];

  if (includesCustomerFiles(filter)) {
    const rows = await db
      .select({
        file: customerFiles,
        customerName: clients.name,
        projectName: projects.name,
        byName: user.name,
      })
      .from(customerFiles)
      .innerJoin(clients, eq(clients.id, customerFiles.clientId))
      .leftJoin(projects, eq(projects.id, customerFiles.projectId))
      .leftJoin(user, eq(user.id, customerFiles.uploadedByUserId))
      .where(
        and(
          eq(customerFiles.orgId, where.orgId),
          eq(customerFiles.businessId, where.businessId),
          customerViewWhere(filter.view),
          filter.customerId ? eq(customerFiles.clientId, filter.customerId) : undefined,
          filter.projectId ? eq(customerFiles.projectId, filter.projectId) : undefined,
          q ? sql`instr(lower(${customerFiles.name}), ${q}) > 0` : undefined,
        ),
      )
      .orderBy(desc(customerFiles.createdAt))
      .limit(LIST_LIMIT)
      .all();

    const ids = rows.map((r) => r.file.id);
    const locked = new Set<string>();
    // In chunks: D1 caps how many values one statement can bind.
    for (let i = 0; i < ids.length; i += 90) {
      const found = await db
        .select({ fileId: customerSignoffs.fileId })
        .from(customerSignoffs)
        .where(and(isNotNull(customerSignoffs.fileId), inArray(customerSignoffs.fileId, ids.slice(i, i + 90))))
        .all();
      for (const f of found) if (f.fileId) locked.add(f.fileId);
    }

    for (const r of rows) {
      const fromCustomer = r.file.uploadedByKind === "customer";
      items.push({
        id: r.file.id,
        source: "customer",
        name: r.file.name,
        size: r.file.size,
        kind: fileKindOf(r.file.name),
        preview: previewTypeOf(r.file.name) !== null,
        createdAt: r.file.createdAt.toISOString(),
        from: fromCustomer ? "customer" : "business",
        byName: r.byName ?? null,
        shared: fromCustomer || r.file.sharedWithCustomer,
        customerId: r.file.clientId,
        customerName: r.customerName,
        projectId: r.file.projectId,
        projectName: r.projectName ?? null,
        locked: locked.has(r.file.id),
      });
    }
  }

  if (includesLibrary(filter)) {
    const rows = await db
      .select({ file: libraryFiles, byName: user.name })
      .from(libraryFiles)
      .leftJoin(user, eq(user.id, libraryFiles.uploadedByUserId))
      .where(
        and(
          eq(libraryFiles.orgId, where.orgId),
          eq(libraryFiles.businessId, where.businessId),
          q ? sql`instr(lower(${libraryFiles.name}), ${q}) > 0` : undefined,
        ),
      )
      .orderBy(desc(libraryFiles.createdAt))
      .limit(LIST_LIMIT)
      .all();
    for (const r of rows) items.push(serializeLibraryFile(r.file, r.byName ?? null));
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, LIST_LIMIT);
}

export function serializeLibraryFile(f: LibraryRow, byName: string | null): DocumentItem {
  return {
    id: f.id,
    source: "library",
    name: f.name,
    size: f.size,
    kind: fileKindOf(f.name),
    preview: previewTypeOf(f.name) !== null,
    createdAt: f.createdAt.toISOString(),
    from: "business",
    byName,
    shared: false,
    customerId: null,
    customerName: null,
    projectId: null,
    projectName: null,
    locked: false,
  };
}

/* ——— The library ——— */

export function libraryUploadBlocker(file: { size: number; name: string }, existingCount: number) {
  const problem = fileBlocker(file);
  if (problem) return problem;
  if (existingCount >= MAX_LIBRARY_FILES) {
    return `Your library already holds ${MAX_LIBRARY_FILES} files. Remove some first.`;
  }
  return null;
}

export async function storeLibraryFile(
  db: TavelleDb,
  bucket: R2Bucket,
  where: Where,
  opts: { file: File; userId: string },
) {
  const existing = await db
    .select({ count: sql<number>`count(*)` })
    .from(libraryFiles)
    .where(and(eq(libraryFiles.orgId, where.orgId), eq(libraryFiles.businessId, where.businessId)))
    .get();
  const blocker = libraryUploadBlocker(opts.file, Number(existing?.count ?? 0));
  if (blocker) return { error: blocker };

  const id = newId();
  const name = safeFileName(opts.file.name);
  const r2Key = `org/${where.orgId}/business/${where.businessId}/library/${id}`;
  const bytes = await opts.file.arrayBuffer();
  await bucket.put(r2Key, bytes, {
    httpMetadata: { contentType: "application/octet-stream" },
    customMetadata: { originalName: name },
  });
  const row: LibraryRow = {
    id,
    orgId: where.orgId,
    businessId: where.businessId,
    name,
    contentType: opts.file.type || "application/octet-stream",
    size: opts.file.size,
    r2Key,
    uploadedByUserId: opts.userId,
    sha256: await sha256OfBytes(bytes),
    createdAt: new Date(),
  };
  await db.insert(libraryFiles).values(row);
  return { file: row };
}

export async function getLibraryFile(db: TavelleDb, where: Where, id: string) {
  return db
    .select()
    .from(libraryFiles)
    .where(
      and(eq(libraryFiles.id, id), eq(libraryFiles.orgId, where.orgId), eq(libraryFiles.businessId, where.businessId)),
    )
    .get();
}

export async function removeLibraryFile(db: TavelleDb, bucket: R2Bucket, file: LibraryRow) {
  await db.delete(libraryFiles).where(eq(libraryFiles.id, file.id));
  await bucket.delete(file.r2Key);
}
