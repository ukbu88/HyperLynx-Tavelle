import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  DEVICE_CATEGORY_LABEL,
  REPAIR_OUTCOME_LABEL,
  type ContentItem,
  type PrivacyFlag,
  type Publication,
  type RepairRecord,
  type SelectedMedia,
  type WebsiteConnection,
} from "@tavelle/contracts";
import {
  approveContent,
  generateContentDraft,
  getRepair,
  listPublications,
  listRepairs,
  listWebsiteConnections,
  publishContent,
  rejectContent,
  retryPublication,
  unpublishContent,
  updateContent,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Field, formatDate, Icon, PageHeader, SlideOver } from "./ui";

type ViewKey =
  | "all"
  | "captured"
  | "draft"
  | "approved"
  | "published"
  | "publications";

const VIEWS: Array<{ key: ViewKey; label: string }> = [
  { key: "all", label: "All" },
  { key: "captured", label: "Captured" },
  { key: "draft", label: "Draft" },
  { key: "approved", label: "Approved" },
  { key: "published", label: "Published" },
  { key: "publications", label: "Publications" },
];

function lifecycleOf(repair: RepairRecord): {
  key: "captured" | "draft" | "approved" | "rejected" | "published" | "unpublished";
  label: string;
} {
  const c = repair.latestContent;
  if (!c) return { key: "captured", label: "Captured" };
  if (c.status === "published") return { key: "published", label: "Published" };
  if (c.status === "approved") return { key: "approved", label: "Approved" };
  if (c.status === "rejected") return { key: "rejected", label: "Rejected" };
  if (c.status === "unpublished") return { key: "unpublished", label: "Unpublished" };
  return { key: "draft", label: "Draft" };
}

function StatusTag({
  status,
  label,
}: {
  status: string;
  label: string;
}) {
  if (status === "published") {
    return (
      <span className="badge badge--active">
        <span className="badge__dot" aria-hidden="true" />
        {label}
      </span>
    );
  }
  if (status === "failed" || status === "rejected") {
    return <span className="tag pub-tag--danger">{label}</span>;
  }
  if (status === "approved") {
    return <span className="tag pub-tag--signal">{label}</span>;
  }
  return <span className="tag">{label}</span>;
}

export function PublishingPage() {
  const { activeBusiness, canManage, notify } = useWorkspace();
  const [view, setView] = useState<ViewKey>("all");
  const [query, setQuery] = useState("");

  const [repairs, setRepairs] = useState<RepairRecord[]>([]);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [connections, setConnections] = useState<WebsiteConnection[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRepairId, setSelectedRepairId] = useState<string | null>(null);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    const [rRes, pRes, cRes] = await Promise.all([
      listRepairs(),
      listPublications(),
      listWebsiteConnections(),
    ]);
    setLoading(false);
    if (rRes.ok) setRepairs(rRes.data.repairs);
    else notify(rRes.error, "error");
    if (pRes.ok) setPublications(pRes.data.publications);
    if (cRes.ok) setConnections(cRes.data.connections);
  }, [notify]);

  useEffect(() => {
    void refreshAll();
  }, [activeBusiness.id, refreshAll]);

  const activeConnections = useMemo(
    () => connections.filter((c) => c.status === "active"),
    [connections],
  );

  const counts = useMemo(() => {
    const out: Record<ViewKey, number> = {
      all: repairs.length,
      captured: 0,
      draft: 0,
      approved: 0,
      published: 0,
      publications: publications.length,
    };
    for (const r of repairs) {
      const k = lifecycleOf(r).key;
      if (k === "captured" || k === "draft" || k === "approved" || k === "published") {
        out[k]++;
      }
    }
    return out;
  }, [repairs, publications]);

  const filteredRepairs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return repairs.filter((r) => {
      if (view !== "all" && view !== "publications" && lifecycleOf(r).key !== view) {
        return false;
      }
      if (!q) return true;
      return (
        r.manufacturer.toLowerCase().includes(q) ||
        r.model.toLowerCase().includes(q) ||
        r.reportedFault.toLowerCase().includes(q) ||
        r.technicianName.toLowerCase().includes(q)
      );
    });
  }, [repairs, view, query]);

  const filteredPublications = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return publications;
    return publications.filter(
      (p) =>
        (p.contentTitle ?? "").toLowerCase().includes(q) ||
        (p.websiteName ?? "").toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q),
    );
  }, [publications, query]);

  async function onRetry(pubId: string) {
    const res = await retryPublication(pubId);
    if (!res.ok) {
      notify(res.error, "error");
      await refreshAll();
      return;
    }
    notify("Publication succeeded.");
    await refreshAll();
  }

  async function onUnpublishRow(pub: Publication) {
    const res = await unpublishContent(pub.contentItemId, pub.websiteConnectionId);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    notify("Unpublished from website.");
    await refreshAll();
  }

  return (
    <>
      <PageHeader
        title="Repairs & Content"
        actions={
          <div className="section-bar__actions">
            {canManage && (
              <Link className="btn btn--ghost" to="/app/settings#website-connections">
                Websites
              </Link>
            )}
            <Link className="btn btn--primary" to="/capture">
              <Icon name="camera" />
              Mobile capture
            </Link>
          </div>
        }
      />

      <div className="toolbar">
        <label className="search">
          <Icon name="search" />
          <span className="search__label">Search</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              view === "publications"
                ? "Title, website or status"
                : "Device, fault or technician"
            }
            aria-label="Search repairs and content"
          />
        </label>
      </div>

      <div className="views" role="tablist" aria-label="Repairs and publishing views">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={view === v.key ? "view view--active" : "view"}
            onClick={() => setView(v.key)}
          >
            {v.label}
            {!loading && <span className="view__count">{counts[v.key]}</span>}
          </button>
        ))}
      </div>

      {view !== "publications" ? (
        <section className="frame" aria-label="Repairs and drafts">
          {loading ? (
            <div className="frame__state">
              <span className="skeleton" style={{ width: "42%" }} />
            </div>
          ) : filteredRepairs.length === 0 ? (
            <div className="frame__state">
              <p className="frame__state-title">No repairs here yet</p>
              <Link className="btn btn--ghost" to="/capture">
                Open mobile capture
              </Link>
            </div>
          ) : (
            <div className="frame__scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Device</th>
                    <th scope="col" className="col-wide">
                      Reported fault
                    </th>
                    <th scope="col">Outcome</th>
                    <th scope="col">Photos</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="col-wide">
                      Captured
                    </th>
                    <th scope="col" aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {filteredRepairs.map((r) => {
                    const st = lifecycleOf(r);
                    return (
                      <tr
                        key={r.id}
                        className="pub-row"
                        onClick={() => setSelectedRepairId(r.id)}
                      >
                        <td>
                          <strong>
                            {r.manufacturer} {r.model}
                          </strong>
                          <div className="table__sub">
                            {DEVICE_CATEGORY_LABEL[r.deviceCategory]}
                          </div>
                        </td>
                        <td className="col-wide pub-cell-clip">{r.reportedFault}</td>
                        <td>{REPAIR_OUTCOME_LABEL[r.repairOutcome]}</td>
                        <td>{r.mediaCount ?? 0}</td>
                        <td>
                          <StatusTag status={st.key} label={st.label} />
                          {r.latestContent && r.latestContent.unresolvedFlagCount > 0 && (
                            <span className="tag pub-tag--danger">
                              {r.latestContent.unresolvedFlagCount} privacy
                            </span>
                          )}
                        </td>
                        <td className="col-wide">
                          {formatDate(r.submittedAt)}
                          <div className="table__sub">{r.technicianName}</div>
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRepairId(r.id);
                            }}
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="frame" aria-label="Publications ledger">
          {loading ? (
            <div className="frame__state">
              <span className="skeleton" style={{ width: "42%" }} />
            </div>
          ) : filteredPublications.length === 0 ? (
            <div className="frame__state">
              <p className="frame__state-title">No publications yet</p>
            </div>
          ) : (
            <div className="frame__scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Content</th>
                    <th scope="col" className="col-wide">
                      Website
                    </th>
                    <th scope="col">Action</th>
                    <th scope="col">Status</th>
                    <th scope="col">Attempts</th>
                    <th scope="col" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {filteredPublications.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong className="pub-cell-clip" style={{ display: "block" }}>
                          {p.contentTitle ?? p.contentSlug ?? p.contentItemId}
                        </strong>
                        {p.lastError && <div className="table__sub pub-err">{p.lastError}</div>}
                      </td>
                      <td className="col-wide">{p.websiteName ?? p.websiteConnectionId}</td>
                      <td>{p.action}</td>
                      <td>
                        <StatusTag status={p.status} label={p.status} />
                      </td>
                      <td>
                        {p.attemptCount}
                        {p.lastHttpStatus ? ` · ${p.lastHttpStatus}` : ""}
                      </td>
                      <td>
                        <div className="pub-row-actions">
                          {p.liveUrl && (
                            <a
                              className="btn btn--ghost btn--sm"
                              href={p.liveUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              View live
                            </a>
                          )}
                          {canManage && p.status === "failed" && (
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              onClick={() => void onRetry(p.id)}
                            >
                              Retry
                            </button>
                          )}
                          {canManage && p.status === "published" && (
                            <button
                              type="button"
                              className="btn btn--danger-ghost btn--sm"
                              onClick={() => void onUnpublishRow(p)}
                            >
                              Unpublish
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {selectedRepairId && (
        <RepairReviewSlideover
          repairId={selectedRepairId}
          connections={activeConnections}
          canManage={canManage}
          notify={notify}
          onClose={() => setSelectedRepairId(null)}
          onChanged={() => void refreshAll()}
        />
      )}
    </>
  );
}

function RepairReviewSlideover({
  repairId,
  connections,
  canManage,
  notify,
  onClose,
  onChanged,
}: {
  repairId: string;
  connections: WebsiteConnection[];
  canManage: boolean;
  notify: (msg: string, tone?: "ok" | "error") => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [repair, setRepair] = useState<RepairRecord | null>(null);
  const [content, setContent] = useState<ContentItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [faultDescription, setFaultDescription] = useState("");
  const [workSummary, setWorkSummary] = useState("");
  const [outcomeSummary, setOutcomeSummary] = useState("");
  const [serviceCategoriesText, setServiceCategoriesText] = useState("");
  const [seoTitle, setSeoTitle] = useState("");
  const [seoDescription, setSeoDescription] = useState("");
  const [keywordsText, setKeywordsText] = useState("");
  const [selectedMedia, setSelectedMedia] = useState<SelectedMedia[]>([]);
  const [privacyFlags, setPrivacyFlags] = useState<PrivacyFlag[]>([]);
  const [privacyReviewed, setPrivacyReviewed] = useState(false);

  const [connectionId, setConnectionId] = useState(connections[0]?.id ?? "");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  function hydrate(item: ContentItem | null) {
    setContent(item);
    if (!item) return;
    setTitle(item.title);
    setSlug(item.slug);
    setFaultDescription(item.faultDescription);
    setWorkSummary(item.workSummary);
    setOutcomeSummary(item.outcomeSummary);
    setServiceCategoriesText(item.serviceCategories.join(", "));
    setSeoTitle(item.seoTitle);
    setSeoDescription(item.seoDescription);
    setKeywordsText(item.searchKeywords.join(", "));
    setSelectedMedia(item.selectedMedia);
    setPrivacyFlags(item.privacyFlags);
    setPrivacyReviewed(item.privacyReviewed);
  }

  useEffect(() => {
    let alive = true;
    setLoading(true);
    void getRepair(repairId).then((res) => {
      if (!alive) return;
      setLoading(false);
      if (!res.ok) {
        notify(res.error, "error");
        return;
      }
      setRepair(res.data.repair);
      hydrate(res.data.contentItems[0] ?? null);
    });
    return () => {
      alive = false;
    };
  }, [repairId, notify]);

  useEffect(() => {
    if (!connectionId && connections[0]) setConnectionId(connections[0].id);
  }, [connections, connectionId]);

  async function onGenerate() {
    setBusy("generate");
    const res = await generateContentDraft(repairId);
    setBusy(null);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    notify("Draft generated from repair record.");
    onChanged();
  }

  async function saveDraft() {
    if (!content) return false;
    setBusy("save");
    const res = await updateContent(content.id, {
      title,
      slug,
      faultDescription,
      workSummary,
      outcomeSummary,
      serviceCategories: serviceCategoriesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      seoTitle,
      seoDescription,
      searchKeywords: keywordsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      selectedMedia,
      privacyFlags,
      privacyReviewed,
    });
    setBusy(null);
    if (!res.ok) {
      notify(res.error, "error");
      return false;
    }
    hydrate(res.data.item);
    notify("Draft saved.");
    onChanged();
    return true;
  }

  async function onApprove() {
    if (!content) return;
    const saved = await saveDraft();
    if (!saved) return;
    setBusy("approve");
    const res = await approveContent(content.id);
    setBusy(null);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    notify("Draft approved for publishing.");
    onChanged();
  }

  async function onReject() {
    if (!content || !rejectReason.trim()) return;
    setBusy("reject");
    const res = await rejectContent(content.id, rejectReason.trim());
    setBusy(null);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    setRejectOpen(false);
    setRejectReason("");
    hydrate(res.data.item);
    notify("Draft rejected.");
    onChanged();
  }

  async function onPublish() {
    if (!content || !connectionId) return;
    setBusy("publish");
    const res = await publishContent(content.id, connectionId);
    setBusy(null);
    if (!res.ok) {
      notify(res.error, "error");
      onChanged();
      return;
    }
    hydrate(res.data.item);
    notify(res.data.publication.liveUrl ? "Published to website." : "Published.");
    onChanged();
  }

  async function onUnpublish() {
    if (!content || !connectionId) return;
    setBusy("unpublish");
    const res = await unpublishContent(content.id, connectionId);
    setBusy(null);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    notify("Unpublished from website.");
    onChanged();
  }

  function toggleMedia(mediaId: string, role: "before" | "after" | "detail") {
    setSelectedMedia((prev) => {
      const exists = prev.find((m) => m.mediaId === mediaId);
      if (exists) return prev.filter((m) => m.mediaId !== mediaId);
      return [
        ...prev,
        {
          mediaId,
          role,
          caption: `${role === "before" ? "Before repair" : "After repair"} — ${repair?.manufacturer ?? ""} ${repair?.model ?? ""}`.trim(),
          altText: `${role} photo of ${repair?.manufacturer ?? ""} ${repair?.model ?? ""}`.trim(),
          sortOrder: prev.length,
        },
      ];
    });
  }

  function updateMediaField(mediaId: string, field: "caption" | "altText", value: string) {
    setSelectedMedia((prev) =>
      prev.map((m) => (m.mediaId === mediaId ? { ...m, [field]: value } : m)),
    );
  }

  return (
    <SlideOver
      open
      title={repair ? `${repair.manufacturer} ${repair.model}` : "Repair review"}
      onClose={onClose}
    >
      {loading || !repair ? (
        <div className="frame__state">Loading…</div>
      ) : (
        <div className="stack pub-review">
          <details className="pub-orig" open={!content}>
            <summary className="pub-orig__summary">
              <span>Original repair record</span>
              <span className="tag">
                {DEVICE_CATEGORY_LABEL[repair.deviceCategory]} · {REPAIR_OUTCOME_LABEL[repair.repairOutcome]}
              </span>
            </summary>
            <div className="pub-orig__body">
              <dl className="pub-dl">
                <div>
                  <dt>Technician</dt>
                  <dd>{repair.technicianName}</dd>
                </div>
                <div>
                  <dt>Captured</dt>
                  <dd>{formatDate(repair.submittedAt)}</dd>
                </div>
              </dl>
              <div className="pub-readonly-text">
                <strong>Reported fault</strong>
                <p>{repair.reportedFault}</p>
                <strong>Diagnosis &amp; repair performed</strong>
                <p>{repair.diagnosisAndRepair}</p>
                {repair.technicianNotes && (
                  <>
                    <strong>Private notes</strong>
                    <p>{repair.technicianNotes}</p>
                  </>
                )}
              </div>
              {(repair.media ?? []).length > 0 && (
                <div className="pub-photo-grid">
                  {(repair.media ?? []).map((m) => (
                    <figure key={m.id} className="pub-photo">
                      <img src={m.viewUrl} alt={`${m.role} repair photo`} />
                      <figcaption>{m.role}</figcaption>
                    </figure>
                  ))}
                </div>
              )}
            </div>
          </details>

          <section className="stack">
            <div className="pub-section__head">
              <h3>Website draft</h3>
              <div className="pub-section__actions">
                {content && (
                  <StatusTag
                    status={content.status}
                    label={`${content.status[0]!.toUpperCase() + content.status.slice(1)} · v${content.version}`}
                  />
                )}
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  disabled={busy !== null}
                  onClick={() => void onGenerate()}
                >
                  <Icon name="spark" /> {content ? "Regenerate" : "Generate draft"}
                </button>
              </div>
            </div>

            {!content ? (
              <div className="pub-empty-draft">
                <p>No website draft yet. Original repair data is kept separate and read-only.</p>
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy !== null}
                  onClick={() => void onGenerate()}
                >
                  <Icon name="spark" /> Generate draft
                </button>
              </div>
            ) : (
              <div className="stack">
                {content.rejectionReason && (
                  <div className="callout callout--error">
                    Rejected: {content.rejectionReason}
                  </div>
                )}

                <Field label="Title">
                  <input value={title} onChange={(e) => setTitle(e.target.value)} />
                </Field>

                <Field label="Slug">
                  <input value={slug} onChange={(e) => setSlug(e.target.value)} />
                </Field>

                <Field label="Reported fault">
                  <textarea
                    rows={3}
                    value={faultDescription}
                    onChange={(e) => setFaultDescription(e.target.value)}
                  />
                </Field>

                <Field label="Work performed">
                  <textarea
                    rows={4}
                    value={workSummary}
                    onChange={(e) => setWorkSummary(e.target.value)}
                  />
                </Field>

                <Field label="Outcome">
                  <textarea
                    rows={2}
                    value={outcomeSummary}
                    onChange={(e) => setOutcomeSummary(e.target.value)}
                  />
                </Field>

                <Field label="Service categories (comma-separated)">
                  <input
                    value={serviceCategoriesText}
                    onChange={(e) => setServiceCategoriesText(e.target.value)}
                  />
                </Field>

                <Field label="SEO title">
                  <input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} />
                </Field>

                <Field label="SEO description">
                  <textarea
                    rows={3}
                    value={seoDescription}
                    onChange={(e) => setSeoDescription(e.target.value)}
                  />
                </Field>

                <Field label="Keywords (comma-separated)">
                  <input
                    value={keywordsText}
                    onChange={(e) => setKeywordsText(e.target.value)}
                  />
                </Field>

                {(repair.media ?? []).length > 0 && (
                  <div className="pub-media-select">
                    <strong>Photos for publication</strong>
                    <p className="field__hint">
                      Unchecked photos stay private. Metadata is stripped on publish.
                    </p>
                    {(repair.media ?? []).map((m) => {
                      const sel = selectedMedia.find((s) => s.mediaId === m.id);
                      return (
                        <div key={m.id} className="pub-media-item">
                          <label className="pub-check">
                            <input
                              type="checkbox"
                              checked={Boolean(sel)}
                              onChange={() => toggleMedia(m.id, m.role)}
                            />
                            <img src={m.viewUrl} alt={`${m.role} thumbnail`} />
                            <span>{m.role}</span>
                          </label>
                          {sel && (
                            <div className="pub-media-fields">
                              <input
                                value={sel.caption}
                                placeholder="Caption"
                                onChange={(e) =>
                                  updateMediaField(m.id, "caption", e.target.value)
                                }
                              />
                              <input
                                value={sel.altText}
                                placeholder="Alt text"
                                onChange={(e) =>
                                  updateMediaField(m.id, "altText", e.target.value)
                                }
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="pub-privacy">
                  <strong>Privacy &amp; accuracy review</strong>
                  {privacyFlags.length > 0 && (
                    <div className="pub-flags">
                      {privacyFlags.map((flag, i) => (
                        <label key={i} className="pub-flag">
                          <input
                            type="checkbox"
                            checked={flag.resolved}
                            onChange={(e) => {
                              setPrivacyFlags(
                                privacyFlags.map((f, idx) =>
                                  idx === i ? { ...f, resolved: e.target.checked } : f,
                                ),
                              );
                            }}
                          />
                          <div>
                            <strong>{flag.kind}</strong>: <code>{flag.excerpt}</code>
                            <div className="table__sub">{flag.reason}</div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}
                  <label className="pub-check-text">
                    <input
                      type="checkbox"
                      checked={privacyReviewed}
                      onChange={(e) => setPrivacyReviewed(e.target.checked)}
                    />
                    <span>
                      Confirmed no customer-identifying info, serial numbers, or fabricated claims remain.
                    </span>
                  </label>
                </div>

                <div className="form__actions">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={busy !== null}
                    onClick={() => void saveDraft()}
                  >
                    Save draft
                  </button>
                  {canManage && (
                    <>
                      <button
                        type="button"
                        className="btn btn--primary"
                        disabled={busy !== null}
                        onClick={() => void onApprove()}
                      >
                        <Icon name="check" /> Approve
                      </button>
                      <button
                        type="button"
                        className="btn btn--danger-ghost"
                        disabled={busy !== null}
                        onClick={() => setRejectOpen((v) => !v)}
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>

                {rejectOpen && canManage && (
                  <div className="pub-reject-box">
                    <input
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Short reason for rejecting…"
                    />
                    <button
                      type="button"
                      className="btn btn--danger btn--sm"
                      disabled={busy !== null || !rejectReason.trim()}
                      onClick={() => void onReject()}
                    >
                      Confirm reject
                    </button>
                  </div>
                )}

                {canManage && (
                  <div className="pub-publish-bar">
                    {connections.length === 0 ? (
                      <Link className="btn btn--ghost btn--sm" to="/app/settings#website-connections">
                        Connect a website in Settings
                      </Link>
                    ) : (
                      <>
                        <select
                          className="select-inline"
                          value={connectionId}
                          onChange={(e) => setConnectionId(e.target.value)}
                          aria-label="Website connection"
                        >
                          {connections.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn--primary"
                          disabled={
                            busy !== null ||
                            !connectionId ||
                            (content.status !== "approved" && content.status !== "published")
                          }
                          onClick={() => void onPublish()}
                        >
                          <Icon name="globe" />
                          {content.status === "published" ? "Update live" : "Publish"}
                        </button>
                        {content.status === "published" && connectionId && (
                          <button
                            type="button"
                            className="btn btn--danger-ghost"
                            disabled={busy !== null}
                            onClick={() => void onUnpublish()}
                          >
                            Unpublish
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </SlideOver>
  );
}
