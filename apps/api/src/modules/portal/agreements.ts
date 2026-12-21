import { and, asc, eq } from "drizzle-orm";
import {
  agreementTemplates,
  businesses,
  clients,
  contacts,
  customerFiles,
  customerSignoffs,
  type TavelleDb,
} from "@tavelle/db";
import {
  AgreementIssuerSchema,
  AgreementSectionSchema,
  AgreementSnapshotSchema,
  AgreementSummaryRowSchema,
  NO_AGREEMENT_ISSUER,
  type AgreementIssuer,
  type AgreementSnapshot,
  type AgreementTemplate,
  type AgreementTemplateCreateInput,
  type SignoffRespondInput,
} from "@tavelle/contracts";
import { z } from "zod";
import { newId } from "../../lib/ids.js";
import { DEFAULT_MSA_TEMPLATE } from "./agreement-defaults.js";
import { generateAgreementPdf } from "./agreement-pdf.js";
import { getPortalSettings, type CustomerScope } from "./onboarding.js";

type TemplateRow = typeof agreementTemplates.$inferSelect;
type SignoffRow = typeof customerSignoffs.$inferSelect;

function parseSummaryRows(raw: string) {
  try {
    return z.array(AgreementSummaryRowSchema).parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

function parseSections(raw: string) {
  try {
    return z.array(AgreementSectionSchema).parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

export function serializeAgreementTemplate(row: TemplateRow): AgreementTemplate {
  return {
    id: row.id,
    code: row.code,
    version: row.version,
    name: row.name,
    subtitle: row.subtitle,
    summaryRows: parseSummaryRows(row.summaryRows),
    sections: parseSections(row.sections),
    footerNote: row.footerNote,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function parseAgreementSnapshot(raw: string | null): AgreementSnapshot | null {
  if (!raw) return null;
  try {
    return AgreementSnapshotSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Lists agreement templates for a business, automatically seeding the default
 * Master Services Agreement (DS-MSA-001 v0.2) if the business has none yet.
 */
export async function listAgreementTemplates(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
): Promise<AgreementTemplate[]> {
  let rows = await db
    .select()
    .from(agreementTemplates)
    .where(
      and(
        eq(agreementTemplates.orgId, where.orgId),
        eq(agreementTemplates.businessId, where.businessId),
      ),
    )
    .orderBy(asc(agreementTemplates.code), asc(agreementTemplates.name))
    .all();

  if (rows.length === 0) {
    const now = new Date();
    const seeded: TemplateRow = {
      id: newId(),
      orgId: where.orgId,
      businessId: where.businessId,
      code: DEFAULT_MSA_TEMPLATE.code,
      version: DEFAULT_MSA_TEMPLATE.version,
      name: DEFAULT_MSA_TEMPLATE.name,
      subtitle: DEFAULT_MSA_TEMPLATE.subtitle,
      summaryRows: JSON.stringify(DEFAULT_MSA_TEMPLATE.summaryRows),
      sections: JSON.stringify(DEFAULT_MSA_TEMPLATE.sections),
      footerNote: DEFAULT_MSA_TEMPLATE.footerNote,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(agreementTemplates).values(seeded);
    rows = [seeded];
  }

  return rows.map(serializeAgreementTemplate);
}

export async function getAgreementTemplate(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  id: string,
) {
  const row = await db
    .select()
    .from(agreementTemplates)
    .where(
      and(
        eq(agreementTemplates.id, id),
        eq(agreementTemplates.orgId, where.orgId),
        eq(agreementTemplates.businessId, where.businessId),
      ),
    )
    .get();
  return row ? serializeAgreementTemplate(row) : null;
}

export async function createAgreementTemplate(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  input: AgreementTemplateCreateInput,
): Promise<AgreementTemplate> {
  const now = new Date();
  const row: TemplateRow = {
    id: newId(),
    orgId: where.orgId,
    businessId: where.businessId,
    code: input.code,
    version: input.version,
    name: input.name,
    subtitle: input.subtitle,
    summaryRows: JSON.stringify(input.summaryRows),
    sections: JSON.stringify(input.sections),
    footerNote: input.footerNote,
    createdAt: now,
    updatedAt: now,
  };
  await db.insert(agreementTemplates).values(row);
  return serializeAgreementTemplate(row);
}

export async function updateAgreementTemplate(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  id: string,
  input: AgreementTemplateCreateInput,
): Promise<AgreementTemplate | null> {
  const existing = await db
    .select()
    .from(agreementTemplates)
    .where(
      and(
        eq(agreementTemplates.id, id),
        eq(agreementTemplates.orgId, where.orgId),
        eq(agreementTemplates.businessId, where.businessId),
      ),
    )
    .get();
  if (!existing) return null;
  const updatedAt = new Date();
  const patch = {
    code: input.code,
    version: input.version,
    name: input.name,
    subtitle: input.subtitle,
    summaryRows: JSON.stringify(input.summaryRows),
    sections: JSON.stringify(input.sections),
    footerNote: input.footerNote,
    updatedAt,
  };
  await db.update(agreementTemplates).set(patch).where(eq(agreementTemplates.id, id));
  return serializeAgreementTemplate({ ...existing, ...patch });
}

export async function removeAgreementTemplate(
  db: TavelleDb,
  where: { orgId: string; businessId: string },
  id: string,
): Promise<boolean> {
  const existing = await db
    .select({ id: agreementTemplates.id })
    .from(agreementTemplates)
    .where(
      and(
        eq(agreementTemplates.id, id),
        eq(agreementTemplates.orgId, where.orgId),
        eq(agreementTemplates.businessId, where.businessId),
      ),
    )
    .get();
  if (!existing) return false;
  await db.delete(agreementTemplates).where(eq(agreementTemplates.id, id));
  return true;
}

/**
 * Builds an agreement snapshot pre-filled with the business's saved issuer
 * profile and whatever customer / primary contact details Tavelle already has.
 */
export async function buildAgreementSnapshotForCustomer(
  db: TavelleDb,
  scope: CustomerScope,
  templateId: string,
): Promise<{ ref: string; snapshot: AgreementSnapshot; template: AgreementTemplate } | null> {
  const template = await getAgreementTemplate(db, scope, templateId);
  if (!template) return null;

  const [settings, biz, customer, customerContacts] = await Promise.all([
    getPortalSettings(db, scope.orgId, scope.businessId),
    db
      .select({ name: businesses.name })
      .from(businesses)
      .where(eq(businesses.id, scope.businessId))
      .get(),
    db
      .select({ name: clients.name })
      .from(clients)
      .where(
        and(
          eq(clients.id, scope.clientId),
          eq(clients.orgId, scope.orgId),
          eq(clients.businessId, scope.businessId),
        ),
      )
      .get(),
    db
      .select({
        name: contacts.name,
        role: contacts.role,
        email: contacts.email,
        phone: contacts.phone,
        isPrimary: contacts.isPrimary,
      })
      .from(contacts)
      .where(
        and(
          eq(contacts.clientId, scope.clientId),
          eq(contacts.orgId, scope.orgId),
          eq(contacts.businessId, scope.businessId),
        ),
      )
      .all(),
  ]);

  const primary =
    customerContacts.find((c) => c.isPrimary) ?? customerContacts[0] ?? null;

  const savedIssuer: AgreementIssuer = AgreementIssuerSchema.parse(
    settings.issuer ?? NO_AGREEMENT_ISSUER,
  );
  const tradingName = savedIssuer.tradingName || biz?.name || "Dispatch Sites";
  const issuer: AgreementIssuer = {
    ...savedIssuer,
    legalName:
      savedIssuer.legalName ||
      (tradingName.toLowerCase().includes("dispatch")
        ? "Prince Chukwunyere Ukaegbu"
        : tradingName),
    tradingName,
    brandBadge: savedIssuer.brandBadge || "HYPERLYNX",
  };

  const shortSuffix = newId().replace(/-/g, "").slice(0, 4).toUpperCase();
  const ref = `${template.code}-${shortSuffix}`;

  const snapshot: AgreementSnapshot = {
    ref,
    templateCode: template.code,
    templateVersion: template.version,
    templateName: template.name,
    subtitle: template.subtitle,
    summaryRows: template.summaryRows,
    sections: template.sections,
    footerNote: template.footerNote,
    issuer,
    client: {
      legalName: customer?.name ?? "",
      tradingName: "",
      abn: "",
      address: "",
      email: primary?.email ?? "",
      phone: primary?.phone ?? "",
      signatoryName: primary?.name ?? "",
      signatoryRole: primary?.role ?? "",
      signatureDataUrl: "",
    },
    executedAt: null,
  };

  return { ref, snapshot, template };
}

/**
 * Merges the client's submitted business details and drawn signature into the
 * agreement snapshot, generates the signed PDF, stores it in R2 & customer_files
 * (shared with the customer), and links it onto the signoff record.
 */
export async function executeAgreementAndStorePdf(
  db: TavelleDb,
  bucket: R2Bucket,
  scope: CustomerScope,
  signoff: SignoffRow,
  input: SignoffRespondInput,
  by: { userId: string | null; name: string; ip: string | null },
): Promise<{
  fileId: string;
  fileName: string;
  sha256: string;
  snapshot: AgreementSnapshot;
} | null> {
  const existing = parseAgreementSnapshot(signoff.agreementData);
  if (!existing) return null;

  const executedAt = new Date().toISOString();
  const submitted = input.clientDetails ?? {};
  const sigUrl = input.signatureDataUrl || submitted.signatureDataUrl || "";
  const signatoryName =
    (submitted.signatoryName || input.signedName || by.name || existing.client.signatoryName).trim();

  const updatedSnapshot: AgreementSnapshot = {
    ...existing,
    client: {
      legalName: (submitted.legalName ?? existing.client.legalName).trim() || signatoryName,
      tradingName: (submitted.tradingName ?? existing.client.tradingName).trim(),
      abn: (submitted.abn ?? existing.client.abn).trim(),
      address: (submitted.address ?? existing.client.address).trim(),
      email: (submitted.email ?? existing.client.email).trim(),
      phone: (submitted.phone ?? existing.client.phone).trim(),
      signatoryName,
      signatoryRole: (submitted.signatoryRole ?? existing.client.signatoryRole).trim(),
      signatureDataUrl: sigUrl,
    },
    executedAt,
  };

  const pdf = await generateAgreementPdf(updatedSnapshot, {
    signedIp: by.ip,
    executedAtIso: executedAt,
  });

  const fileId = newId();
  const r2Key = `org/${scope.orgId}/business/${scope.businessId}/customer/${scope.clientId}/${fileId}`;
  await bucket.put(r2Key, pdf.bytes, {
    httpMetadata: { contentType: "application/pdf" },
    customMetadata: { originalName: pdf.fileName },
  });

  await db.insert(customerFiles).values({
    id: fileId,
    ...scope,
    stepId: null,
    projectId: null,
    name: pdf.fileName,
    contentType: "application/pdf",
    size: pdf.bytes.byteLength,
    r2Key,
    uploadedByKind: "staff",
    uploadedByUserId: by.userId,
    sharedWithCustomer: true,
    sha256: pdf.sha256,
    createdAt: new Date(),
  });

  await db
    .update(customerSignoffs)
    .set({
      fileId,
      agreementData: JSON.stringify(updatedSnapshot),
      signedFileSha256: pdf.sha256,
      updatedAt: new Date(),
    })
    .where(eq(customerSignoffs.id, signoff.id));

  return { fileId, fileName: pdf.fileName, sha256: pdf.sha256, snapshot: updatedSnapshot };
}
