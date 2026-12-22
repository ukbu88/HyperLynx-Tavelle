import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { websiteConnections } from "@tavelle/db";
import {
  CONNECTOR_PROTOCOL_VERSION,
  ConnectorPublishPayloadSchema,
  ConnectorUnpublishPayloadSchema,
  type ConnectorPublishPayload,
} from "@tavelle/contracts";
import type { AppVariables, Env } from "../../env.js";
import { getDb } from "../../lib/db.js";
import { sha256Hex } from "../../lib/hash.js";
import { allowsSeedTools } from "../../lib/runtime.js";
import { verifyConnectorSignature } from "./crypto.js";
import { base64ToBytes, extensionForMime } from "./media-sanitize.js";

/**
 * Reference / mock external website receiver for testing the universal Tavelle
 * Website Connector protocol (v2026-01) before connecting a live site.
 *
 * It stores its own independent copy of published posts and metadata-stripped
 * media in R2 under `mock-website/{connectionId}/...` so serving live pages
 * never depends on Tavelle's operational D1 tables.
 */

type StoredMockPost = {
  externalId: string;
  contentId: string;
  slug: string;
  version: number;
  title: string;
  faultDescription: string;
  workSummary: string;
  outcomeSummary: string;
  deviceCategory: string;
  serviceCategories: string[];
  seo: { title: string; description: string; keywords: string[] };
  media: Array<{
    id: string;
    role: string;
    caption: string;
    altText: string;
    sortOrder: number;
    url: string;
  }>;
  approvedAt: string;
  publishedAt: string;
  status: "published" | "unpublished";
  idempotencyKey: string;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMockPostHtml(post: StoredMockPost): string {
  const mediaHtml = post.media
    .map(
      (m) => `
      <figure style="margin:0;display:grid;gap:8px;">
        <img src="${escapeHtml(m.url)}" alt="${escapeHtml(m.altText)}" style="width:100%;border-radius:10px;border:1px solid rgba(20,22,26,.14);background:#fff;object-fit:cover;" />
        <figcaption style="font-size:13px;color:#4a4f57;"><strong>${escapeHtml(m.role.toUpperCase())}</strong> — ${escapeHtml(m.caption)}</figcaption>
      </figure>`,
    )
    .join("");

  const cats = post.serviceCategories
    .map(
      (c) =>
        `<span style="display:inline-block;padding:3px 10px;border-radius:999px;border:1px solid rgba(20,22,26,.16);font-size:12px;">${escapeHtml(c)}</span>`,
    )
    .join(" ");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(post.seo.title || post.title)}</title>
  <meta name="description" content="${escapeHtml(post.seo.description)}" />
</head>
<body style="margin:0;background:#e9e9e4;color:#14161a;font-family:'Instrument Sans',ui-sans-serif,system-ui,sans-serif;line-height:1.6;">
  <main style="max-width:760px;margin:0 auto;padding:40px 20px 64px;">
    <p style="margin:0 0 10px;font-family:ui-monospace,monospace;font-size:12px;color:#585d65;text-transform:uppercase;letter-spacing:.06em;">Mock Connected Website · Independent Copy (v${post.version})</p>
    <h1 style="margin:0 0 14px;font-size:28px;line-height:1.2;">${escapeHtml(post.title)}</h1>
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:28px;">${cats}</div>
    <section style="background:#fff;border:1px solid rgba(20,22,26,.15);border-radius:12px;padding:24px;display:grid;gap:20px;">
      <div>
        <h2 style="margin:0 0 6px;font-size:15px;">Reported Fault</h2>
        <p style="margin:0;color:#2a2d33;">${escapeHtml(post.faultDescription)}</p>
      </div>
      <div>
        <h2 style="margin:0 0 6px;font-size:15px;">Work Performed</h2>
        <p style="margin:0;color:#2a2d33;">${escapeHtml(post.workSummary)}</p>
      </div>
      <div>
        <h2 style="margin:0 0 6px;font-size:15px;">Outcome</h2>
        <p style="margin:0;color:#2a2d33;">${escapeHtml(post.outcomeSummary)}</p>
      </div>
      ${mediaHtml ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px;padding-top:8px;">${mediaHtml}</div>` : ""}
    </section>
    <footer style="margin-top:24px;font-size:12px;color:#585d65;">
      External ID: ${escapeHtml(post.externalId)} · Published: ${escapeHtml(post.publishedAt)}
    </footer>
  </main>
</body>
</html>`;
}

async function authenticateMockRequest(
  env: Env,
  req: Request,
  rawBody: string,
): Promise<
  | { ok: true; connectionId: string; idempotencyKey: string }
  | { ok: false; status: 400 | 401; error: string }
> {
  const version = req.headers.get("X-Tavelle-Protocol-Version");
  if (version !== CONNECTOR_PROTOCOL_VERSION) {
    return { ok: false, status: 400, error: "unsupported_protocol_version" };
  }
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "missing_bearer_token" };
  }
  const token = authHeader.slice(7).trim();
  const timestamp = req.headers.get("X-Tavelle-Timestamp") ?? "";
  const signature = req.headers.get("X-Tavelle-Signature") ?? "";
  const idempotencyKey = req.headers.get("X-Tavelle-Idempotency-Key") ?? "";
  if (!token || !timestamp || !signature || !idempotencyKey) {
    return { ok: false, status: 401, error: "missing_connector_headers" };
  }

  // Verify HMAC signature against the presented secret first.
  const sigOk = await verifyConnectorSignature(timestamp, rawBody, signature, token);
  if (!sigOk) {
    return { ok: false, status: 401, error: "invalid_signature" };
  }

  // Confirm the credential matches an active (non-revoked) website connection.
  const hash = await sha256Hex(token);
  const db = getDb(env);
  const conn = await db
    .select({ id: websiteConnections.id, status: websiteConnections.status })
    .from(websiteConnections)
    .where(eq(websiteConnections.credentialHash, hash))
    .get();
  if (!conn || conn.status !== "active") {
    return { ok: false, status: 401, error: "invalid_or_revoked_credential" };
  }

  return { ok: true, connectionId: conn.id, idempotencyKey };
}

async function storePublishedPost(
  env: Env,
  origin: string,
  connectionId: string,
  payload: ConnectorPublishPayload,
) {
  const idempKey = `mock-website/${connectionId}/idemp/${payload.idempotencyKey}.json`;
  const existing = await env.FILES.get(idempKey);
  if (existing) {
    return (await existing.json()) as {
      ok: true;
      externalId: string;
      liveUrl: string;
      status: "published";
      receivedAt: string;
      idempotentReplay: true;
    };
  }

  const externalId = `mock_${payload.contentId.slice(0, 12)}`;
  const mediaOut: StoredMockPost["media"] = [];

  for (const m of payload.media) {
    const ext = extensionForMime(m.contentType);
    const fileName = `${m.id}.${ext}`;
    const mediaKey = `mock-website/${connectionId}/media/${fileName}`;
    const bytes = base64ToBytes(m.base64Data);
    await env.FILES.put(mediaKey, bytes, {
      httpMetadata: {
        contentType: m.contentType,
        cacheControl: "public, max-age=86400",
      },
    });
    mediaOut.push({
      id: m.id,
      role: m.role,
      caption: m.caption,
      altText: m.altText,
      sortOrder: m.sortOrder,
      url: `${origin}/api/mock-website/media/${connectionId}/${fileName}`,
    });
  }

  const stored: StoredMockPost = {
    externalId,
    contentId: payload.contentId,
    slug: payload.slug,
    version: payload.version,
    title: payload.title,
    faultDescription: payload.faultDescription,
    workSummary: payload.workSummary,
    outcomeSummary: payload.outcomeSummary,
    deviceCategory: payload.deviceCategory,
    serviceCategories: payload.serviceCategories,
    seo: payload.seo,
    media: mediaOut,
    approvedAt: payload.approvedAt,
    publishedAt: payload.publishedAt,
    status: "published",
    idempotencyKey: payload.idempotencyKey,
  };

  const postKey = `mock-website/${connectionId}/posts/${payload.slug}.json`;
  await env.FILES.put(postKey, JSON.stringify(stored), {
    httpMetadata: { contentType: "application/json" },
  });

  const response = {
    ok: true as const,
    externalId,
    liveUrl: `${origin}/api/mock-website/posts/${connectionId}/${encodeURIComponent(payload.slug)}`,
    status: "published" as const,
    receivedAt: new Date().toISOString(),
  };

  await env.FILES.put(idempKey, JSON.stringify({ ...response, idempotentReplay: true }), {
    httpMetadata: { contentType: "application/json" },
  });

  return response;
}

export const mockWebsiteRoutes = new Hono<{ Bindings: Env; Variables: AppVariables }>();

mockWebsiteRoutes.post("/mock-website/v1/publications", async (c) => {
  if (!allowsSeedTools(c.env)) {
    return c.json({ error: "not_found" }, 404);
  }
  const rawBody = await c.req.text();
  const auth = await authenticateMockRequest(c.env, c.req.raw, rawBody);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = ConnectorPublishPayloadSchema.safeParse(json);
  if (!parsed.success) {
    return c.json({ error: "invalid_payload", details: parsed.error.flatten() }, 400);
  }

  const origin = new URL(c.req.url).origin;
  const result = await storePublishedPost(c.env, origin, auth.connectionId, parsed.data);
  return c.json(result, 200);
});

mockWebsiteRoutes.post("/mock-website/v1/publications/unpublish", async (c) => {
  if (!allowsSeedTools(c.env)) {
    return c.json({ error: "not_found" }, 404);
  }
  const rawBody = await c.req.text();
  const auth = await authenticateMockRequest(c.env, c.req.raw, rawBody);
  if (!auth.ok) return c.json({ error: auth.error }, auth.status);

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = ConnectorUnpublishPayloadSchema.safeParse(json);
  if (!parsed.success) {
    return c.json({ error: "invalid_payload", details: parsed.error.flatten() }, 400);
  }

  const postKey = `mock-website/${auth.connectionId}/posts/${parsed.data.slug}.json`;
  const existing = await c.env.FILES.get(postKey);
  if (existing) {
    await c.env.FILES.delete(postKey);
  }

  return c.json({
    ok: true,
    externalId: parsed.data.externalId ?? `mock_${parsed.data.contentId.slice(0, 12)}`,
    liveUrl: null,
    status: "unpublished",
    receivedAt: new Date().toISOString(),
  });
});

mockWebsiteRoutes.get("/mock-website/posts/:connectionId/:slug", async (c) => {
  if (!allowsSeedTools(c.env)) {
    return c.json({ error: "not_found" }, 404);
  }
  const connectionId = c.req.param("connectionId");
  const slug = c.req.param("slug");
  const postKey = `mock-website/${connectionId}/posts/${slug}.json`;
  const obj = await c.env.FILES.get(postKey);
  if (!obj) {
    return c.text("Not found — post is not currently published on this mock website.", 404);
  }
  const post = (await obj.json()) as StoredMockPost;
  if (c.req.query("format") === "json") {
    return c.json(post);
  }
  return c.html(renderMockPostHtml(post));
});

mockWebsiteRoutes.get("/mock-website/media/:connectionId/:file", async (c) => {
  if (!allowsSeedTools(c.env)) {
    return c.json({ error: "not_found" }, 404);
  }
  const connectionId = c.req.param("connectionId");
  const file = c.req.param("file");
  if (!/^[a-zA-Z0-9._-]+$/.test(file)) {
    return c.json({ error: "invalid_file" }, 400);
  }
  const obj = await c.env.FILES.get(`mock-website/${connectionId}/media/${file}`);
  if (!obj) return c.json({ error: "not_found" }, 404);
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType ?? "application/octet-stream",
      "Cache-Control": "public, max-age=86400",
    },
  });
});
