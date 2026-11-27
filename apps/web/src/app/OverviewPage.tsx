import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  formatAud,
  lastMonths,
  monthOf,
  stageStates,
  type Customer,
  type FinanceSummary,
  type Opportunity,
  type Pipeline,
  type Project,
} from "@tavelle/contracts";
import {
  getFinanceSummary,
  getWaiting,
  listCustomers,
  listOpenRequests,
  listOpportunities,
  listPipelines,
  listProjects,
  type OpenRequest,
  type WaitingSignoff,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { BarList, ChartOrTable, LineChart, type LinePoint, type LineSeries } from "./Charts";
import { formatDay, todayIso } from "./SalesPages";
import { Icon, StatusBadge, formatDate } from "./ui";

const THIRTY_DAYS = 1000 * 60 * 60 * 24 * 30;
const SHORT_MONTH = new Intl.DateTimeFormat("en-AU", { month: "short" });
const LONG_MONTH = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric" });
const PERIODS = [3, 6, 12] as const;
type Period = (typeof PERIODS)[number];

type TrendKey = "money" | "recurring" | "sales" | "delivery" | "customers";
const TREND_LABEL: Record<TrendKey, string> = {
  money: "Money",
  recurring: "Recurring",
  sales: "Sales",
  delivery: "Delivery",
  customers: "Customers",
};

/** "$2K" on an axis that reaches thousands, "$250" below that. */
function compactAud(cents: number) {
  const dollars = cents / 100;
  if (dollars >= 1000) return `$${(dollars / 1000).toFixed(dollars % 1000 === 0 ? 0 : 1)}K`;
  return `$${Math.round(dollars)}`;
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** The viewer's own calendar month ("2026-11") for a moment in time. */
function localMonth(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function monthName(month: string, format: Intl.DateTimeFormat) {
  return format.format(new Date(`${month}-01T00:00:00`));
}

type Waiting = {
  withCustomer: WaitingSignoff[];
  changesRequested: WaitingSignoff[];
  steps: Array<{ clientId: string; customerName: string; count: number }>;
};

/** One line in the waiting list: what it is, who it concerns, and where to deal with it. */
type WaitRow = { key: string; tag: string; title: string; sub: string; when: string; to: string };

/** Everything one tab of the graph shows. */
type Trend = {
  figures: Array<{ label: string; value: string }>;
  series: LineSeries[];
  values: (month: string) => Record<string, number>;
  format: (value: number) => string;
  formatTick: (value: number) => string;
  whole?: boolean;
  extraRow?: (point: LinePoint) => { name: string; value: string };
  side: ReactNode;
  link: { to: string; label: string };
  ready: boolean;
};

export function OverviewPage() {
  const { activeBusiness, canManage } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const modules = activeBusiness.modules;
  const hasCustomers = modules.includes("crm");
  const hasPortal = hasCustomers && modules.includes("portal");
  const hasSales = hasCustomers && modules.includes("sales");
  const hasProjects = hasCustomers && modules.includes("projects");
  const hasMoney = canManage && modules.includes("financials");
  const today = todayIso();

  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [requests, setRequests] = useState<OpenRequest[]>([]);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [opps, setOpps] = useState<Opportunity[] | null>(null);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [money, setMoney] = useState<FinanceSummary | null>(null);
  const [period, setPeriod] = useState<Period>(6);
  const [waitView, setWaitView] = useState<"you" | "customers">("you");

  const tabs: TrendKey[] = [
    ...(hasMoney ? (["money", "recurring"] as const) : []),
    ...(hasSales ? (["sales"] as const) : []),
    ...(hasProjects ? (["delivery"] as const) : []),
    "customers",
  ];
  const wanted = params.get("show") as TrendKey | null;
  const tab: TrendKey = wanted && tabs.includes(wanted) ? wanted : tabs[0]!;

  const loadCustomers = useCallback(async () => {
    if (!hasCustomers) return;
    const res = await listCustomers();
    if (res.ok) setCustomers(res.data.customers);
  }, [hasCustomers]);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  useEffect(() => {
    if (!hasSales) return;
    let cancelled = false;
    void Promise.all([listOpportunities({}), listPipelines()]).then(([o, p]) => {
      if (cancelled) return;
      if (o.ok) setOpps(o.data.opportunities);
      if (p.ok) setPipelines(p.data.pipelines);
    });
    return () => {
      cancelled = true;
    };
  }, [hasSales]);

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

  useEffect(() => {
    if (!hasPortal) return;
    let cancelled = false;
    void Promise.all([listOpenRequests(), getWaiting()]).then(([r, w]) => {
      if (cancelled) return;
      if (r.ok) setRequests(r.data.requests);
      if (w.ok) setWaiting(w.data);
    });
    return () => {
      cancelled = true;
    };
  }, [hasPortal]);

  useEffect(() => {
    if (!hasMoney) return;
    let cancelled = false;
    void getFinanceSummary(today, period).then((res) => {
      if (!cancelled && res.ok) setMoney(res.data.summary);
    });
    return () => {
      cancelled = true;
    };
  }, [hasMoney, today, period]);

  const months = useMemo(() => lastMonths(today, period), [today, period]);

  /* ——— Sales ——— */
  const openOpps = useMemo(() => (opps ?? []).filter((o) => o.status === "open"), [opps]);
  const wonThisMonth = useMemo(
    () =>
      (opps ?? []).filter(
        (o) => o.status === "won" && o.closedAt && localMonth(o.closedAt) === monthOf(today),
      ),
    [opps, today],
  );
  const stageRows = useMemo(
    () =>
      pipelines.flatMap((p) =>
        p.stages.map((s) => {
          const inStage = openOpps.filter((o) => o.stageId === s.id);
          const value = inStage.reduce((t, o) => t + o.valueCents, 0);
          return {
            key: s.id,
            name: pipelines.length > 1 ? `${p.name}: ${s.name}` : s.name,
            value,
            label: formatAud(value),
            note: `${inStage.length} open`,
          };
        }),
      ),
    [pipelines, openOpps],
  );

  /* ——— Delivery ——— */
  const running = useMemo(() => (projects ?? []).filter((p) => p.status === "active"), [projects]);
  const overdueProjects = useMemo(
    () => (projects ?? []).filter((p) => p.status !== "done" && p.dueDate && p.dueDate < today),
    [projects, today],
  );
  const projectStageRows = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of running) {
      const states = stageStates(p.stages, p.currentStageId, p.status);
      const name = p.stages[states.indexOf("current")]?.name ?? "No stage";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts].map(([name, count]) => ({ key: name, name, value: count, label: String(count) }));
  }, [running]);

  /* ——— Customers ——— */
  const stats = useMemo(() => {
    if (!customers) return null;
    const cutoff = Date.now() - THIRTY_DAYS;
    return {
      total: customers.length,
      active: customers.filter((c) => c.status === "active").length,
      recent: customers.filter((c) => new Date(c.createdAt).getTime() >= cutoff).length,
    };
  }, [customers]);
  const latest = useMemo(
    () => [...(customers ?? [])].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, 5),
    [customers],
  );

  /* ——— Waiting ——— */
  const onYou: WaitRow[] = [
    ...requests.map((r) => ({
      key: `req-${r.id}`,
      tag: "Reply needed",
      title: r.customerName,
      sub: `${r.authorName}: ${r.body}`,
      when: formatDate(r.createdAt),
      to: `/app/customers/${r.clientId}?tab=portal`,
    })),
    ...(waiting?.changesRequested ?? []).map((s) => ({
      key: `chg-${s.id}`,
      tag: "Changes asked for",
      title: s.title,
      sub: `${s.customerName}${s.note ? `: ${s.note}` : ""}`,
      when: s.respondedAt ? formatDate(s.respondedAt) : "",
      to: `/app/customers/${s.clientId}?tab=portal&show=approvals`,
    })),
    ...openOpps
      .filter((o) => o.nextFollowUp && o.nextFollowUp <= today)
      .map((o) => ({
        key: `fu-${o.id}`,
        tag: "Follow-up due",
        title: o.title,
        sub: o.customerName,
        when: o.nextFollowUp === today ? "Today" : formatDay(o.nextFollowUp!),
        to: `/app/customers/${o.clientId}?tab=sales`,
      })),
    ...overdueProjects.map((p) => ({
      key: `proj-${p.id}`,
      tag: "Project overdue",
      title: p.name,
      sub: p.customerName,
      when: formatDay(p.dueDate!),
      to: `/app/customers/${p.clientId}?tab=onboarding&show=projects`,
    })),
  ];
  const onCustomers: WaitRow[] = [
    ...(waiting?.withCustomer ?? []).map((s) => ({
      key: `so-${s.id}`,
      tag: s.kind === "signature" ? "To sign" : "To approve",
      title: s.title,
      sub: s.customerName,
      when: `Sent ${formatDate(s.createdAt)}`,
      to: `/app/customers/${s.clientId}?tab=portal&show=approvals`,
    })),
    ...(waiting?.steps ?? []).map((s) => ({
      key: `st-${s.clientId}`,
      tag: "Checklist",
      title: s.customerName,
      sub: `${plural(s.count, "step")} for them to do`,
      when: "",
      to: `/app/customers/${s.clientId}?tab=onboarding`,
    })),
  ];

  if (!hasCustomers) {
    return (
      <>
        <h1 className="visually-hidden">{activeBusiness.name} overview</h1>
        <div className="frame">
          <div className="frame__state">
            <p className="frame__state-title">No features are turned on</p>
            <p>
              {activeBusiness.name} has nothing to show until a feature such as
              Customers is on.
            </p>
            {canManage && (
              <Link className="btn btn--primary" to="/app/settings#features">
                Choose features
              </Link>
            )}
          </div>
        </div>
      </>
    );
  }

  /* ——— What each tab of the graph shows ——— */

  const moneyByMonth = new Map((money?.months ?? []).map((m) => [m.month, m]));
  const net = money ? money.thisMonth.inCents - money.thisMonth.outCents : 0;
  const recurringNet = money ? money.recurring.monthlyInCents - money.recurring.monthlyOutCents : 0;
  const gstNet = money ? money.gst.collectedCents - money.gst.paidCents : 0;
  const sumBy = <T,>(list: T[], month: string, when: (x: T) => string | null, amount: (x: T) => number) =>
    list.reduce((t, x) => (when(x) === month ? t + amount(x) : t), 0);
  const count = (n: number) => String(n);

  const trends: Record<TrendKey, Trend> = {
    money: {
      ready: money !== null,
      figures: [
        { label: "In this month", value: money ? formatAud(money.thisMonth.inCents) : "–" },
        { label: "Out this month", value: money ? formatAud(money.thisMonth.outCents) : "–" },
        { label: net < 0 ? "Short by" : "Left over", value: money ? formatAud(Math.abs(net)) : "–" },
      ],
      series: [
        { key: "in", name: "Money in", colour: "var(--viz-1)" },
        { key: "out", name: "Money out", colour: "var(--viz-2)" },
      ],
      values: (m) => ({
        in: moneyByMonth.get(m)?.inCents ?? 0,
        out: moneyByMonth.get(m)?.outCents ?? 0,
      }),
      format: formatAud,
      formatTick: compactAud,
      extraRow: (p) => {
        const left = (p.values.in ?? 0) - (p.values.out ?? 0);
        return { name: left < 0 ? "Short by" : "Left over", value: formatAud(Math.abs(left)) };
      },
      side: money && (
        <>
          <h3 className="dash__sub">GST, {money.gst.label}</h3>
          <dl className="dash__pairs">
            <div>
              <dt>Collected</dt>
              <dd className="num">{formatAud(money.gst.collectedCents)}</dd>
            </div>
            <div>
              <dt>Paid</dt>
              <dd className="num">{formatAud(money.gst.paidCents)}</dd>
            </div>
            <div className="dash__pairs-total">
              <dt>{gstNet < 0 ? "To claim back" : "To pay"}</dt>
              <dd className="num">{formatAud(Math.abs(gstNet))}</dd>
            </div>
          </dl>
        </>
      ),
      link: { to: "/app/finance", label: "Open finances" },
    },
    recurring: {
      ready: money !== null,
      figures: [
        {
          label: "Coming in each month",
          value: money ? formatAud(money.recurring.monthlyInCents) : "–",
        },
        {
          label: "Going out each month",
          value: money ? formatAud(money.recurring.monthlyOutCents) : "–",
        },
        {
          label: recurringNet < 0 ? "Short each month" : "Left each month",
          value: money ? formatAud(Math.abs(recurringNet)) : "–",
        },
      ],
      series: [
        { key: "in", name: "Money in", colour: "var(--viz-1)" },
        { key: "recurring", name: "Recurring costs", colour: "var(--viz-2)" },
        { key: "other", name: "Other costs", colour: "var(--viz-3)" },
      ],
      values: (m) => {
        const row = moneyByMonth.get(m);
        return {
          in: row?.inCents ?? 0,
          recurring: row?.recurringOutCents ?? 0,
          other: row ? row.outCents - row.recurringOutCents : 0,
        };
      },
      format: formatAud,
      formatTick: compactAud,
      side: money && (
        <>
          <h3 className="dash__sub">Due now or soon</h3>
          {money.due.length === 0 ? (
            <p className="dash__none">Nothing due in the next two weeks.</p>
          ) : (
            <ul className="dash__list">
              {money.due.slice(0, 5).map((d) => (
                <li key={d.id}>
                  <span className="dash__list-name">{d.name}</span>
                  <span className="num">
                    {d.direction === "in" ? "+" : "−"}
                    {formatAud(d.amountCents)}
                  </span>
                  <span className={d.nextDue < today ? "followup followup--overdue" : "followup"}>
                    {d.nextDue < today ? "Overdue · " : ""}
                    {formatDay(d.nextDue)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      ),
      link: { to: "/app/finance?show=recurring", label: "Open recurring" },
    },
    sales: {
      ready: opps !== null,
      figures: [
        {
          label: `Open pipeline · ${plural(openOpps.length, "opportunity", "opportunities")}`,
          value: opps ? formatAud(openOpps.reduce((t, o) => t + o.valueCents, 0)) : "–",
        },
        {
          label: `Won this month · ${wonThisMonth.length}`,
          value: opps ? formatAud(wonThisMonth.reduce((t, o) => t + o.valueCents, 0)) : "–",
        },
      ],
      series: [
        { key: "added", name: "Added to the pipeline", colour: "var(--viz-1)" },
        { key: "won", name: "Won", colour: "var(--viz-2)" },
      ],
      values: (m) => ({
        added: sumBy(opps ?? [], m, (o) => localMonth(o.createdAt), (o) => o.valueCents),
        won: sumBy(
          (opps ?? []).filter((o) => o.status === "won"),
          m,
          (o) => (o.closedAt ? localMonth(o.closedAt) : null),
          (o) => o.valueCents,
        ),
      }),
      format: formatAud,
      formatTick: compactAud,
      side: (
        <>
          <h3 className="dash__sub">Open value by stage</h3>
          <BarList title="Open pipeline value by stage" rows={stageRows} colour="var(--viz-1)" />
        </>
      ),
      link: { to: "/app/pipeline", label: "Open pipeline" },
    },
    delivery: {
      ready: projects !== null,
      figures: [
        { label: "In progress", value: projects ? count(running.length) : "–" },
        { label: "Overdue", value: projects ? count(overdueProjects.length) : "–" },
        {
          label: "On hold",
          value: projects ? count(projects.filter((p) => p.status === "on_hold").length) : "–",
        },
      ],
      series: [{ key: "started", name: "Projects started", colour: "var(--viz-1)" }],
      values: (m) => ({
        started: sumBy(projects ?? [], m, (p) => localMonth(p.createdAt), () => 1),
      }),
      format: count,
      formatTick: count,
      whole: true,
      side: (
        <>
          <h3 className="dash__sub">In progress, by stage</h3>
          {projectStageRows.length > 0 ? (
            <BarList title="Projects in progress by stage" rows={projectStageRows} colour="var(--viz-1)" />
          ) : (
            <p className="dash__none">No projects in progress.</p>
          )}
        </>
      ),
      link: { to: "/app/projects", label: "Open projects" },
    },
    customers: {
      ready: customers !== null,
      figures: [
        { label: "Customers", value: stats ? count(stats.total) : "–" },
        { label: "Active", value: stats ? count(stats.active) : "–" },
        { label: "Added in the last 30 days", value: stats ? count(stats.recent) : "–" },
      ],
      series: [{ key: "added", name: "Customers added", colour: "var(--viz-1)" }],
      values: (m) => ({
        added: sumBy(customers ?? [], m, (c) => localMonth(c.createdAt), () => 1),
      }),
      format: count,
      formatTick: count,
      whole: true,
      side: (
        <>
          <h3 className="dash__sub">Recently updated</h3>
          {latest.length === 0 ? (
            <p className="dash__none">No customers yet.</p>
          ) : (
            <ul className="dash__links">
              {latest.map((c) => (
                <li key={c.id}>
                  <Link to={`/app/customers/${c.id}`}>{c.name}</Link>
                  <StatusBadge status={c.status} />
                </li>
              ))}
            </ul>
          )}
        </>
      ),
      link: { to: "/app/customers", label: "All customers" },
    },
  };

  const trend = trends[tab];
  const points: LinePoint[] = months.map((m) => ({
    label: monthName(m, SHORT_MONTH),
    longLabel: monthName(m, LONG_MONTH),
    values: trend.values(m),
  }));
  const chartTitle = `${TREND_LABEL[tab]} over the last ${period} months`;
  const waitRows = waitView === "you" ? onYou : onCustomers;

  return (
    <>
      <h1 className="visually-hidden">{activeBusiness.name} overview</h1>

      <div className="dash">
        <section className="frame dash__main" aria-label="Trends">
          <div className="frame__head dash__head">
            <div className="views views--inline" role="tablist" aria-label="What to show">
              {tabs.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  id={`trend-${t}`}
                  aria-selected={tab === t}
                  aria-controls="trend-panel"
                  className={tab === t ? "view view--active" : "view"}
                  onClick={() => setParams(t === tabs[0] ? {} : { show: t }, { replace: true })}
                >
                  {TREND_LABEL[t]}
                </button>
              ))}
            </div>
            <label className="inline-select">
              <span className="inline-select__label">Showing</span>
              <select
                className="select-inline"
                value={period}
                onChange={(e) => setPeriod(Number(e.target.value) as Period)}
              >
                {PERIODS.map((p) => (
                  <option key={p} value={p}>
                    Last {p} months
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="dash__split" role="tabpanel" id="trend-panel" aria-labelledby={`trend-${tab}`}>
            <div className="dash__chart">
              <dl className="figures">
                {trend.figures.map((f) => (
                  <div key={f.label} className="figure">
                    <dt>{f.label}</dt>
                    <dd>{f.value}</dd>
                  </div>
                ))}
              </dl>
              {trend.ready ? (
                <ChartOrTable
                  caption={chartTitle}
                  columns={["Month", ...trend.series.map((s) => s.name)]}
                  rows={points.map((p) => [
                    p.longLabel,
                    ...trend.series.map((s) => trend.format(p.values[s.key] ?? 0)),
                  ])}
                  chart={
                    <LineChart
                      title={chartTitle}
                      series={trend.series}
                      points={points}
                      format={trend.format}
                      formatTick={trend.formatTick}
                      whole={trend.whole}
                      extraRow={trend.extraRow}
                    />
                  }
                />
              ) : (
                <span className="skeleton" style={{ width: "40%" }} />
              )}
            </div>
            <aside className="dash__side">
              {trend.side}
              <Link className="link-btn dash__side-link" to={trend.link.to}>
                {trend.link.label}
              </Link>
            </aside>
          </div>
        </section>

        <section
          className={onYou.length > 0 ? "frame frame--attention dash__waiting" : "frame dash__waiting"}
          aria-labelledby="waiting-heading"
        >
          <div className="frame__head dash__head">
            <h2 id="waiting-heading" className="frame__title">
              Waiting
            </h2>
            {hasPortal && (
              <div className="views views--inline" role="group" aria-label="Waiting on whom">
                <button
                  type="button"
                  aria-pressed={waitView === "you"}
                  className={waitView === "you" ? "view view--active" : "view"}
                  onClick={() => setWaitView("you")}
                >
                  On you
                  <span className="view__count">{onYou.length}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={waitView === "customers"}
                  className={waitView === "customers" ? "view view--active" : "view"}
                  onClick={() => setWaitView("customers")}
                >
                  On customers
                  <span className="view__count">{onCustomers.length}</span>
                </button>
              </div>
            )}
          </div>
          {waitRows.length === 0 ? (
            <p className="dash__none dash__none--pad">
              {waitView === "you" ? "Nothing is waiting on you." : "Nothing is sitting with a customer."}
            </p>
          ) : (
            <ul className="rows">
              {waitRows.slice(0, 7).map((r) => (
                <li key={r.key}>
                  <Link className="rows__link rows__link--request" to={r.to}>
                    <span className="rows__stack">
                      <span className="rows__name">{r.title}</span>
                      <span className="rows__sub">
                        {r.tag} · {r.sub}
                      </span>
                    </span>
                    <span className="rows__date num">{r.when}</span>
                    <Icon name="chevronRight" className="row-link__chev" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {waitRows.length > 7 && <p className="frame__foot">And {waitRows.length - 7} more.</p>}
        </section>
      </div>
    </>
  );
}
