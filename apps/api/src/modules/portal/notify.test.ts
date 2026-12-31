import { describe, expect, it } from "vitest";
import { PushSubscribeInputSchema, isPushServiceUrl } from "@tavelle/contracts";
import { sendEmptyPush, vapidAuthorization } from "../../lib/webpush.js";
import { describeEvent, portalPath, vapidKeys } from "./notify.js";
import { projectEvent } from "../projects/routes.js";

const b64url = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("base64url");
const fromB64url = (text: string) => new Uint8Array(Buffer.from(text, "base64url"));

/** A real key pair, made the same way scripts/make-vapid-keys.mjs makes one. */
async function makeKeys() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = b64url((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
  const jwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  return { keys: { publicKey, privateKey: jwk.d!, subject: "https://app.example.com" }, pair };
}

describe("what a notice says", () => {
  it("says who it is from and what it is", () => {
    expect(describeEvent("Dispatch Sites", { kind: "approval", title: "Homepage design" })).toEqual({
      kind: "approval",
      title: "Dispatch Sites needs your approval",
      body: "Homepage design",
      view: "home",
    });
    const quote = describeEvent("Dispatch Sites", { kind: "quote", title: "Online booking", totalCents: 132000 });
    expect(quote.title).toBe("Dispatch Sites sent you a quote");
    expect(quote.body).toBe("Online booking · $1,320");
  });

  it("leads to the screen where it can be dealt with", () => {
    expect(describeEvent("X", { kind: "message", body: "Friday works", hasFile: false }).view).toBe("messages");
    expect(
      describeEvent("X", { kind: "invoice", number: "INV-1", amountCents: 44000, dueOn: "2026-12-01" }),
    ).toMatchObject({ view: "billing", body: "Invoice INV-1 · $440 · due 1 Dec" });
    expect(describeEvent("X", { kind: "signature", title: "Terms" }).view).toBe("home");
  });

  it("keeps a long message to one short line, and names a file-only message", () => {
    const long = describeEvent("X", { kind: "message", body: `${"word ".repeat(60)}`, hasFile: false });
    expect(long.body.length).toBeLessThanOrEqual(120);
    expect(describeEvent("X", { kind: "message", body: "", hasFile: true }).body).toBe("Sent you a file");
  });

  it("opens the right account when a person has several", () => {
    expect(portalPath("acc1", "home")).toBe("/portal?account=acc1");
    expect(portalPath("acc1", "billing")).toBe("/portal?account=acc1&view=billing");
  });
});

describe("telling a customer about progress", () => {
  const stages = JSON.stringify([
    { id: "s1", name: "Discovery" },
    { id: "s2", name: "Design" },
    { id: "s3", name: "Build" },
  ]);
  const project = (over: object = {}) => ({
    name: "Website rebuild",
    status: "active",
    stages,
    currentStageId: "s2",
    ...over,
  });

  it("says which stage a project has reached, and how far along that is", () => {
    const event = projectEvent({ project: project(), movedTo: "Design", statusChanged: false });
    expect(event).toEqual({ kind: "project_stage", project: "Website rebuild", stage: "Design", position: 2, total: 3 });
    expect(describeEvent("Dispatch Sites", event!)).toEqual({
      kind: "project",
      title: "Website rebuild is now at Design",
      body: "Stage 2 of 3 with Dispatch Sites.",
      view: "home",
    });
  });

  it("says finished or on hold rather than naming a stage", () => {
    const done = projectEvent({ project: project({ status: "done" }), movedTo: "Build", statusChanged: true });
    expect(done).toEqual({ kind: "project_done", project: "Website rebuild" });
    expect(describeEvent("X", done!).title).toBe("Website rebuild is finished");
    const hold = projectEvent({ project: project({ status: "on_hold" }), movedTo: null, statusChanged: true });
    expect(describeEvent("X", hold!).title).toBe("Website rebuild is on hold");
  });

  it("says nothing for an edit that isn't progress", () => {
    expect(projectEvent({ project: project(), movedTo: null, statusChanged: false })).toBeNull();
    // Picked up again after a pause: the next stage move will say where it is.
    expect(projectEvent({ project: project({ status: "active" }), movedTo: null, statusChanged: true })).toBeNull();
  });

  it("says how the work ended: handed over, or still looked after", () => {
    expect(describeEvent("Dispatch Sites", { kind: "project_ended", project: "New website", ending: "handover" })).toEqual({
      kind: "project",
      title: "New website is finished and handed over",
      body: "Dispatch Sites has shared what you need to run it.",
      view: "home",
    });
    expect(
      describeEvent("Dispatch Sites", { kind: "project_ended", project: "New website", ending: "managed" }).body,
    ).toBe("Dispatch Sites will keep looking after it for you.");
  });

  it("names the version when something is sent again", () => {
    expect(describeEvent("Dispatch Sites", { kind: "revision", title: "Homepage design", version: 2 })).toEqual({
      kind: "revision",
      title: "Dispatch Sites sent a new version",
      body: "Homepage design · version 2",
      view: "home",
    });
  });
});

describe("which addresses can be sent a push", () => {
  it("accepts the real push services", () => {
    expect(isPushServiceUrl("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushServiceUrl("https://web.push.apple.com/QGk…")).toBe(true);
    expect(isPushServiceUrl("https://updates.push.services.mozilla.com/wpush/v2/abc")).toBe(true);
    expect(isPushServiceUrl("https://db5p.notify.windows.com/w/?token=abc")).toBe(true);
  });

  it("refuses anything else, so the server can't be pointed at an arbitrary address", () => {
    expect(isPushServiceUrl("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isPushServiceUrl("https://example.com/hook")).toBe(false);
    expect(isPushServiceUrl("https://127.0.0.1/admin")).toBe(false);
    expect(isPushServiceUrl("https://fcm.googleapis.com.evil.example/x")).toBe(false);
    expect(isPushServiceUrl("https://evilpush.apple.com.example/x")).toBe(false);
    expect(isPushServiceUrl("https://user:pass@fcm.googleapis.com/x")).toBe(false);
    expect(isPushServiceUrl("https://fcm.googleapis.com:8443/x")).toBe(false);
    expect(isPushServiceUrl("not a url")).toBe(false);
    expect(PushSubscribeInputSchema.safeParse({ endpoint: "https://example.com/hook" }).success).toBe(false);
  });
});

describe("proving who a push is from", () => {
  it("is off until both keys are set", () => {
    expect(vapidKeys({} as never, "https://app.example.com")).toBeNull();
    expect(vapidKeys({ VAPID_PUBLIC_KEY: "a" } as never, "https://app.example.com")).toBeNull();
    expect(
      vapidKeys({ VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" } as never, "https://app.example.com"),
    ).toEqual({ publicKey: "a", privateKey: "b", subject: "https://app.example.com" });
    expect(
      vapidKeys(
        {
          VAPID_PUBLIC_KEY: "  pub\r\n",
          VAPID_PRIVATE_KEY: "priv\r\n",
          VAPID_SUBJECT: "mailto:ops@example.com\r\n",
        } as never,
        "https://app.example.com",
      ),
    ).toEqual({ publicKey: "pub", privateKey: "priv", subject: "mailto:ops@example.com" });
    expect(
      vapidKeys({ VAPID_PUBLIC_KEY: "   \r\n", VAPID_PRIVATE_KEY: "b" } as never, "https://app.example.com"),
    ).toBeNull();
  });

  it("signs cleanly with trimmed whitespace-padded VAPID keys", async () => {
    const { keys } = await makeKeys();
    const trimmed = vapidKeys(
      {
        VAPID_PUBLIC_KEY: `${keys.publicKey}\r\n`,
        VAPID_PRIVATE_KEY: `${keys.privateKey}\r\n`,
        VAPID_SUBJECT: `${keys.subject}\r\n`,
      } as never,
      "https://fallback.example.com",
    );
    expect(trimmed).not.toBeNull();
    const reply201 = (async () => new Response(null, { status: 201 })) as typeof fetch;
    expect(await sendEmptyPush("https://web.push.apple.com/abc", trimmed!, reply201)).toBe("sent");
  });

  it("signs a token the push service can check against the public key", async () => {
    const { keys, pair } = await makeKeys();
    const now = new Date("2026-11-27T00:00:00Z");
    const header = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, now);
    const match = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
    expect(match).not.toBeNull();
    const [, head, body, signature, k] = match!;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(Buffer.from(head!, "base64url").toString())).toEqual({ typ: "JWT", alg: "ES256" });
    const claims = JSON.parse(Buffer.from(body!, "base64url").toString());
    // Only good for that push service, and only for twelve hours.
    expect(claims.aud).toBe("https://fcm.googleapis.com");
    expect(claims.exp).toBe(Math.floor(now.getTime() / 1000) + 43200);
    expect(claims.sub).toBe("https://app.example.com");
    const valid = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pair.publicKey,
      fromB64url(signature!),
      new TextEncoder().encode(`${head}.${body}`),
    );
    expect(valid).toBe(true);
  });

  it("sends nothing but the proof, and reads the answer", async () => {
    const { keys } = await makeKeys();
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const reply = (status: number) =>
      (async (url: RequestInfo | URL, init?: RequestInit) => {
        seen.push({ url: String(url), init: init ?? {} });
        return new Response(null, { status });
      }) as typeof fetch;

    expect(await sendEmptyPush("https://fcm.googleapis.com/fcm/send/abc", keys, reply(201))).toBe("sent");
    expect(seen[0]!.init.method).toBe("POST");
    expect(seen[0]!.init.body).toBeUndefined();
    expect(new Headers(seen[0]!.init.headers).get("authorization")).toMatch(/^vapid t=/);
    // The phone was unsubscribed or the app removed: forget it.
    expect(await sendEmptyPush("https://fcm.googleapis.com/fcm/send/abc", keys, reply(410))).toBe("gone");
    expect(await sendEmptyPush("https://fcm.googleapis.com/fcm/send/abc", keys, reply(404))).toBe("gone");
    expect(await sendEmptyPush("https://fcm.googleapis.com/fcm/send/abc", keys, reply(500))).toBe("failed");
    const broken = (async () => {
      throw new Error("offline");
    }) as typeof fetch;
    expect(await sendEmptyPush("https://fcm.googleapis.com/fcm/send/abc", keys, broken)).toBe("failed");
  });
});
