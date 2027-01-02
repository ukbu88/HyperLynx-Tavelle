import { useState } from "react";
import type { OcpConfigurableFunnelsData } from "../../lib/api";
import { MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtPct, formatMatcherRule } from "./formatters";

export function FunnelsView({
  data,
  titleMap,
}: {
  data: OcpConfigurableFunnelsData;
  titleMap?: ReadonlyMap<string, string>;
}) {
  const [showRules, setShowRules] = useState(false);

  return (
    <div className="ocp-stack">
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
          const maxSessions = Math.max(1, ...funnel.steps.map((s) => s.sessions));
          const hasActivity = funnel.steps.some((s) => s.sessions > 0 || s.events > 0);
          const showStatusWarn =
            funnel.dataQuality.status === "not_instrumented" ||
            funnel.dataQuality.status === "no_activity";

          return (
            <div key={funnel.id} className="frame">
              <div className="frame__head">
                <div>
                  <div className="ocp-head-row">
                    <h2 className="frame__title">{funnel.name}</h2>
                    {showStatusWarn && (
                      <span
                        className={`pill ${
                          funnel.dataQuality.status === "not_instrumented"
                            ? "ocp-pill--danger"
                            : "ocp-pill--warn"
                        }`}
                      >
                        {funnel.dataQuality.status === "not_instrumented"
                          ? "Needs setup"
                          : "No activity"}
                      </span>
                    )}
                  </div>
                  {funnel.description && (
                    <p className="field__hint" style={{ margin: "4px 0 0" }}>
                      {funnel.description}
                    </p>
                  )}
                </div>
                <div className="ocp-head-meta">
                  <span className="ocp-kpi-inline">
                    <strong>{fmtPct(funnel.overallConversionRatePct)}</strong> overall
                  </span>
                  <button
                    type="button"
                    className="ocp-link-btn"
                    onClick={() => setShowRules((v) => !v)}
                  >
                    {showRules ? "Hide rules" : "Rules"}
                  </button>
                </div>
              </div>

              {!hasActivity ? (
                <div className="ocp-pad">
                  <p className="field__hint" style={{ margin: 0 }}>
                    No visits or confirmed leads matched this funnel in the last {data.rangeDays}{" "}
                    days.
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
                          {isHostConfirmed && (
                            <span
                              className="pill ocp-pill--good"
                              title="Verified on the server by CRM lead attributions."
                            >
                              Confirmed
                            </span>
                          )}
                          {showRules && (
                            <span
                              className="ocp-row-sub"
                              style={{ width: "100%", paddingLeft: 27, margin: 0 }}
                            >
                              {formatMatcherRule(step.matchKind, step.matchValue, titleMap)} ·{" "}
                              {isHostConfirmed ? "Host-confirmed" : "Browser-observed"}
                            </span>
                          )}
                        </div>
                        <div className="ocp-funnel__nums num">
                          <strong>{step.sessions.toLocaleString()}</strong>
                          <span className="field__hint">
                            {" "}
                            ({fmtPct(step.conversionFromStartPct)})
                          </span>
                          {idx > 0 && step.dropOffRatePct !== null && step.dropOffRatePct > 0 && (
                            <span className="ocp-step-prev ocp-step-drop">
                              −{fmtPct(step.dropOffRatePct)}
                            </span>
                          )}
                          {isHostConfirmed && step.events > step.sessions && (
                            <span
                              className="ocp-step-prev"
                              title="Total confirmed leads matching this step (including unlinked visits)."
                            >
                              {step.events} total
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

      <div className="ocp-foot-meta">
        <span>
          {data.dataQuality.sampleSize.toLocaleString()} visits · {data.dataQuality.windowDays}d
          window
          {data.dataQuality.status === "low_sample" ? " · Low sample size" : ""}
        </span>
      </div>
    </div>
  );
}
