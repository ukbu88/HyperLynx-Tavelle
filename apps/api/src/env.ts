export type Env = {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS?: Fetcher;
  ENVIRONMENT?: string;
  /** Better Auth secret — set via wrangler secret / .dev.vars */
  BETTER_AUTH_SECRET?: string;
  /** Public origin for auth links (e.g. https://tavelle-api-staging….workers.dev) */
  BETTER_AUTH_URL?: string;
  /** Comma-separated emails allowed to provision orgs (invite-only ops). */
  PLATFORM_ADMIN_EMAILS?: string;
  /** Local-only: "1" signs every loopback request in as the dev user (see middleware/dev-auth.ts). */
  DEV_AUTH_BYPASS?: string;
  /** Local-only: email for the bypass user. Defaults to the first PLATFORM_ADMIN_EMAILS entry. */
  DEV_AUTH_EMAIL?: string;
  /** Optional transactional email (stubbed when unset). */
  EMAIL_FROM?: string;
  EMAIL_API_KEY?: string;
  /**
   * Phone notifications (Web Push). A key pair made once per environment with
   * `node scripts/make-vapid-keys.mjs`; the private half is a secret. With no
   * keys set, notifications are simply off.
   */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** Who a push service can contact about these notifications: a mailto: or https: address. */
  VAPID_SUBJECT?: string;
};

export type AppSessionUser = {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
};

export type TenantContext = {
  orgId: string;
  /** Active business workspace — null when org has no businesses yet. */
  businessId: string | null;
  /** Enabled module keys for the active business (empty when none). */
  modules: readonly string[];
  actorUserId: string;
  actorKind: "staff";
  role: "owner" | "admin" | "member" | "viewer";
  clientId?: string;
};

/** Tenant with a resolved business — required for CRM domain ops. */
export type BusinessTenantContext = TenantContext & {
  businessId: string;
};

export type AppVariables = {
  requestId: string;
  sessionUser: AppSessionUser | null;
  tenant: TenantContext | null;
};
