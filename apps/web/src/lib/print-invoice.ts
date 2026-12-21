import {
  canBePaidByTransfer,
  formatAud,
  type PaymentDetails,
} from "@tavelle/contracts";

export type PrintableInvoice = {
  number: string;
  title: string;
  amountCents: number;
  gstCents: number;
  issuedOn: string;
  dueOn: string;
  status: "due" | "paid" | "void";
  paidOn: string | null;
};

function esc(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatIsoDay(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

/**
 * Opens a clean, print-ready Australian Tax Invoice view so either staff or
 * customers can print or Save as PDF directly from Tavelle.
 */
export function printInvoicePdf(input: {
  businessName: string;
  customerName: string;
  invoice: PrintableInvoice;
  payment?: PaymentDetails | null;
}) {
  const { businessName, customerName, invoice, payment } = input;
  const subtotalCents = invoice.amountCents - invoice.gstCents;
  const heading = invoice.gstCents > 0 ? "TAX INVOICE" : "INVOICE";
  const statusLabel =
    invoice.status === "paid"
      ? `PAID${invoice.paidOn ? ` · ${formatIsoDay(invoice.paidOn)}` : ""}`
      : invoice.status === "void"
        ? "VOID"
        : `DUE ${formatIsoDay(invoice.dueOn)}`;

  const payLines: Array<[string, string]> = [];
  if (payment && canBePaidByTransfer(payment)) {
    if (payment.accountName) payLines.push(["Account name", payment.accountName]);
    if (payment.bsb) payLines.push(["BSB", payment.bsb]);
    if (payment.accountNumber) payLines.push(["Account number", payment.accountNumber]);
    if (payment.payId) payLines.push(["PayID", payment.payId]);
    payLines.push(["Reference", invoice.number]);
  }

  const html = `<!doctype html>
<html lang="en-AU">
<head>
  <meta charset="utf-8" />
  <title>${esc(heading)} ${esc(invoice.number)} — ${esc(businessName)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 40px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #141413;
      background: #fff;
      line-height: 1.5;
    }
    .sheet { max-width: 720px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #141413; padding-bottom: 20px; margin-bottom: 28px; }
    .biz { font-size: 22px; font-weight: 700; margin: 0; }
    .doc { text-align: right; }
    .doc__kind { font-size: 12px; letter-spacing: 0.12em; font-weight: 700; color: #555; margin: 0; }
    .doc__num { font-size: 20px; font-weight: 700; margin: 4px 0 6px; font-variant-numeric: tabular-nums; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; background: #f2f2ef; color: #141413; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-bottom: 32px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #666; margin: 0 0 4px; }
    .val { font-size: 15px; font-weight: 600; margin: 0; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; }
    th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #666; border-bottom: 1px solid #d8d8d3; padding: 10px 0; }
    th:last-child, td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
    td { padding: 14px 0; border-bottom: 1px solid #ecece8; font-size: 15px; }
    .totals { width: 280px; margin-left: auto; margin-bottom: 32px; }
    .totals__row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 14px; font-variant-numeric: tabular-nums; }
    .totals__row--grand { border-top: 2px solid #141413; margin-top: 6px; padding-top: 10px; font-size: 17px; font-weight: 700; }
    .pay { background: #f7f7f4; border: 1px solid #e4e4df; border-radius: 8px; padding: 18px 20px; }
    .pay h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.08em; margin: 0 0 10px; }
    .pay dl { display: grid; grid-template-columns: 140px 1fr; gap: 6px 12px; margin: 0; font-size: 14px; }
    .pay dt { color: #555; }
    .pay dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
    .pay__note { margin: 10px 0 0; font-size: 13px; color: #555; }
    .print-bar { display: flex; justify-content: flex-end; gap: 8px; margin-bottom: 20px; }
    .print-bar button { padding: 8px 14px; font-size: 13px; font-weight: 600; border-radius: 6px; border: 1px solid #141413; background: #141413; color: #fff; cursor: pointer; }
    @media print {
      body { padding: 0; }
      .print-bar { display: none; }
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="print-bar">
      <button type="button" onclick="window.print()">Print / Save as PDF</button>
    </div>
    <div class="top">
      <div>
        <h1 class="biz">${esc(businessName)}</h1>
      </div>
      <div class="doc">
        <p class="doc__kind">${esc(heading)}</p>
        <p class="doc__num">${esc(invoice.number)}</p>
        <span class="badge">${esc(statusLabel)}</span>
      </div>
    </div>
    <div class="meta">
      <div>
        <p class="label">Billed to</p>
        <p class="val">${esc(customerName)}</p>
      </div>
      <div>
        <p class="label">Dates</p>
        <p class="val">Issued ${esc(formatIsoDay(invoice.issuedOn))} · Due ${esc(formatIsoDay(invoice.dueOn))}</p>
      </div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th>Amount (AUD)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${esc(invoice.title || `Invoice ${invoice.number}`)}</td>
          <td>${esc(formatAud(subtotalCents))}</td>
        </tr>
      </tbody>
    </table>
    <div class="totals">
      <div class="totals__row"><span>Subtotal</span><span>${esc(formatAud(subtotalCents))}</span></div>
      ${invoice.gstCents > 0 ? `<div class="totals__row"><span>GST (10%)</span><span>${esc(formatAud(invoice.gstCents))}</span></div>` : ""}
      <div class="totals__row totals__row--grand"><span>Total (AUD)</span><span>${esc(formatAud(invoice.amountCents))}</span></div>
    </div>
    ${
      invoice.status === "due" && payLines.length > 0
        ? `<div class="pay">
            <h2>How to pay</h2>
            <dl>
              ${payLines.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}
            </dl>
            ${payment?.note ? `<p class="pay__note">${esc(payment.note)}</p>` : ""}
          </div>`
        : ""
    }
  </div>
</body>
</html>`;

  const win = window.open("", "_blank", "noopener,noreferrer");
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
}
