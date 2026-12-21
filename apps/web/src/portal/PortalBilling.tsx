import { useState } from "react";
import {
  FREQUENCY_LABEL,
  canBePaidByTransfer,
  formatAud,
  invoiceOverdue,
  type PaymentDetails,
  type PortalHome,
  type PortalInvoice,
} from "@tavelle/contracts";
import { formatDay } from "../lib/dates";
import { Icon, formatBytes } from "../app/ui";
import { portalFileUrl, sayInvoicePaid } from "../lib/api";
import { printInvoicePdf } from "../lib/print-invoice";
import { Screen, shortDate, type Refresh } from "./shared";

/** One line of the bank details, with a button that copies it. */
function PayLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  return (
    <div className="paydetails__row">
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
      <button
        type="button"
        className="link-btn link-btn--sm"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** Where to send a bank transfer, and what to put as the reference. */
export function PayDetails({
  payment,
  business,
  reference,
}: {
  payment: PaymentDetails;
  business: string;
  reference?: string;
}) {
  if (!canBePaidByTransfer(payment)) {
    return (
      <p className="paydetails__none">
        {business} hasn’t added their payment details here yet. Send them a message and they’ll
        tell you how to pay.
      </p>
    );
  }
  return (
    <div className="paydetails">
      <p className="paydetails__lede">Pay by bank transfer to:</p>
      <dl className="paydetails__list">
        <PayLine label="Account name" value={payment.accountName} />
        <PayLine label="BSB" value={payment.bsb} />
        <PayLine label="Account number" value={payment.accountNumber} />
        <PayLine label="PayID" value={payment.payId} />
        {reference && <PayLine label="Reference" value={reference} />}
      </dl>
      {!reference && <p className="paydetails__note">Use the invoice number as the reference.</p>}
      {payment.note && <p className="paydetails__note">{payment.note}</p>}
    </div>
  );
}

/** One invoice: what it is for, how to pay it, and telling the business it's paid. */
export function InvoiceDetail({
  invoice,
  heading,
  today,
  accessId,
  onChanged,
  business,
  customerName,
  payment,
  showPayment = true,
}: {
  invoice: PortalInvoice;
  /** Show the number, amount and status, where the row above doesn't already. */
  heading?: boolean;
  today: string;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
  customerName?: string;
  /** Payment details for transfer block and PDF printing. */
  payment?: PaymentDetails;
  /** Show where to pay inline inside this card (false when a shared section sits below). */
  showPayment?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const due = invoice.status === "due";
  const overdue = invoiceOverdue(invoice, today);

  async function sayPaid() {
    if (!accessId) return;
    setBusy(true);
    setError(null);
    const res = await sayInvoicePaid(accessId, invoice.id);
    setBusy(false);
    if (!res.ok) return setError(`That didn’t go through. ${res.error}`);
    await onChanged?.();
  }

  return (
    <>
      {heading && (
        <div className="request__head invoice__head">
          <span className="request__who">Invoice {invoice.number}</span>
          <span className="invoice__head-right">
            <span className="invoice__amount num">{formatAud(invoice.amountCents)}</span>
            <span
              className={`tag invoice-status--${
                overdue && !invoice.claimedPaidAt ? "overdue" : invoice.status
              }`}
            >
              {!due ? "Paid" : invoice.claimedPaidAt ? "Payment sent" : overdue ? "Overdue" : "To pay"}
            </span>
          </span>
        </div>
      )}
      {invoice.title && <p className="request__body">{invoice.title}</p>}
      <p className="invoice__meta num">
        Dated {formatDay(invoice.issuedOn)} · due {formatDay(invoice.dueOn)}
        {invoice.gstCents > 0 ? ` · includes ${formatAud(invoice.gstCents)} GST` : ""}
        {invoice.paidOn ? ` · paid ${formatDay(invoice.paidOn)}` : ""}
      </p>
      {due && showPayment && payment && (
        <PayDetails payment={payment} business={business} reference={invoice.number} />
      )}
      {due && invoice.claimedPaidAt && (
        <div className="request__reply">
          <span className="request__reply-label">
            You told {business} this was paid · {shortDate(invoice.claimedPaidAt)}
          </span>
          <p>They’ll mark it as paid once the money shows in their account.</p>
        </div>
      )}
      <div className="request__actions">
        {due && !invoice.claimedPaidAt && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={!accessId || busy}
            onClick={() => void sayPaid()}
          >
            {busy ? "Telling them…" : "I’ve paid this"}
          </button>
        )}
        {invoice.file &&
          (accessId ? (
            <a className="btn btn--ghost btn--sm" href={portalFileUrl(accessId, invoice.file.id)}>
              <Icon name="file" />
              Open invoice
              <span className="num">({formatBytes(invoice.file.size)})</span>
            </a>
          ) : (
            <span className="btn btn--ghost btn--sm invoice__file-static">
              <Icon name="file" />
              Invoice PDF
            </span>
          ))}
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() =>
            printInvoicePdf({
              businessName: business,
              customerName: customerName ?? "Customer",
              invoice,
              payment,
            })
          }
        >
          Print / PDF
        </button>
      </div>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

export function PortalBillingScreen({
  billing,
  toPayCents,
  today,
  business,
  customerName,
  accessId,
  onChanged,
  titleRef,
  onBack,
}: {
  billing: NonNullable<PortalHome["billing"]>;
  toPayCents: number;
  today: string;
  business: string;
  customerName: string;
  accessId?: string;
  onChanged?: Refresh;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  onBack: () => void;
}) {
  const paid = billing.invoices.filter((i) => i.status === "paid");
  const unpaid = billing.invoices.filter((i) => i.status === "due");

  return (
    <Screen title="Billing" titleRef={titleRef} onBack={onBack}>
      {billing.plan.length > 0 && (
        <section className="frame" aria-labelledby="portal-plan">
          <div className="frame__head">
            <h2 id="portal-plan" className="frame__title">
              Your plan
            </h2>
          </div>
          <ul className="plan">
            {billing.plan.map((p, i) => (
              <li key={`${p.name}-${i}`} className="plan__item">
                <span className="plan__name">{p.name}</span>
                <span className="plan__price num">
                  {formatAud(p.amountCents)}
                  <span className="plan__every">{FREQUENCY_LABEL[p.frequency].toLowerCase()}</span>
                </span>
                <span className="plan__next">Next payment {formatDay(p.nextDue)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="frame" aria-labelledby="portal-invoices">
        <div className="frame__head">
          <h2 id="portal-invoices" className="frame__title">
            Invoices
          </h2>
          {toPayCents > 0 && (
            <span className="tag signoff-status--pending">{formatAud(toPayCents)} to pay</span>
          )}
        </div>
        {billing.invoices.length === 0 ? (
          <p className="portal-home__none portal-home__none--pad">
            No invoices yet. When {business} sends one it appears here, with how to pay it.
          </p>
        ) : (
          <ul className="requests">
            {[...unpaid, ...paid].map((inv) => (
              <li key={inv.id} className="request">
                <InvoiceDetail
                  invoice={inv}
                  heading
                  today={today}
                  accessId={accessId}
                  onChanged={onChanged}
                  business={business}
                  customerName={customerName}
                  payment={billing.payment}
                  showPayment={false}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {unpaid.length > 0 && (
        <section className="frame" aria-labelledby="portal-pay">
          <div className="frame__head">
            <h2 id="portal-pay" className="frame__title">
              How to pay
            </h2>
          </div>
          <div className="portal-home__block">
            <PayDetails payment={billing.payment} business={business} />
          </div>
        </section>
      )}
    </Screen>
  );
}
