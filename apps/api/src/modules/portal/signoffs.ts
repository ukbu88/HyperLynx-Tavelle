import { and, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import {
  businesses,
  clients,
  customerFiles,
  customerSignoffs,
  opportunities,
  type TavelleDb,
} from "@tavelle/db";
import {
  quoteExpired,
  quoteTotals,
  signoffResponseError,
  type QuoteItem,
  type SignoffCreateInput,
  type SignoffRespondInput,
} from "@tavelle/contracts";
import { newId, newToken } from "../../lib/ids.js";
import { createProject, setProjectMoney } from "../projects/service.js";
import { buildAgreementSnapshotForCustomer, parseAgreementSnapshot } from "./agreements.js";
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

/** Today in UTC, as YYYY-MM-DD. A quote's last day is judged against it. */
export function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

export function parseQuoteItems(raw: string | null): QuoteItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (i): i is QuoteItem =>
          typeof i?.description === "string" && Number.isInteger(i?.amountCents),
      )
      .map((i) => ({ description: i.description, amountCents: i.amountCents }));
  } catch {
    return [];
  }
}

/** The price on a quote, as both sides see it. Null for anything that isn't a quote. */
export function quoteView(s: SignoffRow, today: string) {
  if (s.kind !== "quote") return null;
  const items = parseQuoteItems(s.quoteItems);
  return {
    items,
    gstIncluded: s.gstIncluded,
    ...quoteTotals(items, s.gstIncluded),
    validUntil: s.validUntil,
    // Once answered, a quote stands as it was; only an open one can run out.
    expired: s.status === "pending" && quoteExpired(s.validUntil, today),
  };
}

/**
 * Which of these have had a newer version sent since. A version that was
 * itself withdrawn doesn't replace anything.
 */
export function replacedIds(rows: Array<{ previousId: string | null; status: string }>) {
  return new Set(
    rows
      .filter((r) => r.previousId && r.status !== "withdrawn")
      .map((r) => r.previousId as string),
  );
}

/** The staff view, including the evidence kept for a signature. */
export function serializeSignoff(
  s: SignoffRow,
  files: FileRow[],
  today = todayUtc(),
  replaced: Set<string> = new Set(),
) {
  const quote = quoteView(s, today);
  return {
    id: s.id,
    clientId: s.clientId,
    kind: s.kind as "approval" | "signature" | "quote",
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
    version: s.version,
    previousId: s.previousId,
    replaced: replaced.has(s.id),
    quote: quote
      ? {
          ...quote,
          opportunityId: s.opportunityId,
          startProject: s.startProject,
          projectId: s.projectId,
        }
      : null,
    agreement: parseAgreementSnapshot(s.agreementData),
    publicToken: s.publicToken,
    createdAt: s.createdAt.toISOString(),
  };
}

/**
 * The customer's view: no withdrawn requests, no IP address, no file hash, and
 * nothing about the opportunity or project that sits behind a quote.
 */
export function serializeSignoffForCustomer(
  s: SignoffRow,
  files: FileRow[],
  today = todayUtc(),
  replaced: Set<string> = new Set(),
) {
  return {
    id: s.id,
    kind: s.kind as "approval" | "signature" | "quote",
    title: s.title,
    body: s.body,
    linkUrl: s.linkUrl,
    file: fileView(files, s.fileId),
    status: s.status as "pending" | "approved" | "changes_requested",
    responseNote: s.responseNote,
    respondedByName: s.respondedByName,
    respondedAt: s.respondedAt?.toISOString() ?? null,
    signedName: s.signedName,
    version: s.version,
    replaced: replaced.has(s.id),
    quote: quoteView(s, today),
    agreement: parseAgreementSnapshot(s.agreementData),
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
  // A new version follows something already answered or withdrawn, for the same customer.
  let version = 1;
  if (input.previousId) {
    const previous = await db
      .select({ status: customerSignoffs.status, version: customerSignoffs.version })
      .from(customerSignoffs)
      .where(and(eq(customerSignoffs.id, input.previousId), signoffWhere(scope)))
      .get();
    if (!previous) return { error: "previous_not_found" as const };
    if (previous.status === "pending") return { error: "previous_still_open" as const };
    version = previous.version + 1;
  }
  const isQuote = input.kind === "quote";
  let agreementRef: string | null = null;
  let agreementData: string | null = null;
  if (input.kind === "signature" && input.agreementTemplateId) {
    const built = await buildAgreementSnapshotForCustomer(db, scope, input.agreementTemplateId);
    if (!built) return { error: "template_not_found" as const };
    agreementRef = built.ref;
    agreementData = JSON.stringify(built.snapshot);
  }
  if (isQuote && input.opportunityId) {
    // The opportunity has to be this customer's own; never trust the id alone.
    const opp = await db
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.id, input.opportunityId),
          eq(opportunities.orgId, scope.orgId),
          eq(opportunities.businessId, scope.businessId),
          eq(opportunities.clientId, scope.clientId),
        ),
      )
      .get();
    if (!opp) return { error: "opportunity_not_found" as const };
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
    quoteItems: isQuote ? JSON.stringify(input.items ?? []) : null,
    gstIncluded: input.gstIncluded ?? true,
    validUntil: isQuote ? (input.validUntil ?? null) : null,
    opportunityId: isQuote ? (input.opportunityId ?? null) : null,
    startProject: isQuote ? Boolean(input.startProject) : false,
    projectId: null,
    previousId: input.previousId ?? null,
    version,
    publicToken: isQuote || agreementData ? newToken(24) : null,
    agreementRef,
    agreementData,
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
  by: { userId: string | null; name: string; ip: string | null; userAgent: string | null },
) {
  const blocker = signoffResponseError(signoff, input, todayUtc());
  if (blocker) return { error: blocker };

  const now = new Date();
  // A signature and an accepted quote are both commitments, so both keep the evidence.
  const signing = input.decision === "approve" && signoff.kind !== "approval";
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
 * What accepting a quote sets off: the opportunity it was for is won at the
 * quoted total, and a project is started if the business asked for one. Runs
 * for the customer, so it works from their verified scope, not a staff session.
 */
export async function applyQuoteAcceptance(
  db: TavelleDb,
  scope: CustomerScope,
  signoff: SignoffRow,
  opts: { projectsOn: boolean },
) {
  const { totalCents } = quoteTotals(parseQuoteItems(signoff.quoteItems), signoff.gstIncluded);
  const now = new Date();
  let wonOpportunityId: string | null = null;
  let projectId: string | null = null;

  if (signoff.opportunityId) {
    const opp = await db
      .select({ id: opportunities.id, status: opportunities.status })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.id, signoff.opportunityId),
          eq(opportunities.orgId, scope.orgId),
          eq(opportunities.businessId, scope.businessId),
          eq(opportunities.clientId, scope.clientId),
        ),
      )
      .get();
    // Only an open opportunity is won; one already closed by staff is left as they set it.
    if (opp && opp.status === "open") {
      await db
        .update(opportunities)
        .set({
          status: "won",
          closedAt: now,
          nextFollowUp: null,
          lostReason: null,
          valueCents: totalCents,
          updatedAt: now,
        })
        .where(eq(opportunities.id, opp.id));
      wonOpportunityId = opp.id;
    }
  }

  if (signoff.startProject && opts.projectsOn) {
    const made = await createProject(db, scope, {
      customerId: scope.clientId,
      name: signoff.title,
      summary: signoff.body ? signoff.body.slice(0, 1000) : null,
      customerVisible: true,
    });
    if (!("error" in made)) {
      projectId = made.project.id;
      // A quote asks for nothing up front, so the whole price is the balance at the end.
      await setProjectMoney(db, projectId, { agreedCents: totalCents, depositCents: 0 });
      await db
        .update(customerSignoffs)
        .set({ projectId })
        .where(eq(customerSignoffs.id, signoff.id));
    }
  }

  return { totalCents, wonOpportunityId, projectId };
}

/**
 * Across the whole business: what is still with a customer (pending) and what
 * has come back needing work (changes requested). Newest first.
 */
export async function listOutstandingSignoffs(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
) {
  const inBusiness = and(
    eq(customerSignoffs.orgId, where.orgId),
    eq(customerSignoffs.businessId, where.businessId),
  );
  const [rows, successors] = await Promise.all([
    db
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
          inBusiness,
          inArray(customerSignoffs.status, ["pending", "changes_requested"]),
          isNull(clients.deletedAt),
        ),
      )
      .orderBy(desc(customerSignoffs.createdAt))
      .limit(200)
      .all(),
    db
      .select({ previousId: customerSignoffs.previousId, status: customerSignoffs.status })
      .from(customerSignoffs)
      .where(and(inBusiness, isNotNull(customerSignoffs.previousId)))
      .all(),
  ]);
  // Once a newer version has gone out, the old one isn't waiting on anyone.
  const replaced = replacedIds(successors);
  return rows.filter((r) => !replaced.has(r.id)).slice(0, 100);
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

/** Ensure a quote or structured agreement has an unguessable public share token. */
export async function ensureQuotePublicToken(db: TavelleDb, signoff: SignoffRow) {
  if (signoff.kind !== "quote" && !signoff.agreementData) return null;
  if (signoff.publicToken) return signoff.publicToken;
  const token = newToken(24);
  await db
    .update(customerSignoffs)
    .set({ publicToken: token, updatedAt: new Date() })
    .where(eq(customerSignoffs.id, signoff.id));
  return token;
}

/** Load a non-withdrawn structured agreement by its public share token. */
export async function getPublicAgreementByToken(db: TavelleDb, token: string) {
  const row = await db
    .select({
      signoff: customerSignoffs,
      businessName: businesses.name,
      customerName: clients.name,
    })
    .from(customerSignoffs)
    .innerJoin(businesses, eq(businesses.id, customerSignoffs.businessId))
    .innerJoin(clients, eq(clients.id, customerSignoffs.clientId))
    .where(
      and(
        eq(customerSignoffs.publicToken, token),
        eq(customerSignoffs.kind, "signature"),
        isNotNull(customerSignoffs.agreementData),
        ne(customerSignoffs.status, "withdrawn"),
        isNull(clients.deletedAt),
      ),
    )
    .get();
  if (!row) return null;
  const agreement = parseAgreementSnapshot(row.signoff.agreementData);
  if (!agreement) return null;
  const files = await filesFor(db, [row.signoff]);
  return {
    signoff: row.signoff,
    agreement,
    businessName: row.businessName,
    customerName: row.customerName,
    file: files[0] ?? null,
    files,
  };
}

/** Load a non-withdrawn quote by its public share token, along with business & customer names. */
export async function getPublicQuoteByToken(db: TavelleDb, token: string) {
  const row = await db
    .select({
      signoff: customerSignoffs,
      businessName: businesses.name,
      customerName: clients.name,
    })
    .from(customerSignoffs)
    .innerJoin(businesses, eq(businesses.id, customerSignoffs.businessId))
    .innerJoin(clients, eq(clients.id, customerSignoffs.clientId))
    .where(
      and(
        eq(customerSignoffs.publicToken, token),
        eq(customerSignoffs.kind, "quote"),
        ne(customerSignoffs.status, "withdrawn"),
        isNull(clients.deletedAt),
      ),
    )
    .get();
  if (!row) return null;
  const files = await filesFor(db, [row.signoff]);
  return {
    signoff: row.signoff,
    businessName: row.businessName,
    customerName: row.customerName,
    file: files[0] ?? null,
    files,
  };
}
