import { useCallback, useEffect, useState } from "react";
import { disableAnalyticsKey, getAnalyticsKey, rotateAnalyticsKey } from "../lib/api";
import { useWorkspace } from "./AppLayout";

/**
 * Per-business write-only browser analytics collector URL.
 * Intentionally separate from the private lead capture webhook token.
 */
export function WebsiteAnalyticsSection({
  businessId,
  businessName,
  canManage,
}: {
  businessId: string;
  businessName: string;
  canManage: boolean;
}) {
  const { notify } = useWorkspace();
  const [analyticsKey, setAnalyticsKey] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!canManage) return;
    const res = await getAnalyticsKey(businessId);
    if (res.ok) setAnalyticsKey(res.data.key);
  }, [businessId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!canManage) return null;

  const collectorUrl = analyticsKey
    ? `${window.location.origin}/api/collect/${analyticsKey}`
    : null;

  async function onRotate() {
    setBusy(true);
    const res = await rotateAnalyticsKey(businessId);
    setBusy(false);
    if (!res.ok) return notify(`Couldn’t update analytics key. ${res.error}`, "error");
    setAnalyticsKey(res.data.key);
    notify(analyticsKey ? "Analytics key rotated" : "Website analytics enabled");
  }

  async function onDisable() {
    setBusy(true);
    const res = await disableAnalyticsKey(businessId);
    setBusy(false);
    if (!res.ok) return notify(`Couldn’t disable analytics. ${res.error}`, "error");
    setAnalyticsKey(null);
    notify("Website analytics disabled");
  }

  return (
    <section id="website-analytics" className="frame" aria-labelledby="website-analytics-settings-heading">
      <div className="frame__head">
        <h2 id="website-analytics-settings-heading" className="frame__title">
          Website analytics
        </h2>
      </div>
      <div className="portal-home__block stack">
        <p className="field__hint">
          Safe write-only collector URL for {businessName}’s public website tracker. Separate from
          your private lead webhook token — no IP addresses or cookies are stored.
        </p>

        {collectorUrl ? (
          <>
            <div className="form__actions">
              <input type="text" readOnly value={collectorUrl} aria-label="Website analytics collector URL" />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(collectorUrl);
                  notify("Analytics URL copied");
                }}
              >
                Copy URL
              </button>
            </div>
            <div className="form__actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={busy}
                onClick={() => void onRotate()}
              >
                {busy ? "Working…" : "Rotate key"}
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
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={() => void onRotate()}
            >
              {busy ? "Enabling…" : "Generate analytics URL"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
