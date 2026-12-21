import { useState, type FormEvent } from "react";
import type { AgreementParty, AgreementSnapshot } from "@tavelle/contracts";
import { Icon, formatDateTime } from "../app/ui";
import { SignaturePad } from "../components/SignaturePad";

export type AgreementSignSubmission = {
  decision: "approve" | "changes";
  note?: string;
  signedName?: string;
  agree?: boolean;
  clientDetails?: Partial<AgreementParty>;
  signatureDataUrl?: string;
};

function formatAuDate(iso: string | null) {
  if (!iso) return "Date of final acceptance";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

/**
 * Interactive mobile-first agreement reader + business details + drawn signature
 * pad. Used inside both the Client Portal and the public `/sign/:token` page.
 */
export function AgreementSigningView({
  agreement,
  status,
  businessName,
  respondedByName,
  respondedAt,
  responseNote,
  signedName,
  fileName,
  downloadUrl,
  previewUrl,
  readOnly,
  onSubmit,
  onAsk,
}: {
  agreement: AgreementSnapshot;
  status: "pending" | "approved" | "changes_requested";
  businessName: string;
  respondedByName: string | null;
  respondedAt: string | null;
  responseNote: string | null;
  signedName: string | null;
  fileName: string | null;
  downloadUrl: string | null;
  previewUrl: string | null;
  /** True in staff read-only preview mode. */
  readOnly?: boolean;
  onSubmit: (input: AgreementSignSubmission) => Promise<string | null>;
  onAsk?: () => void;
}) {
  const [legalName, setLegalName] = useState(agreement.client.legalName);
  const [tradingName, setTradingName] = useState(agreement.client.tradingName);
  const [abn, setAbn] = useState(agreement.client.abn);
  const [address, setAddress] = useState(agreement.client.address);
  const [email, setEmail] = useState(agreement.client.email);
  const [phone, setPhone] = useState(agreement.client.phone);
  const [signatoryName, setSignatoryName] = useState(agreement.client.signatoryName);
  const [signatoryRole, setSignatoryRole] = useState(agreement.client.signatoryRole);
  const [signatureDataUrl, setSignatureDataUrl] = useState(agreement.client.signatureDataUrl);
  const [agree, setAgree] = useState(false);
  const [mode, setMode] = useState<"sign" | "changes">("sign");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const issuerName = agreement.issuer.tradingName || businessName;
  const issuerFull =
    agreement.issuer.legalName && agreement.issuer.tradingName
      ? `${agreement.issuer.legalName} trading as ${agreement.issuer.tradingName}`
      : issuerName;

  async function handleSign(e: FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    if (!legalName.trim()) return setError("Enter your legal name or registered company name.");
    if (signatoryName.trim().length < 2) return setError("Enter the signatory's full name.");
    if (!signatureDataUrl) return setError("Draw your signature in the signature box before signing.");
    if (!agree) return setError("Tick the confirmation box to accept the agreement.");
    setBusy(true);
    setError(null);
    const err = await onSubmit({
      decision: "approve",
      signedName: signatoryName.trim(),
      agree: true,
      signatureDataUrl,
      clientDetails: {
        legalName: legalName.trim(),
        tradingName: tradingName.trim(),
        abn: abn.trim(),
        address: address.trim(),
        email: email.trim(),
        phone: phone.trim(),
        signatoryName: signatoryName.trim(),
        signatoryRole: signatoryRole.trim(),
        signatureDataUrl,
      },
    });
    setBusy(false);
    if (err) setError(err);
  }

  async function handleChanges(e: FormEvent) {
    e.preventDefault();
    if (readOnly) return;
    setBusy(true);
    setError(null);
    const err = await onSubmit({ decision: "changes", note: note.trim() });
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <div className="agree">
      {/* Cover summary card */}
      <div className="agree__cover">
        <div className="agree__brandrow">
          <span className="agree__code num">
            {agreement.templateCode} · v{agreement.templateVersion}
          </span>
          <span className="agree__ref num">Ref {agreement.ref}</span>
        </div>
        <h3 className="agree__title">{agreement.templateName}</h3>
        {agreement.subtitle && <p className="agree__sub">{agreement.subtitle}</p>}

        <dl className="agree__meta">
          <div>
            <dt>Prepared for</dt>
            <dd>{legalName.trim() || "[Enter your legal name below]"}</dd>
          </div>
          <div>
            <dt>Issued by</dt>
            <dd>{issuerFull}</dd>
          </div>
          <div>
            <dt>Agreement reference</dt>
            <dd className="num">{agreement.ref}</dd>
          </div>
          <div>
            <dt>Effective date</dt>
            <dd className="num">{formatAuDate(agreement.executedAt)}</dd>
          </div>
        </dl>
      </div>

      {/* At a glance summary */}
      {agreement.summaryRows.length > 0 && (
        <div className="agree__block">
          <h4 className="agree__heading">At a glance</h4>
          <dl className="agree__glance">
            {agreement.summaryRows.map((row, idx) => (
              <div key={idx} className="agree__glance-row">
                <dt>
                  <span>{row.topic}</span>
                  {row.clauses && <span className="agree__clauses num">{row.clauses}</span>}
                </dt>
                <dd>{row.terms}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* Full operative clauses (collapsible so mobile reading stays calm) */}
      <details className="agree__terms" open={status === "pending"}>
        <summary className="agree__terms-toggle">
          <span>Read full agreement terms ({agreement.sections.length} sections)</span>
          <Icon name="chevronDown" className="rail-more__chev" />
        </summary>
        <div className="agree__sections">
          {agreement.sections.map((section, idx) => (
            <section key={idx} className="agree__section">
              {section.label && <p className="agree__section-label">{section.label}</p>}
              <h4 className="agree__section-title">
                {section.number && <span className="num">{section.number} </span>}
                {section.title}
              </h4>
              <ol className="agree__clauses-list">
                {section.clauses.map((c, cIdx) => (
                  <li key={cIdx} className="agree__clause">
                    {c.number && <span className="agree__clause-num num">{c.number}</span>}
                    <p className="agree__clause-body">
                      {c.heading && <strong>{c.heading} </strong>}
                      {c.body}
                    </p>
                  </li>
                ))}
              </ol>
              {section.callout && (
                <div className="agree__callout">
                  <p className="agree__callout-title">{section.callout.title}</p>
                  <p className="agree__callout-body">{section.callout.body}</p>
                </div>
              )}
            </section>
          ))}
        </div>
      </details>

      {/* Executed state */}
      {status === "approved" && (
        <div className="agree__executed">
          <div className="agree__executed-head">
            <span className="step__mark step__mark--done" aria-hidden="true">
              <Icon name="check" />
            </span>
            <div>
              <p className="agree__executed-title">
                Signed and executed by {signedName || respondedByName}
              </p>
              <p className="agree__executed-meta">
                {respondedAt ? formatDateTime(respondedAt) : ""} · Ref {agreement.ref}
              </p>
            </div>
          </div>

          <div className="agree__sigs">
            <div className="agree__sig-card">
              <p className="agree__sig-party">For {issuerName}</p>
              {agreement.issuer.signatureDataUrl && (
                <img
                  className="agree__sig-img"
                  src={agreement.issuer.signatureDataUrl}
                  alt={`${issuerName} signature`}
                />
              )}
              <p className="agree__sig-line">
                {agreement.issuer.signatoryName || agreement.issuer.legalName}
                {agreement.issuer.signatoryRole ? ` · ${agreement.issuer.signatoryRole}` : ""}
              </p>
            </div>
            <div className="agree__sig-card">
              <p className="agree__sig-party">For the Client</p>
              {agreement.client.signatureDataUrl && (
                <img
                  className="agree__sig-img"
                  src={agreement.client.signatureDataUrl}
                  alt="Client signature"
                />
              )}
              <p className="agree__sig-line">
                {agreement.client.signatoryName || signedName}
                {agreement.client.signatoryRole ? ` · ${agreement.client.signatoryRole}` : ""}
              </p>
            </div>
          </div>

          {(downloadUrl || previewUrl) && (
            <div className="request__actions">
              {downloadUrl && (
                <a className="btn btn--primary" href={downloadUrl}>
                  <Icon name="download" />
                  Download signed PDF{fileName ? "" : ""}
                </a>
              )}
              {previewUrl && (
                <a className="btn btn--ghost" href={previewUrl} target="_blank" rel="noreferrer">
                  Open PDF
                </a>
              )}
            </div>
          )}
        </div>
      )}

      {status === "changes_requested" && (
        <div className="request__reply">
          <span className="request__reply-label">
            {respondedByName} asked for changes
            {respondedAt ? ` · ${formatDateTime(respondedAt)}` : ""}
          </span>
          <p>{responseNote}</p>
          <p className="signoff__evidence">{issuerName} will send an updated version.</p>
        </div>
      )}

      {/* Pending signing form */}
      {status === "pending" && mode === "sign" && (
        <form className="agree__form" onSubmit={(e) => void handleSign(e)}>
          <div className="agree__form-head">
            <h4 className="agree__heading">Section 13 · Your details & signature</h4>
            <p className="agree__form-note">
              Fill in your business details below. Tavelle stamps them and your signature
              directly into the executed PDF and saves a copy to your portal.
            </p>
          </div>

          <div className="form__pair">
            <label className="field">
              <span className="field__label">Client legal name / registered company</span>
              <input
                type="text"
                required
                maxLength={200}
                disabled={readOnly}
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                placeholder="e.g. Acme Plumbing Pty Ltd"
              />
            </label>
            <label className="field">
              <span className="field__label">Trading name (if applicable)</span>
              <input
                type="text"
                maxLength={200}
                disabled={readOnly}
                value={tradingName}
                onChange={(e) => setTradingName(e.target.value)}
                placeholder="Optional"
              />
            </label>
          </div>

          <div className="form__pair">
            <label className="field">
              <span className="field__label">ABN / ACN (if applicable)</span>
              <input
                type="text"
                maxLength={60}
                disabled={readOnly}
                value={abn}
                onChange={(e) => setAbn(e.target.value)}
                placeholder="XX XXX XXX XXX"
              />
            </label>
            <label className="field">
              <span className="field__label">Telephone</span>
              <input
                type="tel"
                maxLength={60}
                disabled={readOnly}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="04XX XXX XXX"
              />
            </label>
          </div>

          <div className="form__pair">
            <label className="field">
              <span className="field__label">Nominated email</span>
              <input
                type="email"
                maxLength={200}
                disabled={readOnly}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@company.com.au"
              />
            </label>
            <label className="field">
              <span className="field__label">Business / contact address</span>
              <input
                type="text"
                maxLength={400}
                disabled={readOnly}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, Suburb QLD Postcode"
              />
            </label>
          </div>

          <div className="form__pair">
            <label className="field">
              <span className="field__label">Signatory full name</span>
              <input
                type="text"
                required
                minLength={2}
                maxLength={200}
                autoComplete="name"
                disabled={readOnly}
                value={signatoryName}
                onChange={(e) => setSignatoryName(e.target.value)}
                placeholder="Your full printed name"
              />
            </label>
            <label className="field">
              <span className="field__label">Role / position</span>
              <input
                type="text"
                maxLength={120}
                disabled={readOnly}
                value={signatoryRole}
                onChange={(e) => setSignatoryRole(e.target.value)}
                placeholder="e.g. Director / Owner"
              />
            </label>
          </div>

          <SignaturePad
            value={signatureDataUrl}
            onChange={setSignatureDataUrl}
            disabled={readOnly}
            label="Your signature"
          />

          {agreement.footerNote && <p className="agree__legal-note">{agreement.footerNote}</p>}

          <label className="check">
            <input
              type="checkbox"
              required
              disabled={readOnly}
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
            />
            <span>
              I confirm I have read “{agreement.templateName}” ({agreement.ref}), have authority to
              sign on behalf of {legalName.trim() || "the Client"}, and agree to electronic execution.
            </span>
          </label>

          {error && (
            <p className="form__error" role="alert">
              {error}
            </p>
          )}

          <div className="request__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={readOnly || busy || !legalName.trim() || signatoryName.trim().length < 2 || !signatureDataUrl || !agree}
            >
              {busy ? "Generating signed PDF…" : "Sign & execute agreement"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={readOnly || busy}
              onClick={() => setMode("changes")}
            >
              Ask for changes
            </button>
          </div>
        </form>
      )}

      {status === "pending" && mode === "changes" && (
        <form className="signoff__sign" onSubmit={(e) => void handleChanges(e)}>
          <label className="field">
            <span className="field__label">What would you like changed?</span>
            <textarea
              rows={3}
              required
              maxLength={2000}
              disabled={readOnly}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {error && (
            <p className="form__error" role="alert">
              {error}
            </p>
          )}
          <div className="request__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={readOnly || busy || !note.trim()}
            >
              {busy ? "Sending…" : "Send change request"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => setMode("sign")}
            >
              Back
            </button>
          </div>
        </form>
      )}

      {status === "pending" && onAsk && !readOnly && (
        <button type="button" className="link-btn link-btn--sm" onClick={onAsk}>
          Ask {issuerName} a question about this agreement
        </button>
      )}
    </div>
  );
}
