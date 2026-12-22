import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  DEVICE_CATEGORY_LABEL,
  REPAIR_OUTCOME_LABEL,
  type ContentItem,
  type PrivacyFlag,
  type Publication,
  type RepairRecord,
  type ScheduleCadence,
  type SelectedMedia,
  type WebsiteConnection,
} from "@tavelle/contracts";
import {
  approveContent,
  batchApproveContent,
  batchScheduleContent,
  generateContentDraft,
  getRepair,
  listPublications,
  listRepairs,
  listWebsiteConnections,
  publishContent,
  rejectContent,
  retryPublication,
  runScheduledPublications,
  scheduleContent,
  unpublishContent,
  unscheduleContent,
  updateContent,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, setViewCache } from "../lib/view-cache";
import { CenterModal, Field, formatDate, Icon, PageHeader, SlideOver } from "./ui";
import { PageGate } from "./PageGate";
import { RepairCaptureForm } from "./RepairCaptureForm";

type ViewKey = "all" | "in_progress" | "review" | "scheduled" | "published" | "log";

const VIEWS: Array<{ key: ViewKey; label: string }> = [
  { key: "all", label: "All" },
  { key: "in_progress", label: "Bench" },
  { key: "review", label: "Review" },
  { key: "scheduled", label: "Scheduled" },
  { key: "published", label: "Live" },
  { key: "log", label: "Log" },
];

const CADENCE_OPTIONS: Array<{ value: ScheduleCadence; label: string }> = [
  { value: "weekends", label: "Weekends" },
  { value: "spread_week", label: "Across week" },
  { value: "every_2_days", label: "Every 2 days" },
  { value: "daily", label: "Daily" },
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-AU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toDateTimeLocal(iso: string | null | undefined): string {
  const base = iso ? new Date(iso) : new Date(Date.now() + 24 * 60 * 60 * 1000);
  if (Number.isNaN(base.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}T${pad(base.getHours())}:${pad(base.getMinutes())}`;
}

function lifecycleOf(repair: RepairRecord): {
  key: "in_progress" | "captured" | "draft" | "approved" | "scheduled" | "rejected" | "published" | "unpublished";
  label: string;
} {
  if ((repair.captureStatus ?? "completed") === "in_progress") {
    return { key: "in_progress", label: "In progress" };
  }
  const c = repair.latestContent;
  if (!c) return { key: "captured", label: "Captured" };
  if (c.status === "published") return { key: "published", label: "Published" };
  if (c.status === "scheduled") return { key: "scheduled", label: "Scheduled" };
  if (c.status === "approved") return { key: "approved", label: "Approved" };
  if (c.status === "rejected") return { key: "rejected", label: "Rejected" };
  if (c.status === "unpublished") return { key: "unpublished", label: "Unpublished" };
  return { key: "draft", label: "Draft" };
}

function StatusTag({ status, label }: { status: string; label: string }) {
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
  if (status === "approved" || status === "scheduled") {
    return <span className="tag pub-tag--signal">{label}</span>;
  }
  return <span className="tag">{label}</span>;
}

export function PublishingPage() {
  const { activeBusiness, canManage, notify } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const openParam = searchParams.get("open");

  const [view, setView] = useState<ViewKey>("all");
  const [query, setQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchCadence, setBatchCadence] = useState<ScheduleCadence>("weekends");
  const [batchConnectionId, setBatchConnectionId] = useState("");
  const [batchBusy, setBatchBusy] = useState(false);

  const cachedRepairs = getViewCache<RepairRecord[]>(activeBusiness.id, "publishing:repairs");
  const cachedPubs = getViewCache<Publication[]>(activeBusiness.id, "publishing:publications");
  const cachedConns = getViewCache<WebsiteConnection[]>(activeBusiness.id, "publishing:connections");
  const [repairs, setRepairs] = useState<RepairRecord[]>(() => cachedRepairs ?? []);
  const [publications, setPublications] = useState<Publication[]>(() => cachedPubs ?? []);
  const [connections, setConnections] = useState<WebsiteConnection[]>(() => cachedConns ?? []);
  const [ready, setReady] = useState<boolean>(
    () =>
      cachedRepairs !== undefined &&
      cachedPubs !== undefined &&
      cachedConns !== undefined,
  );
  const [loading, setLoading] = useState(
    () =>
      cachedRepairs === undefined ||
      cachedPubs === undefined ||
      cachedConns === undefined,
  );
  const [selectedRepairId, setSelectedRepairId] = useState<string | null>(openParam);
  const [captureSheet, setCaptureSheet] = useState<{ repairId?: string } | null>(null);

  const refreshAll = useCallback(
    async (force = false) => {
      const bid = activeBusiness.id;
      const [rRes, pRes, cRes] = await Promise.all([
        fetchApiCached(bid, "publishing:repairs", listRepairs, {
          force,
          map: (d) => d.repairs,
        }),
        fetchApiCached(bid, "publishing:publications", listPublications, {
          force,
          map: (d) => d.publications,
        }),
        fetchApiCached(bid, "publishing:connections", listWebsiteConnections, {
          force,
          map: (d) => d.connections,
        }),
      ]);
      if (rRes.ok) {
        setRepairs(rRes.data.repairs);
        setViewCache(bid, "publishing:repairs", rRes.data.repairs);
      } else notify(rRes.error, "error");
      if (pRes.ok) {
        setPublications(pRes.data.publications);
        setViewCache(bid, "publishing:publications", pRes.data.publications);
      }
      if (cRes.ok) {
        setConnections(cRes.data.connections);
        setViewCache(bid, "publishing:connections", cRes.data.connections);
      }
      setLoading(false);
      setReady(true);
    },
    [activeBusiness.id, notify],
  );

  useEffect(() => {
    void refreshAll();
  }, [activeBusiness.id, refreshAll]);

  useEffect(() => {
    if (openParam) {
      setSelectedRepairId(openParam);
      const next = new URLSearchParams(searchParams);
      next.delete("open");
      setSearchParams(next, { replace: true });
    }
  }, [openParam, searchParams, setSearchParams]);

  const activeConnections = useMemo(
    () => connections.filter((c) => c.status === "active"),
    [connections],
  );

  useEffect(() => {
    if (!batchConnectionId && activeConnections[0]) {
      setBatchConnectionId(activeConnections[0].id);
    }
  }, [activeConnections, batchConnectionId]);

  const counts = useMemo(() => {
    const out: Record<ViewKey, number> = {
      all: repairs.length,
      in_progress: 0,
      review: 0,
      scheduled: 0,
      published: 0,
      log: publications.length,
    };
    for (const r of repairs) {
      const k = lifecycleOf(r).key;
      if (k === "in_progress") out.in_progress++;
      else if (k === "published") out.published++;
      else if (k === "scheduled") out.scheduled++;
      else out.review++;
    }
    return out;
  }, [repairs, publications]);

  const filteredRepairs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return repairs.filter((r) => {
      const k = lifecycleOf(r).key;
      if (view === "in_progress" && k !== "in_progress") return false;
      if (view === "published" && k !== "published") return false;
      if (view === "scheduled" && k !== "scheduled") return false;
      if (view === "review" && (k === "published" || k === "scheduled" || k === "in_progress")) {
        return false;
      }
      if (!q) return true;
      return (
        r.manufacturer.toLowerCase().includes(q) ||
        r.model.toLowerCase().includes(q) ||
        r.reportedFault.toLowerCase().includes(q) ||
        (r.sourceReference ?? "").toLowerCase().includes(q) ||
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

  const dueCount = useMemo(() => {
    const now = Date.now();
    return repairs.filter((r) => {
      const c = r.latestContent;
      return c?.status === "scheduled" && c.scheduledFor && Date.parse(c.scheduledFor) <= now;
    }).length;
  }, [repairs]);

  const selectedContentIds = useMemo(() => {
    const ids: string[] = [];
    for (const rid of selectedIds) {
      const repair = repairs.find((r) => r.id === rid);
      if (repair?.latestContent?.id) ids.push(repair.latestContent.id);
    }
    return ids;
  }, [selectedIds, repairs]);

  function toggleSelect(repairId: string) {
    setSelectedIds((prev) =>
      prev.includes(repairId) ? prev.filter((id) => id !== repairId) : [...prev, repairId],
    );
  }

  async function onBatchApprove() {
    if (selectedContentIds.length === 0) return;
    setBatchBusy(true);
    const res = await batchApproveContent(selectedContentIds);
    setBatchBusy(false);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    const okN = res.data.approved.length;
    const skipN = res.data.skipped.length;
    notify(
      skipN > 0
        ? `Approved ${okN}; skipped ${skipN} (privacy review required first).`
        : `Approved ${okN} draft${okN === 1 ? "" : "s"}.`,
    );
    setSelectedIds([]);
    await refreshAll(true);
  }

  async function onBatchSchedule() {
    if (selectedContentIds.length === 0 || !batchConnectionId) return;
    setBatchBusy(true);
    const res = await batchScheduleContent({
      contentItemIds: selectedContentIds,
      websiteConnectionId: batchConnectionId,
      cadence: batchCadence,
    });
    setBatchBusy(false);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    const okN = res.data.scheduled.length;
    const skipN = res.data.skipped.length;
    notify(
      skipN > 0
        ? `Scheduled ${okN}; skipped ${skipN} (approve drafts first).`
        : `Scheduled ${okN} case${okN === 1 ? "" : "s"} (${batchCadence.replace(/_/g, " ")}).`,
    );
    setSelectedIds([]);
    await refreshAll(true);
  }

  async function onRunDue() {
    setBatchBusy(true);
    const res = await runScheduledPublications();
    setBatchBusy(false);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    notify(`Ran scheduled queue: ${res.data.published} published, ${res.data.failed} failed.`);
    await refreshAll(true);
  }

  async function onRetry(pubId: string) {
    const res = await retryPublication(pubId);
    if (!res.ok) {
      notify(res.error, "error");
      await refreshAll(true);
      return;
    }
    notify("Publication succeeded.");
    await refreshAll(true);
  }

  async function onUnpublishRow(pub: Publication) {
    const res = await unpublishContent(pub.contentItemId, pub.websiteConnectionId);
    if (!res.ok) {
      notify(res.error, "error");
      return;
    }
    notify("Unpublished from website.");
    await refreshAll(true);
  }

  return (
    <PageGate ready={ready}>
      <PageHeader
        title="Content"
        actions={
          <button type="button" className="btn btn--primary" onClick={() => setCaptureSheet({})}>
            <Icon name="camera" />
            Capture<span className="hide-xs"> repair</span>
          </button>
        }
      />

      {!loading && canManage && activeConnections.length === 0 && (
        <div className="frame dash__calm-bar">
          <span className="dash__calm-status">Connect a website to publish.</span>
          <Link className="link-btn link-btn--sm" to="/app/settings#website-connections">
            Connect
          </Link>
        </div>
      )}

      <div className="toolbar">
        <label className="search">
          <Icon name="search" />
          <span className="search__label">Search</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={view === "log" ? "Search log…" : "Search content…"}
            aria-label="Search content"
          />
        </label>
        {view === "scheduled" && canManage && dueCount > 0 && (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={batchBusy}
            onClick={() => void onRunDue()}
          >
            Run {dueCount} due now
          </button>
        )}
      </div>

      <div className="views views--fit" role="tablist" aria-label="Content views">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={view === v.key ? "view view--active" : "view"}
            onClick={() => {
              setView(v.key);
              setSelectedIds([]);
            }}
          >
            {v.label}
            {!loading && <span className="view__count">{counts[v.key]}</span>}
          </button>
        ))}
      </div>

      {canManage && view !== "log" && selectedIds.length > 0 && (
        <div className="frame pub-batch-bar" role="region" aria-label="Batch review actions">
          <span className="pub-batch-bar__count">{selectedIds.length} selected</span>
          <div className="pub-batch-bar__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={batchBusy || selectedContentIds.length === 0}
              onClick={() => void onBatchApprove()}
            >
              Approve
            </button>
            {activeConnections.length > 0 && (
              <>
                {activeConnections.length > 1 && (
                  <select
                    className="select-inline"
                    value={batchConnectionId}
                    onChange={(e) => setBatchConnectionId(e.target.value)}
                    aria-label="Website for batch schedule"
                  >
                    {activeConnections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  className="select-inline"
                  value={batchCadence}
                  onChange={(e) => setBatchCadence(e.target.value as ScheduleCadence)}
                  aria-label="Schedule cadence"
                >
                  {CADENCE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={batchBusy || selectedContentIds.length === 0}
                  onClick={() => void onBatchSchedule()}
                >
                  Schedule
                </button>
              </>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setSelectedIds([])}
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {view !== "log" ? (
        <section className="frame" aria-label="Content and drafts">
          {loading ? (
            <div className="frame__state">
              <span className="skeleton" style={{ width: "42%" }} />
            </div>
          ) : filteredRepairs.length === 0 ? (
            <div className="frame__state">
              <p className="frame__state-title">Nothing here yet</p>
              <p>Capture a repair to draft your first case.</p>
            </div>
          ) : (
            <div className="frame__scroll">
              <table className="table table--cards">
                <thead>
                  <tr>
                    {canManage && <th scope="col" className="pub-check-col" aria-label="Select" />}
                    <th scope="col">Device</th>
                    <th scope="col" className="col-wide">
                      Reported fault
                    </th>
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
                    const isInProgress = st.key === "in_progress";
                    const checked = selectedIds.includes(r.id);
                    return (
                      <tr
                        key={r.id}
                        className="pub-row"
                        onClick={() => {
                          if (!isInProgress) setSelectedRepairId(r.id);
                        }}
                      >
                        {canManage && (
                          <td
                            className="pub-check-col pub-row__check"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {!isInProgress && r.latestContent ? (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSelect(r.id)}
                                aria-label={`Select ${r.manufacturer} ${r.model}`}
                              />
                            ) : null}
                          </td>
                        )}
                        <td className="pub-row__title">
                          <strong>
                            {r.manufacturer} {r.model}
                          </strong>
                          <div className="table__sub">
                            {DEVICE_CATEGORY_LABEL[r.deviceCategory]} ·{" "}
                            {REPAIR_OUTCOME_LABEL[r.repairOutcome]}
                            {(r.mediaCount ?? 0) > 0
                              ? ` · ${r.mediaCount} photo${r.mediaCount === 1 ? "" : "s"}`
                              : ""}
                            {r.sourceReference ? ` · ${r.sourceReference}` : ""}
                          </div>
                        </td>
                        <td className="col-wide pub-cell-clip">{r.reportedFault}</td>
                        <td className="pub-row__status">
                          <StatusTag status={st.key} label={st.label} />
                          {r.latestContent?.scheduledFor && st.key === "scheduled" && (
                            <div className="table__sub">
                              {formatDateTime(r.latestContent.scheduledFor)}
                            </div>
                          )}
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
                        <td className="pub-row__act" style={{ textAlign: "right" }}>
                          {isInProgress ? (
                            <button
                              type="button"
                              className="btn btn--primary btn--sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setCaptureSheet({ repairId: r.id });
                              }}
                            >
                              Resume
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              aria-label={`Open ${r.manufacturer} ${r.model}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedRepairId(r.id);
                              }}
                            >
                              <Icon name="chevronRight" />
                            </button>
                          )}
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
              <table className="table table--cards">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col" className="col-wide">
                      Website
                    </th>
                    <th scope="col">Status</th>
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
                        {p.lastError && (
                          <div className="table__sub pub-err pub-cell-clip" title={p.lastError}>
                            {p.lastError}
                          </div>
                        )}
                      </td>
                      <td className="col-wide">{p.websiteName ?? p.websiteConnectionId}</td>
                      <td>
                        <StatusTag status={p.status} label={p.status} />
                        {p.status === "failed" && p.lastHttpStatus ? (
                          <div className="table__sub">
                            {p.attemptCount}x · {p.lastHttpStatus}
                          </div>
                        ) : null}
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
          onChanged={() => void refreshAll(true)}
          onEditCapture={(id) => {
            setSelectedRepairId(null);
            setCaptureSheet({ repairId: id });
          }}
        />
      )}

      <SlideOver
        open={captureSheet !== null}
        title={captureSheet?.repairId ? "Resume capture" : "Capture repair"}
        onClose={() => setCaptureSheet(null)}
      >
        {captureSheet && (
          <RepairCaptureForm
            key={captureSheet.repairId ?? "new"}
            embedded
            repairId={captureSheet.repairId}
            onSwitchToRepair={(id) => setCaptureSheet({ repairId: id })}
            onCancel={() => setCaptureSheet(null)}
            onSaved={() => void refreshAll(true)}
          />
        )}
      </SlideOver>
    </PageGate>
  );
}

function RepairReviewSlideover({
  repairId,
  connections,
  canManage,
  notify,
  onClose,
  onChanged,
  onEditCapture,
}: {
  repairId: string;
  connections: WebsiteConnection[];
  canManage: boolean;
  notify: (msg: string, tone?: "ok" | "error") => void;
  onClose: () => void;
  onChanged: () => void;
  onEditCapture: (repairId: string) => void;
}) {
  const [repair, setRepair] = useState<RepairRecord | null>(null);
  const [content, setContent] = useState<ContentItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [summary, setSummary] = useState("");
  const [faultDescription, setFaultDescription] = useState("");
  const [diagnosisSummary, setDiagnosisSummary] = useState("");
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
  const [scheduleAt, setScheduleAt] = useState(() => toDateTimeLocal(null));
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [editing, setEditing] = useState(false);
  const [tagsExpanded, setTagsExpanded] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [banner, setBanner] = useState<{ text: string; tone: "ok" | "error" } | null>(null);

  function showFeedback(text: string, tone: "ok" | "error" = "ok") {
    setBanner({ text, tone });
  }

  function hydrate(item: ContentItem | null) {
    setContent(item);
    if (!item) return;
    setTitle(item.title);
    setSlug(item.slug);
    setSummary(item.summary ?? "");
    setFaultDescription(item.faultDescription);
    setDiagnosisSummary(item.diagnosisSummary ?? "");
    setWorkSummary(item.workSummary);
    setOutcomeSummary(item.outcomeSummary);
    setServiceCategoriesText(item.serviceCategories.join(", "));
    setSeoTitle(item.seoTitle);
    setSeoDescription(item.seoDescription);
    setKeywordsText(item.searchKeywords.join(", "));
    setSelectedMedia(item.selectedMedia);
    setPrivacyFlags(item.privacyFlags);
    setPrivacyReviewed(item.privacyReviewed);
    if (item.scheduledFor) setScheduleAt(toDateTimeLocal(item.scheduledFor));
    if (item.scheduledConnectionId) setConnectionId(item.scheduledConnectionId);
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
      showFeedback(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    showFeedback("Draft generated from repair record.");
    onChanged();
  }

  async function saveDraft() {
    if (!content) return false;
    setBusy("save");
    const res = await updateContent(content.id, {
      title,
      slug,
      summary,
      faultDescription,
      diagnosisSummary,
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
      showFeedback(res.error, "error");
      return false;
    }
    hydrate(res.data.item);
    showFeedback("Draft saved.");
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
      showFeedback(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    showFeedback("Draft approved for publishing.");
    onChanged();
  }

  async function onSchedule() {
    if (!content || !connectionId || !scheduleAt) return;
    const iso = new Date(scheduleAt).toISOString();
    setBusy("schedule");
    const res = await scheduleContent(content.id, connectionId, iso);
    setBusy(null);
    if (!res.ok) {
      showFeedback(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    showFeedback(`Scheduled for ${formatDateTime(iso)}.`);
    setScheduleOpen(false);
    onChanged();
  }

  async function onUnschedule() {
    if (!content) return;
    setBusy("unschedule");
    const res = await unscheduleContent(content.id);
    setBusy(null);
    if (!res.ok) {
      showFeedback(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    showFeedback("Schedule cancelled.");
    onChanged();
  }

  async function onReject() {
    if (!content || !rejectReason.trim()) return;
    setBusy("reject");
    const res = await rejectContent(content.id, rejectReason.trim());
    setBusy(null);
    if (!res.ok) {
      showFeedback(res.error, "error");
      return;
    }
    setRejectOpen(false);
    setRejectReason("");
    hydrate(res.data.item);
    showFeedback("Draft rejected.");
    onChanged();
  }

  async function onPublish() {
    if (!content || !connectionId) return;
    setBusy("publish");
    const res = await publishContent(content.id, connectionId);
    setBusy(null);
    if (!res.ok) {
      showFeedback(res.error, "error");
      onChanged();
      return;
    }
    hydrate(res.data.item);
    showFeedback(res.data.publication.liveUrl ? "Published to website." : "Published.");
    onChanged();
  }

  async function onUnpublish() {
    if (!content || !connectionId) return;
    setBusy("unpublish");
    const res = await unpublishContent(content.id, connectionId);
    setBusy(null);
    if (!res.ok) {
      showFeedback(res.error, "error");
      return;
    }
    hydrate(res.data.item);
    showFeedback("Unpublished from website.");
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

  const serpPreviewUrl = `/work/${slug || "repair-case"}`;
  const genericCategoryLabels = new Set(
    Object.values(DEVICE_CATEGORY_LABEL).map((l) => `${l} Repair`.toLowerCase()),
  );
  const parsedCategories = serviceCategoriesText
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .sort((a, b) => {
      const aGen = genericCategoryLabels.has(a.toLowerCase()) ? 1 : 0;
      const bGen = genericCategoryLabels.has(b.toLowerCase()) ? 1 : 0;
      return aGen - bGen;
    });
  const visibleCategories = tagsExpanded ? parsedCategories : parsedCategories.slice(0, 2);
  const hiddenCategoryCount = Math.max(0, parsedCategories.length - 2);
  const selectedPhotos = selectedMedia
    .map((sel) => {
      const m = (repair?.media ?? []).find((x) => x.id === sel.mediaId);
      return m ? { ...sel, viewUrl: m.viewUrl } : null;
    })
    .filter((x): x is SelectedMedia & { viewUrl: string } => Boolean(x));
  const needsApproval =
    content?.status === "draft" ||
    content?.status === "rejected" ||
    content?.status === "unpublished";

  const footerNode =
    repair && content && (editing || canManage) ? (
      <>
        <div className="pub-action-bar">
          {editing && (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy !== null}
              onClick={() => void saveDraft()}
            >
              Save
            </button>
          )}

          {canManage && needsApproval && (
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

          {canManage && content.status === "approved" && (
            connections.length === 0 ? (
              <Link
                className="btn btn--ghost btn--sm"
                to="/app/settings#website-connections"
              >
                Connect website
              </Link>
            ) : (
              <>
                {connections.length > 1 && (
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
                )}
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy !== null || !connectionId}
                  onClick={() => void onPublish()}
                >
                  <Icon name="globe" /> Publish now
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={busy !== null}
                  onClick={() => setScheduleOpen((v) => !v)}
                >
                  Schedule
                </button>
              </>
            )
          )}

          {canManage && content.status === "scheduled" && (
            <>
              {connections.length > 1 && (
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
              )}
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy !== null || !connectionId}
                onClick={() => void onPublish()}
              >
                <Icon name="globe" /> Publish now
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy !== null}
                onClick={() => setScheduleOpen((v) => !v)}
              >
                Reschedule
              </button>
              <button
                type="button"
                className="btn btn--danger-ghost"
                disabled={busy !== null}
                onClick={() => void onUnschedule()}
              >
                Cancel
              </button>
            </>
          )}

          {canManage && content.status === "published" && (
            <>
              {connections.length > 1 && (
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
              )}
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy !== null || !connectionId}
                onClick={() => void onPublish()}
              >
                <Icon name="globe" /> Update live
              </button>
              <button
                type="button"
                className="btn btn--danger-ghost"
                disabled={busy !== null || !connectionId}
                onClick={() => void onUnpublish()}
              >
                Unpublish
              </button>
            </>
          )}
        </div>

        {rejectOpen && canManage && needsApproval && (
          <div className="pub-reject-box">
            <input
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Reason…"
            />
            <button
              type="button"
              className="btn btn--danger btn--sm"
              disabled={busy !== null || !rejectReason.trim()}
              onClick={() => void onReject()}
            >
              Confirm
            </button>
          </div>
        )}

        {scheduleOpen &&
          canManage &&
          (content.status === "approved" || content.status === "scheduled") && (
            <div className="pub-schedule-bar">
              <input
                type="datetime-local"
                value={scheduleAt}
                onChange={(e) => setScheduleAt(e.target.value)}
                aria-label="Schedule publish date and time"
              />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy !== null || !connectionId || !scheduleAt}
                onClick={() => void onSchedule()}
              >
                Confirm
              </button>
            </div>
          )}
      </>
    ) : undefined;

  return (
    <CenterModal
      open
      title={repair ? `${repair.manufacturer} ${repair.model}` : "Content review"}
      onClose={onClose}
      footer={footerNode}
    >
      {loading || !repair ? (
        <div className="frame__state">Loading…</div>
      ) : (
        <div className="stack pub-review">
          {banner && (
            <div
              className={banner.tone === "error" ? "pub-banner pub-banner--error" : "pub-banner"}
              role="status"
              aria-live="polite"
            >
              {banner.text}
            </div>
          )}

          <div className="pub-section__head">
            <div className="pub-section__actions">
              {content && (
                <StatusTag
                  status={content.status}
                  label={content.status[0]!.toUpperCase() + content.status.slice(1)}
                />
              )}
              {content?.scheduledFor && content.status === "scheduled" && (
                <span className="tag">{formatDateTime(content.scheduledFor)}</span>
              )}
            </div>
            <div className="pub-section__actions">
              {content && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setEditing((v) => !v)}
                >
                  {editing ? "Done editing" : "Edit"}
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={busy !== null}
                onClick={() => void onGenerate()}
              >
                <Icon name="spark" /> {content ? "Regenerate" : "Generate"}
              </button>
            </div>
          </div>

          {!content ? (
            <div className="pub-empty-draft">
              <p>No draft yet.</p>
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

              {!editing ? (
                <div className="pub-preview-card">
                  <h3 className="pub-preview__title">{title || "Untitled case"}</h3>
                  {parsedCategories.length > 0 && (
                    <div className="pub-pills">
                      {visibleCategories.map((c) => (
                        <span key={c} className="pub-pill">
                          {c}
                        </span>
                      ))}
                      {hiddenCategoryCount > 0 && (
                        <button
                          type="button"
                          className="pub-pill pub-pill--more"
                          onClick={() => setTagsExpanded((v) => !v)}
                        >
                          {tagsExpanded ? "Less" : `+${hiddenCategoryCount}`}
                        </button>
                      )}
                    </div>
                  )}
                  {selectedPhotos.length > 0 && (
                    <div className="pub-photo-grid">
                      {selectedPhotos.map((m) => (
                        <figure key={m.mediaId} className="pub-photo">
                          <img src={m.viewUrl} alt={m.altText || `${m.role} photo`} />
                          <figcaption>{m.role}</figcaption>
                        </figure>
                      ))}
                    </div>
                  )}
                  <dl className="pub-preview__dl">
                    <div>
                      <dt>Before</dt>
                      <dd>{faultDescription}</dd>
                    </div>
                    <div>
                      <dt>Found</dt>
                      <dd>{diagnosisSummary}</dd>
                    </div>
                    <div>
                      <dt>Done</dt>
                      <dd>{workSummary}</dd>
                    </div>
                    <div>
                      <dt>Outcome</dt>
                      <dd>{outcomeSummary}</dd>
                    </div>
                  </dl>
                </div>
              ) : (
                <div className="stack">
                  <Field label="Title">
                    <input value={title} onChange={(e) => setTitle(e.target.value)} />
                  </Field>
                  <Field label="Before">
                    <textarea
                      rows={3}
                      value={faultDescription}
                      onChange={(e) => setFaultDescription(e.target.value)}
                    />
                  </Field>
                  <Field label="Found">
                    <textarea
                      rows={2}
                      value={diagnosisSummary}
                      onChange={(e) => setDiagnosisSummary(e.target.value)}
                    />
                  </Field>
                  <Field label="Done">
                    <textarea
                      rows={3}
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

                  {(repair.media ?? []).length > 0 && (
                    <div className="pub-media-select">
                      <strong>Photos</strong>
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
                </div>
              )}

              <details className="pub-orig">
                <summary className="pub-orig__summary">
                  <span>SEO &amp; URL</span>
                  <Icon name="chevronDown" />
                </summary>
                <div className="pub-orig__body">
                  <div className="pub-serp-preview" aria-label="Search preview">
                    <div className="pub-serp-preview__title">
                      {seoTitle || title || "Untitled repair case"}
                    </div>
                    <div className="pub-serp-preview__url">{serpPreviewUrl}</div>
                    <div className="pub-serp-preview__desc">
                      {seoDescription || summary || "Concise search snippet."}
                    </div>
                  </div>
                  <Field label="Slug">
                    <input value={slug} onChange={(e) => setSlug(e.target.value)} />
                  </Field>
                  <Field label="Summary">
                    <textarea
                      rows={2}
                      value={summary}
                      onChange={(e) => setSummary(e.target.value)}
                    />
                  </Field>
                  <Field label="Categories">
                    <input
                      value={serviceCategoriesText}
                      onChange={(e) => setServiceCategoriesText(e.target.value)}
                    />
                  </Field>
                  <Field label={`SEO title (${seoTitle.length}/65)`}>
                    <input value={seoTitle} onChange={(e) => setSeoTitle(e.target.value)} />
                  </Field>
                  <Field label={`SEO description (${seoDescription.length}/160)`}>
                    <textarea
                      rows={2}
                      value={seoDescription}
                      onChange={(e) => setSeoDescription(e.target.value)}
                    />
                  </Field>
                  <Field label="Keywords">
                    <input
                      value={keywordsText}
                      onChange={(e) => setKeywordsText(e.target.value)}
                    />
                  </Field>
                </div>
              </details>

              {canManage &&
                (needsApproval || privacyFlags.some((f) => !f.resolved)) && (
                  <div className="pub-privacy">
                    {privacyFlags.length > 0 && (
                      <div className="pub-stripped">
                        Auto-removed: {privacyFlags.map((f) => f.excerpt).join(" · ")}
                      </div>
                    )}
                    <label className="pub-check-text">
                      <input
                        type="checkbox"
                        checked={privacyReviewed}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setPrivacyReviewed(checked);
                          if (privacyFlags.length > 0) {
                            setPrivacyFlags(
                              privacyFlags.map((f) => ({ ...f, resolved: checked })),
                            );
                          }
                        }}
                      />
                      <span>No personal details — ready to publish</span>
                    </label>
                  </div>
                )}
            </div>
          )}

          <details className="pub-orig" open={!content}>
            <summary className="pub-orig__summary">
              <span>Bench notes</span>
              <span className="tag">
                {DEVICE_CATEGORY_LABEL[repair.deviceCategory]} ·{" "}
                {REPAIR_OUTCOME_LABEL[repair.repairOutcome]}
              </span>
            </summary>
            <div className="pub-orig__body">
              <div className="table__sub">
                {repair.technicianName} · {formatDate(repair.submittedAt)}
                {repair.sourceReference ? ` · ${repair.sourceReference}` : ""}
              </div>
              <div className="pub-readonly-text">
                <strong>Problem</strong>
                <p>{repair.reportedFault}</p>
                {repair.initialCondition && (
                  <>
                    <strong>Arrival</strong>
                    <p>{repair.initialCondition}</p>
                  </>
                )}
                {repair.diagnosedFault && (
                  <>
                    <strong>Cause</strong>
                    <p>{repair.diagnosedFault}</p>
                  </>
                )}
                <strong>Fix</strong>
                <p>{repair.diagnosisAndRepair || "Not recorded yet."}</p>
                {(repair.componentsInvolved ?? []).length > 0 && (
                  <>
                    <strong>Parts</strong>
                    <p>{(repair.componentsInvolved ?? []).join(", ")}</p>
                  </>
                )}
                {repair.testingValidation && (
                  <>
                    <strong>Checks</strong>
                    <p>{repair.testingValidation}</p>
                  </>
                )}
                {repair.technicianNotes && (
                  <>
                    <strong>Private</strong>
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
              <button
                type="button"
                className="link-btn link-btn--sm"
                onClick={() => onEditCapture(repair.id)}
              >
                Edit capture
              </button>
            </div>
          </details>
        </div>
      )}
    </CenterModal>
  );
}
