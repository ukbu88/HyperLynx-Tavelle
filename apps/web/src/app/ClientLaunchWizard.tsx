import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type {
  AgreementTemplate,
  Contact,
  OnboardingTemplate,
  Project,
} from "@tavelle/contracts";
import {
  applyTemplate,
  createProject,
  createSignoff,
  createStep,
  listAgreementTemplates,
  listContacts,
  listProjects,
  listTemplates,
  provisionPortalAccount,
  type ProvisionedCredentials,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Field, Icon } from "./ui";

const PASSWORD_WORDS = [
  "Harbour", "Cedar", "Coastal", "Summit", "Beacon", "Timber", "Canyon", "Meadow",
  "Silver", "Copper", "Breeze", "Lagoon", "Falcon", "Orchid", "Quartz", "Walnut",
  "Anchor", "Bridge", "Clover", "Island", "Jasper", "Laurel", "Marina", "Spruce",
] as const;

export function generateClientPassword(): string {
  const bytes = new Uint32Array(3);
  crypto.getRandomValues(bytes);
  const w1 = PASSWORD_WORDS[bytes[0]! % PASSWORD_WORDS.length]!;
  const w2 = PASSWORD_WORDS[bytes[1]! % PASSWORD_WORDS.length]!;
  const num = 100 + (bytes[2]! % 900);
  return `${w1}-${w2}-${num}`;
}

export function buildWelcomeMessage(creds: ProvisionedCredentials, clientName?: string) {
  const lines = [
    `Hi ${clientName || creds.access.name},`,
    "",
    `Your ${creds.businessName} client portal is ready! You can review and sign your agreement, upload assets, track progress, and message us anytime here:`,
    "",
    `Portal link: ${creds.loginUrl}`,
    `Email: ${creds.email}`,
  ];
  if (creds.password) {
    lines.push(`Password: ${creds.password}`);
  }
  return lines.join("\n");
}

/** Reusable credentials handoff card shown right after provisioning or resetting a client login. */
export function CredentialsCard({
  creds,
  summary,
  customerId,
  onDone,
}: {
  creds: ProvisionedCredentials;
  summary?: string[];
  customerId: string;
  onDone?: () => void;
}) {
  const { notify } = useWorkspace();
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      notify(`${label} copied`);
      window.setTimeout(() => setCopied((cur) => (cur === label ? null : cur)), 1800);
    } catch {
      notify("Copy didn’t work. Select and copy manually.", "error");
    }
  }

  return (
    <div className="cred-card">
      <div className="cred-card__head">
        <div>
          <h3 className="cred-card__title">Portal login ready for {creds.access.name}</h3>
          <div className="cred-card__badges">
            <span className="tag tag--shared">Active login</span>
            {creds.emailed && <span className="tag">Email sent</span>}
            {creds.texted && <span className="tag">SMS sent</span>}
            {!creds.emailed && !creds.texted && (
              <span className="tag">Ready to share</span>
            )}
          </div>
        </div>
      </div>

      {summary && summary.length > 0 && (
        <ul className="cred-card__summary">
          {summary.map((item) => (
            <li key={item}>
              <Icon name="check" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      )}

      <dl className="cred-card__rows">
        <div className="cred-card__row">
          <dt>Portal link</dt>
          <dd>
            <code className="cred-card__code">{creds.loginUrl}</code>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void copy("Login link", creds.loginUrl)}
            >
              {copied === "Login link" ? "Copied" : "Copy"}
            </button>
          </dd>
        </div>

        <div className="cred-card__row">
          <dt>Email</dt>
          <dd>
            <code className="cred-card__code">{creds.email}</code>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void copy("Email", creds.email)}
            >
              {copied === "Email" ? "Copied" : "Copy"}
            </button>
          </dd>
        </div>

        {creds.password ? (
          <div className="cred-card__row">
            <dt>Password</dt>
            <dd>
              <code className="cred-card__code cred-card__code--pw">{creds.password}</code>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void copy("Password", creds.password!)}
              >
                {copied === "Password" ? "Copied" : "Copy"}
              </button>
            </dd>
          </div>
        ) : (
          <p className="cred-card__note">
            This email already belongs to a Tavelle account, so their existing password was kept.
          </p>
        )}
      </dl>

      <div className="cred-card__actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void copy("Welcome message", buildWelcomeMessage(creds))}
        >
          {copied === "Welcome message" ? "Welcome message copied" : "Copy welcome message"}
        </button>
        <Link className="btn btn--ghost" to={`/portal?preview=${customerId}`}>
          Preview their portal
        </Link>
        <Link className="btn btn--ghost" to={`/app/customers/${customerId}?tab=portal`}>
          Open customer
        </Link>
        {onDone && (
          <button type="button" className="btn btn--ghost" onClick={onDone}>
            Done
          </button>
        )}
      </div>
    </div>
  );
}

const DEFAULT_WEBSITE_STEPS: Array<{
  title: string;
  assignee: "business" | "customer";
  kind: "check" | "upload" | "answer";
  customerVisible: boolean;
}> = [
  { title: "Upload your logo and brand assets", assignee: "customer", kind: "upload", customerVisible: true },
  { title: "Share website copy, photos, or inspiration links", assignee: "customer", kind: "upload", customerVisible: true },
  { title: "Confirm domain & hosting access details", assignee: "customer", kind: "answer", customerVisible: true },
  { title: "Set up project workspace and staging site", assignee: "business", kind: "check", customerVisible: true },
];

/**
 * Guided post-win / portal launch flow: kicks off a project, applies onboarding
 * checklist steps, sends the Master Services Agreement, and provisions an active
 * client portal login + generated password + welcome link in one go.
 */
export function ClientLaunchWizard({
  customerId,
  customerName,
  dealTitle,
  dealValueCents,
  fromWin = false,
  onFinished,
  onClose,
}: {
  customerId: string;
  customerName: string;
  dealTitle?: string;
  dealValueCents?: number;
  fromWin?: boolean;
  onFinished?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { activeBusiness, notify } = useWorkspace();
  const hasProjects = activeBusiness.modules.includes("projects");

  const [loading, setLoading] = useState(true);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [existingProjects, setExistingProjects] = useState<Project[]>([]);
  const [onboardingTemplates, setOnboardingTemplates] = useState<OnboardingTemplate[]>([]);
  const [agreementTemplates, setAgreementTemplates] = useState<AgreementTemplate[]>([]);

  // Step 1: Project
  const [startProject, setStartProject] = useState(hasProjects);
  const [projectName, setProjectName] = useState(dealTitle || `${customerName} website`);
  const [projectVisible, setProjectVisible] = useState(true);

  // Step 2: Onboarding checklist
  const [checklistChoice, setChecklistChoice] = useState<string>("default_web");

  // Step 3: Agreement
  const [sendAgreement, setSendAgreement] = useState(true);
  const [agreementTemplateId, setAgreementTemplateId] = useState("");

  // Step 4: Portal login & password
  const [createLogin, setCreateLogin] = useState(true);
  const [contactMode, setContactMode] = useState<"existing" | "new">("existing");
  const [contactId, setContactId] = useState("");
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [password, setPassword] = useState(() => generateClientPassword());
  const [sendEmail, setSendEmail] = useState(true);
  const [sendSms, setSendSms] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    creds: ProvisionedCredentials | null;
    summary: string[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      listContacts(customerId),
      hasProjects ? listProjects({ customerId }) : Promise.resolve(null),
      listTemplates(),
      listAgreementTemplates(),
    ]).then(([cRes, pRes, tRes, aRes]) => {
      if (cancelled) return;
      const cList = cRes.ok ? cRes.data.contacts : [];
      const pList = pRes && pRes.ok ? pRes.data.projects : [];
      const tList = tRes.ok ? tRes.data.templates : [];
      const aList = aRes.ok ? aRes.data.templates : [];

      setContacts(cList);
      setExistingProjects(pList);
      setOnboardingTemplates(tList);
      setAgreementTemplates(aList);

      // If they already have a project and we didn't come from a newly won deal, default project off.
      if (!fromWin && pList.length > 0) setStartProject(false);
      if (tList.length > 0) setChecklistChoice(tList[0]!.id);
      if (aList.length > 0) setAgreementTemplateId(aList[0]!.id);
      else setSendAgreement(false);

      const primary = cList.find((c) => c.isPrimary && c.email) ?? cList.find((c) => c.email) ?? cList[0];
      if (primary) {
        setContactMode("existing");
        setContactId(primary.id);
        setNewEmail(primary.email ?? "");
        setNewPhone(primary.phone ?? "");
        if (primary.phone) setSendSms(true);
      } else {
        setContactMode("new");
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [customerId, fromWin, hasProjects]);

  const selectedContact = contacts.find((c) => c.id === contactId) ?? null;
  const effectivePhone = contactMode === "existing" ? (newPhone || selectedContact?.phone || "") : newPhone;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (createLogin) {
      if (contactMode === "existing") {
        if (!selectedContact) return setError("Choose a contact or add a new one.");
        if (!selectedContact.email && !newEmail.trim()) {
          return setError("Enter an email address for this contact to create their login.");
        }
      } else {
        if (!newName.trim() || !newEmail.trim()) {
          return setError("Enter the client’s name and email address.");
        }
      }
      if (password.trim().length < 8) {
        return setError("Password must be at least 8 characters.");
      }
    }

    setBusy(true);
    const doneSummary: string[] = [];

    // 1. Project
    if (hasProjects && startProject && projectName.trim()) {
      const pRes = await createProject({
        customerId,
        name: projectName.trim(),
        customerVisible: projectVisible,
        ...(dealValueCents && dealValueCents > 0 ? { agreedCents: dealValueCents } : {}),
      });
      if (!pRes.ok) {
        setBusy(false);
        return setError(`Project wasn’t created. ${pRes.error}`);
      }
      doneSummary.push(`Project “${pRes.data.project.name}” started`);
    }

    // 2. Onboarding checklist
    if (checklistChoice === "default_web") {
      let added = 0;
      for (const s of DEFAULT_WEBSITE_STEPS) {
        const sRes = await createStep(customerId, s);
        if (sRes.ok) added += 1;
      }
      if (added > 0) doneSummary.push(`${added} onboarding steps added to their portal`);
    } else if (checklistChoice && checklistChoice !== "none") {
      const aRes = await applyTemplate(customerId, checklistChoice);
      if (!aRes.ok) {
        setBusy(false);
        return setError(`Checklist template wasn’t applied. ${aRes.error}`);
      }
      doneSummary.push(`${aRes.data.added} checklist steps applied`);
    }

    // 3. Master Services Agreement / template
    if (sendAgreement && agreementTemplateId) {
      const tpl = agreementTemplates.find((t) => t.id === agreementTemplateId);
      const sRes = await createSignoff(customerId, {
        kind: "signature",
        title: tpl?.name ?? "Master Services Agreement",
        agreementTemplateId,
      });
      if (!sRes.ok) {
        setBusy(false);
        return setError(`Agreement wasn’t sent. ${sRes.error}`);
      }
      doneSummary.push(`“${tpl?.name ?? "Agreement"}” added to Needs you`);
    }

    // 4. Provision portal login + password
    let creds: ProvisionedCredentials | null = null;
    if (createLogin) {
      const pRes = await provisionPortalAccount(customerId, {
        ...(contactMode === "existing" && selectedContact
          ? {
              contactId: selectedContact.id,
              email: selectedContact.email ? undefined : newEmail.trim(),
              phone: newPhone.trim() || undefined,
            }
          : {
              name: newName.trim(),
              email: newEmail.trim(),
              phone: newPhone.trim() || null,
            }),
        password: password.trim(),
        sendEmail,
        sendSms: Boolean(sendSms && effectivePhone.trim()),
      });
      if (!pRes.ok) {
        setBusy(false);
        return setError(`Portal login wasn’t created. ${pRes.error}`);
      }
      creds = pRes.data;
    }

    setBusy(false);
    setResult({ creds, summary: doneSummary });
    notify(`Client portal ready for ${customerName}`);
    await onFinished?.();
  }

  if (loading) {
    return (
      <div className="stack">
        <span className="skeleton" style={{ width: "60%" }} />
        <span className="skeleton" style={{ width: "85%", height: 56 }} />
      </div>
    );
  }

  if (result) {
    if (result.creds) {
      return (
        <CredentialsCard
          creds={result.creds}
          summary={result.summary}
          customerId={customerId}
          onDone={onClose}
        />
      );
    }
    return (
      <div className="cred-card">
        <h3 className="cred-card__title">Portal set up for {customerName}</h3>
        {result.summary.length > 0 && (
          <ul className="cred-card__summary">
            {result.summary.map((item) => (
              <li key={item}>
                <Icon name="check" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="cred-card__actions">
          <Link className="btn btn--primary" to={`/portal?preview=${customerId}`}>
            Preview their portal
          </Link>
          <Link className="btn btn--ghost" to={`/app/customers/${customerId}?tab=portal`}>
            Open customer
          </Link>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <form className="form launch-wizard" onSubmit={(e) => void onSubmit(e)}>
      {fromWin && (
        <div className="launch-banner">
          <span className="tag tag--shared">Deal won</span>
          <p>
            <strong>{customerName}</strong> is now an active customer. Set up their project,
            agreement, and portal login in one step.
          </p>
        </div>
      )}

      {/* 1. Portal account & generated password */}
      <fieldset className="launch-section">
        <label className="check launch-section__toggle">
          <input
            type="checkbox"
            checked={createLogin}
            onChange={(e) => setCreateLogin(e.target.checked)}
          />
          <span>Create client portal login &amp; password</span>
        </label>

        {createLogin && (
          <div className="launch-section__body">
            {contacts.length > 0 && (
              <div className="views views--inline" role="group" aria-label="Contact source">
                <button
                  type="button"
                  className={contactMode === "existing" ? "view view--active" : "view"}
                  onClick={() => setContactMode("existing")}
                >
                  Existing contact
                </button>
                <button
                  type="button"
                  className={contactMode === "new" ? "view view--active" : "view"}
                  onClick={() => setContactMode("new")}
                >
                  New contact
                </button>
              </div>
            )}

            {contactMode === "existing" && contacts.length > 0 ? (
              <>
                <Field label="Contact">
                  <select
                    value={contactId}
                    onChange={(e) => {
                      const next = contacts.find((c) => c.id === e.target.value);
                      setContactId(e.target.value);
                      setNewEmail(next?.email ?? "");
                      setNewPhone(next?.phone ?? "");
                      setSendSms(Boolean(next?.phone));
                    }}
                  >
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.email ? ` (${c.email})` : " — no email yet"}
                      </option>
                    ))}
                  </select>
                </Field>
                {selectedContact && !selectedContact.email && (
                  <Field label="Email address">
                    <input
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="client@business.com.au"
                    />
                  </Field>
                )}
              </>
            ) : (
              <>
                <Field label="Client contact name">
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Sam Okafor"
                  />
                </Field>
                <div className="form__pair">
                  <Field label="Email">
                    <input
                      type="email"
                      required
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                      placeholder="sam@business.com.au"
                    />
                  </Field>
                  <Field label="Mobile (optional)">
                    <input
                      type="tel"
                      value={newPhone}
                      onChange={(e) => {
                        setNewPhone(e.target.value);
                        if (e.target.value.trim()) setSendSms(true);
                      }}
                      placeholder="0412 345 678"
                    />
                  </Field>
                </div>
              </>
            )}

            <Field label="Generated password" hint="Clients sign in immediately with this password and can copy/paste it.">
              <div className="pw-gen">
                <input
                  type="text"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pw-gen__input"
                />
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setPassword(generateClientPassword())}
                >
                  Regenerate
                </button>
              </div>
            </Field>

            <div className="launch-checks">
              <label className="check">
                <input
                  type="checkbox"
                  checked={sendEmail}
                  onChange={(e) => setSendEmail(e.target.checked)}
                />
                <span>Email login link &amp; password automatically</span>
              </label>
              {effectivePhone.trim() && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={sendSms}
                    onChange={(e) => setSendSms(e.target.checked)}
                  />
                  <span>Also text login link to {effectivePhone}</span>
                </label>
              )}
            </div>
          </div>
        )}
      </fieldset>

      {/* 2. Start Project */}
      {hasProjects && (
        <fieldset className="launch-section">
          <label className="check launch-section__toggle">
            <input
              type="checkbox"
              checked={startProject}
              onChange={(e) => setStartProject(e.target.checked)}
            />
            <span>
              Start project
              {existingProjects.length > 0 ? ` (${existingProjects.length} already active)` : ""}
            </span>
          </label>
          {startProject && (
            <div className="launch-section__body">
              <Field label="Project name">
                <input
                  type="text"
                  required
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="Website rebuild"
                />
              </Field>
              <label className="check">
                <input
                  type="checkbox"
                  checked={projectVisible}
                  onChange={(e) => setProjectVisible(e.target.checked)}
                />
                <span>Show project progress in their portal</span>
              </label>
            </div>
          )}
        </fieldset>
      )}

      {/* 3. Onboarding checklist */}
      <fieldset className="launch-section">
        <Field label="Onboarding checklist">
          <select value={checklistChoice} onChange={(e) => setChecklistChoice(e.target.value)}>
            <option value="none">Don’t add steps right now</option>
            <option value="default_web">Website onboarding essentials (4 steps)</option>
            {onboardingTemplates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.steps.length} steps)
              </option>
            ))}
          </select>
        </Field>
      </fieldset>

      {/* 4. Master Services Agreement */}
      {agreementTemplates.length > 0 && (
        <fieldset className="launch-section">
          <label className="check launch-section__toggle">
            <input
              type="checkbox"
              checked={sendAgreement}
              onChange={(e) => setSendAgreement(e.target.checked)}
            />
            <span>Send agreement to sign in portal</span>
          </label>
          {sendAgreement && (
            <div className="launch-section__body">
              <Field label="Agreement template">
                <select
                  value={agreementTemplateId}
                  onChange={(e) => setAgreementTemplateId(e.target.value)}
                >
                  {agreementTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.code} v{t.version})
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
        </fieldset>
      )}

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}

      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}>
          {busy ? "Setting up portal…" : "Launch client portal"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          {fromWin ? "Skip for now" : "Cancel"}
        </button>
      </div>
    </form>
  );
}
