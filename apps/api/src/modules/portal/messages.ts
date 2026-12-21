import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  clients,
  customerFiles,
  customerMessages,
  customerSignoffs,
  projects,
  type TavelleDb,
} from "@tavelle/db";
import {
  messageTitle,
  type MessageAboutKind,
  type MessageLinkKind,
  type MessageRequestStatus,
  type MessageSendInput,
} from "@tavelle/contracts";
import type { BusinessTenantContext } from "../../env.js";
import { newId } from "../../lib/ids.js";
import { createProject } from "../projects/service.js";
import { createTask } from "../tasks/service.js";
import { createOpportunity, listPipelines } from "../sales/service.js";
import { customerCanSeeFile, type CustomerScope } from "./onboarding.js";

type MessageRow = typeof customerMessages.$inferSelect;
type FileRow = typeof customerFiles.$inferSelect;

function messageWhere(scope: CustomerScope) {
  return and(
    eq(customerMessages.orgId, scope.orgId),
    eq(customerMessages.businessId, scope.businessId),
    eq(customerMessages.clientId, scope.clientId),
  );
}

/** The customer's view: who said what, and nothing about what staff did with it. */
export function serializeMessageForCustomer(m: MessageRow, files: FileRow[]) {
  const file = m.fileId ? files.find((f) => f.id === m.fileId) : undefined;
  return {
    id: m.id,
    from: m.authorKind as "customer" | "staff",
    authorName: m.authorName,
    body: m.body,
    // A file the customer can no longer see is left off, not named.
    file: file && customerCanSeeFile(file) ? { id: file.id, name: file.name, size: file.size } : null,
    about:
      m.aboutKind && m.aboutId
        ? { kind: m.aboutKind as MessageAboutKind, id: m.aboutId, label: m.aboutLabel ?? "" }
        : null,
    requestStatus: (m.requestStatus as MessageRequestStatus | null) ?? null,
    createdAt: m.createdAt.toISOString(),
  };
}

/** The staff view. */
export function serializeMessage(m: MessageRow, files: FileRow[]) {
  const file = m.fileId ? files.find((f) => f.id === m.fileId) : undefined;
  return {
    ...serializeMessageForCustomer(m, files),
    file: file ? { id: file.id, name: file.name, size: file.size } : null,
    clientId: m.clientId,
    linked:
      m.linkedKind && m.linkedId
        ? { kind: m.linkedKind as MessageLinkKind, id: m.linkedId }
        : null,
  };
}

async function filesFor(db: TavelleDb, rows: MessageRow[]) {
  const ids = [...new Set(rows.map((r) => r.fileId).filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return [];
  return db.select().from(customerFiles).where(inArray(customerFiles.id, ids)).all();
}

/** The whole conversation with one customer, oldest first. */
export async function listMessages(db: TavelleDb, scope: CustomerScope) {
  const rows = await db
    .select()
    .from(customerMessages)
    .where(messageWhere(scope))
    .orderBy(asc(customerMessages.createdAt))
    .limit(1000)
    .all();
  return { rows, files: await filesFor(db, rows) };
}

/**
 * What a message says it is about, looked up rather than trusted: it has to
 * belong to this customer, and a customer can only point at what they can see.
 */
async function resolveAbout(
  db: TavelleDb,
  scope: CustomerScope,
  about: { kind: MessageAboutKind; id: string },
  by: "customer" | "staff",
) {
  if (about.kind === "project") {
    const row = await db
      .select({ name: projects.name, customerVisible: projects.customerVisible })
      .from(projects)
      .where(
        and(
          eq(projects.id, about.id),
          eq(projects.orgId, scope.orgId),
          eq(projects.businessId, scope.businessId),
          eq(projects.clientId, scope.clientId),
        ),
      )
      .get();
    if (!row || (by === "customer" && !row.customerVisible)) return null;
    return row.name;
  }
  const row = await db
    .select({ title: customerSignoffs.title })
    .from(customerSignoffs)
    .where(
      and(
        eq(customerSignoffs.id, about.id),
        eq(customerSignoffs.orgId, scope.orgId),
        eq(customerSignoffs.businessId, scope.businessId),
        eq(customerSignoffs.clientId, scope.clientId),
        ne(customerSignoffs.status, "withdrawn"),
      ),
    )
    .get();
  return row?.title ?? null;
}

export async function sendMessage(
  db: TavelleDb,
  scope: CustomerScope,
  input: MessageSendInput,
  by: { kind: "customer" | "staff"; userId: string; name: string },
) {
  let file: FileRow | undefined;
  if (input.fileId) {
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
    if (by.kind === "customer" && !customerCanSeeFile(file)) {
      return { error: "file_not_found" as const };
    }
    // Sending a file in the conversation is sharing it.
    if (by.kind === "staff" && file.uploadedByKind === "staff" && !file.sharedWithCustomer) {
      await db
        .update(customerFiles)
        .set({ sharedWithCustomer: true })
        .where(eq(customerFiles.id, file.id));
      file = { ...file, sharedWithCustomer: true };
    }
  }

  let aboutLabel: string | null = null;
  if (input.about) {
    aboutLabel = await resolveAbout(db, scope, input.about, by.kind);
    if (aboutLabel === null) return { error: "about_not_found" as const };
  }

  const row: MessageRow = {
    id: newId(),
    ...scope,
    authorKind: by.kind,
    authorUserId: by.userId,
    authorName: by.name,
    body: input.body,
    fileId: file?.id ?? null,
    aboutKind: input.about?.kind ?? null,
    aboutId: input.about?.id ?? null,
    aboutLabel,
    // Only a customer raises a change request by sending one; staff mark them afterwards.
    requestStatus: by.kind === "customer" && input.asRequest ? "open" : null,
    linkedKind: null,
    linkedId: null,
    seenAt: null,
    nudgedAt: null,
    createdAt: new Date(),
  };
  await db.insert(customerMessages).values(row);
  return { message: row, files: file ? [file] : [] };
}

export async function getMessageInBusiness(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  messageId: string,
) {
  return db
    .select()
    .from(customerMessages)
    .where(
      and(
        eq(customerMessages.id, messageId),
        eq(customerMessages.orgId, where.orgId),
        eq(customerMessages.businessId, where.businessId),
      ),
    )
    .get();
}

export async function setRequestStatus(
  db: TavelleDb,
  message: MessageRow,
  requestStatus: MessageRequestStatus | null,
) {
  await db
    .update(customerMessages)
    .set({ requestStatus })
    .where(eq(customerMessages.id, message.id));
  return { ...message, requestStatus } as MessageRow;
}

/**
 * Makes a piece of work out of a message and ties the two together: an
 * opportunity in the first pipeline, or a project the customer can't see yet.
 * Both start from the message's first line and are meant to be filled in after.
 */
export async function turnMessageInto(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  message: MessageRow,
  kind: MessageLinkKind,
) {
  if (message.linkedKind) return { error: "already_linked" as const };
  const title = messageTitle(message.body) || "From a customer message";

  let linkedId: string;
  if (kind === "opportunity") {
    const pipeline = (await listPipelines(db, tenant))[0];
    if (!pipeline) return { error: "no_pipeline" as const };
    const made = await createOpportunity(db, tenant, {
      clientId: message.clientId,
      pipelineId: pipeline.id,
      title,
      valueCents: 0,
    });
    if ("error" in made) return { error: made.error };
    linkedId = made.opportunity.id;
  } else if (kind === "task") {
    const made = await createTask(
      db,
      tenant,
      {
        title,
        notes: message.body.length > title.length ? message.body.slice(0, 4000) : "",
        customerId: message.clientId,
      },
      tenant.actorUserId,
      { messageId: message.id },
    );
    if ("error" in made) return { error: made.error };
    linkedId = made.found.task.id;
  } else {
    const made = await createProject(db, tenant, {
      customerId: message.clientId,
      name: title,
      summary: message.body.length > title.length ? message.body.slice(0, 1000) : null,
      // Hidden until staff have shaped it; they choose when the customer sees it.
      customerVisible: false,
    });
    if ("error" in made) return { error: made.error };
    linkedId = made.project.id;
  }

  const patch = { linkedKind: kind, linkedId };
  await db.update(customerMessages).set(patch).where(eq(customerMessages.id, message.id));
  return { message: { ...message, ...patch } as MessageRow };
}

/**
 * Across the business: each customer whose last word in the conversation is
 * still theirs, with that message. Newest first.
 */
export async function listAwaitingReply(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
) {
  const recent = await db
    .select({
      id: customerMessages.id,
      clientId: customerMessages.clientId,
      customerName: clients.name,
      authorKind: customerMessages.authorKind,
      authorName: customerMessages.authorName,
      body: customerMessages.body,
      createdAt: customerMessages.createdAt,
    })
    .from(customerMessages)
    .innerJoin(clients, eq(clients.id, customerMessages.clientId))
    .where(
      and(
        eq(customerMessages.orgId, where.orgId),
        eq(customerMessages.businessId, where.businessId),
        isNull(clients.deletedAt),
      ),
    )
    .orderBy(desc(customerMessages.createdAt))
    .limit(2000)
    .all();
  const seen = new Set<string>();
  const waiting: typeof recent = [];
  for (const m of recent) {
    if (seen.has(m.clientId)) continue;
    seen.add(m.clientId);
    if (m.authorKind === "customer") waiting.push(m);
  }
  return waiting;
}

/** For a set of customers: how many of their messages have had no answer. */
export async function unansweredCounts(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  clientIds: string[],
) {
  const counts = new Map<string, number>();
  if (clientIds.length === 0) return counts;
  const rows = await db
    .select({ clientId: customerMessages.clientId, authorKind: customerMessages.authorKind })
    .from(customerMessages)
    .where(
      and(
        eq(customerMessages.orgId, where.orgId),
        eq(customerMessages.businessId, where.businessId),
        inArray(customerMessages.clientId, clientIds),
      ),
    )
    .orderBy(desc(customerMessages.createdAt))
    .limit(5000)
    .all();
  const closed = new Set<string>();
  for (const r of rows) {
    if (closed.has(r.clientId)) continue;
    if (r.authorKind === "customer") counts.set(r.clientId, (counts.get(r.clientId) ?? 0) + 1);
    else closed.add(r.clientId);
  }
  return counts;
}
