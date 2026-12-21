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
import { useWorkspace } from "./AppLayout";
import { ClientLaunchWizard } from "./ClientLaunchWizard";
import {
  Field,
  Icon,
  PAGE_SIZE,
  PageHeader,
  Pager,
  SlideOver,
  formatDateTime,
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
      title: title.trim() || (customerMode === "new" && leadBusiness.trim() ? `${leadBusiness.trim()} website` : ""),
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
    await onChanged(res.data.opportunity, existing ? "Opportunity saved" : "Lead added to pipeline");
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
            <div className="views views--inline" role="group" aria-label="Lead or existing customer">
              <button
                type="button"
                className={customerMode === "new" ? "view view--active" : "view"}
                onClick={() => setCustomerMode("new")}
              >
                New lead
              </button>
              <button
                type="button"
                className={customerMode === "existing" ? "view view--active" : "view"}
                onClick={() => setCustomerMode("existing")}
              >
                Existing customer
              </button>
            </div>

            {customerMode === "new" ? (
              <>
                <Field label="Business / Lead name">
                  <input
                    type="text"
                    required
                    maxLength={140}
                    autoFocus
                    value={leadBusiness}
                    onChange={(e) => setLeadBusiness(e.target.value)}
                    placeholder="Bayside Plumbing"
                  />
                </Field>
                <Field label="Contact name" hint="Optional — added as their primary contact for portal invites later.">
                  <input
                    type="text"
                    maxLength={120}
                    value={leadContactName}
                    onChange={(e) => setLeadContactName(e.target.value)}
                    placeholder="Jake Mitchell"
                  />
                </Field>
                <div className="form__pair">
                  <Field label="Email">
                    <input
                      type="email"
                      maxLength={160}
                      value={leadEmail}
                      onChange={(e) => setLeadEmail(e.target.value)}
                      placeholder="jake@bayside.com.au"
                    />
                  </Field>
                  <Field label="Phone">
                    <input
                      type="tel"
                      maxLength={40}
                      value={leadPhone}
                      onChange={(e) => setLeadPhone(e.target.value)}
                      placeholder="0412 345 678"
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

        <Field label="Opportunity / Project">
          <input
            type="text"
            required={existing !== null || customerMode === "existing"}
            maxLength={160}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={leadBusiness.trim() ? `${leadBusiness.trim()} website` : "Website rebuild"}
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
            {saving ? "Saving…" : existing ? "Save opportunity" : "Add opportunity"}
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
              {existing.status === "won" && onLaunchPortal && (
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
                Reopen opportunity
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
  const [params, setParams] = useSearchParams();
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(null);
  const [opportunities, setOpportunities] = useState<Opportunity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const [launching, setLaunching] = useState<Opportunity | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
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
    if (res.ok) setPipelines(res.data.pipelines);
    else setError(res.error);
  }, []);

  const loadOpportunities = useCallback(async () => {
    if (!pipelineId) return;
    setError(null);
    const res = await listOpportunities({ pipelineId });
    if (res.ok) setOpportunities(res.data.opportunities);
    else setError(res.error);
  }, [pipelineId]);

  useEffect(() => {
    void loadPipelines();
  }, [loadPipelines]);

  useEffect(() => {
    setOpportunities(null);
    void loadOpportunities();
  }, [loadOpportunities]);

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
    setOpportunities((list) =>
      (list ?? []).map((o) => (o.id === opportunityId ? { ...o, stageId } : o)),
    );
    const res = await updateOpportunity(opportunityId, { stageId });
    if (!res.ok) {
      notify(`${target.title} wasn’t moved. ${res.error}`, "error");
      await loadOpportunities();
      return;
    }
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
    if (opts?.wonNow) {
      setLaunching(opp);
    }
    await loadOpportunities();
  }

  return (
    <>
      <PageHeader
        title="Pipeline"
        actions={
          pipeline && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setPanel({ mode: "create", pipelineId: pipeline.id })}
            >
              <Icon name="plus" />
              New lead
            </button>
          )
        }
      />

      <div className="toolbar toolbar--spread">
        <label className="search">
          <Icon name="search" />
          <span className="visually-hidden">Search pipeline</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pipeline…"
            aria-label="Search opportunities"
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
        <div className="views views--inline" role="group" aria-label="Layout">
          <button
            type="button"
            aria-pressed={mode === "board"}
            className={mode === "board" ? "view view--active" : "view"}
            onClick={() => patchParams({ view: null })}
          >
            Board
          </button>
          <button
            type="button"
            aria-pressed={mode === "table"}
            className={mode === "table" ? "view view--active" : "view"}
            onClick={() => patchParams({ view: "table" })}
          >
            Table
          </button>
        </div>
      </div>

      <p className="pipeline-summary">
        <span>
          <strong className="num">{formatAud(sum(open))}</strong> open across{" "}
          <span className="num">{open.length}</span>{" "}
          {open.length === 1 ? "opportunity" : "opportunities"}
        </span>
        <span>
          <strong className="num">{formatAud(sum(won))}</strong> won
        </span>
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

      {mode === "board" && pipeline && !error && (
        <div className="board" role="list" aria-label={`${pipeline.name} stages`}>
          {pipeline.stages.map((stage) => {
            const inStage = open.filter((o) => o.stageId === stage.id);
            const shown = inStage.filter(matches);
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
                  <h2 className="column__name">{stage.name}</h2>
                  <span className="column__count num">{inStage.length}</span>
                  <span className="column__sum num">{formatAud(sum(inStage))}</span>
                </header>
                <div className="column__cards">
                  {opportunities === null && <span className="skeleton" style={{ width: "70%" }} />}
                  {shown.map((o) => (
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
                      <span className="card__title">{o.title}</span>
                      <span className="card__customer">{o.customerName}</span>
                      <span className="card__foot">
                        {o.customerPriority ? (
                          <span className="tag tag--priority">{o.customerPriority}</span>
                        ) : (
                          <span className="card__value num">
                            {o.valueCents > 0 ? formatAud(o.valueCents) : "No value yet"}
                          </span>
                        )}
                        {o.customerPriority && o.valueCents > 0 && (
                          <span className="card__value num">{formatAud(o.valueCents)}</span>
                        )}
                        <FollowUp opportunity={o} />
                      </span>
                    </button>
                  ))}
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
                  Add to {stage.name}
                </button>
              </section>
            );
          })}
        </div>
      )}

      {mode === "table" && pipeline && !error && (
        <>
          <div className="views" role="tablist" aria-label="Which opportunities">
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
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Opportunity</th>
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
                  {tableRows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((o) => (
                    <tr key={o.id} className="table__row" data-intel-focus={`opportunity:${o.id}`}>
                      <th scope="row">
                        <button
                          type="button"
                          className="row-link row-link--btn"
                          onClick={() => setPanel({ mode: "edit", opportunity: o })}
                        >
                          {o.title}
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
                      <td>
                        <OutcomeTag opportunity={o} pipeline={pipeline} />
                      </td>
                      <td className="col-num num">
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
                  ))}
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
    </>
  );
}

/* ——— Sales tab on a customer record ——— */

export function CustomerSalesTab({
  customerId,
  customerName,
  onCount,
}: {
  customerId: string;
  customerName: string;
  onCount: (n: number) => void;
}) {
  const { notify } = useWorkspace();
  const [pipelines, setPipelines] = useState<Pipeline[] | null>(null);
  const [opportunities, setOpportunities] = useState<Opportunity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<PanelTarget | null>(null);
  const [launching, setLaunching] = useState<Opportunity | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const [pipelinesRes, oppsRes] = await Promise.all([
      listPipelines(),
      listOpportunities({ customerId }),
    ]);
    if (!pipelinesRes.ok) return setError(pipelinesRes.error);
    if (!oppsRes.ok) return setError(oppsRes.error);
    setPipelines(pipelinesRes.data.pipelines);
    setOpportunities(oppsRes.data.opportunities);
    onCount(oppsRes.data.opportunities.filter((o) => o.status === "open").length);
  }, [customerId, onCount]);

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
            className="btn btn--primary"
            onClick={() => setPanel({ mode: "create", pipelineId: first.id, clientId: customerId })}
          >
            <Icon name="plus" />
            New opportunity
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
            <p className="frame__state-title">No opportunities yet</p>
            <p>Add one when there’s something to sell to {customerName}.</p>
          </div>
        )}
        {opportunities !== null && opportunities.length > 0 && (
          <ul className="rows">
            {opportunities.map((o) => (
              <li key={o.id} data-intel-focus={`opportunity:${o.id}`}>
                <button
                  type="button"
                  className="rows__link rows__link--opp"
                  onClick={() => setPanel({ mode: "edit", opportunity: o })}
                >
                  <span className="rows__stack">
                    <span className="rows__name">{o.title}</span>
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
            ))}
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
              if (opts?.wonNow) setLaunching(opp);
              await load();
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
