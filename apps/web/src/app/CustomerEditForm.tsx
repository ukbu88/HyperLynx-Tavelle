import { useEffect, useState, type FormEvent } from "react";
import type { Customer, CustomerStatus, CustomerType, Member } from "@tavelle/contracts";
import { listMembers, updateCustomer } from "../lib/api";
import { Field, statusLabel, useMediaQuery } from "./ui";

const STATUSES: CustomerStatus[] = ["prospect", "active", "inactive", "archived"];

/** "vip, retainer ,  vip" → ["vip", "retainer"] */
export function parseTagInput(raw: string): string[] {
  return [...new Set(raw.split(",").map((t) => t.trim()).filter(Boolean))];
}

/** A link only when it is safe to make one; otherwise the text is shown as written. */
export function websiteHref(website: string): string | null {
  const value = website.trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(value)) return `https://${value}`;
  return null;
}

/** The filled-in details of a customer, as label and value pairs. Empty fields are left out. */
export function CustomerFacts({
  customer,
  ownerName,
  onEdit,
}: {
  customer: Customer;
  ownerName: string | null;
  onEdit: () => void;
}) {
  const href = customer.website ? websiteHref(customer.website) : null;
  const facts: Array<[string, React.ReactNode]> = [];
  if (customer.customerType === "individual") facts.push(["Type", "Individual"]);
  if (customer.legalName) facts.push(["Legal name", customer.legalName]);
  if (customer.abn) {
    facts.push(["ABN", customer.abn.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, "$1 $2 $3 $4")]);
  }
  if (customer.industry) facts.push(["Industry", customer.industry]);
  if (customer.website) {
    facts.push([
      "Website",
      href ? (
        <a href={href} target="_blank" rel="noreferrer noopener">
          {customer.website}
        </a>
      ) : (
        customer.website
      ),
    ]);
  }
  if (customer.source) facts.push(["Source", customer.source]);
  if (ownerName) facts.push(["Owner", ownerName]);
  if (customer.businessAddress) facts.push(["Business address", customer.businessAddress]);
  if (customer.billingAddress) facts.push(["Billing address", customer.billingAddress]);

  const empty = facts.length === 0 && customer.tags.length === 0;
  // On a phone the details fold away so the timeline isn't a long scroll down.
  const phone = useMediaQuery("(max-width: 767.98px)");
  const [open, setOpen] = useState(false);
  const shown = !phone || open;
  return (
    <section className="frame" aria-labelledby="details-heading">
      <div className="frame__head">
        <h2 id="details-heading" className="frame__title">
          Details
        </h2>
        {phone && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            aria-expanded={open}
            aria-controls="details-body"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Hide details" : "Show details"}
          </button>
        )}
      </div>
      <div id="details-body" className="facts" hidden={!shown}>
        {empty && (
          <>
            <p className="facts__none">
              Nothing recorded yet. Add the ABN, website and address so they’re on hand.
            </p>
            <button type="button" className="btn btn--ghost btn--sm" onClick={onEdit}>
              Add details
            </button>
          </>
        )}
        {customer.tags.length > 0 && (
          <div className="taglist facts__tags">
            {customer.tags.map((t) => (
              <span key={t} className="tag">
                {t}
              </span>
            ))}
          </div>
        )}
        {facts.length > 0 && (
          <dl className="facts__list">
            {facts.map(([label, value]) => (
              <div key={label} className="facts__item">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  );
}

export function CustomerEditForm({
  customer,
  onCancel,
  onSaved,
}: {
  customer: Customer;
  onCancel: () => void;
  onSaved: (customer: Customer) => void;
}) {
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState(customer.name);
  const [status, setStatus] = useState<CustomerStatus>(customer.status);
  const [customerType, setCustomerType] = useState<CustomerType>(customer.customerType);
  const [legalName, setLegalName] = useState(customer.legalName ?? "");
  const [abn, setAbn] = useState(customer.abn ?? "");
  const [industry, setIndustry] = useState(customer.industry ?? "");
  const [website, setWebsite] = useState(customer.website ?? "");
  const [source, setSource] = useState(customer.source ?? "");
  const [ownerUserId, setOwnerUserId] = useState(customer.ownerUserId ?? "");
  const [tags, setTags] = useState(customer.tags.join(", "));
  const [businessAddress, setBusinessAddress] = useState(customer.businessAddress ?? "");
  const [billingAddress, setBillingAddress] = useState(customer.billingAddress ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [abnError, setAbnError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listMembers().then((res) => {
      if (!cancelled && res.ok) setMembers(res.data.members);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function checkAbn(value: string) {
    const digits = value.replace(/\s+/g, "");
    setAbnError(digits === "" || /^\d{11}$/.test(digits) ? null : "An ABN has 11 digits.");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (abnError) return;
    setSaving(true);
    setError(null);
    const res = await updateCustomer(customer.id, {
      name: name.trim(),
      status,
      customerType,
      legalName,
      abn,
      industry,
      website,
      source,
      ownerUserId: ownerUserId || null,
      tags: parseTagInput(tags),
      businessAddress,
      billingAddress,
    });
    setSaving(false);
    if (!res.ok) {
      setError(`The customer wasn’t saved. ${res.error}`);
      return;
    }
    onSaved(res.data.customer);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Customer name">
        <input
          type="text"
          required
          maxLength={200}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Status" hint="Archiving keeps the record and takes it out of day-to-day lists.">
        <select value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
      </Field>

      <fieldset className="form__group">
        <legend>About them</legend>
        <p className="form__note">All optional. Fill in what you know.</p>
        <Field label="Type">
          <select
            value={customerType}
            onChange={(e) => setCustomerType(e.target.value as CustomerType)}
          >
            <option value="company">Company or organisation</option>
            <option value="individual">Individual</option>
          </select>
        </Field>
        {customerType === "company" && (
          <>
            <Field label="Legal name" hint="If it differs from the name you use.">
              <input
                type="text"
                maxLength={200}
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
              />
            </Field>
            <Field label="ABN">
              <input
                type="text"
                inputMode="numeric"
                maxLength={14}
                value={abn}
                aria-invalid={abnError ? true : undefined}
                onChange={(e) => {
                  setAbn(e.target.value);
                  if (abnError) checkAbn(e.target.value);
                }}
                onBlur={(e) => checkAbn(e.target.value)}
                placeholder="11 digits"
              />
              {abnError && <span className="field__error">{abnError}</span>}
            </Field>
          </>
        )}
        <Field label="Industry">
          <input
            type="text"
            maxLength={120}
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
          />
        </Field>
        <Field label="Website">
          <input
            type="text"
            inputMode="url"
            maxLength={200}
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="example.com.au"
          />
        </Field>
      </fieldset>

      <fieldset className="form__group">
        <legend>Relationship</legend>
        <Field label="Source" hint="How they found you, or how you found them.">
          <input
            type="text"
            maxLength={120}
            value={source}
            onChange={(e) => setSource(e.target.value)}
            placeholder="Referral, cold outreach, website enquiry"
          />
        </Field>
        <Field label="Owner" hint="Who looks after this relationship.">
          <select value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
            <option value="">No one yet</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name || m.email}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Tags" hint="Separate with commas.">
          <input
            type="text"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="retainer, hosting"
          />
        </Field>
      </fieldset>

      <fieldset className="form__group">
        <legend>Addresses</legend>
        <Field label="Business address">
          <textarea
            rows={2}
            maxLength={400}
            value={businessAddress}
            onChange={(e) => setBusinessAddress(e.target.value)}
          />
        </Field>
        <Field label="Billing address" hint="Only if it’s different.">
          <textarea
            rows={2}
            maxLength={400}
            value={billingAddress}
            onChange={(e) => setBillingAddress(e.target.value)}
          />
        </Field>
      </fieldset>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions form__actions--sticky">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Saving…" : "Save customer"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
