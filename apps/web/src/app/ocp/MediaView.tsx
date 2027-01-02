import type { OcpMediaData } from "../../lib/api";
import { MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtPct, resolvePageTitle, resolveSectionLabel, resolveTargetLabel } from "./formatters";

export function MediaView({
  data,
  titleMap,
}: {
  data: OcpMediaData;
  titleMap?: ReadonlyMap<string, string>;
}) {
  return (
    <div className="ocp-stack">
      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Media engagement</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Playback starts and watch completion
            </p>
          </div>
          {data.items.length > 0 && (
            <span className="pill">
              {data.items.length} item{data.items.length === 1 ? "" : "s"}
            </span>
          )}
        </div>

        {data.items.length === 0 ? (
          <p className="field__hint ocp-pad">
            No video or audio playback events recorded in this period yet.
          </p>
        ) : (
          <div className="ocp-card-grid">
            {data.items.map((item) => {
              const base = Math.max(1, item.plays);
              const milestones = [
                { label: "25%", count: item.progress25 },
                { label: "50%", count: item.progress50 },
                { label: "75%", count: item.progress75 },
                { label: "100%", count: item.progress100 },
              ];
              return (
                <div
                  key={`${item.mediaId}-${item.path ?? ""}-${item.sectionId ?? ""}`}
                  className="ocp-subcard"
                >
                  <div className="ocp-subcard__head">
                    <div>
                      <strong>{resolveTargetLabel(item.mediaId)}</strong>
                      <div className="field__hint" style={{ margin: 0 }}>
                        {item.path ? resolvePageTitle(item.path, titleMap) : "—"}
                        {item.sectionId ? ` · ${resolveSectionLabel(item.sectionId)}` : ""}
                      </div>
                    </div>
                    <span className="pill">{fmtPct(item.completionRatePct)} completed</span>
                  </div>

                  <div className="ocp-media-plays">
                    <span>Plays</span>
                    <strong className="num">{item.plays.toLocaleString()}</strong>
                  </div>

                  <div className="ocp-milestone-bars">
                    {milestones.map((m) => {
                      const ratio = Math.min(100, Math.round((m.count / base) * 100));
                      return (
                        <div key={m.label} className="ocp-milestone">
                          <div className="ocp-milestone__meta">
                            <span>{m.label}</span>
                            <span className="num">
                              {m.count.toLocaleString()} ({ratio}%)
                            </span>
                          </div>
                          <div className="ocp-funnel__track">
                            <div
                              className="ocp-funnel__fill"
                              style={{ width: `${m.count > 0 ? Math.max(2, ratio) : 0}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <MetricDefinitionsDisclosure definitions={data.metricDefinitions} />
      </div>

      <div className="ocp-foot-meta">
        <span>
          {data.dataQuality.sampleSize.toLocaleString()} visits · {data.dataQuality.windowDays}d
          window
        </span>
      </div>
    </div>
  );
}
