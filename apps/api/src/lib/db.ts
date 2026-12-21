import { lte } from "drizzle-orm";
import { createDb, rateLimits, type TavelleDb } from "@tavelle/db";
import type { Env } from "../env.js";

/** Create a Drizzle client bound to the request's D1 database. */
export function getDb(env: Env): TavelleDb {
  return createDb(env.DB);
}

/** Delete expired fixed-window rate-limit rows (run periodically via Worker cron). */
export async function pruneExpiredRateLimits(
  db: TavelleDb,
  nowMs = Date.now(),
): Promise<void> {
  await db.delete(rateLimits).where(lte(rateLimits.expiresAt, nowMs));
}
