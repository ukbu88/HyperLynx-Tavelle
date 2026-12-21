import { useCallback, useEffect, useState } from "react";
import { disableLeadWebhook, getLeadWebhook, rotateLeadWebhook } from "../lib/api";
import { useWorkspace } from "./AppLayout";

/**
 * Per-business website contact form webhook: lets an external website POST
 * leads straight into Tavelle's CRM & Sales pipeline.
 */
export function LeadWebhookSection({
  businessId,
  businessName,
  canManage,
}: {
  businessId: string;
  businessName: string;
  canManage: boolean;
}) {
  const { notify } = useWorkspace();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!canManage) return;
    const res = await getLeadWebhook(businessId);
    if (res.ok) setToken(res.data.token);
  }, [businessId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!canManage) return null;

  const endpoint = token ? `${window.location.origin}/api/inbound/leads/${token}` : null;

  async function onRotate() {
    setBusy(true);
    const res = await rotateLeadWebhook(businessId);
    setBusy(false);
    if (!res.ok) return notify(`Couldn’t update webhook. ${res.error}`, "error");
    setToken(res.data.token);
    notify(token ? "Lead webhook rotated — old URL disabled" : "Lead webhook enabled");
  }

  async function onDisable() {
    setBusy(true);
    const res = await disableLeadWebhook(businessId);
    setBusy(false);
    if (!res.ok) return notify(`Couldn’t disable webhook. ${res.error}`, "error");
    setToken(null);
    notify("Lead webhook disabled");
  }

  return (
    <section id="lead-webhook" className="frame" aria-labelledby="lead-webhook-heading">
      <div className="frame__head">
        <h2 id="lead-webhook-heading" className="frame__title">
          Website lead capture
        </h2>
      </div>
      <div className="portal-home__block stack">
        <p className="field__hint">
          Connect {businessName}’s website contact form directly to Tavelle. POST JSON with{" "}
          <code>name</code>, <code>contactName</code>, <code>email</code>, <code>phone</code>,{" "}
          <code>wants</code>, <code>source</code>, and <code>note</code>.
        </p>

        {endpoint ? (
          <>
            <div className="form__actions">
              <input type="text" readOnly value={endpoint} aria-label="Lead webhook URL" />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(endpoint);
                  notify("Webhook URL copied");
                }}
              >
                Copy URL
              </button>
            </div>
            <div className="form__actions">
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void onRotate()}>
                {busy ? "Working…" : "Rotate secret URL"}
              </button>
              <button
                type="button"
                className="btn btn--danger-ghost btn--sm"
                disabled={busy}
                onClick={() => void onDisable()}
              >
                Disable
              </button>
            </div>
          </>
        ) : (
          <div className="form__actions">
            <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void onRotate()}>
              {busy ? "Enabling…" : "Generate lead webhook URL"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
