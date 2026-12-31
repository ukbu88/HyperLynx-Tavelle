import type { TavelleDb, ocpEnvironments } from "@tavelle/db";
import type { OcpEventAuthority, OcpEventBatchInput } from "@hyperlynx/ocp-contracts";
import type { IngestBatchResult, OcpEnvironmentRecord } from "@hyperlynx/ocp-host";
import { createTavelleOcpHost } from "../adapter/d1-storage.js";

export type { IngestBatchResult };

/**
 * Thin Tavelle adapter delegating event ingestion to `@hyperlynx/ocp-host`.
 */
export async function ingestOcpEventBatch(
  db: TavelleDb,
  envRow: typeof ocpEnvironments.$inferSelect | OcpEnvironmentRecord,
  batch: OcpEventBatchInput,
  originHost?: string | null,
  opts?: { authority?: OcpEventAuthority },
): Promise<IngestBatchResult> {
  const host = createTavelleOcpHost(db);
  return host.ingestEvents(envRow as OcpEnvironmentRecord, batch, originHost, opts);
}

/**
 * Thin Tavelle adapter delegating raw-event TTL pruning to `@hyperlynx/ocp-host`.
 */
export async function pruneExpiredOcpRawEvents(
  db: TavelleDb,
  now?: Date,
): Promise<number> {
  const host = createTavelleOcpHost(db);
  return host.maintenance.pruneExpiredRawEvents(now);
}
