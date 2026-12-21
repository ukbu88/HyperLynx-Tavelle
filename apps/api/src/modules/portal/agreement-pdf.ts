import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { AgreementSnapshot } from "@tavelle/contracts";

const PAGE_W = 595.28; // A4 width in pt
const PAGE_H = 841.89; // A4 height in pt
const MARGIN_X = 52;
const TOP_Y = PAGE_H - 54;
const BOTTOM_Y = 56;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

const INK = rgb(0.08, 0.09, 0.1);
const INK_2 = rgb(0.29, 0.31, 0.34);
const INK_3 = rgb(0.45, 0.47, 0.51);
const RULE = rgb(0.84, 0.85, 0.86);
const RULE_DARK = rgb(0.15, 0.16, 0.18);
const SHADE = rgb(0.955, 0.957, 0.96);

/** WinAnsi-safe text normalizer so standard PDF fonts never throw on exotic glyphs. */
function pdfText(input: string): string {
  return input
    .replace(/\r\n/g, "\n")
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, " - ")
    .replace(/\u2026/g, "...")
    .replace(/\u00A0/g, " ")
    // Strip characters outside WinAnsi printable range (keeps ASCII + Latin-1 including § and •)
    .replace(/[^\x0A\x20-\x7E\xA1-\xFF]/g, "");
}

function formatAuDate(iso: string | null): string {
  if (!iso) return "[Pending execution]";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function wrapLines(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = pdfText(text);
  const paragraphs = safe.split("\n");
  const out: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push("");
      continue;
    }
    let line = words[0]!;
    for (let i = 1; i < words.length; i++) {
      const candidate = `${line} ${words[i]}`;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
      } else {
        out.push(line);
        line = words[i]!;
      }
    }
    out.push(line);
  }
  return out;
}

function decodeBase64Png(dataUrl: string): Uint8Array | null {
  const prefix = "data:image/png;base64,";
  if (!dataUrl || !dataUrl.startsWith(prefix)) return null;
  try {
    const bin = atob(dataUrl.slice(prefix.length));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function slugPart(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "client"
  );
}

/**
 * Generates a print-ready executed PDF for a signed agreement, embedding both
 * parties' business details, reference ID, execution date, drawn PNG signatures,
 * and a Tavelle electronic audit trail.
 */
export async function generateAgreementPdf(
  agreement: AgreementSnapshot,
  audit: {
    signedIp?: string | null;
    executedAtIso: string;
  },
): Promise<{ bytes: Uint8Array; sha256: string; fileName: string }> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${agreement.templateCode} - ${agreement.templateName}`);
  doc.setAuthor(agreement.issuer.tradingName || agreement.issuer.legalName || "Tavelle");
  doc.setSubject(`Executed agreement ${agreement.ref}`);
  doc.setCreator("Tavelle Electronic Execution");

  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = TOP_Y;

  const brandLeft = pdfText(
    agreement.issuer.tradingName
      ? `${agreement.issuer.tradingName.toLowerCase().replace(/\s+/g, "")}.`
      : "tavelle.",
  );
  const brandRight = pdfText((agreement.issuer.brandBadge || "HYPERLYNX").toUpperCase());

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    // Running top header
    page.drawText(brandLeft, { x: MARGIN_X, y: PAGE_H - 36, size: 12, font: bold, color: INK });
    const rightW = bold.widthOfTextAtSize(brandRight, 11);
    page.drawText(brandRight, {
      x: PAGE_W - MARGIN_X - rightW,
      y: PAGE_H - 36,
      size: 11,
      font: bold,
      color: INK,
    });
    page.drawLine({
      start: { x: MARGIN_X, y: PAGE_H - 46 },
      end: { x: PAGE_W - MARGIN_X, y: PAGE_H - 46 },
      thickness: 1.1,
      color: RULE_DARK,
    });
    y = PAGE_H - 72;
  };

  const ensureSpace = (needed: number) => {
    if (y - needed < BOTTOM_Y) newPage();
  };

  /* ——— Page 1: Cover & At a Glance ——— */
  newPage();

  const codeLine = pdfText(
    `${agreement.templateCode}  /  VERSION ${agreement.templateVersion}`,
  );
  page.drawText(codeLine, { x: MARGIN_X, y, size: 8.5, font: mono, color: INK_2 });
  y -= 28;

  for (const line of wrapLines(agreement.templateName, bold, 26, CONTENT_W)) {
    page.drawText(line, { x: MARGIN_X, y, size: 26, font: bold, color: INK });
    y -= 31;
  }
  y -= 4;

  if (agreement.subtitle) {
    for (const line of wrapLines(agreement.subtitle, regular, 10.5, CONTENT_W)) {
      page.drawText(line, { x: MARGIN_X, y, size: 10.5, font: regular, color: INK_2 });
      y -= 15;
    }
    y -= 14;
  }

  // 2x2 Cover metadata grid
  const colGap = 24;
  const colW = (CONTENT_W - colGap) / 2;
  const issuedByText =
    agreement.issuer.legalName && agreement.issuer.tradingName
      ? `${agreement.issuer.legalName} trading as ${agreement.issuer.tradingName}`
      : agreement.issuer.tradingName || agreement.issuer.legalName || "Issuer";

  const drawMetaPair = (
    leftLabel: string,
    leftVal: string,
    rightLabel: string,
    rightVal: string,
  ) => {
    const leftLines = wrapLines(leftVal || "-", regular, 10, colW);
    const rightLines = wrapLines(rightVal || "-", regular, 10, colW);
    const rows = Math.max(leftLines.length, rightLines.length);
    const height = 14 + rows * 14 + 12;
    ensureSpace(height);

    page.drawText(pdfText(leftLabel), { x: MARGIN_X, y, size: 8.5, font: regular, color: INK_3 });
    page.drawText(pdfText(rightLabel), {
      x: MARGIN_X + colW + colGap,
      y,
      size: 8.5,
      font: regular,
      color: INK_3,
    });
    let ly = y - 14;
    for (const l of leftLines) {
      page.drawText(l, { x: MARGIN_X, y: ly, size: 10, font: regular, color: INK });
      ly -= 14;
    }
    let ry = y - 14;
    for (const r of rightLines) {
      page.drawText(r, { x: MARGIN_X + colW + colGap, y: ry, size: 10, font: regular, color: INK });
      ry -= 14;
    }
    const lineY = y - 14 - rows * 14 + 4;
    page.drawLine({
      start: { x: MARGIN_X, y: lineY },
      end: { x: MARGIN_X + colW, y: lineY },
      thickness: 0.6,
      color: RULE,
    });
    page.drawLine({
      start: { x: MARGIN_X + colW + colGap, y: lineY },
      end: { x: PAGE_W - MARGIN_X, y: lineY },
      thickness: 0.6,
      color: RULE,
    });
    y = lineY - 16;
  };

  drawMetaPair(
    "Prepared for",
    agreement.client.legalName || agreement.client.tradingName || "[Client legal name]",
    "Issued by",
    issuedByText,
  );
  drawMetaPair(
    "Agreement reference",
    agreement.ref,
    "Effective date",
    formatAuDate(audit.executedAtIso),
  );
  y -= 6;

  // At a glance summary table
  if (agreement.summaryRows.length > 0) {
    ensureSpace(64);
    page.drawText("At a glance", { x: MARGIN_X, y, size: 11, font: bold, color: INK });
    y -= 18;

    const topicW = 92;
    const clauseW = 58;
    const termsW = CONTENT_W - topicW - clauseW - 16;

    // Header strip
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 5,
      width: CONTENT_W,
      height: 18,
      color: SHADE,
    });
    page.drawText("TOPIC", { x: MARGIN_X + 6, y: y + 1, size: 7.5, font: mono, color: INK_2 });
    page.drawText("KEY TERMS", {
      x: MARGIN_X + topicW + 6,
      y: y + 1,
      size: 7.5,
      font: mono,
      color: INK_2,
    });
    page.drawText("CLAUSES", {
      x: PAGE_W - MARGIN_X - clauseW + 6,
      y: y + 1,
      size: 7.5,
      font: mono,
      color: INK_2,
    });
    y -= 18;

    for (const row of agreement.summaryRows) {
      const termLines = wrapLines(row.terms, regular, 8.8, termsW);
      const rowH = Math.max(20, termLines.length * 12 + 10);
      ensureSpace(rowH);

      page.drawText(pdfText(row.topic), {
        x: MARGIN_X + 6,
        y: y - 2,
        size: 9,
        font: bold,
        color: INK,
      });
      let ty = y - 2;
      for (const l of termLines) {
        page.drawText(l, { x: MARGIN_X + topicW + 6, y: ty, size: 8.8, font: regular, color: INK_2 });
        ty -= 12;
      }
      if (row.clauses) {
        const cw = mono.widthOfTextAtSize(pdfText(row.clauses), 8);
        page.drawText(pdfText(row.clauses), {
          x: PAGE_W - MARGIN_X - cw - 4,
          y: y - 2,
          size: 8,
          font: mono,
          color: INK_3,
        });
      }
      const sepY = y - rowH + 6;
      page.drawLine({
        start: { x: MARGIN_X, y: sepY },
        end: { x: PAGE_W - MARGIN_X, y: sepY },
        thickness: 0.5,
        color: RULE,
      });
      y = sepY - 8;
    }

    const note =
      "The summary is for reference only. The operative clauses and applicable law govern the parties' rights and obligations.";
    ensureSpace(18);
    page.drawText(note, { x: MARGIN_X, y, size: 8, font: regular, color: INK_3 });
  }

  /* ——— Operative Clauses ——— */
  newPage();

  for (const section of agreement.sections) {
    if (section.label) {
      ensureSpace(44);
      page.drawText(pdfText(section.label.toUpperCase()), {
        x: MARGIN_X,
        y,
        size: 8,
        font: mono,
        color: INK_3,
      });
      y -= 16;
    }

    ensureSpace(34);
    if (section.number) {
      page.drawText(pdfText(section.number), { x: MARGIN_X, y, size: 9.5, font: mono, color: INK_2 });
    }
    page.drawText(pdfText(section.title), {
      x: section.number ? MARGIN_X + 28 : MARGIN_X,
      y,
      size: 11.5,
      font: bold,
      color: INK,
    });
    y -= 18;

    for (const clause of section.clauses) {
      const lead = clause.heading ? `${clause.heading} ` : "";
      const bodyX = MARGIN_X + 28;
      const bodyW = CONTENT_W - 28;
      const fullLines = wrapLines(`${lead}${clause.body}`, regular, 9.4, bodyW);
      const blockH = fullLines.length * 13.2 + 7;
      ensureSpace(Math.min(blockH, 68));

      if (clause.number) {
        page.drawText(pdfText(clause.number), {
          x: MARGIN_X,
          y,
          size: 8.8,
          font: bold,
          color: INK_2,
        });
      }

      for (let i = 0; i < fullLines.length; i++) {
        ensureSpace(15);
        const line = fullLines[i]!;
        if (i === 0 && lead && line.startsWith(pdfText(lead.trim()))) {
          const leadSafe = pdfText(lead);
          const rest = line.slice(leadSafe.length);
          page.drawText(leadSafe, { x: bodyX, y, size: 9.4, font: bold, color: INK });
          const leadW = bold.widthOfTextAtSize(leadSafe, 9.4);
          if (rest) {
            page.drawText(rest, { x: bodyX + leadW, y, size: 9.4, font: regular, color: INK_2 });
          }
        } else {
          page.drawText(line, { x: bodyX, y, size: 9.4, font: regular, color: INK_2 });
        }
        y -= 13.2;
      }
      y -= 6;
    }

    if (section.callout) {
      const cLines = wrapLines(section.callout.body, regular, 8.8, CONTENT_W - 20);
      const boxH = 22 + cLines.length * 12.2 + 10;
      ensureSpace(boxH + 8);
      page.drawRectangle({
        x: MARGIN_X,
        y: y - boxH + 10,
        width: CONTENT_W,
        height: boxH,
        color: SHADE,
        borderColor: RULE,
        borderWidth: 0.6,
      });
      page.drawText(pdfText(section.callout.title), {
        x: MARGIN_X + 10,
        y: y - 4,
        size: 9.2,
        font: bold,
        color: INK,
      });
      let cy = y - 19;
      for (const l of cLines) {
        page.drawText(l, { x: MARGIN_X + 10, y: cy, size: 8.8, font: regular, color: INK_2 });
        cy -= 12.2;
      }
      y = y - boxH - 4;
    }

    y -= 6;
  }

  /* ——— Final Page: Section 13 Parties & Section 13A Execution ——— */
  newPage();

  page.drawText("SECTION 13", { x: MARGIN_X, y, size: 8, font: mono, color: INK_3 });
  y -= 20;
  page.drawText("Agreement details and execution", {
    x: MARGIN_X,
    y,
    size: 18,
    font: bold,
    color: INK,
  });
  y -= 24;

  page.drawText("13", { x: MARGIN_X, y, size: 9.5, font: mono, color: INK_2 });
  page.drawText("Parties and contact details", {
    x: MARGIN_X + 26,
    y,
    size: 11,
    font: bold,
    color: INK,
  });
  y -= 20;

  const issuerLabel = agreement.issuer.tradingName || "Issuer";
  drawMetaPair(
    `${issuerLabel} legal name`,
    agreement.issuer.legalName || "-",
    "Client legal name",
    agreement.client.legalName || "-",
  );
  drawMetaPair(
    "Trading name",
    agreement.issuer.tradingName || "-",
    "Client trading name (if applicable)",
    agreement.client.tradingName || "-",
  );
  drawMetaPair(
    "ABN",
    agreement.issuer.abn || "-",
    "ABN/ACN (if applicable)",
    agreement.client.abn || "-",
  );
  drawMetaPair(
    "Business address",
    agreement.issuer.address || "-",
    "Business / contact address",
    agreement.client.address || "-",
  );
  drawMetaPair(
    "Email",
    agreement.issuer.email || "-",
    "Email",
    agreement.client.email || "-",
  );
  drawMetaPair(
    "Telephone",
    agreement.issuer.phone || "-",
    "Telephone",
    agreement.client.phone || "-",
  );

  y -= 8;
  ensureSpace(190);

  page.drawText("13A", { x: MARGIN_X, y, size: 9.5, font: mono, color: INK_2 });
  page.drawText("Execution", { x: MARGIN_X + 26, y, size: 11, font: bold, color: INK });
  y -= 18;

  const execNote =
    agreement.footerNote ||
    "By accepting this agreement, each party confirms that it has read the agreement and has authority to enter into it. The parties agree to electronic execution through Tavelle.";
  for (const line of wrapLines(execNote, regular, 9.2, CONTENT_W)) {
    page.drawText(line, { x: MARGIN_X, y, size: 9.2, font: regular, color: INK_2 });
    y -= 13;
  }
  y -= 14;

  const drawSignatureBlock = async (
    x: number,
    heading: string,
    party: {
      signatoryName: string;
      signatoryRole: string;
      signatureDataUrl: string;
      legalName: string;
    },
    dateText: string,
  ) => {
    page.drawText(pdfText(heading), { x, y, size: 10, font: bold, color: INK });
    const sigBoxTop = y - 10;
    const sigLineY = sigBoxTop - 52;

    const pngBytes = decodeBase64Png(party.signatureDataUrl);
    if (pngBytes) {
      try {
        const png = await doc.embedPng(pngBytes);
        const maxW = colW - 12;
        const maxH = 44;
        const scale = Math.min(maxW / png.width, maxH / png.height, 1);
        const drawW = png.width * scale;
        const drawH = png.height * scale;
        page.drawImage(png, {
          x: x + 2,
          y: sigLineY + 5,
          width: drawW,
          height: drawH,
        });
      } catch {
        // Fallback to printed name below if PNG bytes are malformed.
      }
    }

    page.drawLine({
      start: { x, y: sigLineY },
      end: { x: x + colW, y: sigLineY },
      thickness: 0.7,
      color: RULE_DARK,
    });
    page.drawText("Signature", { x, y: sigLineY - 12, size: 8, font: regular, color: INK_3 });
    page.drawText(
      pdfText(`Name: ${party.signatoryName || party.legalName || "-"}`),
      { x, y: sigLineY - 26, size: 9.2, font: regular, color: INK },
    );
    page.drawText(
      pdfText(`Role: ${party.signatoryRole || "-"}`),
      { x, y: sigLineY - 40, size: 9.2, font: regular, color: INK },
    );
    page.drawText(
      pdfText(`Date: ${dateText}`),
      { x, y: sigLineY - 54, size: 9.2, font: regular, color: INK },
    );
  };

  const execDate = formatAuDate(audit.executedAtIso);
  await drawSignatureBlock(MARGIN_X, `For ${issuerLabel}`, agreement.issuer, execDate);
  await drawSignatureBlock(MARGIN_X + colW + colGap, "For the Client", agreement.client, execDate);

  // Subtle electronic audit record at bottom of execution page
  const auditY = BOTTOM_Y + 26;
  page.drawLine({
    start: { x: MARGIN_X, y: auditY + 14 },
    end: { x: PAGE_W - MARGIN_X, y: auditY + 14 },
    thickness: 0.5,
    color: RULE,
  });
  page.drawText(
    pdfText(
      `Tavelle Electronic Execution Record  |  Ref: ${agreement.ref}  |  Executed (UTC): ${audit.executedAtIso}${audit.signedIp ? `  |  IP: ${audit.signedIp}` : ""}`,
    ),
    { x: MARGIN_X, y: auditY, size: 7.4, font: mono, color: INK_3 },
  );

  // Add running footers with final page count across every page
  const totalPages = pages.length;
  const footerLeft = pdfText(`${agreement.templateCode}  /  v${agreement.templateVersion}`);
  for (let i = 0; i < totalPages; i++) {
    const p = pages[i]!;
    p.drawLine({
      start: { x: MARGIN_X, y: 42 },
      end: { x: PAGE_W - MARGIN_X, y: 42 },
      thickness: 0.5,
      color: RULE,
    });
    p.drawText(footerLeft, { x: MARGIN_X, y: 28, size: 8, font: mono, color: INK_3 });
    const pageNum = `${i + 1} / ${totalPages}`;
    const numW = mono.widthOfTextAtSize(pageNum, 8);
    p.drawText(pageNum, {
      x: PAGE_W - MARGIN_X - numW,
      y: 28,
      size: 8,
      font: mono,
      color: INK_3,
    });
  }

  const bytes = await doc.save();
  const sha256 = await sha256Hex(bytes);
  const fileName = `${agreement.templateCode}-${slugPart(agreement.client.legalName || agreement.client.tradingName || "client")}-signed.pdf`;
  return { bytes, sha256, fileName };
}
