export type Env = {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS?: Fetcher;
  ENVIRONMENT?: string;
  /** Better Auth secret — set via wrangler secret / .dev.vars */
  BETTER_AUTH_SECRET?: string;
  /** Public origin for auth links (e.g. https://tavelle-api-staging….workers.dev) */
  BETTER_AUTH_URL?: string;
  /** Optional comma-separated extra trusted origins (e.g. custom domains). */
  TRUSTED_ORIGINS?: string;
  /** Comma-separated emails allowed to provision orgs (invite-only ops). */
  PLATFORM_ADMIN_EMAILS?: string;
  /** Local-only: "1" signs every loopback request in as the dev user (see middleware/dev-auth.ts). */
  DEV_AUTH_BYPASS?: string;
  /** Local-only: email for the bypass user. Defaults to the first PLATFORM_ADMIN_EMAILS entry. */
  DEV_AUTH_EMAIL?: string;
  /** Optional transactional email (stubbed when unset). */
  EMAIL_FROM?: string;
  EMAIL_API_KEY?: string;
  /** Optional SMS via Twilio REST API (disabled when unset). TWILIO_FROM may be E.164 or MG… Messaging Service SID. */
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM?: string;
  /** Tavelle Intelligence (Gemini Developer API). */
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_FALLBACK_MODELS?: string;
  GEMINI_TIMEOUT_MS?: string;
  /**
   * Phone notifications (Web Push). A key pair made once per environment with
   * `node scripts/make-vapid-keys.mjs`; the private half is a secret. With no
   * keys set, notifications are simply off.
   */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** Who a push service can contact about these notifications: a mailto: or https: address. */
  VAPID_SUBJECT?: string;
  /** Optional AES-GCM key material for encrypting stored website connector secrets (falls back to BETTER_AUTH_SECRET). */
  CONNECTOR_SECRET_KEY?: string;
  /** Optional Phase 05 Jev System 1 triage configuration (graceful deterministic fallback when unset). */
  JEV_API_URL?: string;
  JEV_API_KEY?: string;
  JEV_MODEL?: string;
  JEV_TIMEOUT_MS?: string;
  /** Optional Phase 06 Tavily external research configuration (disabled when unset). */
  TAVILY_API_KEY?: string;
  TAVILY_TIMEOUT_MS?: string;
  /** Optional Phase 06 Gemini System 2 model override (defaults to gemini-2.5-flash). */
  GEMINI_SYSTEM2_MODEL?: string;
  /** Optional Phase 07 live execution gate ("1" enables live adapters; default false). */
  OCP_LIVE_EXECUTION_ENABLED?: string;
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
  /** Verified active membership row ID for per-business allowlist checks. */
  membershipId?: string;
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
