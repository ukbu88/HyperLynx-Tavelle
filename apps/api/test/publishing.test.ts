import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  businesses,
  businessModuleConfig,
  memberships,
  organisations,
  repairRecords,
  user,
} from "@tavelle/db";
import { can } from "@tavelle/contracts";
import type { Env } from "../src/env.js";
import { app } from "../src/index.js";
import { ACTIVE_BUSINESS_COOKIE, ACTIVE_ORG_COOKIE } from "../src/middleware/tenant.js";
import { createMigratedTestDb } from "./sqlite-d1.js";
import {
  decryptSecret,
  encryptSecret,
  generateConnectorCredential,
  signConnectorPayload,
  verifyConnectorSignature,
} from "../src/modules/publishing/crypto.js";
import { stripImageMetadata, validateRepairImage } from "../src/modules/publishing/media-sanitize.js";
import { scanAndRedactSensitiveInfo } from "../src/modules/publishing/privacy.js";
import { dispatchPublication } from "../src/modules/publishing/connector.js";
import {
  approveContentItem,
  createRepairRecord,
  createWebsiteConnection,
  generateContentForRepair,
  getRepairRecordRow,
  storeRepairMedia,
  updateContentItem,
  validateConnectorEndpoint,
} from "../src/modules/publishing/service.js";

function createMemoryR2() {
  const store = new Map<string, { bytes: Uint8Array; httpMetadata?: R2HTTPMetadata }>();
  return {
    store,
    async put(
      key: string,
      value: ArrayBuffer | ArrayBufferView | string | ReadableStream | null,
      opts?: R2PutOptions,
    ) {
      let bytes: Uint8Array;
      if (typeof value === "string") {
        bytes = new TextEncoder().encode(value);
      } else if (value instanceof Uint8Array) {
        bytes = new Uint8Array(value);
      } else if (ArrayBuffer.isView(value)) {
        bytes = new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
      } else if (value instanceof ArrayBuffer) {
        bytes = new Uint8Array(value.slice(0));
      } else {
        bytes = new Uint8Array(0);
      }
      store.set(key, { bytes, httpMetadata: opts?.httpMetadata as R2HTTPMetadata | undefined });
      return {} as R2Object;
    },
    async get(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        httpMetadata: entry.httpMetadata,
        size: entry.bytes.byteLength,
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(entry.bytes);
            controller.close();
          },
        }),
        async arrayBuffer() {
          return entry.bytes.buffer.slice(
            entry.bytes.byteOffset,
            entry.bytes.byteOffset + entry.bytes.byteLength,
          );
        },
        async json() {
          return JSON.parse(new TextDecoder().decode(entry.bytes));
        },
        async text() {
          return new TextDecoder().decode(entry.bytes);
        },
      } as unknown as R2ObjectBody;
    },
    async delete(key: string) {
      store.delete(key);
    },
  } as unknown as R2Bucket & {
    store: Map<string, { bytes: Uint8Array; httpMetadata?: R2HTTPMetadata }>;
  };
}

/** Build a minimal JPEG containing APP1 (EXIF) + COM metadata + SOS scan data. */
function makeJpegWithExif(): Uint8Array {
  const soi = [0xff, 0xd8];
  const app1Payload = new TextEncoder().encode("Exif\0\0SECRET_GPS_12345");
  const app1Len = app1Payload.length + 2;
  const app1 = [0xff, 0xe1, (app1Len >> 8) & 0xff, app1Len & 0xff, ...app1Payload];
  const comPayload = new TextEncoder().encode("TechnicianCameraNote");
  const comLen = comPayload.length + 2;
  const com = [0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff, ...comPayload];
  const sos = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xbb, 0xff, 0xd9];
  return new Uint8Array([...soi, ...app1, ...com, ...sos]);
}

/** Build a minimal PNG with a tEXt metadata chunk. */
function makePngWithText(): Uint8Array {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const chunk = (type: string, data: number[]) => {
    const len = data.length;
    return [
      (len >>> 24) & 0xff,
      (len >>> 16) & 0xff,
      (len >>> 8) & 0xff,
      len & 0xff,
      ...type.split("").map((c) => c.charCodeAt(0)),
      ...data,
      0, 0, 0, 0, // CRC placeholder
    ];
  };
  const ihdr = chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const text = chunk("tEXt", [...new TextEncoder().encode("Author\0SecretPerson")]);
  const idat = chunk("IDAT", [1, 2, 3, 4]);
  const iend = chunk("IEND", []);
  return new Uint8Array([...sig, ...ihdr, ...text, ...idat, ...iend]);
}

describe("media validation and metadata stripping", () => {
  it("strips EXIF APP1 and COM segments from JPEGs", () => {
    const raw = makeJpegWithExif();
    const cleaned = stripImageMetadata(raw, "image/jpeg");
    const ascii = new TextDecoder("latin1").decode(cleaned);
    expect(ascii).not.toContain("SECRET_GPS_12345");
    expect(ascii).not.toContain("TechnicianCameraNote");
    expect(cleaned[0]).toBe(0xff);
    expect(cleaned[1]).toBe(0xd8);
    expect(cleaned[cleaned.length - 2]).toBe(0xff);
    expect(cleaned[cleaned.length - 1]).toBe(0xd9);
  });

  it("strips tEXt metadata chunks from PNGs while keeping IHDR/IDAT/IEND", () => {
    const raw = makePngWithText();
    const cleaned = stripImageMetadata(raw, "image/png");
    const ascii = new TextDecoder("latin1").decode(cleaned);
    expect(ascii).not.toContain("SecretPerson");
    expect(ascii).toContain("IHDR");
    expect(ascii).toContain("IDAT");
    expect(ascii).toContain("IEND");
  });

  it("rejects spoofed non-image bytes renamed as .jpg", () => {
    const html = new TextEncoder().encode("<script>alert(1)</script>");
    const res = validateRepairImage({ name: "photo.jpg", type: "image/jpeg", size: html.byteLength }, html);
    expect(res.ok).toBe(false);
  });
});

describe("privacy detection and connector crypto", () => {
  it("detects and redacts email, phone, serial number, IMEI, address, and passcode", () => {
    const scan = scanAndRedactSensitiveInfo({
      reportedFault:
        "Customer jane@example.com on 0412 345 678 dropped phone S/N C02Z1234ABCD IMEI 123456789012345",
      notes: "Passcode: 482910 lives at 42 George Street",
    });
    expect(scan.sanitized.reportedFault).not.toContain("jane@example.com");
    expect(scan.sanitized.reportedFault).not.toContain("0412 345 678");
    expect(scan.sanitized.reportedFault).not.toContain("C02Z1234ABCD");
    expect(scan.sanitized.reportedFault).not.toContain("123456789012345");
    expect(scan.sanitized.notes).not.toContain("482910");
    expect(scan.sanitized.notes).not.toContain("42 George Street");
    expect(scan.flags.length).toBeGreaterThanOrEqual(5);
  });

  it("encrypts/decrypts connector secrets and verifies HMAC signatures", async () => {
    const cred = await generateConnectorCredential();
    expect(cred.secret.startsWith("tvl_conn_")).toBe(true);
    const cipher = await encryptSecret(cred.secret, "super-secret-key-material-32-chars");
    expect(cipher).not.toContain(cred.secret);
    const plain = await decryptSecret(cipher, "super-secret-key-material-32-chars");
    expect(plain).toBe(cred.secret);

    const ts = new Date().toISOString();
    const body = JSON.stringify({ hello: "world" });
    const sig = await signConnectorPayload(ts, body, cred.secret);
    expect(await verifyConnectorSignature(ts, body, sig, cred.secret)).toBe(true);
    expect(await verifyConnectorSignature(ts, body + "!", sig, cred.secret)).toBe(false);

    const staleTs = new Date(Date.now() - 6 * 60 * 1000).toISOString();
    const staleSig = await signConnectorPayload(staleTs, body, cred.secret);
    expect(await verifyConnectorSignature(staleTs, body, staleSig, cred.secret)).toBe(false);

    const futureTs = new Date(Date.now() + 6 * 60 * 1000).toISOString();
    const futureSig = await signConnectorPayload(futureTs, body, cred.secret);
    expect(await verifyConnectorSignature(futureTs, body, futureSig, cred.secret)).toBe(false);

    const badSig = await signConnectorPayload("not-a-timestamp", body, cred.secret);
    expect(await verifyConnectorSignature("not-a-timestamp", body, badSig, cred.secret)).toBe(false);
  });

  it("blocks non-HTTPS and private/internal connector endpoints in production", () => {
    const prodEnv = { DB: {} as D1Database, FILES: {} as R2Bucket };
    const blocked = [
      "http://huskytechrepairs.com.au/api/tavelle/v1/publications",
      "https://127.0.0.1/api/tavelle/v1/publications",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.1/api/tavelle/v1/publications",
      "https://192.168.1.5/api/tavelle/v1/publications",
      "https://172.16.0.10/api/tavelle/v1/publications",
      "https://100.64.0.1/api/tavelle/v1/publications",
      "https://localhost/api/tavelle/v1/publications",
      "https://[::1]/api/tavelle/v1/publications",
      "https://service.internal/api/tavelle/v1/publications",
    ];
    for (const url of blocked) {
      expect(validateConnectorEndpoint(prodEnv, url).ok).toBe(false);
    }

    const ok = validateConnectorEndpoint(
      prodEnv,
      "https://huskytechrepairs.com.au/api/tavelle/v1/publications",
    );
    expect(ok).toEqual({
      ok: true,
      url: "https://huskytechrepairs.com.au/api/tavelle/v1/publications",
    });

    const devEnv = { ...prodEnv, ENVIRONMENT: "development" };
    expect(
      validateConnectorEndpoint(devEnv, "http://127.0.0.1:5173/api/mock-website/v1/publications").ok,
    ).toBe(true);
  });

  it("enforces role permissions for repairs, approvals, and connectors", () => {
    expect(can("member", "repair:write")).toBe(true);
    expect(can("member", "content:write")).toBe(true);
    expect(can("member", "content:approve")).toBe(false);
    expect(can("member", "connector:manage")).toBe(false);
    expect(can("viewer", "repair:read")).toBe(true);
    expect(can("viewer", "repair:write")).toBe(false);
    expect(can("admin", "content:approve")).toBe(true);
    expect(can("owner", "connector:manage")).toBe(true);
  });
});

describe("end-to-end repair capture to mock website publication", () => {
  it("captures, strips media, generates draft, enforces approval, publishes, isolates tenants, and unpublishes", async () => {
    const { d1, db, sqlite } = createMigratedTestDb();
    const r2 = createMemoryR2();
    const env: Env = {
      DB: d1,
      FILES: r2,
      ENVIRONMENT: "development",
      BETTER_AUTH_SECRET: "test-secret-with-at-least-32-characters-00",
      BETTER_AUTH_URL: "http://127.0.0.1:5173",
      DEV_AUTH_BYPASS: "1",
      DEV_AUTH_EMAIL: "tech@cheapgeek.test",
    };

    try {
      const now = new Date();
      await db.insert(user).values({
        id: "u1",
        name: "Alex Tech",
        email: "tech@cheapgeek.test",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(organisations).values({
        id: "org1",
        name: "HyperLynx",
        slug: "hyperlynx",
        createdAt: now,
      });
      await db.insert(memberships).values({
        id: "m1",
        orgId: "org1",
        userId: "u1",
        role: "owner",
        status: "active",
        createdAt: now,
      });
      await db.insert(businesses).values([
        { id: "biz1", orgId: "org1", name: "CheapGeek", slug: "cheapgeek", kind: "service", status: "active", createdAt: now },
        { id: "biz2", orgId: "org1", name: "OtherBiz", slug: "otherbiz", kind: "service", status: "active", createdAt: now },
      ]);
      await db.insert(businessModuleConfig).values([
        { id: "cfg1", orgId: "org1", businessId: "biz1", moduleKey: "publishing", enabled: true, createdAt: now, updatedAt: now },
        { id: "cfg2", orgId: "org1", businessId: "biz2", moduleKey: "publishing", enabled: true, createdAt: now, updatedAt: now },
      ]);

      const tenant1 = {
        orgId: "org1",
        businessId: "biz1",
        modules: ["publishing"],
        actorUserId: "u1",
        actorKind: "staff" as const,
        role: "owner" as const,
      };
      const tenant2 = { ...tenant1, businessId: "biz2" };

      // 1. Capture repair with sensitive info in fault & private note
      const repair = await createRepairRecord(db, tenant1, "Alex Tech", {
        deviceCategory: "console",
        manufacturer: "Sony",
        model: "PlayStation 5",
        reportedFault: "No HDMI output. Customer john@example.com S/N AK1234567890",
        diagnosisAndRepair: "Replaced damaged HDMI 2.1 port under microscope and verified 4K output",
        repairOutcome: "repaired",
        technicianNotes: "Internal bench note — never publish this text",
        captureSource: "web_mobile",
      });

      // 2. Upload JPEG containing EXIF metadata
      const jpgBytes = makeJpegWithExif();
      const file = new File([jpgBytes], "before.jpg", { type: "image/jpeg" });
      const uploadRes = await storeRepairMedia(db, r2, tenant1, {
        repairRecordId: repair.id,
        role: "before",
        file,
      });
      expect("media" in uploadRes).toBe(true);
      if (!("media" in uploadRes)) return;

      // 3. Cross-business isolation: OtherBiz cannot access CheapGeek's repair
      expect(await getRepairRecordRow(db, tenant2, repair.id)).toBeNull();

      // 4. Generate draft (fallback model)
      const genRes = await generateContentForRepair(env, db, tenant1, repair.id);
      expect("content" in genRes).toBe(true);
      if (!("content" in genRes)) return;
      const content = genRes.content;
      expect(content.status).toBe("draft");
      expect(content.title).not.toContain("john@example.com");
      expect(content.faultDescription).not.toContain("AK1234567890");
      expect(content.privacyFlags.length).toBeGreaterThanOrEqual(2);

      // 5. Editing draft never mutates the original repair record
      await updateContentItem(db, tenant1, content.id, {
        title: "Sony PS5 HDMI Port Replacement",
      });
      const rawRepairAfter = await db
        .select()
        .from(repairRecords)
        .where(eq(repairRecords.id, repair.id))
        .get();
      expect(rawRepairAfter?.reportedFault).toContain("john@example.com");

      // 6. Create mock website connection
      const connRes = await createWebsiteConnection(env, db, tenant1, {
        name: "Mock CheapGeek Site",
        endpointUrl: "http://127.0.0.1:5173/api/mock-website/v1/publications",
      });
      expect("connection" in connRes).toBe(true);
      if (!("connection" in connRes)) return;

      // 7. Publishing blocked before explicit approval
      const blockedPub = await dispatchPublication(env, db, tenant1, {
        contentItemId: content.id,
        websiteConnectionId: connRes.connection.id,
        action: "publish",
      });
      expect("error" in blockedPub).toBe(true);

      // 8. Approval blocked until privacy review confirmed
      const blockedApprove = await approveContentItem(db, tenant1, content.id);
      expect("error" in blockedApprove).toBe(true);

      await updateContentItem(db, tenant1, content.id, {
        privacyReviewed: true,
        privacyFlags: [],
      });
      const approved = await approveContentItem(db, tenant1, content.id);
      expect("content" in approved).toBe(true);

      // 9. Publish to mock website receiver (in-process HTTP + HMAC + idempotency)
      const pubRes = await dispatchPublication(env, db, tenant1, {
        contentItemId: content.id,
        websiteConnectionId: connRes.connection.id,
        action: "publish",
      });
      expect("publication" in pubRes).toBe(true);
      if (!("publication" in pubRes)) return;
      expect(pubRes.publication.status).toBe("published");
      expect(pubRes.publication.liveUrl).toContain("/api/mock-website/posts/");

      // 10. Confirm mock website stored stripped photo (no EXIF) and independent post
      const mediaKey = `mock-website/${connRes.connection.id}/media/${uploadRes.media.id}.jpg`;
      const storedMedia = r2.store.get(mediaKey);
      expect(storedMedia).toBeDefined();
      const storedAscii = new TextDecoder("latin1").decode(storedMedia!.bytes);
      expect(storedAscii).not.toContain("SECRET_GPS_12345");
      expect(storedAscii).not.toContain("TechnicianCameraNote");

      // 11. Fetch live mock HTML page via Worker route
      const liveRes = await app.fetch(new Request(pubRes.publication.liveUrl!), env);
      expect(liveRes.status).toBe(200);
      const html = await liveRes.text();
      expect(html).toContain("Sony PS5 HDMI Port Replacement");
      expect(html).not.toContain("Internal bench note");

      // 12. Unpublish removes the post from the mock website
      const unpubRes = await dispatchPublication(env, db, tenant1, {
        contentItemId: content.id,
        websiteConnectionId: connRes.connection.id,
        action: "unpublish",
      });
      expect("publication" in unpubRes).toBe(true);
      const afterUnpub = await app.fetch(new Request(pubRes.publication.liveUrl!), env);
      expect(afterUnpub.status).toBe(404);

      // Keep imported cookies referenced to avoid unused warnings in strict checks
      expect(ACTIVE_ORG_COOKIE).toBeTruthy();
      expect(ACTIVE_BUSINESS_COOKIE).toBeTruthy();
    } finally {
      sqlite.close();
    }
  });
});
