import { and, desc, eq, isNull, or } from "drizzle-orm";
import { agentMemories, type TavelleDb } from "@tavelle/db";
import type {
  AgentMemory,
  AgentMemoryCategory,
  AgentMemoryCreateInput,
  AgentMemoryUpdateInput,
} from "@tavelle/contracts";
import { newId } from "../../lib/ids.js";

const MAX_MEMORIES_PER_USER_ORG = 100;

export function serializeMemory(row: typeof agentMemories.$inferSelect): AgentMemory {
  return {
    id: row.id,
    orgId: row.orgId,
    userId: row.userId,
    businessId: row.businessId ?? null,
    category: row.category as AgentMemoryCategory,
    content: row.content,
    pinned: Boolean(row.pinned),
    source: row.source === "user" ? "user" : "agent",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function normalizeMemoryText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * List memories visible to this exact user within the active org and business.
 * Strictly isolated by (orgId, userId) — no other user's memories are ever returned.
 */
export async function listUserMemories(
  db: TavelleDb,
  opts: { orgId: string; userId: string; businessId: string; limit?: number },
): Promise<AgentMemory[]> {
  const rows = await db
    .select()
    .from(agentMemories)
    .where(
      and(
        eq(agentMemories.orgId, opts.orgId),
        eq(agentMemories.userId, opts.userId),
        or(
          isNull(agentMemories.businessId),
          eq(agentMemories.businessId, opts.businessId),
        ),
      ),
    )
    .orderBy(desc(agentMemories.pinned), desc(agentMemories.updatedAt))
    .limit(Math.min(100, Math.max(1, opts.limit ?? 50)))
    .all();

  return rows.map(serializeMemory);
}

/**
 * Create or deduplicate a persistent memory for this exact user.
 */
export async function upsertUserMemory(
  db: TavelleDb,
  opts: {
    orgId: string;
    userId: string;
    businessId: string;
    input: AgentMemoryCreateInput;
    source: "agent" | "user";
    sourceSessionId?: string | null;
  },
): Promise<AgentMemory> {
  const targetBusinessId = opts.input.scope === "personal" ? null : opts.businessId;
  const cleanContent = opts.input.content.trim().replace(/\s+/g, " ");
  const normalized = normalizeMemoryText(cleanContent);
  const now = new Date();

  const existingRows = await db
    .select()
    .from(agentMemories)
    .where(
      and(
        eq(agentMemories.orgId, opts.orgId),
        eq(agentMemories.userId, opts.userId),
        targetBusinessId === null
          ? isNull(agentMemories.businessId)
          : eq(agentMemories.businessId, targetBusinessId),
      ),
    )
    .orderBy(desc(agentMemories.updatedAt))
    .all();

  const duplicate = existingRows.find(
    (r) => normalizeMemoryText(r.content) === normalized,
  );
  if (duplicate) {
    await db
      .update(agentMemories)
      .set({
        category: opts.input.category,
        ...(opts.input.pinned !== undefined ? { pinned: opts.input.pinned } : {}),
        updatedAt: now,
      })
      .where(eq(agentMemories.id, duplicate.id));

    const refreshed = await db
      .select()
      .from(agentMemories)
      .where(eq(agentMemories.id, duplicate.id))
      .get();
    return serializeMemory(refreshed!);
  }

  // Enforce a soft cap per user/org by pruning oldest unpinned items when full.
  const allUserRows = await db
    .select()
    .from(agentMemories)
    .where(
      and(
        eq(agentMemories.orgId, opts.orgId),
        eq(agentMemories.userId, opts.userId),
      ),
    )
    .orderBy(desc(agentMemories.pinned), desc(agentMemories.updatedAt))
    .all();

  if (allUserRows.length >= MAX_MEMORIES_PER_USER_ORG) {
    const oldestUnpinned = [...allUserRows].reverse().find((r) => !r.pinned);
    if (oldestUnpinned) {
      await db.delete(agentMemories).where(eq(agentMemories.id, oldestUnpinned.id));
    }
  }

  const id = newId();
  await db.insert(agentMemories).values({
    id,
    orgId: opts.orgId,
    userId: opts.userId,
    businessId: targetBusinessId,
    category: opts.input.category,
    content: cleanContent,
    pinned: Boolean(opts.input.pinned),
    source: opts.source,
    sourceSessionId: opts.sourceSessionId ?? null,
    createdAt: now,
    updatedAt: now,
  });

  const saved = await db
    .select()
    .from(agentMemories)
    .where(eq(agentMemories.id, id))
    .get();
  return serializeMemory(saved!);
}

export async function updateUserMemory(
  db: TavelleDb,
  opts: {
    orgId: string;
    userId: string;
    id: string;
    patch: AgentMemoryUpdateInput;
  },
): Promise<AgentMemory | null> {
  const existing = await db
    .select()
    .from(agentMemories)
    .where(
      and(
        eq(agentMemories.id, opts.id),
        eq(agentMemories.orgId, opts.orgId),
        eq(agentMemories.userId, opts.userId),
      ),
    )
    .get();
  if (!existing) return null;

  await db
    .update(agentMemories)
    .set({
      ...(opts.patch.content !== undefined
        ? { content: opts.patch.content.trim().replace(/\s+/g, " ") }
        : {}),
      ...(opts.patch.category !== undefined ? { category: opts.patch.category } : {}),
      ...(opts.patch.pinned !== undefined ? { pinned: opts.patch.pinned } : {}),
      updatedAt: new Date(),
    })
    .where(eq(agentMemories.id, opts.id));

  const updated = await db
    .select()
    .from(agentMemories)
    .where(eq(agentMemories.id, opts.id))
    .get();
  return updated ? serializeMemory(updated) : null;
}

export async function deleteUserMemory(
  db: TavelleDb,
  opts: { orgId: string; userId: string; id: string },
): Promise<boolean> {
  const deleted = await db
    .delete(agentMemories)
    .where(
      and(
        eq(agentMemories.id, opts.id),
        eq(agentMemories.orgId, opts.orgId),
        eq(agentMemories.userId, opts.userId),
      ),
    )
    .returning({ id: agentMemories.id })
    .get();
  return Boolean(deleted);
}

/**
 * Format memories compactly for injection into the system prompt (~1800 char cap).
 */
export function formatMemoriesForPrompt(memories: readonly AgentMemory[]): string {
  if (memories.length === 0) return "";
  const pinned = memories.filter((m) => m.pinned);
  const biz = memories.filter((m) => !m.pinned && m.businessId !== null);
  const personal = memories.filter((m) => !m.pinned && m.businessId === null);

  const lines: string[] = [];
  let charCount = 0;
  const maxChars = 1800;

  const pushGroup = (label: string, items: AgentMemory[]) => {
    if (items.length === 0 || charCount >= maxChars) return;
    lines.push(`${label}:`);
    for (const m of items) {
      const line = `- [${m.category}] ${m.content} (id:${m.id})`;
      if (charCount + line.length > maxChars) break;
      lines.push(line);
      charCount += line.length;
    }
  };

  pushGroup("Pinned", pinned);
  pushGroup("This business", biz);
  pushGroup("Personal", personal);
  return lines.join("\n");
}
