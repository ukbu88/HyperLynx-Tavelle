import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  DEFAULT_CATEGORIES,
  FREQUENCY_LABEL,
  addDays,
  formatAud,
  invoiceOverdue,
  nextDueAfter,
  parseAudInput,
  type CustomerJourney,
  type Invoice,
  type PaymentDetails,
  type Recurring,
} from "@tavelle/contracts";
import {
  addInvoice,
  getJourney,
  getPortalSettings,
  listInvoices,
  listRecurring,
  markDepositDone,
  markFinalInvoiceDone,
  removeInvoice,
  setInvoiceStatus,
  staffFileUrl,
  updateRecurring,
  uploadCustomerFile,
} from "../lib/api";
import { printInvoicePdf } from "../lib/print-invoice";
import { useWorkspace } from "./AppLayout";
import { formatDay, todayIso } from "../lib/dates";
import { ConfirmDialog, Field, SlideOver, formatDate } from "./ui";

/**
 * A customer's invoices, from the business's side. The invoice is made in the
 * accounting tool; here it is added so the customer can see it and pay it, and
 * ticked off when the money arrives.
 */
export function BillingSection({
  customerId,
  customerName,
}: {
  customerId: string;
  customerName: string;
}) {
  const { activeBusiness, notify } = useWorkspace();
  const today = todayIso();
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [plans, setPlans] = useState<Recurring[]>([]);
  const [payment, setPayment] = useState<PaymentDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<
    | false
    | {
        title: string;
        amount: string;
        gstIncluded?: boolean;
        dueOn?: string;
        finalFor?: string;
        deposit?: boolean;
        recurringPlan?: Recurring;
      }
  >(false);
  const [depositCents, setDepositCents] = useState<number | null>(null);
  const [finals, setFinals] = useState<CustomerJourney["finalInvoices"]>([]);
  const [paying, setPaying] = useState<Invoice | null>(null);
  const [removing, setRemoving] = useState<Invoice | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const [invRes, journey, recRes, settingsRes] = await Promise.all([
      listInvoices(customerId),
      getJourney(customerId),
      listRecurring(),
      getPortalSettings(activeBusiness.id),
    ]);
    if (invRes.ok) setInvoices(invRes.data.invoices);
    else setError(invRes.error);
    // A deposit owed from lock-in that hasn't been invoiced yet.
    const deposit = journey.ok ? journey.data.journey.deposit : null;
    setDepositCents(deposit && !deposit.handled ? deposit.cents : null);
    setFinals(journey.ok ? journey.data.journey.finalInvoices : []);
    if (recRes.ok) {
      setPlans(
        recRes.data.recurring.filter(
          (r) => r.active && r.direction === "in" && r.clientId === customerId,
        ),
      );
    }
    if (settingsRes.ok) setPayment(settingsRes.data.settings.payment);
  }, [activeBusiness.id, customerId]);

  async function skipFinal(projectId: string) {
    const res = await markFinalInvoiceDone(projectId);
    if (!res.ok) return notify(`That didn’t save. ${res.error}`, "error");
    notify("Final invoice reminder cleared");
    await load();
  }

  async function skipDeposit() {
    const res = await markDepositDone(customerId);
    if (!res.ok) return notify(`That didn’t save. ${res.error}`, "error");
    setDepositCents(null);
    notify("Deposit reminder cleared");
  }

  useEffect(() => {
    void load();
  }, [load]);

  async function change(invoice: Invoice, status: "due" | "void", done: string) {
    setBusyId(invoice.id);
    const res = await setInvoiceStatus(invoice.id, { status });
    setBusyId(null);
    if (!res.ok) return notify(`Invoice ${invoice.number} wasn’t changed. ${res.error}`, "error");
    notify(done);
    await load();
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusyId(removing.id);
    const res = await removeInvoice(removing.id);
    setBusyId(null);
    const number = removing.number;
    setRemoving(null);
    if (!res.ok) return notify(`Invoice ${number} wasn’t removed. ${res.error}`, "error");
    notify(`Invoice ${number} removed`);
    await load();
  }

  const owing = (invoices ?? []).filter((i) => i.status === "due");
  const owingCents = owing.reduce((t, i) => t + i.amountCents, 0);

  return (
    <div className="stack">
      <div className="section-bar">
        {owing.length > 0 && (
          <p className="section-bar__text">
            <strong className="num">{formatAud(owingCents)}</strong> unpaid
          </p>
        )}
        <div className="section-bar__actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setAdding({ title: "", amount: "" })}
          >
            Add an invoice
          </button>
        </div>
      </div>

      {depositCents !== null && (
        <div className="callout callout--deposit">
          <div className="callout__text">
            <p className="callout__title">Deposit to invoice: {formatAud(depositCents)}</p>
            <p>
              {customerName} is locked in. Raise the deposit invoice in your accounting tool, then
              add it here so they can pay it.
            </p>
          </div>
          <div className="callout__actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() =>
                setAdding({ title: "Deposit", amount: String(depositCents / 100), deposit: true })
              }
            >
              Add the deposit invoice
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void skipDeposit()}>
              Not needed
            </button>
          </div>
        </div>
      )}

      {plans.length > 0 && (
        <section className="frame" aria-label="Recurring plans">
          <div className="frame__head">
            <h3 className="frame__title">Recurring plans</h3>
          </div>
          <ul className="requests">
            {plans.map((plan) => (
              <li key={plan.id} className="request">
                <div className="request__head">
                  <span className="request__who">{plan.name}</span>
                  <span className="invoice__amount num">{formatAud(plan.amountCents)}</span>
                  <span className="tag">{FREQUENCY_LABEL[plan.frequency]}</span>
                </div>
                <p className="invoice__meta num">
                  Next due {formatDay(plan.nextDue)}
                  {plan.gstIncluded ? " · includes GST" : " · no GST"}
                </p>
                <div className="request__actions">
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() =>
                      setAdding({
                        title: `${plan.name} (${formatDay(plan.nextDue)})`.slice(0, 200),
                        amount: String(plan.amountCents / 100),
                        gstIncluded: plan.gstIncluded,
                        dueOn: plan.nextDue >= today ? plan.nextDue : addDays(today, 14),
                        recurringPlan: plan,
                      })
                    }
                  >
                    Issue invoice
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="frame" aria-label="Invoices">
        {error && (
          <div className="frame__state">
            <p>Invoices didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {invoices === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {invoices !== null && invoices.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No invoices yet</p>
            <p>
              Add one and {customerName} sees the amount, the due date, the PDF and how to pay
              you.
            </p>
          </div>
        )}
        {invoices !== null && invoices.length > 0 && (
          <ul className="requests">
            {invoices.map((inv) => {
              const overdue = invoiceOverdue(inv, today);
              const busy = busyId === inv.id;
              return (
                <li key={inv.id} className="request" data-intel-focus={`invoice:${inv.id}`}>
                  <div className="request__head">
                    <span className="request__who">Invoice {inv.number}</span>
                    <span className="invoice__amount num">{formatAud(inv.amountCents)}</span>
                    <span className={`tag request__status invoice-status--${overdue ? "overdue" : inv.status}`}>
                      {inv.status === "paid"
                        ? "Paid"
                        : inv.status === "void"
                          ? "Voided"
                          : overdue
                            ? "Overdue"
                            : "Unpaid"}
                    </span>
                  </div>
                  {inv.title && <p className="request__body">{inv.title}</p>}
                  <p className="invoice__meta num">
                    Dated {formatDay(inv.issuedOn)} · due {formatDay(inv.dueOn)}
                    {inv.gstCents > 0 ? ` · includes ${formatAud(inv.gstCents)} GST` : " · no GST"}
                    {inv.paidOn ? ` · paid ${formatDay(inv.paidOn)}` : ""}
                  </p>
                  {inv.file && (
                    <div className="signoff__attached">
                      <a className="filelist__link" href={staffFileUrl(inv.file.id)}>
                        {inv.file.name}
                      </a>
                    </div>
                  )}
                  {inv.status === "due" && inv.claimedPaidAt && (
                    <div className="request__reply">
                      <span className="request__reply-label">
                        {inv.claimedByName ?? "The customer"} says this was paid ·{" "}
                        {formatDate(inv.claimedPaidAt)}
                      </span>
                      <p>Check your bank, then mark it paid.</p>
                    </div>
                  )}
                  {inv.status === "paid" && (
                    <p className="invoice__meta">
                      {inv.entryId ? "Recorded in Finances as money in." : "Not recorded in Finances."}
                    </p>
                  )}
                  <div className="request__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() =>
                        printInvoicePdf({
                          businessName: activeBusiness.name,
                          customerName,
                          invoice: inv,
                          payment,
                        })
                      }
                    >
                      Print / PDF
                    </button>
                    {inv.status === "due" && (
                      <>
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          disabled={busy}
                          onClick={() => setPaying(inv)}
                        >
                          Mark as paid
                        </button>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={busy}
                          onClick={() => void change(inv, "void", `Invoice ${inv.number} voided and hidden from ${customerName}`)}
                        >
                          Void
                        </button>
                      </>
                    )}
                    {inv.status === "paid" && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled={busy}
                        onClick={() =>
                          void change(
                            inv,
                            "due",
                            inv.entryId
                              ? `Invoice ${inv.number} is unpaid again, and its Finances entry was removed`
                              : `Invoice ${inv.number} is unpaid again`,
                          )
                        }
                      >
                        Mark as not paid
                      </button>
                    )}
                    {inv.status === "void" && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled={busy}
                        onClick={() => void change(inv, "due", `Invoice ${inv.number} is back in ${customerName}’s portal`)}
                      >
                        Restore
                      </button>
                    )}
                    {inv.status !== "paid" && (
                      <button
                        type="button"
                        className="btn btn--danger-ghost btn--sm"
                        disabled={busy}
                        onClick={() => setRemoving(inv)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {finals.map((f) => (
        <div key={f.projectId} className="callout callout--deposit">
          <div className="callout__text">
            <p className="callout__title">Final invoice to raise: {formatAud(f.balanceCents)}</p>
            <p>
              {f.projectName} is finished. Raise the invoice for the balance in your accounting
              tool, then add it here.
            </p>
          </div>
          <div className="callout__actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() =>
                setAdding({
                  title: `Final balance: ${f.projectName}`.slice(0, 200),
                  amount: String(f.balanceCents / 100),
                  finalFor: f.projectId,
                })
              }
            >
              Add the final invoice
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void skipFinal(f.projectId)}>
              Not needed
            </button>
          </div>
        </div>
      ))}

      <SlideOver open={adding !== false} title="Add an invoice" onClose={() => setAdding(false)}>
        {adding && (
          <InvoiceForm
            key={adding.title}
            initial={adding}
            customerId={customerId}
            customerName={customerName}
            today={today}
            onCancel={() => setAdding(false)}
            onAdded={async (inv) => {
              // An invoice added from a reminder settles that reminder, and only that one.
              if (adding.finalFor) await markFinalInvoiceDone(adding.finalFor);
              if (adding.deposit) await markDepositDone(customerId);
              if (adding.recurringPlan) {
                const nextDue = nextDueAfter(adding.recurringPlan.nextDue, adding.recurringPlan.frequency);
                await updateRecurring(adding.recurringPlan.id, { nextDue });
              }
              setAdding(false);
              notify(`Invoice ${inv.number} is now in ${customerName}’s portal`);
              await load();
            }}
          />
        )}
      </SlideOver>

      <SlideOver
        open={paying !== null}
        title={paying ? `Mark invoice ${paying.number} as paid` : ""}
        onClose={() => setPaying(null)}
      >
        {paying && (
          <PaidForm
            invoice={paying}
            today={today}
            onCancel={() => setPaying(null)}
            onDone={async (recorded) => {
              const number = paying.number;
              setPaying(null);
              notify(
                recorded
                  ? `Invoice ${number} paid, and added to Finances`
                  : `Invoice ${number} marked as paid`,
              );
              await load();
            }}
          />
        )}
      </SlideOver>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove invoice ${removing?.number ?? ""}?`}
        body={
          <p>
            It disappears from {customerName}’s portal for good. The PDF stays in their files.
            To hide it but keep the record, void it instead.
          </p>
        }
        confirmLabel="Remove invoice"
        busy={busyId === removing?.id}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}

function InvoiceForm({
  customerId,
  customerName,
  today,
  initial,
  onCancel,
  onAdded,
}: {
  /** What it's for and how much, when the form is opened for something specific. */
  initial: { title: string; amount: string; gstIncluded?: boolean; dueOn?: string };
  customerId: string;
  customerName: string;
  today: string;
  onCancel: () => void;
  onAdded: (invoice: Invoice) => void | Promise<void>;
}) {
  const [number, setNumber] = useState("");
  const [title, setTitle] = useState(initial.title);
  const [amount, setAmount] = useState(initial.amount);
  const [gstIncluded, setGstIncluded] = useState(initial.gstIncluded ?? true);
  const [issuedOn, setIssuedOn] = useState(today);
  const [dueOn, setDueOn] = useState(initial.dueOn ?? addDays(today, 14));
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const amountCents = parseAudInput(amount);
    if (!amountCents) return setError("Enter the invoice total, such as 440 or 1,320.50.");
    if (dueOn < issuedOn) return setError("The due date can’t be before the invoice date.");
    setSaving(true);
    let fileId: string | null = null;
    if (file) {
      const up = await uploadCustomerFile(customerId, file, true);
      if (!up.ok) {
        setSaving(false);
        return setError(`${file.name} wasn’t uploaded. ${up.error}`);
      }
      fileId = up.data.file.id;
    }
    const res = await addInvoice(customerId, {
      number: number.trim(),
      title: title.trim(),
      amountCents,
      gstIncluded,
      issuedOn,
      dueOn,
      fileId,
    });
    setSaving(false);
    if (!res.ok) return setError(`The invoice wasn’t added. ${res.error}`);
    await onAdded(res.data.invoice);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Invoice number" hint="As it appears on the invoice, so their payment reference matches.">
        <input
          type="text"
          required
          maxLength={40}
          autoComplete="off"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          placeholder="INV-0042"
        />
      </Field>
      <Field label="What it’s for" hint="Optional. One line the customer will recognise.">
        <input
          type="text"
          maxLength={200}
          autoComplete="off"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Care plan, December"
        />
      </Field>
      <Field label="Total ($)" hint="The full amount they pay.">
        <input
          type="text"
          required
          inputMode="decimal"
          autoComplete="off"
          className="num"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="440"
        />
      </Field>
      <label className="check">
        <input type="checkbox" checked={gstIncluded} onChange={(e) => setGstIncluded(e.target.checked)} />
        <span>The total includes GST</span>
      </label>
      <div className="form__pair">
        <Field label="Invoice date">
          <input type="date" required value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
        </Field>
        <Field label="Due">
          <input type="date" required value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </Field>
      </div>
      <Field
        label="Invoice PDF"
        hint={`Optional. ${customerName} can open it from their portal.`}
      >
        <input
          type="file"
          className="file-input"
          accept="application/pdf,.pdf"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </Field>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Adding…" : "Add invoice"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function PaidForm({
  invoice,
  today,
  onCancel,
  onDone,
}: {
  invoice: Invoice;
  today: string;
  onCancel: () => void;
  onDone: (recorded: boolean) => void | Promise<void>;
}) {
  const [paidOn, setPaidOn] = useState(today);
  const [record, setRecord] = useState(true);
  const [category, setCategory] = useState<string>(DEFAULT_CATEGORIES.in[0] ?? "Project work");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await setInvoiceStatus(invoice.id, {
      status: "paid",
      paidOn,
      recordInFinances: record,
      category: record ? category.trim() || undefined : undefined,
    });
    setSaving(false);
    if (!res.ok) return setError(`It wasn’t marked as paid. ${res.error}`);
    await onDone(record);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <p className="form__note">
        {formatAud(invoice.amountCents)}
        {invoice.title ? ` for ${invoice.title}` : ""}.
      </p>
      <Field label="Day the money arrived">
        <input type="date" required max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
      </Field>
      <label className="check">
        <input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} />
        <span>Also add it to Finances as money in</span>
      </label>
      {record && (
        <Field label="Category">
          <input
            type="text"
            required
            maxLength={60}
            list="invoice-categories"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
          <datalist id="invoice-categories">
            {DEFAULT_CATEGORIES.in.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </Field>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Saving…" : "Mark as paid"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
