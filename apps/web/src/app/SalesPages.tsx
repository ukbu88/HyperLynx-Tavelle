import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
} from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  formatAud,
  parseAudInput,
  type Customer,
  type CustomerActivityItem,
  type Member,
  type Opportunity,
  type Pipeline,
} from "@tavelle/contracts";
import {
  createContact,
  createCustomer,
  createOpportunity,
  listCustomers,
  listMembers,
  listOpportunities,
  listOpportunityHistory,
  listPipelines,
  updateOpportunity,
} from "../lib/api";
import { formatDay, todayIso } from "../lib/dates";
import { fetchApiCached, getViewCache, invalidateViewCache, setViewCache } from "../lib/view-cache";
import { useWorkspace } from "./AppLayout";
import { ClientLaunchWizard } from "./ClientLaunchWizard";
import { PageGate } from "./PageGate";
import {
  Field,
  Icon,
  PAGE_SIZE,
  PageHeader,
  Pager,
  SegmentedControl,
  SlideOver,
  formatDateTime,
  splitJobTitle,
  useMediaQuery,
} from "./ui";

/* ——— Small helpers ——— */

export { formatDay, todayIso };

function sum(list: Opportunity[]) {
  return list.reduce((total, o) => total + o.valueCents, 0);
}

function stageNameOf(pipeline: Pipeline | undefined, stageId: string) {
  return pipeline?.stages.find((s) => s.id === stageId)?.name ?? "";
}

export function OutcomeTag({ opportunity, pipeline }: { opportunity: Opportunity; pipeline?: Pipeline }) {
  if (opportunity.status === "won") return <span className="tag tag--shared">Won</span>;
  if (opportunity.status === "lost") return <span className="tag tag--lost">Lost</span>;
  return <span className="tag">{stageNameOf(pipeline, opportunity.stageId) || "Open"}</span>;
}

function FollowUp({ opportunity }: { opportunity: Opportunity }) {
  if (opportunity.status !== "open" || !opportunity.nextFollowUp) return null;
  const today = todayIso();
  const overdue = opportunity.nextFollowUp < today;
  const due = opportunity.nextFollowUp === today;
  return (
    <span className={overdue ? "followup followup--overdue" : due ? "followup followup--due" : "followup"}>
      {overdue ? "Follow-up overdue · " : due ? "Follow up today" : "Follow up "}
      {!due && formatDay(opportunity.nextFollowUp)}
    </span>
  );
}

function describeHistory(item: CustomerActivityItem): string {
  const m = item.metadata ?? {};
  const text = (key: string) => (typeof m[key] === "string" ? (m[key] as string) : "");
  switch (item.action) {
    case "opportunities.create":
      return text("stage") ? `Added in ${text("stage")}` : "Added";
    case "opportunities.moveStage":
      return `Moved from ${text("from") || "one stage"} to ${text("to") || "another"}`;
    case "opportunities.markWon":
      return "Marked as won";
    case "opportunities.markLost":
      return text("reason") ? `Marked as lost: ${text("reason")}` : "Marked as lost";
    case "opportunities.reopen":
      return "Reopened";
    default:
      return "Details updated";
  }
}

/* ——— Opportunity panel: add, edit, move, close ——— */

type PanelTarget =
  | {
      mode: "create";
      pipelineId: string;
      stageId?: string;
      /** The customer is settled (opened from their record), so the picker is left out. */
      clientId?: string;
      /** Start with this customer chosen, but leave the picker so it can be changed. */
      suggestClientId?: string;
    }
  | { mode: "edit"; opportunity: Opportunity };

export function OpportunityPanel({
  target,
  pipelines,
  onChanged,
  onLaunchPortal,
  onClose,
}: {
  target: PanelTarget;
  pipelines: Pipeline[];
  onChanged: (opportunity: Opportunity, message: string, opts?: { wonNow?: boolean }) => void | Promise<void>;
  onLaunchPortal?: (opportunity: Opportunity) => void;
  onClose: () => void;
}) {
  const { activeBusiness } = useWorkspace();
  const hasPortal = activeBusiness.modules.includes("portal");
  const isAgency = hasPortal || activeBusiness.modules.includes("projects");
  const existing = target.mode === "edit" ? target.opportunity : null;
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [history, setHistory] = useState<CustomerActivityItem[] | null>(null);
  const [pipelineId, setPipelineId] = useState(
    existing?.pipelineId ?? (target.mode === "create" ? target.pipelineId : ""),
  );
  const pipeline = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0];
  const [stageId, setStageId] = useState(
    existing?.stageId ??
      (target.mode === "create" ? (target.stageId ?? pipeline?.stages[0]?.id ?? "") : ""),
  );
  const fixedClientId = target.mode === "create" ? target.clientId : undefined;
  const [customerMode, setCustomerMode] = useState<"new" | "existing">(
    target.mode === "create" && !fixedClientId && !target.suggestClientId ? "new" : "existing",
  );
  const [leadBusiness, setLeadBusiness] = useState("");
  const [leadContactName, setLeadContactName] = useState("");
  const [leadEmail, setLeadEmail] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [clientId, setClientId] = useState(
    existing?.clientId ??
      fixedClientId ??
      (target.mode === "create" ? (target.suggestClientId ?? "") : ""),
  );
  const [title, setTitle] = useState(existing?.title ?? "");
  const [value, setValue] = useState(
    existing && existing.valueCents > 0 ? String(existing.valueCents / 100) : "",
  );
  const [nextFollowUp, setNextFollowUp] = useState(existing?.nextFollowUp ?? "");
  const [expectedCloseDate, setExpectedCloseDate] = useState(existing?.expectedCloseDate ?? "");
  const [ownerUserId, setOwnerUserId] = useState(existing?.ownerUserId ?? "");
  const [valueError, setValueError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [losing, setLosing] = useState(false);
  const [lostReason, setLostReason] = useState("");
  const closed = existing !== null && existing.status !== "open";

  useEffect(() => {
    let cancelled = false;
    void listMembers().then((res) => {
      if (!cancelled && res.ok) setMembers(res.data.members);
    });
    if (!existing && !fixedClientId) {
      void listCustomers().then((res) => {
        if (cancelled || !res.ok) return;
        setCustomers(
          res.data.customers
            .filter((c) => c.status !== "archived")
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      });
    }
    if (existing) {
      void listOpportunityHistory(existing.id).then((res) => {
        if (!cancelled) setHistory(res.ok ? res.data.history : []);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [existing, fixedClientId]);

  function checkValue(raw: string) {
    setValueError(parseAudInput(raw) === null ? "Enter an amount in dollars, like 2400." : null);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const cents = parseAudInput(value);
    if (cents === null) return checkValue(value);
    setSaving(true);
    setError(null);

    let resolvedClientId = clientId;
    if (!existing && !fixedClientId && customerMode === "new") {
      const bizName = leadBusiness.trim();
      if (!bizName) {
        setSaving(false);
        return setError("Enter the lead’s business or name.");
      }
      const cRes = await createCustomer({ name: bizName, status: "prospect" });
      if (!cRes.ok) {
        setSaving(false);
        return setError(`Lead wasn’t created. ${cRes.error}`);
      }
      resolvedClientId = cRes.data.customer.id;
      if (leadContactName.trim() || leadEmail.trim() || leadPhone.trim()) {
        await createContact({
          clientId: resolvedClientId,
          name: leadContactName.trim() || bizName,
          email: leadEmail.trim() || null,
          phone: leadPhone.trim() || null,
          isPrimary: true,
        });
      }
    }

    const fields = {
      title: title.trim() || (customerMode === "new" && leadBusiness.trim() ? `${leadBusiness.trim()} job` : ""),
      valueCents: cents,
      ownerUserId: ownerUserId || null,
      nextFollowUp: nextFollowUp || null,
      expectedCloseDate: expectedCloseDate || null,
    };
    const res = existing
      ? await updateOpportunity(existing.id, {
          ...fields,
          ...(stageId !== existing.stageId && !closed ? { stageId } : {}),
        })
      : await createOpportunity({
          ...fields,
          clientId: resolvedClientId,
          pipelineId: pipeline?.id ?? "",
          stageId,
        });
    setSaving(false);
    if (!res.ok) {
      setError(`The opportunity wasn’t ${existing ? "saved" : "added"}. ${res.error}`);
      return;
    }
    await onChanged(res.data.opportunity, existing ? (isAgency ? "Opportunity saved" : "Job saved") : isAgency ? "Lead added to pipeline" : "Job added");
  }

  async function setOutcome(status: "open" | "won" | "lost") {
    if (!existing) return;
    setSaving(true);
    setError(null);
    const res = await updateOpportunity(existing.id, {
      status,
      ...(status === "lost" ? { lostReason: lostReason.trim() || null } : {}),
    });
    setSaving(false);
    if (!res.ok) return setError(`The opportunity wasn’t changed. ${res.error}`);
    await onChanged(
      res.data.opportunity,
      status === "won"
        ? `${existing.title} marked as won`
        : status === "lost"
          ? `${existing.title} marked as lost`
          : `${existing.title} reopened`,
      { wonNow: status === "won" },
    );
  }

  return (
    <div className="stack">
      {existing && (
        <p className="panel-context">
          <Link to={`/app/customers/${existing.clientId}?tab=sales`}>{existing.customerName}</Link>
          {closed && (
            <>
              {" · "}
              {existing.status === "won" ? "Won" : "Lost"}
              {existing.closedAt ? ` ${formatDateTime(existing.closedAt)}` : ""}
              {existing.lostReason ? ` · ${existing.lostReason}` : ""}
            </>
          )}
        </p>
      )}

      <form className="form" onSubmit={(e) => void onSubmit(e)}>
        {!existing && !fixedClientId && (
          <>
            <SegmentedControl
              label="Customer type"
              value={customerMode}
              options={[
                { value: "new", label: "New customer" },
                { value: "existing", label: "Existing" },
              ]}
              onChange={setCustomerMode}
            />

            {customerMode === "new" ? (
              <>
                <Field label="Customer name">
                  <input
                    type="text"
                    required
                    maxLength={140}
                    autoFocus
                    value={leadBusiness}
                    onChange={(e) => setLeadBusiness(e.target.value)}
                    placeholder="Jordan Lee"
                  />
                </Field>
                {isAgency && (
                  <Field label="Contact name" hint="Optional — added as their primary contact for portal invites later.">
                    <input
                      type="text"
                      maxLength={120}
                      value={leadContactName}
                      onChange={(e) => setLeadContactName(e.target.value)}
                      placeholder="Jake Mitchell"
                    />
                  </Field>
                )}
                <div className="form__pair">
                  <Field label="Phone">
                    <input
                      type="tel"
                      maxLength={40}
                      value={leadPhone}
                      onChange={(e) => setLeadPhone(e.target.value)}
                      placeholder="0412 345 678"
                    />
                  </Field>
                  <Field label="Email">
                    <input
                      type="email"
                      maxLength={160}
                      value={leadEmail}
                      onChange={(e) => setLeadEmail(e.target.value)}
                      placeholder="jordan@email.com"
                    />
                  </Field>
                </div>
              </>
            ) : (
              <Field label="Customer">
                <select required value={clientId} onChange={(e) => setClientId(e.target.value)}>
                  <option value="">Choose a customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </>
        )}

        <Field label={isAgency ? "Opportunity / Project" : "Device / Job"}>
          <input
            type="text"
            required={existing !== null || customerMode === "existing"}
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={isAgency ? "Website rebuild" : "iPhone 15 screen repair"}
          />
        </Field>

        {!existing && pipelines.length > 1 && (
          <Field label="Pipeline">
            <select
              value={pipeline?.id ?? ""}
              onChange={(e) => {
                setPipelineId(e.target.value);
                setStageId(pipelines.find((p) => p.id === e.target.value)?.stages[0]?.id ?? "");
              }}
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}

        {!closed && (
          <Field label="Stage">
            <select value={stageId} onChange={(e) => setStageId(e.target.value)}>
              {pipeline?.stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
        )}

        <Field label="Value (AUD)" hint="Your best estimate. Leave empty if you don’t know yet.">
          <input
            type="text"
            inputMode="decimal"
            value={value}
            aria-invalid={valueError ? true : undefined}
            onChange={(e) => {
              setValue(e.target.value);
              if (valueError) checkValue(e.target.value);
            }}
            onBlur={(e) => checkValue(e.target.value)}
            placeholder="2400"
          />
          {valueError && <span className="field__error">{valueError}</span>}
        </Field>

        {!closed && (
          <Field label="Next follow-up">
            <input
              type="date"
              value={nextFollowUp}
              onChange={(e) => setNextFollowUp(e.target.value)}
            />
          </Field>
        )}
        <Field label="Expected close">
          <input
            type="date"
            value={expectedCloseDate}
            onChange={(e) => setExpectedCloseDate(e.target.value)}
          />
        </Field>
        <Field label="Owner">
          <select value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)}>
            <option value="">No one yet</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name || m.email}
              </option>
            ))}
          </select>
        </Field>

        {error && (
          <p className="form__error" role="alert">
            {error}
          </p>
        )}
        <div className="form__actions">
          <button type="submit" className="btn btn--primary" disabled={saving}>
            {saving ? "Saving…" : existing ? (isAgency ? "Save opportunity" : "Save job") : isAgency ? "Add opportunity" : "Add job"}
          </button>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>

      {existing && (
        <section className="outcome" aria-label="Outcome">
          <h3 className="settings__subtitle">Outcome</h3>
          {closed ? (
            <div className="form__actions">
              {existing.status === "won" && hasPortal && onLaunchPortal && (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => onLaunchPortal(existing)}
                >
                  Set up &amp; launch portal
                </button>
              )}
              <button
                type="button"
                className="btn btn--ghost"
                disabled={saving}
                onClick={() => void setOutcome("open")}
              >
                {isAgency ? "Reopen opportunity" : "Reopen job"}
              </button>
            </div>
          ) : losing ? (
            <div className="form">
              <Field label="Why was it lost?" hint="Optional, but useful later.">
                <textarea
                  rows={2}
                  maxLength={400}
                  value={lostReason}
                  autoFocus
                  onChange={(e) => setLostReason(e.target.value)}
                  placeholder="Went with someone cheaper"
                />
              </Field>
              <div className="form__actions">
                <button
                  type="button"
                  className="btn btn--danger"
                  disabled={saving}
                  onClick={() => void setOutcome("lost")}
                >
                  Mark as lost
                </button>
                <button type="button" className="btn btn--ghost" onClick={() => setLosing(false)}>
                  Back
                </button>
              </div>
            </div>
          ) : (
            <div className="form__actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={saving}
                onClick={() => void setOutcome("won")}
              >
                Mark as won
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={saving}
                onClick={() => setLosing(true)}
              >
                Mark as lost…
              </button>
            </div>
          )}
        </section>
      )}

      {existing && history && history.length > 0 && (
        <section aria-label="History">
          <h3 className="settings__subtitle">History</h3>
          <ol className="history">
            {history.map((h) => (
              <li key={h.id}>
                <span>{describeHistory(h)}</span>
                <span className="history__meta num">
                  {formatDateTime(h.createdAt)}
                  {h.actorName ? ` · ${h.actorName}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

/* ——— Pipeline page: board and table of the same opportunities ——— */

type TableView = "open" | "won" | "lost" | "all";
const TABLE_VIEWS: Array<{ key: TableView; label: string }> = [
  { key: "open", label: "Open" },
  { key: "won", label: "Won" },
  { key: "lost", label: "Lost" },
  { key: "all", label: "All" },
];

export function PipelinePage() {
  const { activeBusiness, notify } = useWorkspace();
  const hasPortal = activeBusiness.modules.includes("portal");
  const isAgency = hasPortal || activeBusiness.modules.includes("projects");
  const phone = useMediaQuery("(max-width: 767.98px)");
  const [params, setParams] = useSearchParams();
  const initialPipelineParam = params.get("pipeline") ?? undefined;
  const cachedPipelines = getViewCache<Pipeline[]>(activeBusiness.id, "jobs:pipelines") ?? null;
  const cachedInitialPipeline =
    cachedPipelines?.find((p) => p.id === initialPipelineParam) ?? cachedPipelines?.[0];
  const cachedInitialOpps = cachedInitialPipeline
    ? (getViewCache<Opportunity[]>(activeBusiness.id, `jobs:opps:${cachedInitialPipeline.id}`) ??
      getViewCache<Opportunity[]>(activeBusiness.id, "jobs:allOpps")?.filter(
        (o) => o.pipelineId === cachedInitialPipeline.id,
      ) ??
      null)
    : null;
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(cachedPipelines);
  const [opportunities, setOpportunities] = useState<Opportunity[] | null>(cachedInitialOpps);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const [launching, setLaunching] = useState<Opportunity | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [mobileStageId, setMobileStageId] = useState<string | null>(() =>
    cachedInitialPipeline
      ? (getViewCache<string>(activeBusiness.id, `jobs:mobileStage:${cachedInitialPipeline.id}`) ??
        null)
      : null,
  );
  const [page, setPage] = useState(1);
  const dragId = useRef<string | null>(null);

  const mode = params.get("view") === "table" ? "table" : "board";
  const tableView: TableView = TABLE_VIEWS.some((v) => v.key === params.get("show"))
    ? (params.get("show") as TableView)
    : "open";
  const pipeline = pipelines?.find((p) => p.id === params.get("pipeline")) ?? pipelines?.[0];
  const pipelineId = pipeline?.id;

  function patchParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  }

  const loadPipelines = useCallback(async () => {
    const res = await listPipelines();
    if (res.ok) {
      setPipelines(res.data.pipelines);
      setViewCache(activeBusiness.id, "jobs:pipelines", res.data.pipelines);
    } else setError(res.error);
  }, [activeBusiness.id]);

  const loadOpportunities = useCallback(
    async (targetPipelineId?: string, force = false) => {
      const pid = targetPipelineId ?? pipelineId;
      if (!pid) return;
      setError(null);
      const res = await fetchApiCached(
        activeBusiness.id,
        `jobs:opps:${pid}`,
        () => listOpportunities({ pipelineId: pid }),
        { force, map: (d) => d.opportunities },
      );
      if (res.ok) {
        setOpportunities(res.data.opportunities);
        setViewCache(activeBusiness.id, `jobs:opps:${pid}`, res.data.opportunities);
      } else setError(res.error);
    },
    [activeBusiness.id, pipelineId],
  );

  // Cold load in parallel so pipelines and opportunities arrive in one batch —
  // never flashing a premature default stage pill before counts resolve.
  useEffect(() => {
    let cancelled = false;
    const bid = activeBusiness.id;
    const oppsKey = initialPipelineParam ? `jobs:opps:${initialPipelineParam}` : "jobs:allOpps";
    void Promise.all([
      fetchApiCached(bid, "jobs:pipelines", listPipelines, { map: (d) => d.pipelines }),
      fetchApiCached(
        bid,
        oppsKey,
        () => listOpportunities(initialPipelineParam ? { pipelineId: initialPipelineParam } : {}),
        { map: (d) => d.opportunities },
      ),
    ]).then(([pRes, oRes]) => {
      if (cancelled) return;
      if (!pRes.ok) {
        setError(pRes.error);
        return;
      }
      const nextPipelines = pRes.data.pipelines;
      setViewCache(bid, "jobs:pipelines", nextPipelines);
      const active =
        nextPipelines.find((p) => p.id === initialPipelineParam) ?? nextPipelines[0];
      if (!oRes.ok) {
        setPipelines(nextPipelines);
        setError(oRes.error);
        return;
      }
      const filtered = active
        ? oRes.data.opportunities.filter((o) => o.pipelineId === active.id)
        : oRes.data.opportunities;
      if (active) {
        setViewCache(bid, `jobs:opps:${active.id}`, filtered);
        const savedStage = getViewCache<string>(bid, `jobs:mobileStage:${active.id}`);
        if (savedStage && active.stages.some((s) => s.id === savedStage)) {
          setMobileStageId(savedStage);
        }
      }
      setPipelines(nextPipelines);
      setOpportunities(filtered);
    });
    return () => {
      cancelled = true;
    };
  }, [activeBusiness.id, initialPipelineParam]);

  // Refresh when the user switches to a different pipeline without blanking to null.
  const prevPipelineIdRef = useRef<string | undefined>(cachedInitialPipeline?.id);
  useEffect(() => {
    if (!pipelineId || pipelineId === prevPipelineIdRef.current) return;
    prevPipelineIdRef.current = pipelineId;
    const cachedOpps = getViewCache<Opportunity[]>(activeBusiness.id, `jobs:opps:${pipelineId}`);
    if (cachedOpps) setOpportunities(cachedOpps);
    const savedStage = getViewCache<string>(activeBusiness.id, `jobs:mobileStage:${pipelineId}`);
    setMobileStageId(savedStage ?? null);
    void loadOpportunities(pipelineId);
  }, [activeBusiness.id, pipelineId, loadOpportunities]);

  // The New button in the top bar lands here with ?new=1, and ?customer= when
  // it was pressed on a customer's record.
  const wantsNew = params.get("new") === "1";
  const newForCustomer = params.get("customer");
  useEffect(() => {
    if (!wantsNew || !pipelineId) return;
    setPanel({
      mode: "create",
      pipelineId,
      ...(newForCustomer ? { suggestClientId: newForCustomer } : {}),
    });
    const next = new URLSearchParams(params);
    next.delete("new");
    next.delete("customer");
    setParams(next, { replace: true });
  }, [wantsNew, newForCustomer, pipelineId, params, setParams]);

  const matches = useCallback(
    (o: Opportunity) => {
      const q = query.trim().toLowerCase();
      return (
        q === "" ||
        o.title.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        (o.customerPriority ?? "").toLowerCase().includes(q)
      );
    },
    [query],
  );

  const open = useMemo(
    () => (opportunities ?? []).filter((o) => o.status === "open"),
    [opportunities],
  );
  const won = useMemo(
    () => (opportunities ?? []).filter((o) => o.status === "won"),
    [opportunities],
  );
  const activeMobileStage = useMemo(() => {
    if (!pipeline || pipeline.stages.length === 0 || opportunities === null) return null;
    if (mobileStageId && pipeline.stages.some((s) => s.id === mobileStageId)) return mobileStageId;
    const saved = getViewCache<string>(activeBusiness.id, `jobs:mobileStage:${pipeline.id}`);
    if (saved && pipeline.stages.some((s) => s.id === saved)) return saved;
    const firstWithOpen = pipeline.stages.find((s) => open.some((o) => o.stageId === s.id));
    return firstWithOpen?.id ?? pipeline.stages[0]!.id;
  }, [activeBusiness.id, pipeline, opportunities, mobileStageId, open]);

  const tableRows = useMemo(
    () =>
      (opportunities ?? [])
        .filter((o) => (tableView === "all" ? true : o.status === tableView))
        .filter(matches),
    [opportunities, tableView, matches],
  );
  useEffect(() => setPage(1), [query, tableView, mode]);
  const pageCount = Math.max(1, Math.ceil(tableRows.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);

  async function moveTo(opportunityId: string, stageId: string) {
    const target = opportunities?.find((o) => o.id === opportunityId);
    if (!target || target.stageId === stageId) return;
    // Show the move straight away; put it back if the server refuses.
    setOpportunities((list) => {
      const next = (list ?? []).map((o) => (o.id === opportunityId ? { ...o, stageId } : o));
      if (pipelineId) setViewCache(activeBusiness.id, `jobs:opps:${pipelineId}`, next);
      return next;
    });
    const res = await updateOpportunity(opportunityId, { stageId });
    if (!res.ok) {
      notify(`${target.title} wasn’t moved. ${res.error}`, "error");
      await loadOpportunities(undefined, true);
      return;
    }
    invalidateViewCache(activeBusiness.id, "jobs:allOpps");
    invalidateViewCache(activeBusiness.id, "overview:");
    invalidateViewCache(activeBusiness.id, "customers");
    invalidateViewCache(activeBusiness.id, `customer:${target.clientId}`);
    notify(`${target.title} moved to ${stageNameOf(pipeline, stageId)}`);
  }

  function onDrop(e: DragEvent, stageId: string) {
    e.preventDefault();
    setDragOver(null);
    const id = dragId.current ?? e.dataTransfer.getData("text/plain");
    dragId.current = null;
    if (id) void moveTo(id, stageId);
  }

  async function onPanelChanged(opp: Opportunity, message: string, opts?: { wonNow?: boolean }) {
    setPanel(null);
    notify(message);
    if (opts?.wonNow && hasPortal) {
      setLaunching(opp);
    }
    invalidateViewCache(activeBusiness.id, "jobs:allOpps");
    invalidateViewCache(activeBusiness.id, "overview:");
    invalidateViewCache(activeBusiness.id, "customers");
    invalidateViewCache(activeBusiness.id, `customer:${opp.clientId}`);
    await loadOpportunities(undefined, true);
  }

  const openTotal = sum(open);
  const wonTotal = sum(won);
  const ready = (pipelines !== null && opportunities !== null) || error !== null;

  return (
    <PageGate ready={ready}>
      <PageHeader
        title={isAgency ? "Pipeline" : "Jobs"}
        actions={
          pipeline && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setPanel({ mode: "create", pipelineId: pipeline.id })}
            >
              <Icon name="plus" />
              {isAgency ? "New lead" : "New job"}
            </button>
          )
        }
      />

      <div className="toolbar toolbar--spread">
        <label className="search">
          <Icon name="search" />
          <span className="visually-hidden">Search</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isAgency ? "Search pipeline…" : "Search jobs or customer…"}
            aria-label={isAgency ? "Search opportunities" : "Search jobs"}
          />
        </label>
        {pipelines && pipelines.length > 1 && (
          <label className="inline-select">
            <span className="inline-select__label">Pipeline</span>
            <select
              className="select-inline"
              value={pipeline?.id ?? ""}
              onChange={(e) => patchParams({ pipeline: e.target.value })}
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <SegmentedControl
          label="Layout"
          value={mode}
          options={[
            { value: "board", label: "Board" },
            { value: "table", label: "Table" },
          ]}
          onChange={(v) => patchParams({ view: v === "board" ? null : "table" })}
        />
      </div>

      <p className="pipeline-summary">
        <span>
          <strong className="num">{open.length}</strong> open
          {openTotal > 0 ? (
            <>
              {" · "}
              <strong className="num">{formatAud(openTotal)}</strong>
            </>
          ) : null}
          {mode === "board" && pipeline && pipeline.stages.length > 6 && (
            <span className="pipeline-summary__hint">
              {" · "}
              {pipeline.stages.length} stages · scroll →
            </span>
          )}
        </span>
        {wonTotal > 0 && (
          <span>
            <strong className="num">{formatAud(wonTotal)}</strong> won
          </span>
        )}
      </p>

      {error && (
        <div className="frame">
          <div className="frame__state">
            <p>The pipeline didn’t load. {error}</p>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void (pipelines ? loadOpportunities() : loadPipelines())}
            >
              Try again
            </button>
          </div>
        </div>
      )}

      {mode === "board" && pipeline && !error && phone && opportunities === null && (
        <section className="frame" aria-label="Loading jobs">
          <div className="frame__state">
            <span className="skeleton" style={{ width: "55%" }} />
          </div>
        </section>
      )}

      {mode === "board" && pipeline && !error && phone && opportunities !== null && (
        <div className="mobile-board">
          <div
            className={pipeline.stages.length > 6 ? "stage-pills stage-pills--dense" : "stage-pills"}
            role="tablist"
            aria-label="Stages"
          >
            {pipeline.stages.map((stage) => {
              const count = open.filter((o) => o.stageId === stage.id).length;
              const active = stage.id === activeMobileStage;
              return (
                <button
                  key={stage.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={active ? "stage-pill stage-pill--active" : "stage-pill"}
                  onClick={() => {
                    setMobileStageId(stage.id);
                    setViewCache(activeBusiness.id, `jobs:mobileStage:${pipeline.id}`, stage.id);
                  }}
                >
                  <span>{stage.name}</span>
                  <span className="stage-pill__count num">{count}</span>
                </button>
              );
            })}
          </div>

          {(() => {
            const stage = pipeline.stages.find((s) => s.id === activeMobileStage);
            if (!stage) return null;
            const inStage = open.filter((o) => o.stageId === stage.id).filter(matches);
            return (
              <section className="frame mobile-board__list" aria-label={stage.name}>
                {opportunities === null ? (
                  <div className="frame__state">
                    <span className="skeleton" style={{ width: "60%" }} />
                  </div>
                ) : inStage.length === 0 ? (
                  <div className="frame__state">
                    <p className="frame__state-title">Nothing in {stage.name}</p>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() =>
                        setPanel({ mode: "create", pipelineId: pipeline.id, stageId: stage.id })
                      }
                    >
                      <Icon name="plus" />
                      Add to {stage.name}
                    </button>
                  </div>
                ) : (
                  <ul className="rows">
                    {inStage.map((o) => {
                      const parsed = splitJobTitle(o.title);
                      return (
                        <li key={o.id} className="mobile-job-card">
                          <button
                            type="button"
                            className="mobile-job-card__main"
                            onClick={() => setPanel({ mode: "edit", opportunity: o })}
                          >
                            <span className="mobile-job-card__top">
                              {parsed.kind && <span className="job-strip__kind">{parsed.kind}</span>}
                              <span className="mobile-job-card__title">{parsed.title}</span>
                            </span>
                            <span className="mobile-job-card__sub">
                              <span>{o.customerName}</span>
                              {o.valueCents > 0 && (
                                <span className="num"> · {formatAud(o.valueCents)}</span>
                              )}
                            </span>
                            <FollowUp opportunity={o} />
                          </button>
                          <div className="mobile-job-card__foot">
                            <select
                              className="job-strip__stage"
                              aria-label={`Stage for ${parsed.title}`}
                              value={o.stageId}
                              onChange={(e) => void moveTo(o.id, e.target.value)}
                            >
                              {pipeline.stages.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                            <Link className="link-btn link-btn--sm" to={`/app/customers/${o.clientId}`}>
                              Customer
                            </Link>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })()}
        </div>
      )}

      {mode === "board" && pipeline && !error && !phone && (
        <div
          className={pipeline.stages.length > 6 ? "board board--dense" : "board"}
          role="list"
          aria-label={`${pipeline.name} stages`}
        >
          {pipeline.stages.map((stage) => {
            const inStage = open.filter((o) => o.stageId === stage.id);
            const shown = inStage.filter(matches);
            const stageTotal = sum(inStage);
            return (
              <section
                key={stage.id}
                role="listitem"
                className={dragOver === stage.id ? "column column--over" : "column"}
                aria-label={stage.name}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOver !== stage.id) setDragOver(stage.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(null);
                }}
                onDrop={(e) => onDrop(e, stage.id)}
              >
                <header className="column__head">
                  <h2 className="column__name" title={stage.name}>
                    {stage.name}
                  </h2>
                  <span className="column__count num">{inStage.length}</span>
                  {stageTotal > 0 && <span className="column__sum num">{formatAud(stageTotal)}</span>}
                </header>
                <div className="column__cards">
                  {opportunities === null && <span className="skeleton" style={{ width: "70%" }} />}
                  {shown.map((o) => {
                    const parsed = splitJobTitle(o.title);
                    return (
                      <button
                        key={o.id}
                        type="button"
                        className="card"
                        data-intel-focus={`opportunity:${o.id}`}
                        draggable
                        onDragStart={(e) => {
                          dragId.current = o.id;
                          e.dataTransfer.setData("text/plain", o.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => {
                          dragId.current = null;
                          setDragOver(null);
                        }}
                        onClick={() => setPanel({ mode: "edit", opportunity: o })}
                      >
                        {parsed.kind && <span className="job-strip__kind">{parsed.kind}</span>}
                        <span className="card__title">{parsed.title}</span>
                        <span className="card__customer">{o.customerName}</span>
                        {(o.customerPriority || o.valueCents > 0 || (o.status === "open" && o.nextFollowUp)) && (
                          <span className="card__foot">
                            {o.customerPriority && (
                              <span className="tag tag--priority">{o.customerPriority}</span>
                            )}
                            {o.valueCents > 0 && (
                              <span className="card__value num">{formatAud(o.valueCents)}</span>
                            )}
                            <FollowUp opportunity={o} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {opportunities !== null && inStage.length > 0 && shown.length === 0 && (
                    <p className="column__none">None match the search.</p>
                  )}
                </div>
                <button
                  type="button"
                  className="column__add"
                  onClick={() =>
                    setPanel({ mode: "create", pipelineId: pipeline.id, stageId: stage.id })
                  }
                >
                  <Icon name="plus" />
                  Add
                </button>
              </section>
            );
          })}
        </div>
      )}

      {mode === "table" && pipeline && !error && (
        <>
          <div className="views views--fit" role="tablist" aria-label="Which opportunities">
            {TABLE_VIEWS.map((v) => (
              <button
                key={v.key}
                type="button"
                role="tab"
                aria-selected={tableView === v.key}
                className={tableView === v.key ? "view view--active" : "view"}
                onClick={() => patchParams({ show: v.key === "open" ? null : v.key })}
              >
                {v.label}
                {opportunities !== null && (
                  <span className="view__count">
                    {v.key === "all"
                      ? opportunities.length
                      : opportunities.filter((o) => o.status === v.key).length}
                  </span>
                )}
              </button>
            ))}
          </div>
          <section className="frame" aria-label="Opportunities">
            <div className="frame__scroll">
              <table className="table table--cards jobs-table">
                <thead>
                  <tr>
                    <th scope="col">{isAgency ? "Opportunity" : "Job"}</th>
                    <th scope="col" className="col-wide">
                      Customer
                    </th>
                    <th scope="col">Stage</th>
                    <th scope="col" className="col-num">
                      Value
                    </th>
                    <th scope="col" className="col-wide">
                      Follow-up
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tableRows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((o) => {
                    const parsed = splitJobTitle(o.title);
                    return (
                      <tr key={o.id} className="table__row" data-intel-focus={`opportunity:${o.id}`}>
                        <th scope="row">
                          <button
                            type="button"
                            className="row-link row-link--btn"
                            onClick={() => setPanel({ mode: "edit", opportunity: o })}
                          >
                            {parsed.kind && <span className="job-strip__kind">{parsed.kind}</span>}
                            <span>{parsed.title}</span>
                            <Icon name="chevronRight" className="row-link__chev" />
                          </button>
                        </th>
                        <td className="col-wide">
                          <Link className="plain-link" to={`/app/customers/${o.clientId}?tab=sales`}>
                            {o.customerName}
                          </Link>
                          {o.customerPriority && (
                            <>
                              {" "}
                              <span className="tag tag--priority">{o.customerPriority}</span>
                            </>
                          )}
                        </td>
                        <td className="jobs-table__stage">
                          <OutcomeTag opportunity={o} pipeline={pipeline} />
                        </td>
                        <td className="col-num num jobs-table__value">
                          {o.valueCents > 0 ? formatAud(o.valueCents) : "–"}
                        </td>
                        <td className="col-wide">
                          {o.status === "open" && o.nextFollowUp ? (
                            <FollowUp opportunity={o} />
                          ) : (
                            <span className="muted">–</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {opportunities !== null && tableRows.length === 0 && (
              <div className="frame__state">
                <p className="frame__state-title">
                  {opportunities.length === 0 ? "No opportunities yet" : "Nothing in this view"}
                </p>
                <p>
                  {opportunities.length === 0
                    ? "Add the first one to start tracking a sale."
                    : "Try another view or clear the search."}
                </p>
              </div>
            )}
            <Pager total={tableRows.length} page={current} onPage={setPage} noun="opportunity" />
          </section>
        </>
      )}

      <SlideOver
        open={panel !== null}
        title={panel?.mode === "edit" ? panel.opportunity.title : "New lead"}
        onClose={() => setPanel(null)}
      >
        {panel && pipelines && (
          <OpportunityPanel
            key={panel.mode === "edit" ? panel.opportunity.id : `new-${panel.stageId ?? ""}`}
            target={panel}
            pipelines={pipelines}
            onChanged={onPanelChanged}
            onLaunchPortal={(opp) => {
              setPanel(null);
              setLaunching(opp);
            }}
            onClose={() => setPanel(null)}
          />
        )}
      </SlideOver>

      <SlideOver
        open={launching !== null}
        title={launching ? `Launch portal · ${launching.customerName}` : "Launch portal"}
        onClose={() => setLaunching(null)}
      >
        {launching && (
          <ClientLaunchWizard
            key={launching.id}
            customerId={launching.clientId}
            customerName={launching.customerName}
            dealTitle={launching.title}
            dealValueCents={launching.valueCents}
            fromWin
            onFinished={loadOpportunities}
            onClose={() => setLaunching(null)}
          />
        )}
      </SlideOver>
    </PageGate>
  );
}

/* ——— Sales tab on a customer record ——— */

export function CustomerSalesTab({
  customerId,
  customerName,
  onCount,
  onChanged,
  initialPipelines,
  initialOpportunities,
}: {
  customerId: string;
  customerName: string;
  onCount: (n: number) => void;
  onChanged?: () => void;
  initialPipelines?: Pipeline[] | null;
  initialOpportunities?: Opportunity[] | null;
}) {
  const { activeBusiness, notify } = useWorkspace();
  const hasPortal = activeBusiness.modules.includes("portal");
  const isAgency = hasPortal || activeBusiness.modules.includes("projects");
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(
    () =>
      (initialPipelines && initialPipelines.length > 0 ? initialPipelines : null) ??
      getViewCache<Pipeline[]>(activeBusiness.id, "jobs:pipelines") ??
      null,
  );
  const [opportunities, setOpportunities] = useState<Opportunity[] | null>(
    () =>
      initialOpportunities ??
      getViewCache<Opportunity[]>(activeBusiness.id, `customer:${customerId}:sales`) ??
      null,
  );
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const [launching, setLaunching] = useState<Opportunity | null>(null);

  useEffect(() => {
    if (initialPipelines && initialPipelines.length > 0) setPipelines(initialPipelines);
  }, [initialPipelines]);

  useEffect(() => {
    if (initialOpportunities) setOpportunities(initialOpportunities);
  }, [initialOpportunities]);

  const load = useCallback(async () => {
    setError(null);
    const [pipelinesRes, oppsRes] = await Promise.all([
      fetchApiCached(activeBusiness.id, "jobs:pipelines", listPipelines, {
        map: (d) => d.pipelines,
      }),
      listOpportunities({ customerId }),
    ]);
    if (!pipelinesRes.ok) return setError(pipelinesRes.error);
    if (!oppsRes.ok) return setError(oppsRes.error);
    setPipelines(pipelinesRes.data.pipelines);
    setOpportunities(oppsRes.data.opportunities);
    setViewCache(activeBusiness.id, `customer:${customerId}:sales`, oppsRes.data.opportunities);
    onCount(oppsRes.data.opportunities.filter((o) => o.status === "open").length);
  }, [activeBusiness.id, customerId, onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  const first = pipelines?.[0];

  return (
    <div className="stack">
      {first && (
        <div className="section-bar">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => setPanel({ mode: "create", pipelineId: first.id, clientId: customerId })}
          >
            <Icon name="plus" />
            {isAgency ? "New opportunity" : "New job"}
          </button>
        </div>
      )}

      <section className="frame" aria-label="Opportunities">
        {error && (
          <div className="frame__state">
            <p>Opportunities didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {opportunities === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {opportunities !== null && opportunities.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">{isAgency ? "No opportunities yet" : "No jobs yet"}</p>
            <p>Add a job to track repairs or quotes for {customerName}.</p>
          </div>
        )}
        {opportunities !== null && opportunities.length > 0 && (
          <ul className="rows">
            {opportunities.map((o) => {
              const parsed = splitJobTitle(o.title);
              return (
                <li key={o.id} data-intel-focus={`opportunity:${o.id}`}>
                  <button
                    type="button"
                    className="rows__link rows__link--opp"
                    onClick={() => setPanel({ mode: "edit", opportunity: o })}
                  >
                    <span className="rows__stack">
                      <span className="rows__name">
                        {parsed.kind && <span className="job-strip__kind">{parsed.kind}</span>}{" "}
                        {parsed.title}
                      </span>
                      <span className="rows__sub">
                        <FollowUp opportunity={o} />
                      </span>
                    </span>
                    <OutcomeTag
                      opportunity={o}
                      pipeline={pipelines?.find((p) => p.id === o.pipelineId)}
                    />
                    <span className="rows__date num">
                      {o.valueCents > 0 ? formatAud(o.valueCents) : "–"}
                    </span>
                    <Icon name="chevronRight" className="row-link__chev" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <SlideOver
        open={panel !== null}
        title={panel?.mode === "edit" ? panel.opportunity.title : "New opportunity"}
        onClose={() => setPanel(null)}
      >
        {panel && pipelines && (
          <OpportunityPanel
            key={panel.mode === "edit" ? panel.opportunity.id : "new"}
            target={panel}
            pipelines={pipelines}
            onChanged={async (opp, message, opts) => {
              setPanel(null);
              notify(message);
              if (opts?.wonNow && hasPortal) setLaunching(opp);
              await load();
              onChanged?.();
            }}
            onLaunchPortal={(opp) => {
              setPanel(null);
              setLaunching(opp);
            }}
            onClose={() => setPanel(null)}
          />
        )}
      </SlideOver>

      <SlideOver
        open={launching !== null}
        title={launching ? `Launch portal · ${launching.customerName}` : "Launch portal"}
        onClose={() => setLaunching(null)}
      >
        {launching && (
          <ClientLaunchWizard
            key={launching.id}
            customerId={launching.clientId}
            customerName={launching.customerName}
            dealTitle={launching.title}
            dealValueCents={launching.valueCents}
            fromWin
            onFinished={load}
            onClose={() => setLaunching(null)}
          />
        )}
      </SlideOver>
    </div>
  );
}
