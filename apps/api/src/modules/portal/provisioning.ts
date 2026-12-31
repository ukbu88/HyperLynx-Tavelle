import { and, eq, isNull } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import {
  account,
  businesses,
  clients,
  contacts,
  memberships,
  portalAccess,
  user,
  type TavelleDb,
} from "@tavelle/db";
import type { PortalProvisionInput } from "@tavelle/contracts";
import type { BusinessTenantContext } from "../../env.js";
import { newId } from "../../lib/ids.js";

const PASSWORD_WORDS = [
  "harbour", "cedar", "coastal", "summit", "beacon", "timber", "canyon", "meadow",
  "silver", "copper", "breeze", "lagoon", "falcon", "orchid", "quartz", "walnut",
  "anchor", "bridge", "clover", "desert", "island", "jasper", "laurel", "marina",
  "nectar", "pebble", "ripple", "spruce", "thistle", "velvet", "willow", "zephyr",
  "acorn", "alder", "amber", "apricot", "aspen", "autumn", "badger", "bamboo",
  "barley", "basalt", "birch", "blossom", "boulder", "brook", "cairn", "canopy",
  "caramel", "cascade", "cavern", "chimes", "citrus", "cliff", "cobalt", "coral",
  "cotton", "cove", "crane", "creek", "crimson", "crystal", "cypress", "dahlia",
  "dawn", "delta", "drift", "dune", "eagle", "ember", "emerald", "estuary",
  "fern", "field", "finch", "fjord", "flora", "forest", "fountain", "frost",
  "garden", "garnet", "geyser", "glacier", "glade", "granite", "grove", "gully",
  "haven", "hazel", "heather", "heron", "hollow", "horizon", "indigo", "inlet",
  "ivory", "juniper", "kelp", "kestrel", "kingfisher", "laguna", "lantern", "larch",
  "linden", "lotus", "lunar", "lupine", "maple", "marble", "marsh", "mist",
  "monarch", "moss", "myrtle", "nebula", "nickel", "north", "nutmeg", "oasis",
  "olive", "onyx", "opal", "osprey", "otter", "palms", "papaya", "pasture",
] as const;

type AccessRow = typeof portalAccess.$inferSelect;

/**
 * Generates a human-typeable, high-entropy password (e.g. `Cedar-Harbour-Summit-4821`)
 * using Web Crypto so clients can easily type it on a phone without ambiguous characters.
 */
export function generateReadablePassword(): string {
  const bytes = new Uint8Array(3);
  crypto.getRandomValues(bytes);
  const w1 = PASSWORD_WORDS[bytes[0]! & 0x7f]!;
  const w2 = PASSWORD_WORDS[bytes[1]! & 0x7f]!;
  const w3 = PASSWORD_WORDS[bytes[2]! & 0x7f]!;

  // Rejection-sample a 4-digit number in [1000, 9999] with no modulo bias.
  const numBuf = new Uint16Array(1);
  let num = 0;
  do {
    crypto.getRandomValues(numBuf);
    num = numBuf[0]!;
  } while (num >= 63000);
  const digits = 1000 + (num % 9000);

  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return `${cap(w1)}-${cap(w2)}-${cap(w3)}-${digits}`;
}

/**
 * Ensures a Better Auth user + credential account exists for this email.
 * Never overwrites the password or email verification state of an existing
 * staff member, a user belonging to another organisation/business/client, or
 * an unrelated pre-existing account. Newly created portal accounts always start
 * with `emailVerified: false` so portal provisioning can never forge mailbox
 * verification (e.g. for `PLATFORM_ADMIN_EMAILS`).
 */
async function ensureClientCredentialAccount(
  db: TavelleDb,
  params: {
    email: string;
    name: string;
    rawPassword: string;
    allowPasswordOverwrite: boolean;
    ownerScope?: { orgId: string; businessId: string; clientId: string };
  },
): Promise<{ userId: string; passwordSet: boolean }> {
  const email = params.email.trim().toLowerCase();
  const now = new Date();
  const existingUser = await db.select().from(user).where(eq(user.email, email)).get();

  if (!existingUser) {
    const userId = newId();
    const hashed = await hashPassword(params.rawPassword);
    await db.insert(user).values({
      id: userId,
      name: params.name,
      email,
      emailVerified: false,
      image: null,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(account).values({
      id: newId(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: hashed,
      createdAt: now,
      updatedAt: now,
    });
    return { userId, passwordSet: true };
  }

  // Never touch the password/account of a staff member who belongs to an organisation.
  const isStaff = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(eq(memberships.userId, existingUser.id))
    .get();
  if (isStaff) {
    return { userId: existingUser.id, passwordSet: false };
  }

  // Never touch the password/account of an existing user who has portal access
  // outside this exact (orgId, businessId, clientId), or no matching portal row.
  const existingPortalRows = await db
    .select({
      orgId: portalAccess.orgId,
      businessId: portalAccess.businessId,
      clientId: portalAccess.clientId,
    })
    .from(portalAccess)
    .where(eq(portalAccess.userId, existingUser.id))
    .all();
  if (params.ownerScope) {
    const scope = params.ownerScope;
    const ownsThisClientOnly =
      existingPortalRows.length > 0 &&
      existingPortalRows.every(
        (r) =>
          r.orgId === scope.orgId &&
          r.businessId === scope.businessId &&
          r.clientId === scope.clientId,
      );
    if (!ownsThisClientOnly) {
      return { userId: existingUser.id, passwordSet: false };
    }
  } else if (existingPortalRows.length > 0) {
    return { userId: existingUser.id, passwordSet: false };
  }

  const existingCred = await db
    .select()
    .from(account)
    .where(and(eq(account.userId, existingUser.id), eq(account.providerId, "credential")))
    .get();

  if (!existingCred) {
    const hashed = await hashPassword(params.rawPassword);
    await db.insert(account).values({
      id: newId(),
      accountId: existingUser.id,
      providerId: "credential",
      userId: existingUser.id,
      password: hashed,
      createdAt: now,
      updatedAt: now,
    });
    return { userId: existingUser.id, passwordSet: true };
  }

  if (params.allowPasswordOverwrite) {
    const hashed = await hashPassword(params.rawPassword);
    await db
      .update(account)
      .set({ password: hashed, updatedAt: now })
      .where(eq(account.id, existingCred.id));
    return { userId: existingUser.id, passwordSet: true };
  }

  return { userId: existingUser.id, passwordSet: false };
}

/**
 * One-step client portal account provisioning: resolves or creates the contact,
 * creates/updates their Better Auth email+password login with a generated (or
 * staff-chosen) password, and activates `portal_access` immediately.
 */
export async function provisionPortalAccount(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  clientId: string,
  input: PortalProvisionInput,
) {
  const customer = await db
    .select()
    .from(clients)
    .where(
      and(
        eq(clients.id, clientId),
        eq(clients.orgId, tenant.orgId),
        eq(clients.businessId, tenant.businessId),
        isNull(clients.deletedAt),
      ),
    )
    .get();
  if (!customer) return { error: "not_found" as const };

  let contactRow: typeof contacts.$inferSelect | undefined;
  if (input.contactId) {
    contactRow = await db
      .select()
      .from(contacts)
      .where(
        and(
          eq(contacts.id, input.contactId),
          eq(contacts.clientId, clientId),
          eq(contacts.orgId, tenant.orgId),
          eq(contacts.businessId, tenant.businessId),
        ),
      )
      .get();
    if (!contactRow) return { error: "not_found" as const };
    const nextEmail = input.email?.trim().toLowerCase() ?? contactRow.email?.trim().toLowerCase() ?? null;
    if (!nextEmail) return { error: "contact_needs_email" as const };
    const nextPhone = input.phone !== undefined ? (input.phone?.trim() || null) : contactRow.phone;
    if (nextEmail !== contactRow.email || nextPhone !== contactRow.phone) {
      await db
        .update(contacts)
        .set({ email: nextEmail, phone: nextPhone, updatedAt: new Date() })
        .where(eq(contacts.id, contactRow.id));
      contactRow = { ...contactRow, email: nextEmail, phone: nextPhone };
    }
  } else {
    const cleanEmail = input.email!.trim().toLowerCase();
    const cleanName = input.name!.trim();
    const cleanPhone = input.phone?.trim() || null;
    const existingByEmail = await db
      .select()
      .from(contacts)
      .where(
        and(
          eq(contacts.clientId, clientId),
          eq(contacts.orgId, tenant.orgId),
          eq(contacts.businessId, tenant.businessId),
        ),
      )
      .all();
    contactRow = existingByEmail.find((c) => c.email?.trim().toLowerCase() === cleanEmail);
    if (!contactRow) {
      const now = new Date();
      const newContact: typeof contacts.$inferInsert = {
        id: newId(),
        orgId: tenant.orgId,
        businessId: tenant.businessId,
        clientId,
        name: cleanName,
        role: null,
        email: cleanEmail,
        phone: cleanPhone,
        isPrimary: existingByEmail.length === 0,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(contacts).values(newContact);
      contactRow = {
        ...newContact,
        role: null,
        email: cleanEmail,
        phone: cleanPhone,
        isPrimary: existingByEmail.length === 0,
        createdAt: now,
        updatedAt: now,
      };
    } else if (cleanPhone && !contactRow.phone) {
      await db
        .update(contacts)
        .set({ phone: cleanPhone, updatedAt: new Date() })
        .where(eq(contacts.id, contactRow.id));
      contactRow = { ...contactRow, phone: cleanPhone };
    }
  }

  const email = contactRow.email!.trim().toLowerCase();
  const rawPassword = input.password?.trim() || generateReadablePassword();
  const cred = await ensureClientCredentialAccount(db, {
    email,
    name: contactRow.name,
    rawPassword,
    allowPasswordOverwrite: true,
    ownerScope: { orgId: tenant.orgId, businessId: tenant.businessId, clientId },
  });

  const now = new Date();
  const existing = await db
    .select()
    .from(portalAccess)
    .where(and(eq(portalAccess.clientId, clientId), eq(portalAccess.email, email)))
    .get();

  let accessRow: AccessRow;
  if (existing) {
    const patch = {
      contactId: contactRow.id,
      name: contactRow.name,
      userId: cred.userId,
      status: "active" as const,
      inviteTokenHash: null,
      inviteExpiresAt: null,
      acceptedAt: existing.acceptedAt ?? now,
      updatedAt: now,
    };
    await db.update(portalAccess).set(patch).where(eq(portalAccess.id, existing.id));
    accessRow = { ...existing, ...patch };
  } else {
    accessRow = {
      id: newId(),
      orgId: tenant.orgId,
      businessId: tenant.businessId,
      clientId,
      contactId: contactRow.id,
      email,
      name: contactRow.name,
      userId: cred.userId,
      status: "active",
      inviteTokenHash: null,
      inviteExpiresAt: null,
      invitedByUserId: tenant.actorUserId,
      acceptedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(portalAccess).values(accessRow);
  }

  const biz = await db
    .select({ name: businesses.name })
    .from(businesses)
    .where(eq(businesses.id, tenant.businessId))
    .get();

  return {
    access: accessRow,
    customerName: customer.name,
    businessName: biz?.name ?? "Tavelle",
    phone: contactRow.phone,
    password: cred.passwordSet ? rawPassword : null,
    passwordSet: cred.passwordSet,
  };
}

/**
 * Generates (or applies) a fresh password for an existing portal login.
 */
export async function resetPortalAccountPassword(
  db: TavelleDb,
  tenant: BusinessTenantContext,
  accessId: string,
  customPassword?: string,
) {
  const row = await db
    .select()
    .from(portalAccess)
    .where(
      and(
        eq(portalAccess.id, accessId),
        eq(portalAccess.orgId, tenant.orgId),
        eq(portalAccess.businessId, tenant.businessId),
      ),
    )
    .get();
  if (!row) return { error: "not_found" as const };

  const rawPassword = customPassword?.trim() || generateReadablePassword();
  const cred = await ensureClientCredentialAccount(db, {
    email: row.email,
    name: row.name,
    rawPassword,
    allowPasswordOverwrite: true,
    ownerScope: { orgId: tenant.orgId, businessId: tenant.businessId, clientId: row.clientId },
  });

  if (!cred.passwordSet) {
    return { error: "staff_account" as const };
  }

  const now = new Date();
  const patch = {
    userId: cred.userId,
    status: row.status === "invited" ? ("active" as const) : row.status,
    inviteTokenHash: null,
    inviteExpiresAt: null,
    acceptedAt: row.acceptedAt ?? now,
    updatedAt: now,
  };
  await db.update(portalAccess).set(patch).where(eq(portalAccess.id, row.id));

  const [contactRow, biz] = await Promise.all([
    row.contactId
      ? db.select({ phone: contacts.phone }).from(contacts).where(eq(contacts.id, row.contactId)).get()
      : Promise.resolve(undefined),
    db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, tenant.businessId)).get(),
  ]);

  return {
    access: { ...row, ...patch },
    businessName: biz?.name ?? "Tavelle",
    phone: contactRow?.phone ?? null,
    password: rawPassword,
  };
}
