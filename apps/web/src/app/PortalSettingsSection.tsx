import { useEffect, useState, type ReactNode } from "react";
import {
  NO_AGREEMENT_ISSUER,
  NO_PAYMENT_DETAILS,
  PORTAL_SECTIONS,
  type AgreementIssuer,
  type AgreementTemplate,
  type OrgOverview,
  type PaymentDetails,
  type PortalSettings,
} from "@tavelle/contracts";
import {
  getPortalSettings,
  listAgreementTemplates,
  savePortalSettings,
} from "../lib/api";
import { SignaturePad } from "../components/SignaturePad";
import { useOrgWorkspace } from "./AppLayout";
import { Field, Switch } from "./ui";

type OrgBusiness = OrgOverview["businesses"][number];

/** Customer portal appearance, payment details, signing profile, and visible sections. */
export function PortalSettingsSection({
  business,
  canManage,
  SettingsSection,
}: {
  business: OrgBusiness;
  canManage: boolean;
  SettingsSection: (props: {
    id: string;
    title: string;
    description: string;
    children: ReactNode;
  }) => ReactNode;
}) {
  const { notify } = useOrgWorkspace();
  const [settings, setSettings] = useState<PortalSettings | null>(null);
  const [welcome, setWelcome] = useState("");
  const [payment, setPayment] = useState<PaymentDetails>(NO_PAYMENT_DETAILS);
  const [issuer, setIssuer] = useState<AgreementIssuer>(NO_AGREEMENT_ISSUER);
  const [agreementTemplates, setAgreementTemplates] = useState<AgreementTemplate[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const hasBilling = business.modules.includes("financials");

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getPortalSettings(business.id), listAgreementTemplates()]).then(
      ([res, tplRes]) => {
        if (cancelled) return;
        if (res.ok) {
          setSettings(res.data.settings);
          setWelcome(res.data.settings.welcome);
          setPayment(res.data.settings.payment);
          setIssuer(res.data.settings.issuer ?? NO_AGREEMENT_ISSUER);
        } else setError(res.error);
        if (tplRes.ok) setAgreementTemplates(tplRes.data.templates);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [business.id]);

  async function save(next: PortalSettings, key: string, message: string) {
    setBusy(key);
    const res = await savePortalSettings(business.id, next);
    setBusy(null);
    if (!res.ok) return notify(`Portal settings weren’t saved. ${res.error}`, "error");
    setSettings(res.data.settings);
    setWelcome(res.data.settings.welcome);
    setPayment(res.data.settings.payment);
    setIssuer(res.data.settings.issuer ?? NO_AGREEMENT_ISSUER);
    notify(message);
  }

  return (
    <SettingsSection
      id="portal"
      title="Customer portal"
      description={`What ${business.name}’s customers see when they sign in. Who can sign in is set on each customer’s record.`}
    >
      {error && (
        <div className="settings__block">
          <p className="form__error">Portal settings didn’t load. {error}</p>
        </div>
      )}
      {!settings && !error && (
        <div className="settings__block">
          <span className="skeleton" style={{ width: "40%" }} />
        </div>
      )}
      {settings && (
        <>
          <div className="settings__block">
            <form
              className="form form--wide"
              onSubmit={(e) => {
                e.preventDefault();
                void save({ ...settings, welcome: welcome.trim() }, "welcome", "Welcome message saved");
              }}
            >
              <Field
                label="Welcome message"
                hint="Shown at the top of the portal. Leave empty for none."
              >
                <textarea
                  rows={3}
                  maxLength={600}
                  disabled={!canManage}
                  value={welcome}
                  onChange={(e) => setWelcome(e.target.value)}
                />
              </Field>
              {canManage && (
                <div className="form__actions">
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={busy === "welcome" || welcome.trim() === settings.welcome}
                  >
                    {busy === "welcome" ? "Saving…" : "Save message"}
                  </button>
                </div>
              )}
            </form>
          </div>

          {hasBilling && (
            <>
              <h3 className="settings__subhead">How customers pay you</h3>
              <div className="settings__block">
                <form
                  className="form form--wide"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save({ ...settings, payment }, "payment", "Payment details saved");
                  }}
                >
                  <p className="form__note">
                    Shown on every unpaid invoice in the portal. Fill in a PayID, or a BSB and
                    account number, or both.
                  </p>
                  <Field label="Account name">
                    <input
                      type="text"
                      maxLength={120}
                      autoComplete="off"
                      disabled={!canManage}
                      value={payment.accountName}
                      onChange={(e) => setPayment({ ...payment, accountName: e.target.value })}
                    />
                  </Field>
                  <div className="form__pair">
                    <Field label="BSB">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={12}
                        autoComplete="off"
                        className="num"
                        disabled={!canManage}
                        value={payment.bsb}
                        onChange={(e) => setPayment({ ...payment, bsb: e.target.value })}
                      />
                    </Field>
                    <Field label="Account number">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={24}
                        autoComplete="off"
                        className="num"
                        disabled={!canManage}
                        value={payment.accountNumber}
                        onChange={(e) => setPayment({ ...payment, accountNumber: e.target.value })}
                      />
                    </Field>
                  </div>
                  <Field label="PayID" hint="An email address, phone number or ABN registered as your PayID.">
                    <input
                      type="text"
                      maxLength={120}
                      autoComplete="off"
                      disabled={!canManage}
                      value={payment.payId}
                      onChange={(e) => setPayment({ ...payment, payId: e.target.value })}
                    />
                  </Field>
                  <Field label="Note" hint="Optional. Anything else they should know when paying.">
                    <input
                      type="text"
                      maxLength={300}
                      autoComplete="off"
                      disabled={!canManage}
                      value={payment.note}
                      onChange={(e) => setPayment({ ...payment, note: e.target.value })}
                    />
                  </Field>
                  {canManage && (
                    <div className="form__actions">
                      <button
                        type="submit"
                        className="btn btn--primary"
                        disabled={
                          busy === "payment" ||
                          JSON.stringify(payment) === JSON.stringify(settings.payment)
                        }
                      >
                        {busy === "payment" ? "Saving…" : "Save payment details"}
                      </button>
                    </div>
                  )}
                </form>
              </div>
            </>
          )}

          <h3 className="settings__subhead">Agreement signing details &amp; signature</h3>
          <div className="settings__block">
            <form
              className="form form--wide"
              onSubmit={(e) => {
                e.preventDefault();
                void save({ ...settings, issuer }, "issuer", "Agreement signing details saved");
              }}
            >
              <p className="form__note">
                Stamped automatically into Section 13 &amp; 13A of every executed agreement PDF
                alongside your client’s business details and drawn signature.
              </p>
              <div className="form__pair">
                <Field label="Legal name">
                  <input
                    type="text"
                    maxLength={200}
                    disabled={!canManage}
                    value={issuer.legalName}
                    onChange={(e) => setIssuer({ ...issuer, legalName: e.target.value })}
                    placeholder="Prince Chukwunyere Ukaegbu"
                  />
                </Field>
                <Field label="Trading name">
                  <input
                    type="text"
                    maxLength={200}
                    disabled={!canManage}
                    value={issuer.tradingName}
                    onChange={(e) => setIssuer({ ...issuer, tradingName: e.target.value })}
                    placeholder={business.name}
                  />
                </Field>
              </div>
              <div className="form__pair">
                <Field label="ABN">
                  <input
                    type="text"
                    maxLength={60}
                    disabled={!canManage}
                    value={issuer.abn}
                    onChange={(e) => setIssuer({ ...issuer, abn: e.target.value })}
                    placeholder="XX XXX XXX XXX"
                  />
                </Field>
                <Field label="Brand header badge" hint="Shown top-right on PDFs.">
                  <input
                    type="text"
                    maxLength={80}
                    disabled={!canManage}
                    value={issuer.brandBadge}
                    onChange={(e) => setIssuer({ ...issuer, brandBadge: e.target.value })}
                    placeholder="HYPERLYNX"
                  />
                </Field>
              </div>
              <Field label="Business address">
                <input
                  type="text"
                  maxLength={400}
                  disabled={!canManage}
                  value={issuer.address}
                  onChange={(e) => setIssuer({ ...issuer, address: e.target.value })}
                  placeholder="Brisbane, QLD"
                />
              </Field>
              <div className="form__pair">
                <Field label="Email">
                  <input
                    type="email"
                    maxLength={200}
                    disabled={!canManage}
                    value={issuer.email}
                    onChange={(e) => setIssuer({ ...issuer, email: e.target.value })}
                    placeholder="prince@dispatchsites.com.au"
                  />
                </Field>
                <Field label="Telephone">
                  <input
                    type="tel"
                    maxLength={60}
                    disabled={!canManage}
                    value={issuer.phone}
                    onChange={(e) => setIssuer({ ...issuer, phone: e.target.value })}
                    placeholder="04XX XXX XXX"
                  />
                </Field>
              </div>
              <div className="form__pair">
                <Field label="Signatory name">
                  <input
                    type="text"
                    maxLength={200}
                    disabled={!canManage}
                    value={issuer.signatoryName}
                    onChange={(e) => setIssuer({ ...issuer, signatoryName: e.target.value })}
                    placeholder="Prince Chukwunyere Ukaegbu"
                  />
                </Field>
                <Field label="Signatory role">
                  <input
                    type="text"
                    maxLength={120}
                    disabled={!canManage}
                    value={issuer.signatoryRole}
                    onChange={(e) => setIssuer({ ...issuer, signatoryRole: e.target.value })}
                    placeholder="Founder / Sole Trader"
                  />
                </Field>
              </div>
              <SignaturePad
                label="Your saved signature (stamped onto agreements)"
                value={issuer.signatureDataUrl}
                disabled={!canManage}
                onChange={(signatureDataUrl) => setIssuer({ ...issuer, signatureDataUrl })}
              />
              {canManage && (
                <div className="form__actions">
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={
                      busy === "issuer" ||
                      JSON.stringify(issuer) === JSON.stringify(settings.issuer ?? NO_AGREEMENT_ISSUER)
                    }
                  >
                    {busy === "issuer" ? "Saving…" : "Save signing profile"}
                  </button>
                </div>
              )}
            </form>
          </div>

          {agreementTemplates.length > 0 && (
            <>
              <h3 className="settings__subhead">Agreement templates</h3>
              <ul className="feature-list">
                {agreementTemplates.map((tpl) => (
                  <li key={tpl.id} className="feature">
                    <span className="feature__text">
                      <span className="feature__name">
                        {tpl.name} <span className="tag num">{tpl.code} · v{tpl.version}</span>
                      </span>
                      <span className="feature__desc">
                        {tpl.sections.length} sections · Ready to send from any customer’s Portal → Approvals tab.
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3 className="settings__subhead">Sections customers can see</h3>
          <ul className="feature-list">
            {PORTAL_SECTIONS.map((sec) => (
              <li key={sec.key} className="feature">
                <span className="feature__text">
                  <span className="feature__name">{sec.name}</span>
                  <span className="feature__desc">{sec.description}</span>
                </span>
                <Switch
                  label={`${sec.name} in ${business.name}’s portal`}
                  checked={settings.sections[sec.key]}
                  disabled={!canManage || busy === sec.key}
                  onChange={(next) =>
                    void save(
                      { ...settings, sections: { ...settings.sections, [sec.key]: next } },
                      sec.key,
                      `${sec.name} ${next ? "shown to" : "hidden from"} customers`,
                    )
                  }
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </SettingsSection>
  );
}
