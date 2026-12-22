import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { WebsiteConnection } from "@tavelle/contracts";
import {
  createWebsiteConnection,
  listWebsiteConnections,
  revokeWebsiteConnection,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Field, Icon } from "./ui";

/**
 * Per-business publishing destinations (Tavelle Website Connector v2026-01).
 * Lives alongside LeadWebhookSection in Business Settings so /app/publishing
 * stays focused on reviewing repairs and publishing content.
 */
export function WebsiteConnectionsSection({
  businessName,
  canManage,
}: {
  businessName: string;
  canManage: boolean;
}) {
  const { notify } = useWorkspace();
  const [connections, setConnections] = useState<WebsiteConnection[]>([]);
  const [mockAvailable, setMockAvailable] = useState(false);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<{
    name: string;
    secret: string;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await listWebsiteConnections();
    setLoading(false);
    if (res.ok) {
      setConnections(res.data.connections);
      setMockAvailable(res.data.mockReceiverAvailable);
    } else {
      notify(res.error, "error");
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !endpointUrl.trim()) return;
    setBusy(true);
    const res = await createWebsiteConnection({
      name: name.trim(),
      endpointUrl: endpointUrl.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    setRevealedSecret({ name: res.data.connection.name, secret: res.data.secret });
    setName("");
    setEndpointUrl("");
    notify("Website connection created.");
    await load();
  }

  async function onConnectMock() {
    setBusy(true);
    const res = await createWebsiteConnection({
      name: `${businessName} Mock Website`,
      endpointUrl: `${window.location.origin}/api/mock-website/v1/publications`,
    });
    setBusy(false);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    setRevealedSecret({ name: res.data.connection.name, secret: res.data.secret });
    notify("Local mock website connected.");
    await load();
  }

  async function onRevoke(id: string) {
    const res = await revokeWebsiteConnection(id);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    notify("Website connection revoked.");
    await load();
  }

  return (
    <section
      id="website-connections"
      className="frame"
      aria-labelledby="website-connections-heading"
    >
      <div className="frame__head">
        <h2 id="website-connections-heading" className="frame__title">
          Website connections
        </h2>
      </div>

      <div className="portal-home__block stack">
        <p className="field__hint">
          Register external websites that receive approved repairs for {businessName} via the signed
          Tavelle Connector protocol (<code>2026-01</code>).
        </p>

        {revealedSecret && (
          <div className="callout callout--warn stack">
            <div>
              <strong>Signing secret for {revealedSecret.name}</strong>
              <p className="field__hint">Copy now — it will not be shown again.</p>
            </div>
            <code className="callout__code callout__code--block">{revealedSecret.secret}</code>
            <div className="form__actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  void navigator.clipboard?.writeText(revealedSecret.secret);
                  notify("Signing secret copied");
                }}
              >
                Copy secret
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setRevealedSecret(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {canManage && (
          <form className="stack" onSubmit={(e) => void onCreate(e)}>
            <div className="pub-row-2">
              <Field label="Name">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="CheapGeek Live Site"
                  required
                />
              </Field>
              <Field label="Endpoint URL">
                <input
                  type="url"
                  value={endpointUrl}
                  onChange={(e) => setEndpointUrl(e.target.value)}
                  placeholder="https://example.com/api/tavelle/v1/publications"
                  required
                />
              </Field>
            </div>
            <div className="form__actions">
              <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
                <Icon name="globe" /> Create connection
              </button>
              {mockAvailable && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busy}
                  onClick={() => void onConnectMock()}
                >
                  Connect local mock website
                </button>
              )}
            </div>
          </form>
        )}
      </div>

      {loading ? (
        <div className="frame__state">Loading connections…</div>
      ) : connections.length === 0 ? (
        <div className="frame__state">
          <p className="field__hint">No website connections registered yet.</p>
        </div>
      ) : (
        <div className="frame__scroll">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Website</th>
                <th scope="col">Status</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {connections.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                    <div className="table__sub pub-cell-clip">{c.endpointUrl}</div>
                    <div className="table__sub">
                      Key <code>{c.credentialPrefix}…</code> · v{c.protocolVersion}
                    </div>
                    {c.lastError && <div className="table__sub pub-err">{c.lastError}</div>}
                  </td>
                  <td>
                    <span
                      className={
                        c.status === "active"
                          ? "badge badge--active"
                          : "badge badge--archived"
                      }
                    >
                      <span className="badge__dot" aria-hidden="true" />
                      {c.status === "active" ? "Active" : "Revoked"}
                    </span>
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {canManage && c.status === "active" && (
                      <button
                        type="button"
                        className="btn btn--danger-ghost btn--sm"
                        onClick={() => void onRevoke(c.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
