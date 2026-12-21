import { describe, expect, it } from "vitest";
import { normalizePhoneToE164, sendTransactionalSms } from "./sms.js";

describe("SMS phone normalisation & Twilio adapter", () => {
  it("normalises Australian local mobiles and international E.164 numbers", () => {
    expect(normalizePhoneToE164("0412 345 678")).toBe("+61412345678");
    expect(normalizePhoneToE164("(04) 1234-5678")).toBe("+61412345678");
    expect(normalizePhoneToE164("+61 412 345 678")).toBe("+61412345678");
    expect(normalizePhoneToE164("412345678")).toBe("+61412345678");
    expect(normalizePhoneToE164("+1 (555) 123-4567")).toBe("+15551234567");
    expect(normalizePhoneToE164("")).toBeNull();
    expect(normalizePhoneToE164("not a phone")).toBeNull();
  });

  it("returns unconfigured cleanly when Twilio env vars are absent", async () => {
    const res = await sendTransactionalSms({}, { to: "0412 345 678", body: "Hello" });
    expect(res).toBe("unconfigured");
  });

  it("rejects invalid phone numbers before calling Twilio", async () => {
    const res = await sendTransactionalSms(
      { TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: "tok", TWILIO_FROM: "+61400000000" },
      { to: "abc", body: "Hello" },
    );
    expect(res).toBe("invalid_number");
  });
});
