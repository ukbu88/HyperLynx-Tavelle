import { useEffect, useState } from "react";
import {
  getOcpBlueprintDetail,
  type OcpBlueprintDetail,
  type OcpBlueprintListItem,
} from "../../lib/api";
import { fmtDateTime, fmtShortDate, shortHash } from "./formatters";

export function BlueprintInspectorView({
  blueprints,
  onRefresh,
}: {
  blueprints: OcpBlueprintListItem[];
  onRefresh?: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(blueprints[0]?.id ?? "");
  const [detail, setDetail] = useState<OcpBlueprintDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedPage, setExpandedPage] = useState<string | null>(null);

  useEffect(() => {
    if (blueprints.length === 0) {
      setSelectedId("");
      setDetail(null);
      return;
    }
    if (!blueprints.some((b) => b.id === selectedId)) {
      setSelectedId(blueprints[0]!.id);
    }
  }, [blueprints, selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    getOcpBlueprintDetail(selectedId).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setDetail(res.data);
      } else {
        setError(res.error);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  if (blueprints.length === 0) {
    return (
      <div className="frame">
        <div className="frame__state">
          <p className="frame__state-title">No Site Blueprints uploaded yet</p>
          <p className="field__hint" style={{ margin: "4px 0 0", maxWidth: 480 }}>
            When a connected website emits a signed Site Blueprint during handshake or CI publish,
            historical releases, structural diffs, routes, funnels, and permitted change targets
            appear here.
          </p>
          {onRefresh && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onRefresh}>
              Check again
            </button>
          )}
        </div>
      </div>
    );
  }

  const bp = detail?.blueprint ?? null;
  const diff = detail?.diffFromPrevious ?? null;

  return (
    <div className="ocp-bp-layout">
      <div className="frame ocp-bp-list">
        <div className="frame__head">
          <h2 className="frame__title">Blueprint releases</h2>
          <span className="pill">{blueprints.length}</span>
        </div>
        <ul className="ocp-release-ul">
          {blueprints.map((item) => {
            const active = item.id === selectedId;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={`ocp-release-item ${active ? "is-active" : ""}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <div className="ocp-release-item__top">
                    <strong className="mono">{item.appVersion}</strong>
                    <span className="field__hint">{fmtShortDate(item.createdAt)}</span>
                  </div>
                  <div className="ocp-row-sub">
                    <span className="mono field__hint">{shortHash(item.contentHash, 10)}</span>
                    {item.gitSha && (
                      <span className="ocp-tag mono">{shortHash(item.gitSha, 7)}</span>
                    )}
                  </div>
                  <div className="field__hint" style={{ margin: "4px 0 0" }}>
                    {item.pageCount}p · {item.sectionCount}s · {item.interactionCount}i ·{" "}
                    {item.funnelCount}f
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="ocp-stack">
        {loading && !detail && (
          <div className="frame">
            <div className="frame__state">
              <p className="field__hint">Loading Blueprint detail…</p>
            </div>
          </div>
        )}
        {error && (
          <div className="frame">
            <div className="frame__state">
              <p className="form__error" role="alert">
                {error}
              </p>
            </div>
          </div>
        )}

        {detail && bp && (
          <>
            <div className="frame">
              <div className="frame__head">
                <div>
                  <div className="ocp-head-row">
                    <h2 className="frame__title">{bp.appId}</h2>
                    <span className="pill mono">{detail.appVersion}</span>
                    {bp.generator?.framework && (
                      <span className="pill">{bp.generator.framework}</span>
                    )}
                    <span className="pill">{bp.generator.mode}</span>
                  </div>
                  <p className="field__hint" style={{ margin: "4px 0 0" }}>
                    Extracted {fmtDateTime(bp.generator.extractedAt)} · Schema {detail.schemaVersion}
                  </p>
                </div>
                <span className="pill mono" title={detail.contentHash}>
                  sha256:{shortHash(detail.contentHash, 12)}
                </span>
              </div>

              <dl className="analytics-grid">
                <div className="analytics-stat">
                  <dt className="analytics-stat__label">Pages</dt>
                  <dd className="analytics-stat__val num">{detail.summary.pageCount}</dd>
                  <dd className="analytics-stat__sub">{detail.summary.sectionCount} sections</dd>
                </div>
                <div className="analytics-stat">
                  <dt className="analytics-stat__label">Interactions</dt>
                  <dd className="analytics-stat__val num">{detail.summary.interactionCount}</dd>
                  <dd className="analytics-stat__sub">{detail.summary.funnelCount} funnels</dd>
                </div>
                <div className="analytics-stat">
                  <dt className="analytics-stat__label">Offers</dt>
                  <dd className="analytics-stat__val num">{detail.summary.offerCount}</dd>
                  <dd className="analytics-stat__sub">
                    {detail.summary.experimentCount} experiments
                  </dd>
                </div>
                <div className="analytics-stat">
                  <dt className="analytics-stat__label">Change targets</dt>
                  <dd className="analytics-stat__val num">
                    {detail.summary.permittedTargetCount}
                  </dd>
                  <dd className="analytics-stat__sub">Human approval required</dd>
                </div>
              </dl>

              {diff && (
                <div className="ocp-diff-panel">
                  <div className="ocp-micro-label">
                    Diff vs previous{" "}
                    <span className="mono">
                      {diff.fromHash ? shortHash(diff.fromHash, 10) : "baseline"}
                    </span>
                  </div>
                  <div className="ocp-diff-chips">
                    <span className="ocp-chip ocp-chip--add">+{diff.addedPages.length} pages</span>
                    <span className="ocp-chip ocp-chip--rem">−{diff.removedPages.length} pages</span>
                    <span className="ocp-chip ocp-chip--chg">~{diff.changedPages.length} pages</span>
                    <span className="ocp-chip ocp-chip--add">
                      +{diff.addedSections.length} sections
                    </span>
                    <span className="ocp-chip ocp-chip--rem">
                      −{diff.removedSections.length} sections
                    </span>
                    <span className="ocp-chip ocp-chip--add">
                      +{diff.addedInteractions.length} interactions
                    </span>
                    <span className="ocp-chip ocp-chip--add">
                      +{diff.addedFunnels.length} funnels
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="frame">
              <div className="frame__head">
                <h2 className="frame__title">Routes &amp; pages ({bp.pages.length})</h2>
              </div>
              <div style={{ overflowX: "auto" }}>
                <table className="ocp-table">
                  <thead>
                    <tr>
                      <th>Path / Title</th>
                      <th>Mode</th>
                      <th className="num">Words</th>
                      <th className="num">Sections</th>
                      <th className="num">Interactions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bp.pages.map((page) => {
                      const isExpanded = expandedPage === page.id;
                      const totalInteractions =
                        page.interactions.length +
                        page.sections.reduce((s, sec) => s + sec.interactions.length, 0);
                      return (
                        <tr
                          key={page.id}
                          onClick={() => setExpandedPage(isExpanded ? null : page.id)}
                          style={{ cursor: "pointer" }}
                        >
                          <td>
                            <div className="mono">
                              <strong>{page.path}</strong>
                            </div>
                            <div className="ocp-row-sub">
                              {page.title && <span>{page.title}</span>}
                              {page.kind && <span className="ocp-tag">{page.kind}</span>}
                              {page.technicalMeta.hasStructuredData && (
                                <span className="ocp-tag">JSON-LD</span>
                              )}
                              {page.technicalMeta.hasOpenGraph && (
                                <span className="ocp-tag">OG</span>
                              )}
                            </div>
                            {isExpanded && (
                              <div className="ocp-page-expand" onClick={(e) => e.stopPropagation()}>
                                {page.technicalMeta.description && (
                                  <p className="field__hint" style={{ margin: "0 0 6px" }}>
                                    {page.technicalMeta.description}
                                  </p>
                                )}
                                {page.headings.length > 0 && (
                                  <div style={{ marginBottom: 6 }}>
                                    <div className="ocp-micro-label">Headings</div>
                                    <div className="ocp-tag-wrap">
                                      {page.headings.map((h, i) => (
                                        <span key={i} className="ocp-tag">
                                          {h}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                                {page.sections.length > 0 && (
                                  <div>
                                    <div className="ocp-micro-label">Sections</div>
                                    <ul className="ocp-field-list">
                                      {page.sections.map((sec) => (
                                        <li key={sec.id}>
                                          <span className="mono">
                                            #{sec.id}
                                            {sec.heading || sec.label
                                              ? ` — ${sec.heading || sec.label}`
                                              : ""}
                                          </span>
                                          <span className="field__hint">
                                            {sec.interactions.length} int
                                            {sec.wordCount !== undefined
                                              ? ` · ${sec.wordCount}w`
                                              : ""}
                                          </span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td data-label="Mode">
                            <span className="pill">
                              {page.technicalMeta.renderingMode ?? "unknown"}
                            </span>
                          </td>
                          <td className="num" data-label="Words">
                            {page.wordCount}
                          </td>
                          <td className="num" data-label="Sections">
                            {page.sections.length}
                          </td>
                          <td className="num" data-label="Interactions">
                            {totalInteractions}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {bp.funnels.length > 0 && (
              <div className="frame">
                <div className="frame__head">
                  <h2 className="frame__title">Declared funnels ({bp.funnels.length})</h2>
                </div>
                <div className="ocp-card-grid">
                  {bp.funnels.map((f) => (
                    <div key={f.id} className="ocp-subcard">
                      <div className="ocp-subcard__head">
                        <strong>{f.name}</strong>
                        {f.primary && <span className="pill">Primary</span>}
                      </div>
                      {f.description && (
                        <p className="field__hint" style={{ margin: "4px 0 8px" }}>
                          {f.description}
                        </p>
                      )}
                      <ol className="ocp-step-ol">
                        {f.steps.map((s) => (
                          <li key={s.id}>
                            <span>{s.label}</span>{" "}
                            <span className="field__hint mono">
                              ({s.match.kind}: {s.match.value})
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="ocp-two-col">
              <div className="frame">
                <div className="frame__head">
                  <h2 className="frame__title">Offers ({bp.offers.length})</h2>
                </div>
                {bp.offers.length === 0 ? (
                  <p className="field__hint ocp-pad">No offers declared in this Blueprint.</p>
                ) : (
                  <div className="ocp-pad" style={{ display: "grid", gap: 8 }}>
                    {bp.offers.map((o) => (
                      <div key={o.id} className="ocp-subcard">
                        <div className="ocp-subcard__head">
                          <strong>{o.name}</strong>
                          <span className="pill">{o.kind}</span>
                        </div>
                        {o.summary && (
                          <p className="field__hint" style={{ margin: "4px 0 0" }}>
                            {o.summary}
                          </p>
                        )}
                        {o.routePath && (
                          <div className="mono field__hint" style={{ marginTop: 4 }}>
                            {o.routePath}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="frame">
                <div className="frame__head">
                  <h2 className="frame__title">
                    Permitted change targets ({bp.permittedChangeTargets.length})
                  </h2>
                </div>
                {bp.permittedChangeTargets.length === 0 ? (
                  <p className="field__hint ocp-pad">
                    No permitted change targets declared in this Blueprint.
                  </p>
                ) : (
                  <div className="ocp-pad" style={{ display: "grid", gap: 8 }}>
                    {bp.permittedChangeTargets.map((t) => (
                      <div key={t.id} className="ocp-subcard">
                        <div className="ocp-subcard__head">
                          <strong className="mono">{t.id}</strong>
                          <span className="pill ocp-auth--host">Human approval required</span>
                        </div>
                        <div className="ocp-row-sub" style={{ marginTop: 4 }}>
                          <span className="ocp-tag">{t.kind}</span>
                          {t.routePath && <span className="mono field__hint">{t.routePath}</span>}
                          {t.sectionId && <span className="mono field__hint">#{t.sectionId}</span>}
                        </div>
                        {t.description && (
                          <p className="field__hint" style={{ margin: "4px 0 0" }}>
                            {t.description}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {(bp.designConstraints.brandVoice ||
              bp.designConstraints.tone ||
              (bp.designConstraints.layoutRules?.length ?? 0) > 0 ||
              (bp.designConstraints.prohibitedClaims?.length ?? 0) > 0) && (
              <div className="frame">
                <div className="frame__head">
                  <h2 className="frame__title">Design constraints</h2>
                </div>
                <div className="ocp-pad" style={{ display: "grid", gap: 8 }}>
                  {bp.designConstraints.brandVoice && (
                    <div>
                      <div className="ocp-micro-label">Brand voice</div>
                      <p style={{ margin: 0, fontSize: 13 }}>{bp.designConstraints.brandVoice}</p>
                    </div>
                  )}
                  {bp.designConstraints.tone && (
                    <div>
                      <div className="ocp-micro-label">Tone</div>
                      <p style={{ margin: 0, fontSize: 13 }}>{bp.designConstraints.tone}</p>
                    </div>
                  )}
                  {bp.designConstraints.prohibitedClaims &&
                    bp.designConstraints.prohibitedClaims.length > 0 && (
                      <div>
                        <div className="ocp-micro-label">Prohibited claims</div>
                        <ul className="ocp-bullet-list">
                          {bp.designConstraints.prohibitedClaims.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>
              </div>
            )}

            {bp.experiments.length > 0 && (
              <div className="frame">
                <div className="frame__head">
                  <h2 className="frame__title">Declared experiments ({bp.experiments.length})</h2>
                </div>
                <div className="ocp-card-grid">
                  {bp.experiments.map((exp) => (
                    <div key={exp.id} className="ocp-subcard">
                      <div className="ocp-subcard__head">
                        <strong>{exp.name}</strong>
                        <span className="pill">{exp.status ?? "active"}</span>
                      </div>
                      {exp.hypothesis && (
                        <p className="field__hint" style={{ margin: "4px 0 6px" }}>
                          {exp.hypothesis}
                        </p>
                      )}
                      <div className="ocp-tag-wrap">
                        {exp.variants.map((v) => (
                          <span key={v} className="ocp-tag mono">
                            {v}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
