import type { TavelleDb } from "@tavelle/db";
import type { LeadCreateInput } from "@tavelle/contracts";
import { createTavelleOcpHost } from "../adapter/d1-storage.js";

export type RecordLeadAttributionInput = {
  orgId: string;
  businessId: string;
  clientId: string;
  opportunityId?: string | null;
  repairRecordId?: string | null;
  externalReference?: string | null;
  leadKind?: LeadCreateInput["leadKind"];
  referrer?: string | null;
  landingPage?: string | null;
  submittedAt?: string | null;
  ocpAttribution?: LeadCreateInput["ocpAttribution"];
};

/**
 * Thin Tavelle adapter delegating idempotent attribution persistence and
 * host-confirmed conversion emission to `@hyperlynx/ocp-host`.
 */
export async function recordLeadAttribution(
  db: TavelleDb,
  input: RecordLeadAttributionInput,
): Promise<{ recorded: boolean; id: string | null }> {
  return createTavelleOcpHost(db).recordAttribution(input);
}

/**
 * Unlinks personal CRM identity from stored attribution rows upon erasure.
 */
export async function anonymiseClientAttribution(
  db: TavelleDb,
  scope: { orgId: string; businessId: string },
  clientId: string,
): Promise<void> {
  return createTavelleOcpHost(db).anonymiseSubjectAttribution(scope, clientId);
}
