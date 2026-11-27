import { useEffect, useState, type FormEvent } from "react";
import {
  DEFAULT_DEPOSIT_PERCENT,
  ENDING_LABEL,
  JOURNEY_STAGES,
  depositFor,
  formatAud,
  parseAudInput,
  type Contact,
  type Customer,
  type CustomerJourney,
  type LockInResult,
  type OnboardingTemplate,
  type Opportunity,
  type PortalSettings,
} from "@tavelle/contracts";
import {
  addLead,
  getPortalSettings,
  listOpportunities,
  listTemplates,
  lockInCustomer,
  savePortalSettings,
  uploadCustomerFile,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Field } from "./ui";

/** Where a customer is up to, as four steps with the current one marked. */
export function JourneyStrip({ journey }: { journey: CustomerJourney }) {
  const at = JOURNEY_STAGES.findIndex((s) => s.key === journey.stage);
  return (
    <ol className="journey" aria-label="Where this customer is up to">
      {JOURNEY_STAGES.map((s, i) => (
        <li
          key={s.key}
          className={i < at ? "journey__step journey__step--done" : i === at ? "journey__step journey__step--now" : "journey__step"}
          aria-current={i === at ? "step" : undefined}
        >
          <span className="journey__bar" aria-hidden="true" />
          <span className="journey__label">
            {/* The last step says how things ended up: managed, or handed over. */}
            {s.key === "live" && journey.ending ? ENDING_LABEL[journey.ending] : s.label}
            {i < at && <span className="visually-hidden"> (done)</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * A new lead in one go: who they are, how to reach them, what they're after.
 * Made to be filled in on a phone straight after a call.
 */
export function LeadForm({
  onCancel,
  onAdded,
}: {
  onCancel: () => void;
  onAdded: (customerId: string) => void | Promise<void>;
}) {
  const { activeBusiness } = useWorkspace();
  const hasSales = activeBusiness.modules.includes("sales");
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [wants, setWants] = useState("");
  const [value, setValue] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [source, setSource] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const valueCents = value.trim() ? parseAudInput(value) : 0;
    if (valueCents === null) return setError("Enter the rough value as a number, such as 2400.");
    setSaving(true);
    const res = await addLead({
      name: name.trim(),
      contactName: contactName.trim(),
      phone: phone.trim(),
      email: email.trim(),
      wants: wants.trim(),
      valueCents,
      nextFollowUp: followUp || null,
      source: source.trim(),
      note: note.trim(),
    });
    setSaving(false);
    if (!res.ok) return setError(`The lead wasn’t added. ${res.error}`);
    await onAdded(res.data.customerId);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <Field label="Business or person">
        <input
          type="text"
          required
          maxLength={200}
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Bluegum Landscaping"
        />
      </Field>
      <Field label="Who you spoke to" hint="Optional.">
        <input
          type="text"
          maxLength={200}
          autoComplete="off"
          value={contactName}
          onChange={(e) => setContactName(e.target.value)}
        />
      </Field>
      <div className="form__pair">
        <Field label="Phone">
          <input
            type="tel"
            inputMode="tel"
            maxLength={40}
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            inputMode="email"
            maxLength={200}
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
      </div>
      {hasSales && (
        <>
          <Field label="What they’re after" hint="Goes into your pipeline as an opportunity.">
            <input
              type="text"
              maxLength={160}
              autoComplete="off"
              value={wants}
              onChange={(e) => setWants(e.target.value)}
              placeholder="New website with online booking"
            />
          </Field>
          <div className="form__pair">
            <Field label="Rough value ($)">
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="num"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </Field>
            <Field label="Follow up on">
              <input type="date" value={followUp} onChange={(e) => setFollowUp(e.target.value)} />
            </Field>
          </div>
        </>
      )}
      <Field label="How they found you" hint="Optional. A referral, a sign, a search.">
        <input
          type="text"
          maxLength={120}
          autoComplete="off"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </Field>
      <Field label="Notes from the call" hint="Only you and your team see these.">
        <textarea rows={4} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Adding…" : "Add lead"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * The lead said yes. One screen confirms the deal and starts everything that
 * follows; each part can be left off on the day.
 */
export function LockInPanel({
  customer,
  contacts,
  onCancel,
  onLocked,
  onClose,
}: {
  customer: Customer;
  contacts: Contact[];
  onCancel: () => void;
  /** It went through: refresh what is behind this screen. */
  onLocked: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { activeBusiness, canManage } = useWorkspace();
  const hasSales = activeBusiness.modules.includes("sales");
  const hasProjects = activeBusiness.modules.includes("projects");
  const hasPortal = activeBusiness.modules.includes("portal");
  const invitable = contacts.filter((c) => c.email);

  const [opps, setOpps] = useState<Opportunity[]>([]);
  const [templates, setTemplates] = useState<OnboardingTemplate[]>([]);
  const [settings, setSettings] = useState<PortalSettings | null>(null);

  const [opportunityId, setOpportunityId] = useState("");
  const [price, setPrice] = useState("");
  const [percent, setPercent] = useState(String(DEFAULT_DEPOSIT_PERCENT));
  const [inviteId, setInviteId] = useState(invitable.find((c) => c.isPrimary)?.id ?? invitable[0]?.id ?? "");
  const [templateId, setTemplateId] = useState("");
  const [sendAgreement, setSendAgreement] = useState(hasPortal);
  const [agreementTitle, setAgreementTitle] = useState("Service agreement");
  const [terms, setTerms] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [remember, setRemember] = useState(false);
  const [startProject, setStartProject] = useState(hasProjects);
  const [projectName, setProjectName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ result: LockInResult; inviteUrl: string | null } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (hasSales) {
      void listOpportunities({ customerId: customer.id }).then((res) => {
        if (cancelled || !res.ok) return;
        const open = res.data.opportunities.filter((o) => o.status === "open");
        setOpps(open);
        // With one open deal there is nothing to choose: it is the one being won.
        const only = open.length === 1 ? open[0] : undefined;
        if (only) {
          setOpportunityId(only.id);
          setPrice(only.valueCents > 0 ? String(only.valueCents / 100) : "");
          setProjectName(only.title);
        }
      });
    }
    if (hasPortal) {
      void listTemplates().then((res) => {
        if (cancelled || !res.ok) return;
        setTemplates(res.data.templates);
        if (res.data.templates.length === 1) setTemplateId(res.data.templates[0]!.id);
      });
      void getPortalSettings(activeBusiness.id).then((res) => {
        if (cancelled || !res.ok) return;
        setSettings(res.data.settings);
        if (res.data.settings.agreement.title) setAgreementTitle(res.data.settings.agreement.title);
        if (res.data.settings.agreement.terms) setTerms(res.data.settings.agreement.terms);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [hasSales, hasPortal, customer.id, activeBusiness.id]);

  function pickOpportunity(id: string) {
    setOpportunityId(id);
    const opp = opps.find((o) => o.id === id);
    if (!opp) return;
    if (opp.valueCents > 0) setPrice(String(opp.valueCents / 100));
    if (!projectName.trim()) setProjectName(opp.title);
  }

  const priceCents = parseAudInput(price);
  const percentNumber = Number(percent);
  const percentOk = percent.trim() !== "" && Number.isFinite(percentNumber) && percentNumber >= 0 && percentNumber <= 100;
  const deposit = priceCents !== null && percentOk ? depositFor(priceCents, percentNumber) : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (priceCents === null) return setError("Enter the agreed price, such as 2400 or 2,400.50.");
    if (!percentOk) return setError("The deposit is a percentage between 0 and 100.");
    if (sendAgreement && !agreementTitle.trim()) return setError("Give the agreement a title.");
    if (startProject && hasProjects && !projectName.trim()) return setError("Give the project a name.");
    setSaving(true);

    let fileId: string | null = null;
    if (sendAgreement && file) {
      const up = await uploadCustomerFile(customer.id, file, true);
      if (!up.ok) {
        setSaving(false);
        return setError(`${file.name} wasn’t uploaded. ${up.error}`);
      }
      fileId = up.data.file.id;
    }

    const res = await lockInCustomer(customer.id, {
      valueCents: priceCents,
      depositPercent: percentNumber,
      opportunityId: opportunityId || null,
      inviteContactId: hasPortal && inviteId ? inviteId : null,
      templateId: hasPortal && templateId ? templateId : null,
      agreement:
        hasPortal && sendAgreement
          ? { title: agreementTitle.trim(), terms: terms.trim(), fileId }
          : null,
      projectName: hasProjects && startProject ? projectName.trim() : null,
    });
    if (!res.ok) {
      setSaving(false);
      return setError(`${customer.name} wasn’t locked in. ${res.error}`);
    }
    // Keeping the wording for next time is a convenience; it never holds up the lock-in.
    if (remember && settings && sendAgreement) {
      await savePortalSettings(activeBusiness.id, {
        ...settings,
        agreement: { title: agreementTitle.trim(), terms: terms.trim() },
      });
    }
    setSaving(false);
    setDone({ result: res.data.result, inviteUrl: res.data.inviteUrl });
    await onLocked();
  }

  // Locked in: say plainly what happened, and hand over the link to send them.
  if (done) {
    const r = done.result;
    const happened = [
      r.opportunityWon ? "The deal is marked as won." : "",
      `${customer.name} is now an active customer.`,
      r.stepsAdded > 0
        ? `${r.stepsAdded} setup ${r.stepsAdded === 1 ? "step was" : "steps were"} added to their checklist.`
        : "",
      r.agreementSent ? "The agreement is waiting for them to sign." : "",
      r.projectStarted ? "The project has started." : "",
      r.depositCents > 0 ? `You’ll be reminded to invoice the ${formatAud(r.depositCents)} deposit.` : "",
    ].filter(Boolean);
    return (
      <div className="form">
        <ul className="done-list">
          {happened.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {done.inviteUrl && r.invited && (
          <div className="callout callout--flush">
            <p>
              <strong>Send {r.invited} this link.</strong> It lets them set up their sign-in and
              opens their portal. It works for 7 days.
            </p>
            <div className="callout__row">
              <code className="callout__code">{done.inviteUrl}</code>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(done.inviteUrl!).then(() => {
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1600);
                  });
                }}
              >
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          </div>
        )}
        {r.inviteProblem && (
          <p className="form__error" role="alert">
            {r.inviteProblem}
          </p>
        )}
        {!r.invited && !r.inviteProblem && hasPortal && (
          <p className="form__note">
            Nobody was invited to the portal. You can invite a contact from Portal, then Access.
          </p>
        )}
        <div className="form__actions">
          <button type="button" className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <p className="form__note">
        They’ve said yes. This marks {customer.name} as a customer and starts their onboarding.
        Untick anything you don’t want to happen yet.
      </p>

      {hasSales && opps.length > 0 && (
        <Field label="Which deal is this" hint="It’s marked as won at the agreed price.">
          <select value={opportunityId} onChange={(e) => pickOpportunity(e.target.value)}>
            <option value="">None of these</option>
            {opps.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
                {o.valueCents > 0 ? ` (${formatAud(o.valueCents)})` : ""}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="form__pair">
        <Field label="Agreed price ($)" hint="Including GST.">
          <input
            type="text"
            required
            inputMode="decimal"
            autoComplete="off"
            className="num"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            placeholder="2,400"
          />
        </Field>
        <Field label="Deposit (%)">
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className="num"
            value={percent}
            onChange={(e) => setPercent(e.target.value)}
          />
        </Field>
      </div>
      <p className="quote-lines__total" aria-live="polite">
        <span>Deposit due before work starts</span>
        <strong className="num">{deposit === null ? "–" : formatAud(deposit)}</strong>
        <span className="quote-lines__gst">You’ll be reminded to raise this invoice.</span>
      </p>

      {hasPortal && (
        <fieldset className="form__group">
          <legend>Start their onboarding</legend>
          <Field
            label="Invite to the portal"
            hint={
              invitable.length === 0
                ? "No contact has an email address yet. Add one under Contacts to invite them."
                : "They get a link to set up their sign-in."
            }
          >
            <select value={inviteId} disabled={invitable.length === 0} onChange={(e) => setInviteId(e.target.value)}>
              <option value="">Don’t invite anyone yet</option>
              {invitable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.email})
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Setup checklist"
            hint={
              templates.length === 0
                ? "No saved checklists yet. Build one on any customer’s Work tab and save it as a template."
                : "The steps they’ll see under “Needs you”."
            }
          >
            <select value={templateId} disabled={templates.length === 0} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">No checklist</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.steps.length} {t.steps.length === 1 ? "step" : "steps"})
                </option>
              ))}
            </select>
          </Field>

          <label className="check">
            <input type="checkbox" checked={sendAgreement} onChange={(e) => setSendAgreement(e.target.checked)} />
            <span>Send an agreement to sign</span>
          </label>
          {sendAgreement && (
            <>
              <Field label="Agreement title">
                <input
                  type="text"
                  maxLength={200}
                  autoComplete="off"
                  value={agreementTitle}
                  onChange={(e) => setAgreementTitle(e.target.value)}
                />
              </Field>
              <Field
                label="Terms"
                hint="The agreed price and deposit are added at the top for you. Leave empty if it’s all in the file."
              >
                <textarea rows={6} maxLength={3600} value={terms} onChange={(e) => setTerms(e.target.value)} />
              </Field>
              <Field label="Agreement file" hint="Optional. A PDF they can open before signing.">
                <input
                  type="file"
                  className="file-input"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </Field>
              {canManage && settings && (
                <label className="check">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  <span>Remember this title and these terms as my standard agreement</span>
                </label>
              )}
            </>
          )}
        </fieldset>
      )}

      {hasProjects && (
        <fieldset className="form__group">
          <legend>The work</legend>
          <label className="check">
            <input type="checkbox" checked={startProject} onChange={(e) => setStartProject(e.target.checked)} />
            <span>Start a project they can follow</span>
          </label>
          {startProject && (
            <Field label="Project name">
              <input
                type="text"
                maxLength={160}
                autoComplete="off"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Website rebuild"
              />
            </Field>
          )}
        </fieldset>
      )}

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Locking in…" : `Lock in ${customer.name}`}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
