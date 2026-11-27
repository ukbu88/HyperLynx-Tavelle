import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { clients, customerFiles, customerSignoffs, type TavelleDb } from "@tavelle/db";
import {
  signoffResponseError,
  type SignoffCreateInput,
  type SignoffRespondInput,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";
import type { CustomerScope } from "./onboarding.js";

type SignoffRow = typeof customerSignoffs.$inferSelect;
type FileRow = typeof customerFiles.$inferSelect;

function signoffWhere(scope: CustomerScope) {
  return and(
    eq(customerSignoffs.orgId, scope.orgId),
    eq(customerSignoffs.businessId, scope.businessId),
    eq(customerSignoffs.clientId, scope.clientId),
  );
}

function fileView(files: FileRow[], fileId: string | null) {
  const f = fileId ? files.find((x) => x.id === fileId) : undefined;
  return f ? { id: f.id, name: f.name, size: f.size } : null;
}

/** The staff view, including the evidence kept for a signature. */
export function serializeSignoff(s: SignoffRow, files: FileRow[]) {
  return {
    id: s.id,
    clientId: s.clientId,
    kind: s.kind as "approval" | "signature",
    title: s.title,
    body: s.body,
    linkUrl: s.linkUrl,
    file: fileView(files, s.fileId),
    status: s.status as "pending" | "approved" | "changes_requested" | "withdrawn",
    responseNote: s.responseNote,
    respondedByName: s.respondedByName,
    respondedAt: s.respondedAt?.toISOString() ?? null,
    signedName: s.signedName,
    signedIp: s.signedIp,
    signedFileSha256: s.signedFileSha256,
    createdAt: s.createdAt.toISOString(),
  };
}

/** The customer's view: no withdrawn requests, no IP address, no file hash. */
export function serializeSignoffForCustomer(s: SignoffRow, files: FileRow[]) {
  return {
    id: s.id,
    kind: s.kind as "approval" | "signature",
    title: s.title,
    body: s.body,
    linkUrl: s.linkUrl,
    file: fileView(files, s.fileId),
    status: s.status as "pending" | "approved" | "changes_requested",
    responseNote: s.responseNote,
    respondedByName: s.respondedByName,
    respondedAt: s.respondedAt?.toISOString() ?? null,
    signedName: s.signedName,
    createdAt: s.createdAt.toISOString(),
  };
}

async function filesFor(db: TavelleDb, rows: SignoffRow[]) {
  const ids = [...new Set(rows.map((r) => r.fileId).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return [];
  return db.select().from(customerFiles).where(inArray(customerFiles.id, ids)).all();
}

export async function listSignoffs(
  db: TavelleDb,
  scope: CustomerScope,
  opts: { forCustomer?: boolean } = {},
) {
  const rows = await db
    .select()
    .from(customerSignoffs)
    .where(
      opts.forCustomer
        ? and(signoffWhere(scope), ne(customerSignoffs.status, "withdrawn"))
        : signoffWhere(scope),
    )
    .orderBy(desc(customerSignoffs.createdAt))
    .all();
  return { rows, files: await filesFor(db, rows) };
}

export async function createSignoff(
  db: TavelleDb,
  scope: CustomerScope,
  input: SignoffCreateInput,
  staffUserId: string,
) {
  let file: FileRow | undefined;
  if (input.fileId) {
    // The file has to be one of this customer's own; never trust the id alone.
    file = await db
      .select()
      .from(customerFiles)
      .where(
        and(
          eq(customerFiles.id, input.fileId),
          eq(customerFiles.orgId, scope.orgId),
          eq(customerFiles.businessId, scope.businessId),
          eq(customerFiles.clientId, scope.clientId),
        ),
      )
      .get();
    if (!file) return { error: "file_not_found" as const };
    // Sending a file for approval is sharing it.
    if (file.uploadedByKind === "staff" && !file.sharedWithCustomer) {
      await db
        .update(customerFiles)
        .set({ sharedWithCustomer: true })
        .where(eq(customerFiles.id, file.id));
      file = { ...file, sharedWithCustomer: true };
    }
  }
  const now = new Date();
  const row: SignoffRow = {
    id: newId(),
    ...scope,
    kind: input.kind,
    title: input.title,
    body: input.body || null,
    linkUrl: input.linkUrl || null,
    fileId: file?.id ?? null,
    status: "pending",
    requestedByUserId: staffUserId,
    responseNote: null,
    respondedByName: null,
    respondedByUserId: null,
    respondedAt: null,
    signedName: null,
    signedIp: null,
    signedUserAgent: null,
    signedFileSha256: null,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(customerSignoffs).values(row);
  return { signoff: row, files: file ? [file] : [] };
}

export async function getSignoffInBusiness(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  signoffId: string,
) {
  return db
    .select()
    .from(customerSignoffs)
    .where(
      and(
        eq(customerSignoffs.id, signoffId),
        eq(customerSignoffs.orgId, where.orgId),
        eq(customerSignoffs.businessId, where.businessId),
      ),
    )
    .get();
}

/** Staff can take back a request only while the customer hasn't answered it. */
export async function withdrawSignoff(db: TavelleDb, signoff: SignoffRow) {
  if (signoff.status !== "pending") return { error: "already_answered" as const };
  const patch = { status: "withdrawn", updatedAt: new Date() };
  await db.update(customerSignoffs).set(patch).where(eq(customerSignoffs.id, signoff.id));
  return { signoff: { ...signoff, ...patch } as SignoffRow };
}

/**
 * The customer's answer. A signature keeps who signed, when, from where, and
 * the hash of the exact file they were shown.
 */
export async function respondToSignoff(
  db: TavelleDb,
  signoff: SignoffRow,
  input: SignoffRespondInput,
  by: { userId: string; name: string; ip: string | null; userAgent: string | null },
) {
  const blocker = signoffResponseError(signoff, input);
  if (blocker) return { error: blocker };

  const now = new Date();
  const signing = input.decision === "approve" && signoff.kind === "signature";
  let fileHash: string | null = null;
  if (signing && signoff.fileId) {
    const file = await db
      .select({ sha256: customerFiles.sha256 })
      .from(customerFiles)
      .where(eq(customerFiles.id, signoff.fileId))
      .get();
    fileHash = file?.sha256 ?? null;
  }
  const patch = {
    status: input.decision === "approve" ? "approved" : "changes_requested",
    responseNote: input.note || null,
    respondedByName: by.name,
    respondedByUserId: by.userId,
    respondedAt: now,
    signedName: signing ? (input.signedName ?? null) : null,
    signedIp: signing ? by.ip : null,
    signedUserAgent: signing ? (by.userAgent?.slice(0, 400) ?? null) : null,
    signedFileSha256: fileHash,
    updatedAt: now,
  };
  await db.update(customerSignoffs).set(patch).where(eq(customerSignoffs.id, signoff.id));
  return { signoff: { ...signoff, ...patch } as SignoffRow, signing };
}

/**
 * Across the whole business: what is still with a customer (pending) and what
 * has come back needing work (changes requested). Newest first.
 */
export async function listOutstandingSignoffs(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
) {
  return db
    .select({
      id: customerSignoffs.id,
      clientId: customerSignoffs.clientId,
      customerName: clients.name,
      kind: customerSignoffs.kind,
      title: customerSignoffs.title,
      status: customerSignoffs.status,
      responseNote: customerSignoffs.responseNote,
      createdAt: customerSignoffs.createdAt,
      respondedAt: customerSignoffs.respondedAt,
    })
    .from(customerSignoffs)
    .innerJoin(clients, eq(clients.id, customerSignoffs.clientId))
    .where(
      and(
        eq(customerSignoffs.orgId, where.orgId),
        eq(customerSignoffs.businessId, where.businessId),
        inArray(customerSignoffs.status, ["pending", "changes_requested"]),
        isNull(clients.deletedAt),
      ),
    )
    .orderBy(desc(customerSignoffs.createdAt))
    .limit(100)
    .all();
}

/** Whether a file is the subject of any approval or signature, so it can't be quietly removed. */
export async function fileHasSignoff(db: TavelleDb, fileId: string) {
  const row = await db
    .select({ id: customerSignoffs.id })
    .from(customerSignoffs)
    .where(eq(customerSignoffs.fileId, fileId))
    .get();
  return Boolean(row);
}
