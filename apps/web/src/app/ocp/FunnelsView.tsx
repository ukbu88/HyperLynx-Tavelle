import type { OcpConfigurableFunnelsData, OcpFunnelReport } from "../../lib/api";
import { DataQualityBadge, MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtPct } from "./formatters";

const SOURCE_META: Record<
  OcpFunnelReport["source"],
  { label: string; title: string; className: string }
> = {
  blueprint: {
    label: "Blueprint",
    title: "Derived from the connected site's published Site Blueprint.",
    className: "ocp-source--blueprint",
  },
  configured: {
    label: "Configured",
    title: "Explicitly configured funnel definition.",
    className: "ocp-source--configured",
  },
  fallback: {
    label: "Fallback",
    title:
      "Neutral fallback funnel shown because no custom or Blueprint funnels are declared yet.",
    className: "ocp-source--fallback",
  },
};

export function FunnelsView({ data }: { data: OcpConfigurableFunnelsData }) {
  return (
    <div className="ocp-stack">
      <DataQualityBadge quality={data.dataQuality} />

      {data.funnels.length === 0 ? (
        <div className="frame">
          <div className="frame__state">
            <p className="frame__state-title">No funnels available</p>
            <p className="field__hint" style={{ margin: 0 }}>
              Declare funnels in your Site Blueprint or connect traffic events to inspect conversion
              progression.
            </p>
          </div>
        </div>
      ) : (
        data.funnels.map((funnel) => {
          const src = SOURCE_META[funnel.source];
          const maxSessions = Math.max(1, ...funnel.steps.map((s) => s.sessions));
          const hasActivity = funnel.steps.some((s) => s.sessions > 0 || s.events > 0);

          return (
            <div key={funnel.id} className="frame">
              <div className="frame__head">
                <div>
                  <div className="ocp-head-row">
                    <h2 className="frame__title">{funnel.name}</h2>
                    {funnel.primary && <span className="pill">Primary</span>}
                    <span className={`pill ${src.className}`} title={src.title}>
                      {src.label}
                    </span>
                  </div>
                  {funnel.description && (
                    <p className="field__hint" style={{ margin: "4px 0 0" }}>
                      {funnel.description}
                    </p>
                  )}
                </div>
                <div className="ocp-head-meta">
                  <span className="ocp-kpi-inline">
                    Overall <strong>{fmtPct(funnel.overallConversionRatePct)}</strong>
                  </span>
                  <DataQualityBadge quality={funnel.dataQuality} variant="compact" />
                </div>
              </div>

              {!hasActivity ? (
                <div className="ocp-pad">
                  <p className="field__hint" style={{ margin: 0 }}>
                    No sessions or host-confirmed events matched this funnel in the last{" "}
                    {data.rangeDays} days. Step definitions remain listed below so instrumentation
                    gaps stay visible.
                  </p>
                </div>
              ) : null}

              <div className="ocp-funnel">
                {funnel.steps.map((step, idx) => {
                  const widthPct =
                    step.sessions > 0
                      ? Math.max(2, Math.round((step.sessions / maxSessions) * 100))
                      : 0;
                  const isHostConfirmed = step.authority === "host_confirmed";
                  return (
                    <div key={step.id} className="ocp-funnel__row">
                      <div className="ocp-funnel__meta">
                        <div className="ocp-funnel__step-label">
                          <span className="ocp-step-num">{idx + 1}</span>
                          <span>{step.label}</span>
                          <span
                            className={`pill ${isHostConfirmed ? "ocp-auth--host" : "ocp-auth--browser"}`}
                            title={
                              isHostConfirmed
                                ? "Strictly verified on the host (lead attributions)."
                                : "Observed from browser SDK events."
                            }
                          >
                            {isHostConfirmed ? "Host-confirmed" : "Browser-observed"}
                          </span>
                          <span className="ocp-step-match" title={`Matcher: ${step.matchKind}`}>
                            {step.matchKind}: {step.matchValue}
                          </span>
                        </div>
                        <div className="ocp-funnel__nums num">
                          <strong>{step.sessions.toLocaleString()}</strong>
                          <span className="field__hint">
                            {" "}
                            ({fmtPct(step.conversionFromStartPct)} of start)
                          </span>
                          {idx > 0 && step.conversionFromPrevPct !== null && (
                            <span className="ocp-step-prev">
                              {fmtPct(step.conversionFromPrevPct)} prev
                              {step.dropOffFromPrev > 0 && (
                                <span className="ocp-step-drop">
                                  {" "}
                                  · −{step.dropOffFromPrev} ({fmtPct(step.dropOffRatePct)} drop)
                                </span>
                              )}
                            </span>
                          )}
                          {isHostConfirmed && step.events > step.sessions && (
                            <span
                              className="ocp-step-prev"
                              title="Total host-confirmed attributions matching this step (includes unlinked sessions)."
                            >
                              {step.events} total confirmed
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="ocp-funnel__track">
                        <div
                          className={`ocp-funnel__fill ${isHostConfirmed ? "ocp-funnel__fill--host" : ""}`}
                          style={{ width: `${widthPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <MetricDefinitionsDisclosure definitions={funnel.metricDefinitions} />
            </div>
          );
        })
      )}
    </div>
  );
}
