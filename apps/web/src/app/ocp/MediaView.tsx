import type { OcpMediaData } from "../../lib/api";
import { DataQualityBadge, MetricDefinitionsDisclosure } from "./DataQualityBadge";
import { fmtPct } from "./formatters";

export function MediaView({ data }: { data: OcpMediaData }) {
  return (
    <div className="ocp-stack">
      <DataQualityBadge quality={data.dataQuality} />

      <div className="frame">
        <div className="frame__head">
          <div>
            <h2 className="frame__title">Media engagement</h2>
            <p className="field__hint" style={{ margin: "4px 0 0" }}>
              Playback starts and milestone progression (25% / 50% / 75% / 100%)
            </p>
          </div>
          <span className="pill">{data.items.length} media item{data.items.length === 1 ? "" : "s"}</span>
        </div>

        {data.items.length === 0 ? (
          <div className="frame__state">
            <p className="frame__state-title">No media events recorded</p>
            <p className="field__hint" style={{ margin: 0 }}>
              Once audio or video players emit play/progress events via the OCP SDK, completion
              curves appear here.
            </p>
          </div>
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
                      <strong className="mono">{item.mediaId}</strong>
                      <div className="field__hint mono" style={{ margin: 0 }}>
                        {item.path ?? "—"}
                        {item.sectionId ? ` #${item.sectionId}` : ""}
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
    </div>
  );
}
