import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  formatAud,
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
import { BarList, ChartOrTable, ColumnChart } from "./Charts";
import { formatDay, todayIso } from "./SalesPages";
import { Icon, PageHeader, StatusBadge, formatDate } from "./ui";

const THIRTY_DAYS = 1000 * 60 * 60 * 24 * 30;
const SHORT_MONTH = new Intl.DateTimeFormat("en-AU", { month: "short" });
const LONG_MONTH = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric" });
const PERIODS = [3, 6, 12] as const;

/** "$2K" on an axis that reaches thousands, "$250" below that. */
function compactAud(cents: number) {
  const dollars = cents / 100;
  if (dollars >= 1000) return `$${(dollars / 1000).toFixed(dollars % 1000 === 0 ? 0 : 1)}K`;
  return `$${Math.round(dollars)}`;
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

type Waiting = {
  withCustomer: WaitingSignoff[];
  changesRequested: WaitingSignoff[];
  steps: Array<{ clientId: string; customerName: string; count: number }>;
};

/** One line in a "waiting" list: what it is, who it concerns, and where to deal with it. */
type WaitRow = { key: string; tag: string; title: string; sub: string; when: string; to: string };

export function OverviewPage() {
  const { activeBusiness, orgName, canManage } = useWorkspace();
  const modules = activeBusiness.modules;
  const hasCustomers = modules.includes("crm");
  const hasPortal = hasCustomers && modules.includes("portal");
  const hasSales = hasCustomers && modules.includes("sales");
  const hasProjects = hasCustomers && modules.includes("projects");
  const hasMoney = canManage && modules.includes("financials");
  const today = todayIso();

  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requests, setRequests] = useState<OpenRequest[]>([]);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [opps, setOpps] = useState<Opportunity[] | null>(null);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [money, setMoney] = useState<FinanceSummary | null>(null);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>(6);

  const load = useCallback(async () => {
    if (!hasCustomers) return;
    setError(null);
    const res = await listCustomers();
    if (res.ok) setCustomers(res.data.customers);
    else setError(res.error);
  }, [hasCustomers]);

  useEffect(() => {
    void load();
  }, [load]);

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
    () => [...(customers ?? [])].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)).slice(0, 6),
    [customers],
  );

  /* ——— Sales ——— */
  const openOpps = useMemo(() => (opps ?? []).filter((o) => o.status === "open"), [opps]);
  const wonThisMonth = useMemo(
    () =>
      (opps ?? []).filter(
        (o) => o.status === "won" && o.closedAt && monthOf(o.closedAt) === monthOf(today),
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
    return [...counts].map(([name, count]) => ({
      key: name,
      name,
      value: count,
      label: String(count),
    }));
  }, [running]);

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
        <PageHeader
          title={activeBusiness.name}
          description={`Where things stand in this ${orgName} business.`}
        />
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

  const net = money ? money.thisMonth.inCents - money.thisMonth.outCents : 0;
  const recurringNet = money ? money.recurring.monthlyInCents - money.recurring.monthlyOutCents : 0;
  const monthName = (month: string, format: Intl.DateTimeFormat) =>
    format.format(new Date(`${month}-01T00:00:00`));

  return (
    <>
      <PageHeader
        title={activeBusiness.name}
        description={`Where things stand in this ${orgName} business.`}
        meta={
          stats && (
            <>
              <span>{plural(stats.total, "customer")}</span>
              <span>{stats.active} active</span>
              <span>{stats.recent} added in the last 30 days</span>
            </>
          )
        }
      />

      <div className="dash">
        {hasMoney && (
          <Block
            wide
            title="Money this month"
            link={{ to: "/app/finance", label: "Open finances" }}
            tools={
              <div className="views views--inline" role="group" aria-label="How far back">
                {PERIODS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={period === p}
                    className={period === p ? "view view--active" : "view"}
                    onClick={() => setPeriod(p)}
                  >
                    {p} months
                  </button>
                ))}
              </div>
            }
          >
            <dl className="figures">
              <Figure label="In" value={money ? formatAud(money.thisMonth.inCents) : "–"} />
              <Figure label="Out" value={money ? formatAud(money.thisMonth.outCents) : "–"} />
              <Figure
                label={net < 0 ? "Short by" : "Left over"}
                value={money ? formatAud(Math.abs(net)) : "–"}
              />
            </dl>
            {money && (
              <ChartOrTable
                caption={`Money in and out for the last ${period} months`}
                columns={["Month", "Money in", "Money out", "Left over"]}
                rows={money.months.map((m) => [
                  monthName(m.month, LONG_MONTH),
                  formatAud(m.inCents),
                  formatAud(m.outCents),
                  formatAud(m.inCents - m.outCents),
                ])}
                chart={
                  <ColumnChart
                    title={`Money in and out for the last ${period} months`}
                    series={[
                      { key: "in", name: "Money in", colour: "var(--viz-1)" },
                      { key: "out", name: "Money out", colour: "var(--viz-2)" },
                    ]}
                    groups={money.months.map((m) => ({
                      label: monthName(m.month, SHORT_MONTH),
                      longLabel: monthName(m.month, LONG_MONTH),
                      values: { in: m.inCents, out: m.outCents },
                    }))}
                    format={formatAud}
                    formatTick={compactAud}
                    extraRow={(g) => {
                      const left = (g.values.in ?? 0) - (g.values.out ?? 0);
                      return {
                        name: left < 0 ? "Short by" : "Left over",
                        value: formatAud(Math.abs(left)),
                      };
                    }}
                  />
                }
              />
            )}
          </Block>
        )}

        {hasMoney && (
          <Block title="Recurring" link={{ to: "/app/finance?show=recurring", label: "Open recurring" }}>
            <dl className="figures figures--stack">
              <Figure
                label="Coming in each month"
                value={money ? formatAud(money.recurring.monthlyInCents) : "–"}
              />
              <Figure
                label="Going out each month"
                value={money ? formatAud(money.recurring.monthlyOutCents) : "–"}
              />
              <Figure
                label={recurringNet < 0 ? "Short each month" : "Left each month"}
                value={money ? formatAud(Math.abs(recurringNet)) : "–"}
              />
            </dl>
            {money && money.due.length > 0 && (
              <>
                <h3 className="dash__sub">Due now or soon</h3>
                <ul className="dash__list">
                  {money.due.slice(0, 4).map((d) => (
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
              </>
            )}
          </Block>
        )}

        {hasSales && (
          <Block half title="Sales" link={{ to: "/app/pipeline", label: "Open pipeline" }}>
            <dl className="figures">
              <Figure
                label={`Open pipeline · ${plural(openOpps.length, "opportunity", "opportunities")}`}
                value={opps ? formatAud(openOpps.reduce((t, o) => t + o.valueCents, 0)) : "–"}
              />
              <Figure
                label={`Won this month · ${wonThisMonth.length}`}
                value={opps ? formatAud(wonThisMonth.reduce((t, o) => t + o.valueCents, 0)) : "–"}
              />
            </dl>
            {stageRows.length > 0 && (
              <>
                <h3 className="dash__sub">Open value by stage</h3>
                <BarList title="Open pipeline value by stage" rows={stageRows} colour="var(--viz-1)" />
              </>
            )}
          </Block>
        )}

        {hasProjects && (
          <Block half title="Delivery" link={{ to: "/app/projects", label: "Open projects" }}>
            <dl className="figures">
              <Figure label="In progress" value={projects ? String(running.length) : "–"} />
              <Figure label="Overdue" value={projects ? String(overdueProjects.length) : "–"} />
              <Figure
                label="On hold"
                value={projects ? String(projects.filter((p) => p.status === "on_hold").length) : "–"}
              />
            </dl>
            {projectStageRows.length > 0 ? (
              <>
                <h3 className="dash__sub">Projects in progress, by stage</h3>
                <BarList
                  title="Projects in progress by stage"
                  rows={projectStageRows}
                  colour="var(--viz-1)"
                />
              </>
            ) : (
              projects && <p className="dash__none">No projects in progress.</p>
            )}
          </Block>
        )}

        <WaitBlock
          title="Waiting on you"
          rows={onYou}
          none="Nothing is waiting on you."
          attention
        />
        {hasPortal && (
          <WaitBlock
            title="Waiting on customers"
            rows={onCustomers}
            none="Nothing is sitting with a customer."
          />
        )}

        <section className="frame dash__block dash__block--full" aria-labelledby="recent-heading">
          <div className="frame__head">
            <h2 id="recent-heading" className="frame__title">
              Recently updated customers
            </h2>
            <Link className="link-btn" to="/app/customers">
              All customers
            </Link>
          </div>
          {error && (
            <div className="frame__state">
              <p>Customers didn’t load. {error}</p>
              <button type="button" className="btn btn--ghost" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {customers === null && !error && (
            <div className="frame__state">
              <span className="skeleton" style={{ width: "50%" }} />
            </div>
          )}
          {customers !== null && customers.length === 0 && (
            <div className="frame__state">
              <p className="frame__state-title">No customers in {activeBusiness.name} yet</p>
              <p>Add the first one and it will show up here.</p>
              <Link className="btn btn--primary" to="/app/customers?new=1">
                <Icon name="plus" />
                New customer
              </Link>
            </div>
          )}
          {latest.length > 0 && (
            <ul className="rows">
              {latest.map((c) => (
                <li key={c.id}>
                  <Link className="rows__link" to={`/app/customers/${c.id}`}>
                    <span className="rows__name">{c.name}</span>
                    <StatusBadge status={c.status} />
                    <span className="rows__date num">{formatDate(c.updatedAt)}</span>
                    <Icon name="chevronRight" className="row-link__chev" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

/* ——— Pieces of the dashboard ——— */

function Block({
  title,
  link,
  tools,
  wide,
  half,
  children,
}: {
  title: string;
  link: { to: string; label: string };
  tools?: ReactNode;
  wide?: boolean;
  half?: boolean;
  children: ReactNode;
}) {
  const id = `dash-${title.toLowerCase().replace(/\W+/g, "-")}`;
  const size = wide ? " dash__block--wide" : half ? " dash__block--half" : "";
  return (
    <section className={`frame dash__block${size}`} aria-labelledby={id}>
      <div className="frame__head">
        <h2 id={id} className="frame__title">
          {title}
        </h2>
        <span className="dash__tools">
          {tools}
          <Link className="link-btn" to={link.to}>
            {link.label}
          </Link>
        </span>
      </div>
      <div className="dash__body">{children}</div>
    </section>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="figure">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function WaitBlock({
  title,
  rows,
  none,
  attention,
}: {
  title: string;
  rows: WaitRow[];
  none: string;
  attention?: boolean;
}) {
  const id = `dash-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section
      className={
        attention && rows.length > 0
          ? "frame frame--attention dash__block dash__block--half"
          : "frame dash__block dash__block--half"
      }
      aria-labelledby={id}
    >
      <div className="frame__head">
        <h2 id={id} className="frame__title">
          {title}
        </h2>
        {rows.length > 0 && <span className="tag">{rows.length}</span>}
      </div>
      {rows.length === 0 ? (
        <p className="dash__none dash__none--pad">{none}</p>
      ) : (
        <ul className="rows">
          {rows.slice(0, 8).map((r) => (
            <li key={r.key}>
              <Link className="rows__link rows__link--request" to={r.to}>
                <span className="rows__stack">
                  <span className="rows__name">
                    {r.title}
                    <span className="tag">{r.tag}</span>
                  </span>
                  <span className="rows__sub">{r.sub}</span>
                </span>
                <span className="rows__date num">{r.when}</span>
                <Icon name="chevronRight" className="row-link__chev" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 8 && (
        <p className="frame__foot">And {rows.length - 8} more.</p>
      )}
    </section>
  );
}
