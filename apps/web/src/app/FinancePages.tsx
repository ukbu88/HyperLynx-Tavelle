import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  DEFAULT_CATEGORIES,
  FREQUENCY_LABEL,
  addMonths,
  formatAud,
  gstPortion,
  monthOf,
  monthRange,
  monthlyEquivalentCents,
  parseAudInput,
  type Customer,
  type Direction,
  type FinanceEntry,
  type FinanceSummary,
  type Frequency,
  type Project,
  type Recurring,
} from "@tavelle/contracts";
import {
  createFinanceEntry,
  createRecurring,
  getFinanceSummary,
  listCustomers,
  listFinanceEntries,
  listProjects,
  listRecurring,
  recordRecurring,
  removeFinanceEntry,
  removeRecurring,
  updateFinanceEntry,
  updateRecurring,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, invalidateViewCache, setViewCache } from "../lib/view-cache";
import { formatDay, todayIso } from "../lib/dates";
import { ConfirmDialog, Field, Icon, PageHeader, SlideOver } from "./ui";
import { PageGate } from "./PageGate";

const MONTH_LABEL = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric" });
const FREQUENCIES = Object.keys(FREQUENCY_LABEL) as Frequency[];

function monthLabel(month: string) {
  return MONTH_LABEL.format(new Date(`${month}-01T00:00:00`));
}

/** "+$2,200" for money in, "−$110" for money out. */
function signed(direction: Direction, cents: number) {
  return `${direction === "in" ? "+" : "−"}${formatAud(cents)}`;
}

type EntryTarget = { mode: "create" } | { mode: "edit"; entry: FinanceEntry };
type RecurringTarget = { mode: "create" } | { mode: "edit"; item: Recurring };

/** The whole business's money. Owners and admins only; the server enforces it too. */
export function FinancePage() {
  const { activeBusiness, canManage, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const today = todayIso();
  const thisMonth = monthOf(today);
  const month = /^\d{4}-\d{2}$/.test(params.get("month") ?? "") ? params.get("month")! : thisMonth;
  const view = params.get("show") === "recurring" ? "recurring" : "entries";
  const hasProjects = activeBusiness.modules.includes("projects");

  const entriesKey = `finance:entries:${month}`;
  const restKey = `finance:rest:${today}`;
  const cachedEntries = getViewCache<FinanceEntry[]>(activeBusiness.id, entriesKey);
  const cachedRest = getViewCache<{ recurring: Recurring[]; summary: FinanceSummary | null }>(
    activeBusiness.id,
    restKey,
  );

  const [entries, setEntries] = useState<FinanceEntry[] | null>(cachedEntries ?? null);
  const [recurring, setRecurring] = useState<Recurring[] | null>(cachedRest?.recurring ?? null);
  const [summary, setSummary] = useState<FinanceSummary | null>(cachedRest?.summary ?? null);
  const [error, setError] = useState<string | null>(null);
  const [entryPanel, setEntryPanel] = useState<EntryTarget | null>(null);
  const [recurringPanel, setRecurringPanel] = useState<RecurringTarget | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  function patchParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  }

  const loadEntries = useCallback(
    async (force = false) => {
      const cached = getViewCache<FinanceEntry[]>(activeBusiness.id, entriesKey);
      if (!force && cached) setEntries(cached);
      const res = await fetchApiCached(
        activeBusiness.id,
        entriesKey,
        () => listFinanceEntries(monthRange(month)),
        { force, map: (d) => d.entries },
      );
      if (res.ok) {
        setEntries(res.data.entries);
        setViewCache(activeBusiness.id, entriesKey, res.data.entries);
      } else setError(res.error);
    },
    [activeBusiness.id, entriesKey, month],
  );

  const loadRest = useCallback(
    async (force = false) => {
      const [recurringRes, summaryRes] = await Promise.all([
        fetchApiCached(activeBusiness.id, `${restKey}:recurring`, listRecurring, {
          force,
          map: (d) => d.recurring,
        }),
        fetchApiCached(activeBusiness.id, `${restKey}:summary`, () => getFinanceSummary(today), {
          force,
          map: (d) => d.summary,
        }),
      ]);
      const nextRecurring = recurringRes.ok ? recurringRes.data.recurring : null;
      const nextSummary = summaryRes.ok ? summaryRes.data.summary : null;
      if (nextRecurring) setRecurring(nextRecurring);
      else if (!recurringRes.ok) setError(recurringRes.error);
      if (nextSummary) setSummary(nextSummary);
      if (nextRecurring || nextSummary) {
        setViewCache(activeBusiness.id, restKey, {
          recurring: nextRecurring ?? recurring ?? [],
          summary: nextSummary ?? summary ?? null,
        });
      }
    },
    [activeBusiness.id, restKey, today],
  );

  useEffect(() => {
    if (!canManage) return;
    setError(null);
    void loadEntries();
  }, [canManage, loadEntries]);

  useEffect(() => {
    if (canManage) void loadRest();
  }, [canManage, loadRest]);

  // The New button in the top bar lands here with ?new=1.
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (!wantsNew) return;
    setEntryPanel({ mode: "create" });
    const next = new URLSearchParams(params);
    next.delete("new");
    setParams(next, { replace: true });
  }, [wantsNew, params, setParams]);

  const totals = useMemo(() => {
    let inCents = 0;
    let outCents = 0;
    for (const e of entries ?? []) {
      if (e.direction === "in") inCents += e.amountCents;
      else outCents += e.amountCents;
    }
    return { inCents, outCents };
  }, [entries]);

  async function reloadAll() {
    invalidateViewCache(activeBusiness.id, "overview:");
    await Promise.all([loadEntries(true), loadRest(true)]);
  }

  async function record(item: Recurring) {
    setBusyId(item.id);
    const res = await recordRecurring(item.id, { date: today });
    setBusyId(null);
    if (!res.ok) return notify(`${item.name} wasn’t recorded. ${res.error}`, "error");
    notify(`${item.name} recorded. Next due ${formatDay(res.data.nextDue)}.`);
    await reloadAll();
  }

  if (!canManage) {
    return (
      <>
        <PageHeader title="Finances" />
        <div className="frame">
          <div className="frame__state">
            <p className="frame__state-title">Finances are for owners and admins</p>
            <p>Ask an owner of this organisation if you need to see them.</p>
          </div>
        </div>
      </>
    );
  }

  const net = totals.inCents - totals.outCents;
  const gstNet = summary ? summary.gst.collectedCents - summary.gst.paidCents : 0;
  const due = summary?.due ?? [];
  const categories = [...new Set((entries ?? []).map((e) => e.category))];

  const ready = (entries !== null && recurring !== null) || error !== null;

  return (
    <PageGate ready={ready}>
      <PageHeader
        title="Finances"
        actions={
          <>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setRecurringPanel({ mode: "create" })}
            >
              Add recurring item
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => setEntryPanel({ mode: "create" })}
            >
              <Icon name="plus" />
              Add entry
            </button>
          </>
        }
      />

      <div className="period" role="group" aria-label="Month">
        <button
          type="button"
          className="icon-btn"
          aria-label="Previous month"
          onClick={() => patchParams({ month: monthOf(addMonths(`${month}-01`, -1)) })}
        >
          <Icon name="chevronRight" style={{ transform: "rotate(180deg)" }} />
        </button>
        <span className="period__label">{monthLabel(month)}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label="Next month"
          onClick={() => patchParams({ month: monthOf(addMonths(`${month}-01`, 1)) })}
        >
          <Icon name="chevronRight" />
        </button>
        {month !== thisMonth && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => patchParams({ month: null })}
          >
            Back to this month
          </button>
        )}
      </div>

      <dl className="kpis kpis--4">
        <div className="kpi">
          <dt>Money in</dt>
          <dd className="num">{entries ? formatAud(totals.inCents) : "–"}</dd>
        </div>
        <div className="kpi">
          <dt>Money out</dt>
          <dd className="num">{entries ? formatAud(totals.outCents) : "–"}</dd>
        </div>
        <div className="kpi">
          <dt>{net < 0 ? "Short by" : "Left over"}</dt>
          <dd className={net < 0 ? "num kpi__neg" : "num"}>
            {entries ? formatAud(Math.abs(net)) : "–"}
          </dd>
        </div>
        <div className="kpi">
          <dt>
            {gstNet < 0 ? "GST to claim back" : "GST to pay"}
            {summary ? ` · ${summary.gst.label}` : ""}
          </dt>
          <dd className="num">{summary ? formatAud(Math.abs(gstNet)) : "–"}</dd>
          {summary && (
            <dd className="kpi__sub num">
              {formatAud(summary.gst.collectedCents)} collected, {formatAud(summary.gst.paidCents)}{" "}
              paid
            </dd>
          )}
        </div>
      </dl>

      <div className="views" role="tablist" aria-label="Finances">
        <button
          type="button"
          role="tab"
          aria-selected={view === "entries"}
          className={view === "entries" ? "view view--active" : "view"}
          onClick={() => patchParams({ show: null })}
        >
          Entries
          {entries && <span className="view__count">{entries.length}</span>}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "recurring"}
          className={view === "recurring" ? "view view--active" : "view"}
          onClick={() => patchParams({ show: "recurring" })}
        >
          Recurring
          {due.length > 0 && <span className="view__count view__count--alert">{due.length} due</span>}
        </button>
      </div>

      {error && (
        <div className="frame">
          <div className="frame__state">
            <p>Finances didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void reloadAll()}>
              Try again
            </button>
          </div>
        </div>
      )}

      {view === "entries" && !error && (
        <section className="frame" aria-label={`Entries for ${monthLabel(month)}`}>
          <div className="frame__scroll">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">What</th>
                  <th scope="col" className="col-wide">
                    Category
                  </th>
                  <th scope="col" className="col-num">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {entries === null && (
                  <tr>
                    <td colSpan={4}>
                      <span className="skeleton" style={{ width: "40%" }} />
                    </td>
                  </tr>
                )}
                {entries?.map((e) => (
                  <tr key={e.id} className="table__row">
                    <td className="num money__date">{formatDay(e.date)}</td>
                    <th scope="row">
                      <button
                        type="button"
                        className="row-link row-link--btn"
                        onClick={() => setEntryPanel({ mode: "edit", entry: e })}
                      >
                        {e.description || e.category}
                        <Icon name="chevronRight" className="row-link__chev" />
                      </button>
                      {(e.customerName || e.projectName) && (
                        <span className="money__for">
                          {[e.customerName, e.projectName].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </th>
                    <td className="col-wide">
                      <span className="tag">{e.category}</span>
                    </td>
                    <td className={`col-num num money money--${e.direction}`}>
                      {signed(e.direction, e.amountCents)}
                      {e.gstCents > 0 && (
                        <span className="money__gst">incl. {formatAud(e.gstCents)} GST</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {entries !== null && entries.length === 0 && (
            <div className="frame__state">
              <p className="frame__state-title">Nothing recorded for {monthLabel(month)}</p>
              <p>Add money that came in or went out, or record a recurring item when it falls due.</p>
            </div>
          )}
        </section>
      )}

      {view === "recurring" && !error && (
        <div className="stack stack--sections">
          {due.length > 0 && (
            <section className="frame frame--attention" aria-labelledby="due-heading">
              <div className="frame__head">
                <h2 id="due-heading" className="frame__title">
                  Due now or in the next two weeks
                </h2>
              </div>
              <ul className="rows">
                {due.map((item) => (
                  <li key={item.id} className="due">
                    <span className="rows__stack">
                      <span className="rows__name">{item.name}</span>
                      <span className="rows__sub">
                        {item.nextDue < today ? "Overdue · was due " : "Due "}
                        {formatDay(item.nextDue)}
                        {item.customerName ? ` · ${item.customerName}` : ""}
                      </span>
                    </span>
                    <span className={`num money money--${item.direction}`}>
                      {signed(item.direction, item.amountCents)}
                    </span>
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      disabled={busyId === item.id}
                      onClick={() => void record(item)}
                    >
                      {busyId === item.id
                        ? "Recording…"
                        : item.direction === "in"
                          ? "Record as received"
                          : "Record as paid"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="frame" aria-label="Recurring items">
            <div className="frame__scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col" className="col-wide">
                      How often
                    </th>
                    <th scope="col">Next due</th>
                    <th scope="col" className="col-num">
                      Amount
                    </th>
                    <th scope="col" className="col-num col-wide">
                      Per month
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {recurring === null && (
                    <tr>
                      <td colSpan={5}>
                        <span className="skeleton" style={{ width: "40%" }} />
                      </td>
                    </tr>
                  )}
                  {recurring?.map((item) => (
                    <tr key={item.id} className="table__row">
                      <th scope="row">
                        <button
                          type="button"
                          className="row-link row-link--btn"
                          onClick={() => setRecurringPanel({ mode: "edit", item })}
                        >
                          {item.name}
                          <Icon name="chevronRight" className="row-link__chev" />
                        </button>
                        {item.customerName && <span className="money__for">{item.customerName}</span>}
                      </th>
                      <td className="col-wide">{FREQUENCY_LABEL[item.frequency]}</td>
                      <td className="num">
                        {item.active ? formatDay(item.nextDue) : <span className="tag">Paused</span>}
                      </td>
                      <td className={`col-num num money money--${item.direction}`}>
                        {signed(item.direction, item.amountCents)}
                      </td>
                      <td className="col-num col-wide num">
                        {item.active
                          ? formatAud(monthlyEquivalentCents(item.amountCents, item.frequency))
                          : "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {recurring !== null && recurring.length === 0 && (
              <div className="frame__state">
                <p className="frame__state-title">No recurring items yet</p>
                <p>
                  Add retainers coming in and regular costs going out. Each one shows up here
                  when it’s due, ready to record with one click.
                </p>
              </div>
            )}
            {summary && recurring !== null && recurring.length > 0 && (
              <p className="frame__foot num">
                {formatAud(summary.recurring.monthlyInCents)} in and{" "}
                {formatAud(summary.recurring.monthlyOutCents)} out each month, on average.
              </p>
            )}
          </section>
        </div>
      )}

      <SlideOver
        open={entryPanel !== null}
        title={entryPanel?.mode === "edit" ? "Edit entry" : "Add entry"}
        onClose={() => setEntryPanel(null)}
      >
        {entryPanel && (
          <EntryForm
            key={entryPanel.mode === "edit" ? entryPanel.entry.id : "new"}
            target={entryPanel}
            defaultDate={month === thisMonth ? today : monthRange(month).from}
            knownCategories={categories}
            hasProjects={hasProjects}
            onClose={() => setEntryPanel(null)}
            onChanged={async (message) => {
              setEntryPanel(null);
              notify(message);
              await reloadAll();
            }}
          />
        )}
      </SlideOver>

      <SlideOver
        open={recurringPanel !== null}
        title={recurringPanel?.mode === "edit" ? recurringPanel.item.name : "Add recurring item"}
        onClose={() => setRecurringPanel(null)}
      >
        {recurringPanel && (
          <RecurringForm
            key={recurringPanel.mode === "edit" ? recurringPanel.item.id : "new"}
            target={recurringPanel}
            today={today}
            onClose={() => setRecurringPanel(null)}
            onChanged={async (message) => {
              setRecurringPanel(null);
              notify(message);
              await reloadAll();
            }}
          />
        )}
      </SlideOver>
    </PageGate>
  );
}

/* ——— Shared form pieces ——— */

function DirectionPicker({
  value,
  onChange,
}: {
  value: Direction;
  onChange: (next: Direction) => void;
}) {
  return (
    <div className="views views--inline" role="group" aria-label="Money in or out">
      {(["in", "out"] as const).map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={value === d}
          className={value === d ? "view view--active" : "view"}
          onClick={() => onChange(d)}
        >
          {d === "in" ? "Money in" : "Money out"}
        </button>
      ))}
    </div>
  );
}

function useCustomers() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  useEffect(() => {
    let cancelled = false;
    void listCustomers().then((res) => {
      if (cancelled || !res.ok) return;
      setCustomers(
        res.data.customers
          .filter((c) => c.status !== "archived")
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return customers;
}

/** Amount as typed, and what it comes to in cents once it is a real amount above zero. */
function useAmount(initialCents: number | undefined) {
  const [text, setText] = useState(initialCents ? String(initialCents / 100) : "");
  const cents = parseAudInput(text);
  return { text, setText, cents: cents && cents > 0 ? cents : null };
}

/* ——— One entry ——— */

function EntryForm({
  target,
  defaultDate,
  knownCategories,
  hasProjects,
  onClose,
  onChanged,
}: {
  target: EntryTarget;
  defaultDate: string;
  knownCategories: string[];
  hasProjects: boolean;
  onClose: () => void;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const existing = target.mode === "edit" ? target.entry : null;
  const customers = useCustomers();
  const [projects, setProjects] = useState<Project[]>([]);
  const [direction, setDirection] = useState<Direction>(existing?.direction ?? "out");
  const amount = useAmount(existing?.amountCents);
  const [gstIncluded, setGstIncluded] = useState(existing ? existing.gstCents > 0 : true);
  const [date, setDate] = useState(existing?.date ?? defaultDate);
  const [category, setCategory] = useState(existing?.category ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [customerId, setCustomerId] = useState(existing?.clientId ?? "");
  const [projectId, setProjectId] = useState(existing?.projectId ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    if (!hasProjects) return;
    let cancelled = false;
    void listProjects().then((res) => {
      if (!cancelled && res.ok) setProjects(res.data.projects);
    });
    return () => {
      cancelled = true;
    };
  }, [hasProjects]);

  const suggestions = [...new Set([...DEFAULT_CATEGORIES[direction], ...knownCategories])];
  const projectChoices = customerId ? projects.filter((p) => p.clientId === customerId) : projects;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (amount.cents === null) return setError("Enter an amount above zero, such as 110 or 110.50.");
    setSaving(true);
    setError(null);
    const input = {
      date,
      direction,
      amountCents: amount.cents,
      gstIncluded,
      category: category.trim(),
      description: description.trim(),
      customerId: customerId || null,
      projectId: projectId || null,
    };
    const res = existing
      ? await updateFinanceEntry(existing.id, input)
      : await createFinanceEntry(input);
    setSaving(false);
    if (!res.ok) return setError(`The entry wasn’t saved. ${res.error}`);
    await onChanged(existing ? "Entry saved" : "Entry added");
  }

  async function confirmRemove() {
    if (!existing) return;
    setSaving(true);
    const res = await removeFinanceEntry(existing.id);
    setSaving(false);
    setRemoving(false);
    if (!res.ok) return setError(`The entry wasn’t removed. ${res.error}`);
    await onChanged("Entry removed");
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <DirectionPicker value={direction} onChange={setDirection} />
      <Field label="Amount" hint="In dollars, the full amount.">
        <input
          type="text"
          inputMode="decimal"
          required
          autoComplete="off"
          value={amount.text}
          onChange={(e) => amount.setText(e.target.value)}
          placeholder="110.00"
        />
      </Field>
      <label className="check">
        <input
          type="checkbox"
          checked={gstIncluded}
          onChange={(e) => setGstIncluded(e.target.checked)}
        />
        <span>
          Includes GST
          {gstIncluded && amount.cents !== null
            ? ` (${formatAud(gstPortion(amount.cents, true))} of it)`
            : ""}
        </span>
      </label>
      <Field label="Date">
        <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Category" hint="Pick one or type your own.">
        <input
          type="text"
          required
          maxLength={60}
          autoComplete="off"
          list="finance-categories"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <datalist id="finance-categories">
          {suggestions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </Field>
      <Field label="What it was for" hint="Optional.">
        <input
          type="text"
          maxLength={300}
          autoComplete="off"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={direction === "in" ? "Deposit for website rebuild" : "Figma subscription"}
        />
      </Field>

      <fieldset className="form__group">
        <legend>Tie it to a customer</legend>
        <Field label="Customer" hint="Optional. Shows what each customer brings in and costs.">
          <select
            value={customerId}
            onChange={(e) => {
              setCustomerId(e.target.value);
              setProjectId("");
            }}
          >
            <option value="">No customer</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        {hasProjects && projectChoices.length > 0 && (
          <Field label="Project" hint="Optional.">
            <select
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                const p = projects.find((x) => x.id === e.target.value);
                if (p) setCustomerId(p.clientId);
              }}
            >
              <option value="">No project</option>
              {projectChoices.map((p) => (
                <option key={p.id} value={p.id}>
                  {customerId ? p.name : `${p.name} · ${p.customerName}`}
                </option>
              ))}
            </select>
          </Field>
        )}
      </fieldset>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Saving…" : existing ? "Save entry" : "Add entry"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
        {existing && (
          <button
            type="button"
            className="btn btn--danger-ghost form__actions-end"
            disabled={saving}
            onClick={() => setRemoving(true)}
          >
            Remove entry
          </button>
        )}
      </div>

      <ConfirmDialog
        open={removing}
        title="Remove this entry?"
        body={<p>It comes out of the totals for its month and its GST quarter. This can’t be undone.</p>}
        confirmLabel="Remove entry"
        busy={saving}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(false)}
      />
    </form>
  );
}

/* ——— One recurring item ——— */

function RecurringForm({
  target,
  today,
  onClose,
  onChanged,
}: {
  target: RecurringTarget;
  today: string;
  onClose: () => void;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const existing = target.mode === "edit" ? target.item : null;
  const customers = useCustomers();
  const [name, setName] = useState(existing?.name ?? "");
  const [direction, setDirection] = useState<Direction>(existing?.direction ?? "out");
  const amount = useAmount(existing?.amountCents);
  const [gstIncluded, setGstIncluded] = useState(existing?.gstIncluded ?? true);
  const [category, setCategory] = useState(existing?.category ?? "");
  const [frequency, setFrequency] = useState<Frequency>(existing?.frequency ?? "monthly");
  const [nextDue, setNextDue] = useState(existing?.nextDue ?? today);
  const [customerId, setCustomerId] = useState(existing?.clientId ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (amount.cents === null) return setError("Enter an amount above zero, such as 440 or 29.95.");
    setSaving(true);
    setError(null);
    const input = {
      name: name.trim(),
      direction,
      amountCents: amount.cents,
      gstIncluded,
      category: category.trim(),
      frequency,
      nextDue,
      customerId: customerId || null,
    };
    const res = existing ? await updateRecurring(existing.id, input) : await createRecurring(input);
    setSaving(false);
    if (!res.ok) return setError(`The item wasn’t saved. ${res.error}`);
    await onChanged(existing ? `${res.data.recurring.name} saved` : `${res.data.recurring.name} added`);
  }

  async function setActive(active: boolean) {
    if (!existing) return;
    setSaving(true);
    const res = await updateRecurring(existing.id, { active });
    setSaving(false);
    if (!res.ok) return setError(`The item wasn’t changed. ${res.error}`);
    await onChanged(active ? `${existing.name} resumed` : `${existing.name} paused`);
  }

  async function confirmRemove() {
    if (!existing) return;
    setSaving(true);
    const res = await removeRecurring(existing.id);
    setSaving(false);
    setRemoving(false);
    if (!res.ok) return setError(`The item wasn’t removed. ${res.error}`);
    await onChanged(`${existing.name} removed`);
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <DirectionPicker value={direction} onChange={setDirection} />
      <Field label="Name">
        <input
          type="text"
          required
          maxLength={120}
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={direction === "in" ? "Harbourline care plan" : "Cloudflare"}
        />
      </Field>
      <Field label="Amount each time" hint="In dollars, the full amount.">
        <input
          type="text"
          inputMode="decimal"
          required
          autoComplete="off"
          value={amount.text}
          onChange={(e) => amount.setText(e.target.value)}
          placeholder="440.00"
        />
      </Field>
      <label className="check">
        <input
          type="checkbox"
          checked={gstIncluded}
          onChange={(e) => setGstIncluded(e.target.checked)}
        />
        <span>Includes GST</span>
      </label>
      <Field label="How often">
        <select value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
          {FREQUENCIES.map((f) => (
            <option key={f} value={f}>
              {FREQUENCY_LABEL[f]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Next due">
        <input type="date" required value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
      </Field>
      <Field label="Category" hint="Pick one or type your own.">
        <input
          type="text"
          required
          maxLength={60}
          autoComplete="off"
          list="recurring-categories"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        />
        <datalist id="recurring-categories">
          {DEFAULT_CATEGORIES[direction].map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </Field>
      <Field label="Customer" hint="Optional. For a retainer, the customer who pays it.">
        <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          <option value="">No customer</option>
          {customers.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <p className="form__note">
        Nothing is recorded automatically. When this falls due it appears under Recurring,
        and you record it once the money has actually moved.
      </p>

      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving ? "Saving…" : existing ? "Save item" : "Add item"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
      </div>
      {existing && (
        <div className="form__actions">
          <button
            type="button"
            className="btn btn--ghost"
            disabled={saving}
            onClick={() => void setActive(!existing.active)}
          >
            {existing.active ? "Pause item" : "Resume item"}
          </button>
          <button
            type="button"
            className="btn btn--danger-ghost"
            disabled={saving}
            onClick={() => setRemoving(true)}
          >
            Remove item
          </button>
        </div>
      )}

      <ConfirmDialog
        open={removing}
        title={`Remove ${existing?.name ?? "this item"}?`}
        body={<p>It stops coming up as due. Entries already recorded from it stay in the ledger.</p>}
        confirmLabel="Remove item"
        busy={saving}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(false)}
      />
    </form>
  );
}

/* ——— Money on a customer's record ——— */

/** What a customer has brought in and cost. Shown to owners and admins when Finances is on. */
export function CustomerMoneyCard({ customerId }: { customerId: string }) {
  const [entries, setEntries] = useState<FinanceEntry[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listFinanceEntries({ customerId }).then((res) => {
      if (!cancelled && res.ok) setEntries(res.data.entries);
    });
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  if (entries === null) return null;
  const inCents = entries.filter((e) => e.direction === "in").reduce((s, e) => s + e.amountCents, 0);
  const outCents = entries.filter((e) => e.direction === "out").reduce((s, e) => s + e.amountCents, 0);
  const net = inCents - outCents;

  return (
    <section className="frame" aria-labelledby="money-heading">
      <div className="frame__head">
        <h2 id="money-heading" className="frame__title">
          Money
        </h2>
        <Link className="btn btn--ghost btn--sm" to="/app/finance">
          Open finances
        </Link>
      </div>
      <div className="facts">
        {entries.length === 0 ? (
          <p className="facts__none">Nothing recorded against this customer yet.</p>
        ) : (
          <dl className="facts__list">
            <div className="facts__item">
              <dt>Brought in</dt>
              <dd className="num">{formatAud(inCents)}</dd>
            </div>
            <div className="facts__item">
              <dt>Cost</dt>
              <dd className="num">{formatAud(outCents)}</dd>
            </div>
            <div className="facts__item">
              <dt>{net < 0 ? "Behind by" : "Ahead by"}</dt>
              <dd className="num">{formatAud(Math.abs(net))}</dd>
            </div>
          </dl>
        )}
      </div>
    </section>
  );
}
