import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  getOcpArchitectureGraph,
  getOcpRegistry,
  type OcpArchitectureGraph,
  type OcpRegistrySnapshot,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import "./ocp.css";

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString("en-AU", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function healthTone(status: string): string {
  if (status === "healthy") return "#15803d";
  if (status === "degraded") return "#b45309";
  if (status === "offline") return "#b91c1c";
  return "var(--muted)";
}

/**
 * Lightweight HyperLynx Control Plane panels rendered on `/app/platform`.
 * Exposes machine-readable package/capability/environment registries and the
 * live architecture graph for both humans and AI coding agents.
 */
export function PlatformControlPlane({
  notify,
}: {
  notify: (msg: string, tone?: "ok" | "error") => void;
}) {
  const [registry, setRegistry] = useState<OcpRegistrySnapshot | null>(null);
  const [graph, setGraph] = useState<OcpArchitectureGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [regRes, graphRes] = await Promise.all([
      getOcpRegistry(),
      getOcpArchitectureGraph(),
    ]);
    setLoading(false);
    if (regRes.ok) setRegistry(regRes.data);
    else setError(regRes.error ?? "Couldn’t load registry snapshot.");
    if (graphRes.ok) setGraph(graphRes.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function copyText(label: string, text: string) {
    void navigator.clipboard?.writeText(text);
    notify(`${label} copied`);
  }

  return (
    <>
      <section id="control-environments" className="frame" aria-labelledby="cp-env-heading">
        <div className="frame__head">
          <div>
            <h2 id="cp-env-heading" className="frame__title">
              Environments &amp; health
            </h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Registered OCP and TAP environments, protocol versions, and telemetry health.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => void load()}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        <div className="portal-home__block">
          {error ? (
            <p className="form__error" role="alert">
              {error}
            </p>
          ) : loading && !registry ? (
            <p className="field__hint">Loading registry…</p>
          ) : !registry || registry.environments.length === 0 ? (
            <p className="field__hint">No environments registered yet.</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="ocp-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Platform</th>
                    <th>Env</th>
                    <th>SDK / Protocol</th>
                    <th>Health</th>
                    <th>Last event</th>
                    <th>Retention</th>
                  </tr>
                </thead>
                <tbody>
                  {registry.environments.map((env) => (
                    <tr key={env.id}>
                      <td>
                        <strong>{env.name}</strong>
                        <div className="field__hint" style={{ margin: 0 }}>
                          {env.appId} · {env.origin}
                        </div>
                      </td>
                      <td data-label="Platform">
                        <span className="pill">{env.platform.toUpperCase()}</span>
                      </td>
                      <td data-label="Env">{env.environment}</td>
                      <td className="num" data-label="SDK / Protocol">
                        {env.sdkVersion} / {env.protocolVersion}
                      </td>
                      <td data-label="Health">
                        <span style={{ color: healthTone(env.healthStatus), fontWeight: 600 }}>
                          {env.healthStatus}
                        </span>
                      </td>
                      <td className="num" data-label="Last event">
                        {formatShortTime(env.lastEventAt)}
                      </td>
                      <td className="num" data-label="Retention">
                        {env.retentionDays}d raw
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <section id="control-packages" className="frame" aria-labelledby="cp-pkg-heading">
        <div className="frame__head">
          <div>
            <h2 id="cp-pkg-heading" className="frame__title">
              Packages &amp; capabilities
            </h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Reusable HyperLynx contracts, SDKs, and canonical capability permissions.
            </p>
          </div>
          {registry && (
            <span className="pill">Protocol {registry.protocolVersion}</span>
          )}
        </div>
        <div className="portal-home__block stack">
          {registry && (
            <>
              <div style={{ overflowX: "auto" }}>
                <table className="ocp-table">
                  <thead>
                    <tr>
                      <th>Package</th>
                      <th>Platform</th>
                      <th>Version</th>
                      <th>Capabilities</th>
                    </tr>
                  </thead>
                  <tbody>
                    {registry.packages.map((pkg) => (
                      <tr key={pkg.name}>
                        <td>
                          <strong>{pkg.name}</strong>
                          <div className="field__hint" style={{ margin: 0 }}>
                            {pkg.description}
                          </div>
                        </td>
                        <td data-label="Platform">{pkg.platform.toUpperCase()}</td>
                        <td className="num" data-label="Version">
                          {pkg.version}
                        </td>
                        <td data-label="Capabilities" className="ocp-td-stack">
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                            {pkg.capabilities.map((cap) => (
                              <span key={cap} className="pill">
                                {cap}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div>
                <h3 className="analytics-col__title" style={{ marginBottom: 8 }}>
                  Canonical capability registry
                </h3>
                <div className="ocp-cap-grid">
                  {registry.capabilities.map((cap) => (
                    <div key={cap.key} className="ocp-cap-item">
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <strong style={{ fontSize: 12 }}>{cap.key}</strong>
                        <span className="ocp-pill">
                          {cap.plane} · {cap.access}
                        </span>
                      </div>
                      <p className="field__hint" style={{ margin: "4px 0 0" }}>
                        {cap.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      <section id="control-architecture" className="frame" aria-labelledby="cp-arch-heading">
        <div className="frame__head">
          <div>
            <h2 id="cp-arch-heading" className="frame__title">
              Architecture explorer &amp; AI discovery
            </h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Live topology of connected apps, packages, and protocols. Machine-readable for coding agents.
            </p>
          </div>
          <div className="form__actions">
            {registry && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => copyText("AI Registry JSON", JSON.stringify(registry, null, 2))}
              >
                Copy AI Registry JSON
              </button>
            )}
            {graph && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => copyText("Mermaid Graph", graph.mermaid)}
              >
                Copy Mermaid Graph
              </button>
            )}
          </div>
        </div>
        <div className="portal-home__block stack">
          {graph ? (
            <>
              <div className="ocp-graph-nodes">
                {graph.nodes.map((node) => (
                  <div key={node.id} className="ocp-graph-node">
                    <span className="pill">{node.kind}</span>
                    <strong>{node.label}</strong>
                    <span className="field__hint" style={{ margin: 0 }}>
                      {node.status}
                    </span>
                  </div>
                ))}
              </div>
              {graph.edges.length > 0 && (
                <div style={{ overflowX: "auto" }}>
                  <table className="ocp-table">
                    <thead>
                      <tr>
                        <th>From</th>
                        <th>Relationship</th>
                        <th>To</th>
                      </tr>
                    </thead>
                    <tbody>
                      {graph.edges.map((edge, idx) => (
                        <tr key={`${edge.from}-${edge.to}-${idx}`}>
                          <td className="mono">{edge.from}</td>
                          <td data-label="Relation">{edge.label}</td>
                          <td className="mono" data-label="To">
                            {edge.to}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <details>
                <summary className="field__hint" style={{ cursor: "pointer" }}>
                  Inspect Mermaid flowchart source
                </summary>
                <pre className="ocp-code">{graph.mermaid}</pre>
              </details>
            </>
          ) : (
            <p className="field__hint">Loading architecture graph…</p>
          )}
        </div>
      </section>
    </>
  );
}

/** Optional quick-add form for registering an OCP website environment from settings. */
export function RegisterOcpEnvironmentForm({
  onCreated,
}: {
  onCreated: () => void;
}) {
  const { notify } = useWorkspace();
  const [name, setName] = useState("");
  const [appId, setAppId] = useState("");
  const [origin, setOrigin] = useState("");
  const [environment, setEnvironment] = useState<"development" | "staging" | "production">("production");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { createOcpEnvironment } = await import("../lib/api");
    const res = await createOcpEnvironment({
      name: name.trim(),
      appId: appId.trim(),
      origin: origin.trim(),
      environment,
      platform: "ocp",
      kind: "website",
    });
    setBusy(false);
    if (!res.ok) {
      notify(res.error ?? "Couldn’t register environment.", "error");
      return;
    }
    notify(`Registered ${res.data.environment.name}`);
    setName("");
    setAppId("");
    setOrigin("");
    onCreated();
  }

  return (
    <form className="form form--row" onSubmit={(e) => void onSubmit(e)}>
      <input
        type="text"
        required
        placeholder="Display name (e.g. CheapGeek Live)"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        type="text"
        required
        placeholder="App ID (e.g. cheapgeek)"
        pattern="^[a-z0-9][a-z0-9_-]{1,63}$"
        value={appId}
        onChange={(e) => setAppId(e.target.value)}
      />
      <input
        type="url"
        required
        placeholder="https://example.com.au"
        value={origin}
        onChange={(e) => setOrigin(e.target.value)}
      />
      <select
        aria-label="Environment"
        value={environment}
        onChange={(e) =>
          setEnvironment(e.target.value as "development" | "staging" | "production")
        }
      >
        <option value="production">Production</option>
        <option value="staging">Staging</option>
        <option value="development">Development</option>
      </select>
      <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
        {busy ? "Adding…" : "Register site"}
      </button>
    </form>
  );
}
