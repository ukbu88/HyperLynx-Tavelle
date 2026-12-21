import { describe, expect, it } from "vitest";
import { DEFAULT_MSA_TEMPLATE } from "./agreement-defaults.js";
import { generateAgreementPdf } from "./agreement-pdf.js";

// Valid 1x1 transparent PNG data URL for verifying embedded signature image handling.
const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("agreement PDF generation", () => {
  it("generates a multi-page executed PDF with client details and embedded signatures", async () => {
    const result = await generateAgreementPdf(
      {
        ref: "DS-MSA-001-TEST",
        templateCode: DEFAULT_MSA_TEMPLATE.code,
        templateVersion: DEFAULT_MSA_TEMPLATE.version,
        templateName: DEFAULT_MSA_TEMPLATE.name,
        subtitle: DEFAULT_MSA_TEMPLATE.subtitle,
        summaryRows: DEFAULT_MSA_TEMPLATE.summaryRows,
        sections: DEFAULT_MSA_TEMPLATE.sections,
        footerNote: DEFAULT_MSA_TEMPLATE.footerNote,
        issuer: {
          legalName: "Prince Chukwunyere Ukaegbu",
          tradingName: "Dispatch Sites",
          brandBadge: "HYPERLYNX",
          abn: "12 345 678 901",
          address: "Brisbane, QLD",
          email: "prince@dispatchsites.com.au",
          phone: "0400 000 000",
          signatoryName: "Prince Chukwunyere Ukaegbu",
          signatoryRole: "Founder",
          signatureDataUrl: TINY_PNG,
        },
        client: {
          legalName: "Parkside Dental Pty Ltd",
          tradingName: "Parkside Dental",
          abn: "98 765 432 109",
          address: "100 Main St, Brisbane QLD 4000",
          email: "priya@parksidedental.com.au",
          phone: "07 3000 0000",
          signatoryName: "Dr Priya Nair",
          signatoryRole: "Director",
          signatureDataUrl: TINY_PNG,
        },
        executedAt: "2026-12-14T06:00:00.000Z",
      },
      { signedIp: "203.0.113.10", executedAtIso: "2026-12-14T06:00:00.000Z" },
    );

    const header = new TextDecoder().decode(result.bytes.slice(0, 5));
    expect(header).toBe("%PDF-");
    expect(result.bytes.byteLength).toBeGreaterThan(5000);
    expect(result.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(result.fileName).toBe("DS-MSA-001-parkside-dental-pty-ltd-signed.pdf");
  });
});
