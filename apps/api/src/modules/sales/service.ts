import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  activityEvents,
  clients,
  opportunities,
  pipelineStages,
  pipelines,
  user,
  type TavelleDb,
} from "@tavelle/db";
import {
  DEFAULT_PIPELINE,
  opportunityOpFor,
  type OpportunitiesCreateInput,
  type OpportunitiesUpdateInput,
  type PipelinesCreateInput,
  type PipelinesUpdateInput,
} from "@tavelle/contracts";
import type { BusinessTenantContext } from "../../env.js";
import { newId } from "../../lib/ids.js";
import { recordActivity } from "../activity/service.js";
import { ownerIsMember } from "../crm/service.js";

type Where = { orgId: string; businessId: string };
type OpportunityRow = typeof opportunities.$inferSelect;

/* ——— Pipelines ——— */

async function insertStages(
  db: TavelleDb,
  where: Where,
  pipelineId: string,
  names: readonly string[],
  startAt = 1,
) {
  const now = new Date();
  for (const [i, name] of names.entries()) {
    await db.insert(pipelineStages).values({
      id: newId(),
      orgId: where.orgId,
      businessId: where.businessId,
      pipelineId,
      name,
      position: startAt + i,
      createdAt: now,
    });
  }
}

export async function createPipeline(db: TavelleDb, where: Where, input: PipelinesCreateInput) {
  const existing = await db
    .select({ max: sql<number | null>`max(${pipelines.position})` })
    .from(pipelines)
    .where(and(eq(pipelines.orgId, where.orgId), eq(pipelines.businessId, where.businessId)))
    .get();
  const id = newId();
  const now = new Date();
  await db.insert(pipelines).values({
    id,
    orgId: where.orgId,
    businessId: where.businessId,
    name: input.name,
    position: (existing?.max ?? 0) + 1,
    createdAt: now,
    updatedAt: now,
  });
  await insertStages(db, where, id, input.stages ?? DEFAULT_PIPELINE.stages);
  return id;
}

/** Every pipeline in the business with its stages in order. The first use creates a default one. */
export async function listPipelines(db: TavelleDb, where: Where) {
  const load = () =>
    Promise.all([
      db
        .select()
        .from(pipelines)
        .where(and(eq(pipelines.orgId, where.orgId), eq(pipelines.businessId, where.businessId)))
        .orderBy(asc(pipelines.position), asc(pipelines.createdAt))
        .all(),
      db
        .select()
        .from(pipelineStages)
        .where(
          and(
            eq(pipelineStages.orgId, where.orgId),
            eq(pipelineStages.businessId, where.businessId),
          ),
        )
        .orderBy(asc(pipelineStages.position), asc(pipelineStages.createdAt))
        .all(),
    ]);

  let [rows, stages] = await load();
  if (rows.length === 0) {
    await createPipeline(db, where, { name: DEFAULT_PIPELINE.name });
    [rows, stages] = await load();
  }
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    stages: stages
      .filter((s) => s.pipelineId === p.id)
      .map((s) => ({ id: s.id, name: s.name, position: s.position })),
  }));
}

/**
 * Rename and/or replace the stage list. A stage with open opportunities in it
 * cannot be removed; closed ones are quietly rehomed to the first stage, since
 * the stage of a won or lost opportunity no longer means anything.
 */
export async function updatePipeline(
  db: TavelleDb,
  where: Where,
  pipelineId: string,
  input: PipelinesUpdateInput,
) {
  const pipeline = (await listPipelines(db, where)).find((p) => p.id === pipelineId);
  if (!pipeline) return { error: "not_found" as const };

  if (input.stages) {
    const keptIds = new Set(input.stages.map((s) => s.id).filter(Boolean));
    const unknown = [...keptIds].filter((id) => !pipeline.stages.some((s) => s.id === id));
    if (unknown.length > 0) return { error: "unknown_stage" as const };

    const removed = pipeline.stages.filter((s) => !keptIds.has(s.id));
    if (removed.length > 0) {
      const inUse = await db
        .select({ stageId: opportunities.stageId, count: sql<number>`count(*)` })
        .from(opportunities)
        .where(
          and(
            eq(opportunities.status, "open"),
            inArray(
              opportunities.stageId,
              removed.map((s) => s.id),
            ),
          ),
        )
        .groupBy(opportunities.stageId)
        .all();
      if (inUse.length > 0) {
        const names = inUse
          .map((u) => removed.find((s) => s.id === u.stageId)?.name)
          .filter(Boolean);
        return { error: "stage_in_use" as const, stages: names as string[] };
      }
    }

    // Write the new order: update kept stages, create new ones.
    const now = new Date();
    let firstStageId: string | null = null;
    for (const [i, stage] of input.stages.entries()) {
      if (stage.id) {
        await db
          .update(pipelineStages)
          .set({ name: stage.name, position: i + 1 })
          .where(eq(pipelineStages.id, stage.id));
        firstStageId ??= stage.id;
      } else {
        const id = newId();
        await db.insert(pipelineStages).values({
          id,
          orgId: where.orgId,
          businessId: where.businessId,
          pipelineId,
          name: stage.name,
          position: i + 1,
          createdAt: now,
        });
        firstStageId ??= id;
      }
    }
    if (removed.length > 0 && firstStageId) {
      const removedIds = removed.map((s) => s.id);
      await db
        .update(opportunities)
        .set({ stageId: firstStageId })
        .where(inArray(opportunities.stageId, removedIds));
      await db.delete(pipelineStages).where(inArray(pipelineStages.id, removedIds));
    }
  }

  if (input.name !== undefined) {
    await db
      .update(pipelines)
      .set({ name: input.name, updatedAt: new Date() })
      .where(eq(pipelines.id, pipelineId));
  }
  const updated = (await listPipelines(db, where)).find((p) => p.id === pipelineId);
  return { pipeline: updated! };
}

/* ——— Opportunities ——— */

export function serializeOpportunity(
  row: OpportunityRow & { customerName: string; customerPriority?: string | null },
) {
  return {
    id: row.id,
    clientId: row.clientId,
    customerName: row.customerName,
    customerPriority: row.customerPriority ?? null,
    pipelineId: row.pipelineId,
    stageId: row.stageId,
    title: row.title,
    valueCents: row.valueCents,
    ownerUserId: row.ownerUserId,
    expectedCloseDate: row.expectedCloseDate,
    nextFollowUp: row.nextFollowUp,
    status: row.status as "open" | "won" | "lost",
    lostReason: row.lostReason,
    closedAt: row.closedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function opportunitySelect(db: TavelleDb) {
  return db
    .select({
      opportunity: opportunities,
      customerName: clients.name,
      customerPriority: clients.priority,
    })
    .from(opportunities)
    .innerJoin(clients, eq(clients.id, opportunities.clientId));
}

export async function listOpportunities(
  db: TavelleDb,
  where: Where,
  filter: { pipelineId?: string; clientId?: string },
) {
  const rows = await opportunitySelect(db)
    .where(
      and(
        eq(opportunities.orgId, where.orgId),
        eq(opportunities.businessId, where.businessId),
        isNull(clients.deletedAt),
        filter.pipelineId ? eq(opportunities.pipelineId, filter.pipelineId) : undefined,
        filter.clientId ? eq(opportunities.clientId, filter.clientId) : undefined,
      ),
    )
    .orderBy(desc(opportunities.updatedAt))
    .limit(1000)
    .all();
  return rows.map((r) => ({
    ...r.opportunity,
    customerName: r.customerName,
    customerPriority: r.customerPriority,
  }));
}

export async function getOpportunity(db: TavelleDb, where: Where, id: string) {
  const row = await opportunitySelect(db)
    .where(
      and(
        eq(opportunities.id, id),
        eq(opportunities.orgId, where.orgId),
        eq(opportunities.businessId, where.businessId),
      ),
    )
    .get();
  return row
    ? {
        ...row.opportunity,
        customerName: row.customerName,
        customerPriority: row.customerPriority,
      }
    : null;
}

export async function createOpportunity(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  input: OpportunitiesCreateInput,
) {
  const customer = await db
    .select({ id: clients.id })
    .from(clients)
    .where(
      and(
        eq(clients.id, input.clientId),
        eq(clients.orgId, tenant.orgId),
        eq(clients.businessId, tenant.businessId),
        isNull(clients.deletedAt),
      ),
    )
    .get();
  if (!customer) return { error: "customer_not_found" as const };

  const pipeline = (await listPipelines(db, tenant)).find((p) => p.id === input.pipelineId);
  if (!pipeline) return { error: "pipeline_not_found" as const };
  const stage = input.stageId
    ? pipeline.stages.find((s) => s.id === input.stageId)
    : pipeline.stages[0];
  if (!stage) return { error: "stage_not_in_pipeline" as const };

  if (input.ownerUserId && !(await ownerIsMember(db, tenant.orgId, input.ownerUserId))) {
    return { error: "owner_not_member" as const };
  }

  const id = newId();
  const now = new Date();
  await db.insert(opportunities).values({
    id,
    orgId: tenant.orgId,
    businessId: tenant.businessId,
    clientId: input.clientId,
    pipelineId: pipeline.id,
    stageId: stage.id,
    title: input.title,
    valueCents: input.valueCents,
    ownerUserId: input.ownerUserId ?? null,
    expectedCloseDate: input.expectedCloseDate ?? null,
    nextFollowUp: input.nextFollowUp ?? null,
    status: "open",
    createdAt: now,
    updatedAt: now,
  });
  await recordActivity(db, tenant, {
    action: "opportunities.create",
    entityType: "opportunity",
    entityId: id,
    metadata: {
      clientId: input.clientId,
      title: input.title,
      valueCents: input.valueCents,
      stage: stage.name,
    },
  });
  const opportunity = await getOpportunity(db, tenant, id);
  return { opportunity: opportunity! };
}

export async function updateOpportunity(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  id: string,
  input: OpportunitiesUpdateInput,
) {
  const existing = await getOpportunity(db, tenant, id);
  if (!existing) return { error: "not_found" as const };

  const pipeline = (await listPipelines(db, tenant)).find((p) => p.id === existing.pipelineId);
  const stageName = (stageId: string) =>
    pipeline?.stages.find((s) => s.id === stageId)?.name ?? "";
  if (input.stageId !== undefined && !pipeline?.stages.some((s) => s.id === input.stageId)) {
    return { error: "stage_not_in_pipeline" as const };
  }
  if (input.ownerUserId && !(await ownerIsMember(db, tenant.orgId, input.ownerUserId))) {
    return { error: "owner_not_member" as const };
  }

  const now = new Date();
  const nextStatus = input.status ?? existing.status;
  const statusChanged = nextStatus !== existing.status;
  const patch = {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.valueCents !== undefined ? { valueCents: input.valueCents } : {}),
    ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
    ...(input.expectedCloseDate !== undefined
      ? { expectedCloseDate: input.expectedCloseDate }
      : {}),
    ...(input.nextFollowUp !== undefined ? { nextFollowUp: input.nextFollowUp } : {}),
    ...(input.stageId !== undefined ? { stageId: input.stageId } : {}),
    ...(statusChanged
      ? nextStatus === "open"
        ? { status: "open", closedAt: null, lostReason: null }
        : {
            status: nextStatus,
            closedAt: now,
            // A closed opportunity has nothing left to chase.
            nextFollowUp: null,
            lostReason: nextStatus === "lost" ? (input.lostReason ?? null) : null,
          }
      : input.lostReason !== undefined && existing.status === "lost"
        ? { lostReason: input.lostReason }
        : {}),
    updatedAt: now,
  };
  await db.update(opportunities).set(patch).where(eq(opportunities.id, existing.id));

  // Winning a deal automatically promotes a prospect to an active customer.
  let promotedToActive = false;
  if (statusChanged && nextStatus === "won") {
    const updatedClient = await db
      .update(clients)
      .set({ status: "active", updatedAt: now })
      .where(
        and(
          eq(clients.id, existing.clientId),
          eq(clients.orgId, tenant.orgId),
          eq(clients.businessId, tenant.businessId),
          eq(clients.status, "prospect"),
        ),
      )
      .returning({ id: clients.id })
      .get();
    promotedToActive = Boolean(updatedClient);
  }

  const op = opportunityOpFor(existing, input);
  await recordActivity(db, tenant, {
    action: op,
    entityType: "opportunity",
    entityId: existing.id,
    metadata: {
      clientId: existing.clientId,
      title: input.title ?? existing.title,
      ...(op === "opportunities.moveStage"
        ? { from: stageName(existing.stageId), to: stageName(input.stageId!) }
        : {}),
      ...(op === "opportunities.markWon"
        ? {
            valueCents: input.valueCents ?? existing.valueCents,
            ...(promotedToActive ? { promotedToActive: true } : {}),
          }
        : {}),
      ...(op === "opportunities.markLost" && input.lostReason
        ? { reason: input.lostReason }
        : {}),
    },
  });

  const opportunity = await getOpportunity(db, tenant, existing.id);
  return { opportunity: opportunity! };
}

/** Stage moves, outcome changes and edits for one opportunity, newest first. */
export async function listOpportunityHistory(db: TavelleDb, where: Where, id: string) {
  const existing = await getOpportunity(db, where, id);
  if (!existing) return null;
  return db
    .select({
      id: activityEvents.id,
      action: activityEvents.action,
      entityType: activityEvents.entityType,
      entityId: activityEvents.entityId,
      metadata: activityEvents.metadata,
      createdAt: activityEvents.createdAt,
      actorName: user.name,
      actorEmail: user.email,
    })
    .from(activityEvents)
    .leftJoin(user, eq(user.id, activityEvents.actorUserId))
    .where(
      and(
        eq(activityEvents.orgId, where.orgId),
        eq(activityEvents.businessId, where.businessId),
        eq(activityEvents.entityType, "opportunity"),
        eq(activityEvents.entityId, id),
      ),
    )
    .orderBy(desc(activityEvents.createdAt))
    .limit(100)
    .all();
}
