import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  addDays,
  formatAud,
  lastMonths,
  monthOf,
  stageStates,
  type Customer,
  type FinanceSummary,
  type Opportunity,
  type Pipeline,
  type Project,
  type Task,
  type CalendarEvent,
  type CalendarItem,
  type WebsiteAnalyticsSummary,
  clockLabel,
} from "@tavelle/contracts";
import {
  getCalendar,
  getCalendarEvent,
  getFinanceSummary,
  getWaiting,
  getWebsiteAnalytics,
  listCustomers,
  listOpenRequests,
  listOpportunities,
  listPipelines,
  listProjects,
  listRepairs,
  listTasks,
  type OpenRequest,
  type WaitingDeposit,
  type WaitingFinal,
  type WaitingInvoice,
  type WaitingSignoff,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { fetchApiCached, getViewCache, setViewCache } from "../lib/view-cache";
import { BarList, ChartOrTable, LineChart, type LinePoint, type LineSeries } from "./Charts";
import { longDay, timeRange, formatDay, todayIso } from "../lib/dates";
import { TaskSlideOver } from "./TasksPages";
import { PageGate } from "./PageGate";
import { WebsiteAnalyticsCard } from "./WebsiteAnalyticsCard";
import { Icon, SegmentedControl, SlideOver, StatusBadge, formatDate, splitJobTitle } from "./ui";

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

/** Whole dollars, for a headline that has to stay short. */
function roundAud(cents: number) {
  return formatAud(Math.round(cents / 100) * 100);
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
  invoices: WaitingInvoice[];
  deposits: WaitingDeposit[];
  finals: WaitingFinal[];
};

/** One line in the waiting list: what it is, who it concerns, and where to deal with it. */
type WaitRow = {
  key: string;
  tag: string;
  title: string;
  sub: string;
  when: string;
  to?: string;
  onSelect?: () => void;
};

/** Something with a date on it in the next two weeks. */
type SoonRow = WaitRow & { date: string; late: boolean; amount?: string };

/** One headline at the top of the page. Choosing it shows that subject in the graph. */
type Glance = { tab: TrendKey; label: string; value: string; sub: string; alert?: boolean };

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

type OverviewCache = {
  customers?: Customer[];
  requests?: OpenRequest[];
  waiting?: Waiting;
  opps?: Opportunity[];
  pipelines?: Pipeline[];
  projects?: Project[];
  repairStats?: { total: number; published: number };
  tasks?: Task[];
  meetings?: CalendarItem[];
  money?: FinanceSummary;
  websiteAnalytics?: WebsiteAnalyticsSummary | null;
  hydrated?: boolean;
};

export function OverviewPage() {
  const { activeBusiness, canManage, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const modules = activeBusiness.modules;
  const hasCustomers = modules.includes("crm");
  const hasPortal = hasCustomers && modules.includes("portal");
  const hasSales = hasCustomers && modules.includes("sales");
  const hasProjects = hasCustomers && modules.includes("projects");
  const hasPublishing = modules.includes("publishing");
  const hasTasks = modules.includes("tasks");
  const hasCalendar = modules.includes("calendar");
  const hasMoney = canManage && modules.includes("financials");
  const isAgency = hasPortal || hasProjects;
  const today = todayIso();

  const cached = getViewCache<OverviewCache>(activeBusiness.id, "overview:snapshot");
  const patchCache = useCallback(
    (patch: Partial<OverviewCache>) => {
      const cur = getViewCache<OverviewCache>(activeBusiness.id, "overview:snapshot") ?? {};
      setViewCache(activeBusiness.id, "overview:snapshot", { ...cur, ...patch });
    },
    [activeBusiness.id],
  );

  const [customers, setCustomers] = useState<Customer[] | null>(cached?.customers ?? null);
  const [requests, setRequests] = useState<OpenRequest[]>(cached?.requests ?? []);
  const [waiting, setWaiting] = useState<Waiting | null>(cached?.waiting ?? null);
  const [opps, setOpps] = useState<Opportunity[] | null>(cached?.opps ?? null);
  const [pipelines, setPipelines] = useState<Pipeline[]>(cached?.pipelines ?? []);
  const [projects, setProjects] = useState<Project[] | null>(cached?.projects ?? null);
  const [repairStats, setRepairStats] = useState<{ total: number; published: number } | null>(
    cached?.repairStats ?? null,
  );
  const [tasks, setTasks] = useState<Task[]>(cached?.tasks ?? []);
  const [meetings, setMeetings] = useState<CalendarItem[]>(cached?.meetings ?? []);
  const [money, setMoney] = useState<FinanceSummary | null>(cached?.money ?? null);
  const [websiteAnalytics, setWebsiteAnalytics] = useState<WebsiteAnalyticsSummary | null>(
    () =>
      cached?.websiteAnalytics ??
      getViewCache<WebsiteAnalyticsSummary>(activeBusiness.id, "overview:website:30") ??
      null,
  );
  const [ready, setReady] = useState<boolean>(() => Boolean(cached?.hydrated));
  const [period, setPeriod] = useState<Period>(6);
  const [waitView, setWaitView] = useState<"you" | "customers">("you");
  const [showAllWaiting, setShowAllWaiting] = useState(false);
  const [showAllSoon, setShowAllSoon] = useState(false);
  const [openTask, setOpenTask] = useState<Task | null>(null);
  const [openMeeting, setOpenMeeting] = useState<{ item: CalendarItem; detail: CalendarEvent | null } | null>(null);

  const tabs: TrendKey[] = [
    ...(hasMoney ? (["money", "recurring"] as const) : []),
    ...(hasSales ? (["sales"] as const) : []),
    ...(hasProjects ? (["delivery"] as const) : []),
    "customers",
  ];
  const wanted = params.get("show") as TrendKey | null;
  // Trends stay tucked away until asked for (click any headline or "Trends") so Overview stays glanceable.
  const showTrends = Boolean(wanted && tabs.includes(wanted));
  const tab: TrendKey = showTrends && wanted ? wanted : tabs[0]!;

  // Fetch all enabled Overview data in ONE atomic batch so tiles, rails,
  // recent enquiries, and the Website card arrive together with zero snaps.
  useEffect(() => {
    let cancelled = false;
    const bid = activeBusiness.id;
    const initialPeriod: Period = 6;

    const loadAll = async () => {
      const [
        custRes,
        oppRes,
        pipeRes,
        taskRes,
        calRes,
        projRes,
        repairRes,
        reqRes,
        waitRes,
        moneyRes,
        webRes,
      ] = await Promise.all([
        hasCustomers
          ? fetchApiCached(bid, "customers", listCustomers, { map: (d) => d.customers })
          : Promise.resolve(null),
        hasSales
          ? fetchApiCached(bid, "jobs:allOpps", () => listOpportunities({}), {
              map: (d) => d.opportunities,
            })
          : Promise.resolve(null),
        hasSales
          ? fetchApiCached(bid, "jobs:pipelines", listPipelines, { map: (d) => d.pipelines })
          : Promise.resolve(null),
        hasTasks
          ? fetchApiCached(bid, "tasks:me", () => listTasks({ for: "me", done: true }), {
              map: (d) => d.tasks,
            })
          : Promise.resolve(null),
        hasCalendar ? getCalendar(today, addDays(today, 14)) : Promise.resolve(null),
        hasProjects
          ? fetchApiCached(bid, "projects", listProjects, { map: (d) => d.projects })
          : Promise.resolve(null),
        hasPublishing
          ? fetchApiCached(bid, "publishing:repairs", listRepairs, { map: (d) => d.repairs })
          : Promise.resolve(null),
        hasPortal ? listOpenRequests() : Promise.resolve(null),
        hasPortal ? getWaiting() : Promise.resolve(null),
        hasMoney ? getFinanceSummary(today, initialPeriod) : Promise.resolve(null),
        hasCustomers
          ? fetchApiCached(bid, "overview:website:30", () => getWebsiteAnalytics(30))
          : Promise.resolve(null),
      ]);
      if (cancelled) return;

      const next: OverviewCache = {
        ...(getViewCache<OverviewCache>(bid, "overview:snapshot") ?? {}),
        hydrated: true,
      };

      if (custRes?.ok) {
        setCustomers(custRes.data.customers);
        next.customers = custRes.data.customers;
      }
      if (oppRes?.ok) {
        setOpps(oppRes.data.opportunities);
        next.opps = oppRes.data.opportunities;
      }
      if (pipeRes?.ok) {
        setPipelines(pipeRes.data.pipelines);
        next.pipelines = pipeRes.data.pipelines;
      }
      if (pipeRes?.ok && oppRes?.ok) {
        const firstPipe = pipeRes.data.pipelines[0];
        if (firstPipe) {
          setViewCache(
            bid,
            `jobs:opps:${firstPipe.id}`,
            oppRes.data.opportunities.filter((o) => o.pipelineId === firstPipe.id),
          );
        }
      }
      if (taskRes?.ok) {
        setTasks(taskRes.data.tasks);
        next.tasks = taskRes.data.tasks;
      }
      if (calRes?.ok) {
        const items = calRes.data.items.filter((i) => i.kind === "event");
        setMeetings(items);
        next.meetings = items;
      }
      if (projRes?.ok) {
        setProjects(projRes.data.projects);
        next.projects = projRes.data.projects;
      }
      if (repairRes?.ok) {
        const list = repairRes.data.repairs;
        const stats = {
          total: list.length,
          published: list.filter((r) => r.latestContent?.status === "published").length,
        };
        setRepairStats(stats);
        next.repairStats = stats;
      }
      if (reqRes?.ok) {
        setRequests(reqRes.data.requests);
        next.requests = reqRes.data.requests;
      }
      if (waitRes?.ok) {
        setWaiting(waitRes.data);
        next.waiting = waitRes.data;
      }
      if (moneyRes?.ok) {
        setMoney(moneyRes.data.summary);
        next.money = moneyRes.data.summary;
      }
      if (webRes?.ok) {
        setWebsiteAnalytics(webRes.data);
        next.websiteAnalytics = webRes.data;
      }

      setViewCache(bid, "overview:snapshot", next);
      setReady(true);
    };

    void loadAll();
    return () => {
      cancelled = true;
    };
  }, [
    activeBusiness.id,
    hasCustomers,
    hasSales,
    hasTasks,
    hasCalendar,
    hasProjects,
    hasPublishing,
    hasPortal,
    hasMoney,
    today,
  ]);

  // Refetch finance summary only when the user changes the Trends period after initial load.
  useEffect(() => {
    if (!hasMoney || !ready || period === 6) return;
    let cancelled = false;
    void getFinanceSummary(today, period).then((res) => {
      if (!cancelled && res.ok) {
        setMoney(res.data.summary);
        patchCache({ money: res.data.summary });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasMoney, ready, today, period, patchCache]);

  const loadTasks = useCallback(async () => {
    if (!hasTasks) return;
    const res = await fetchApiCached(
      activeBusiness.id,
      "tasks:me",
      () => listTasks({ for: "me", done: true }),
      { force: true, map: (d) => d.tasks },
    );
    if (res.ok) {
      setTasks(res.data.tasks);
      patchCache({ tasks: res.data.tasks });
    }
  }, [activeBusiness.id, hasTasks, patchCache]);

  async function inspectMeeting(item: CalendarItem) {
    setOpenMeeting({ item, detail: null });
    const res = await getCalendarEvent(item.refId);
    if (res.ok) {
      setOpenMeeting((cur) => (cur?.item.refId === item.refId ? { item, detail: res.data.event } : cur));
    }
  }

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
    const current = customers.filter((c) => c.status !== "archived");
    return {
      total: customers.length,
      current: current.length,
      active: customers.filter((c) => c.status === "active").length,
      recent: current.filter((c) => new Date(c.createdAt).getTime() >= cutoff).length,
    };
  }, [customers]);
  const latest = useMemo(
    () =>
      [...(customers ?? [])]
        .filter((c) => c.status !== "archived")
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .slice(0, 5),
    [customers],
  );

  /* ——— Waiting ——— */
  const onYou: WaitRow[] = [
    // Your own tasks that are due now come first: they're the ones nobody else will do.
    ...tasks
      .filter((t) => !t.done && t.dueDate && t.dueDate <= today)
      .map((t) => ({
        key: `task-${t.id}`,
        tag: t.dueDate! < today ? "Task overdue" : "Task due today",
        title: t.title,
        sub: t.customerName ?? "Your task",
        when: t.dueDate! < today ? formatDay(t.dueDate!) : "Today",
        onSelect: () => setOpenTask(t),
      })),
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
    // Someone was locked in and the deposit invoice hasn't been raised.
    ...(waiting?.deposits ?? []).map((d) => ({
      key: `dep-${d.clientId}`,
      tag: "Deposit invoice to raise",
      title: d.customerName,
      sub: `${formatAud(d.depositCents)} deposit`,
      when: d.lockedInAt ? formatDate(d.lockedInAt) : "",
      to: `/app/customers/${d.clientId}?tab=portal&show=billing`,
    })),
    // A job finished and the balance hasn't been invoiced.
    ...(waiting?.finals ?? []).map((f) => ({
      key: `final-${f.projectId}`,
      tag: "Final invoice to raise",
      title: f.projectName,
      sub: `${f.customerName} · ${formatAud(f.balanceCents)} balance`,
      when: "",
      to: `/app/customers/${f.clientId}?tab=portal&show=billing`,
    })),
    // A customer who says they've paid is waiting on you to look and tick it off.
    ...(waiting?.invoices ?? [])
      .filter((i) => i.claimedPaidAt)
      .map((i) => ({
        key: `paid-${i.id}`,
        tag: "Payment to confirm",
        title: `Invoice ${i.number}`,
        sub: `${i.customerName} says it’s paid · ${formatAud(i.amountCents)}`,
        when: formatDate(i.claimedPaidAt!),
        to: `/app/customers/${i.clientId}?tab=portal&show=billing`,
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
      tag: s.kind === "signature" ? "To sign" : s.kind === "quote" ? "Quote to accept" : "To approve",
      title: s.title,
      sub: s.customerName,
      when: `Sent ${formatDate(s.createdAt)}`,
      to: `/app/customers/${s.clientId}?tab=portal&show=approvals`,
    })),
    ...(waiting?.invoices ?? [])
      .filter((i) => !i.claimedPaidAt)
      .map((i) => ({
        key: `inv-${i.id}`,
        tag: i.dueOn < today ? "Invoice overdue" : "Invoice to pay",
        title: `Invoice ${i.number}`,
        sub: `${i.customerName} · ${formatAud(i.amountCents)}`,
        when: `Due ${formatDay(i.dueOn)}`,
        to: `/app/customers/${i.clientId}?tab=portal&show=billing`,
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

  /* ——— Coming up: what has a date on it in the next two weeks ——— */
  const horizon = addDays(today, 14);
  const soon = (date: string | null): date is string => Boolean(date && date > today && date <= horizon);
  const comingUp: SoonRow[] = [
    ...meetings.map((m) => ({
      key: `event-${m.refId}`,
      tag: m.startTime ? `Meeting, ${clockLabel(m.startTime)}` : "Meeting",
      title: m.title,
      sub: m.customerName ?? "Your calendar",
      date: m.day,
      late: false,
      when: "",
      onSelect: () => void inspectMeeting(m),
    })),
    ...tasks
      .filter((t) => !t.done && soon(t.dueDate))
      .map((t) => ({
        key: `task-${t.id}`,
        tag: "Task",
        title: t.title,
        sub: t.customerName ?? "Your task",
        date: t.dueDate!,
        late: false,
        when: "",
        onSelect: () => setOpenTask(t),
      })),
    ...(projects ?? [])
      .filter((p) => p.status !== "done" && (p.dueDate === today || soon(p.dueDate)))
      .map((p) => ({
        key: `due-${p.id}`,
        tag: "Project due",
        title: p.name,
        sub: p.customerName,
        date: p.dueDate!,
        late: false,
        when: "",
        to: `/app/customers/${p.clientId}?tab=onboarding&show=projects`,
      })),
    ...openOpps
      .filter((o) => soon(o.nextFollowUp))
      .map((o) => ({
        key: `next-${o.id}`,
        tag: "Follow-up",
        title: o.title,
        sub: o.customerName,
        date: o.nextFollowUp!,
        late: false,
        when: "",
        to: `/app/customers/${o.clientId}?tab=sales`,
      })),
    ...openOpps
      .filter((o) => o.expectedCloseDate === today || soon(o.expectedCloseDate))
      .map((o) => ({
        key: `close-${o.id}`,
        tag: "Expected to close",
        title: o.title,
        sub: o.customerName,
        amount: formatAud(o.valueCents),
        date: o.expectedCloseDate!,
        late: false,
        when: "",
        to: `/app/customers/${o.clientId}?tab=sales`,
      })),
    ...(hasMoney ? (money?.due ?? []) : []).map((d) => ({
      key: `rec-${d.id}`,
      tag: d.direction === "in" ? "Money in" : "Payment",
      title: d.name,
      sub: d.customerName ?? (d.direction === "in" ? "Recurring income" : "Recurring cost"),
      amount: formatAud(d.amountCents),
      date: d.nextDue,
      late: d.nextDue < today,
      when: "",
      to: "/app/finance?show=recurring",
    })),
  ]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((r) => ({
      ...r,
      when: r.date === today ? "Today" : formatDay(r.date),
    }));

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

  /* ——— The headlines across the top: one per subject, whichever tab is open ——— */
  const lastMonth = money && money.months.length > 1 ? money.months[money.months.length - 2] : undefined;
  const lastNet = lastMonth ? lastMonth.inCents - lastMonth.outCents : null;
  const followUpsThisWeek = openOpps.filter(
    (o) => o.nextFollowUp && o.nextFollowUp <= addDays(today, 7),
  ).length;
  const nextDue = running
    .map((p) => p.dueDate)
    .filter((d): d is string => Boolean(d && d >= today))
    .sort()[0];
  const openPipelineValue = openOpps.reduce((t, o) => t + o.valueCents, 0);
  const glances: Glance[] = [
    ...(hasMoney
      ? [
          {
            tab: "money" as const,
            label: net < 0 ? "Short this month" : "Left over this month",
            value: money ? roundAud(Math.abs(net)) : "–",
            sub:
              !money || lastNet === null || !lastMonth
                ? " "
                : net === lastNet
                  ? `Same as ${monthName(lastMonth.month, LONG_MONTH).split(" ")[0]}`
                  : `${roundAud(Math.abs(net - lastNet))} ${net > lastNet ? "better" : "worse"} than ${
                      monthName(lastMonth.month, LONG_MONTH).split(" ")[0]
                    }`,
            alert: net < 0,
          },
        ]
      : []),
    ...(hasSales
      ? [
          {
            tab: "sales" as const,
            label: isAgency ? "Open pipeline" : "Open jobs",
            value: !opps ? "–" : isAgency ? roundAud(openPipelineValue) : count(openOpps.length),
            sub: !opps
              ? " "
              : isAgency
                ? followUpsThisWeek === 0
                  ? "No follow-ups due this week"
                  : `${plural(followUpsThisWeek, "follow-up")} due this week`
                : openPipelineValue > 0
                  ? roundAud(openPipelineValue)
                  : openOpps.length === 0
                    ? "All caught up"
                    : "In progress",
          },
        ]
      : []),
    ...(hasProjects
      ? [
          {
            tab: "delivery" as const,
            label: "Projects in progress",
            value: projects ? count(running.length) : "–",
            sub: !projects
              ? " "
              : overdueProjects.length > 0
                ? `${overdueProjects.length} overdue`
                : nextDue
                  ? `Next due ${nextDue === today ? "today" : formatDay(nextDue)}`
                  : "Nothing due soon",
            alert: overdueProjects.length > 0,
          },
        ]
      : []),
    {
      tab: "customers" as const,
      label: isAgency ? "Active customers" : "Customers",
      value: stats ? count(isAgency ? stats.active : stats.current) : "–",
      sub: !stats ? " " : stats.recent === 0 ? "None added this month" : `${stats.recent} new in 30d`,
    },
  ];
  const showTab = (t: TrendKey) => setParams({ show: t }, { replace: true });
  const toggleGlance = (t: TrendKey) => {
    const active = showTrends && (tab === t || (t === "money" && tab === "recurring"));
    setParams(active ? {} : { show: t }, { replace: true });
  };
  const hideTrends = () => setParams({}, { replace: true });

  const trend = trends[tab];
  const points: LinePoint[] = months.map((m) => ({
    label: monthName(m, SHORT_MONTH),
    longLabel: monthName(m, LONG_MONTH),
    values: trend.values(m),
  }));
  const chartTitle = `${TREND_LABEL[tab]} over the last ${period} months`;
  const waitRows = waitView === "you" ? onYou : onCustomers;
  const hasWaiting = onYou.length > 0 || (hasPortal && onCustomers.length > 0);
  const hasComingUp = comingUp.length > 0;
  const hasRecent = latest.length > 0;
  const pairSingleRailWithRecent = !showTrends && hasRecent && hasWaiting !== hasComingUp;
  const nothingWaitingOrSoon = !hasWaiting && !hasComingUp;

  const recentSection = hasRecent ? (
    <section className="frame dash__recent" aria-labelledby="recent-heading">
      <div className="frame__head dash__head">
        <h2 id="recent-heading" className="frame__title">
          Recent enquiries &amp; customers
        </h2>
        <Link className="link-btn link-btn--sm" to="/app/customers">
          View all
        </Link>
      </div>
      <ul className="rows">
        {latest.map((c) => {
          const job = c.openJobTitle ? splitJobTitle(c.openJobTitle) : null;
          return (
            <li key={c.id}>
              <Link className="rows__link rows__link--recent" to={`/app/customers/${c.id}`}>
                <span className="rows__stack">
                  <span className="rows__name">{c.name}</span>
                  <span className="rows__sub">
                    {job
                      ? `${job.title}${c.openJobStage ? ` · ${c.openJobStage}` : ""}`
                      : c.primaryPhone ?? c.primaryEmail ?? formatDate(c.updatedAt)}
                  </span>
                </span>
                <StatusBadge status={c.status} />
                <Icon name="chevronRight" className="row-link__chev" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  ) : null;

  return (
    <PageGate ready={ready}>
      <h1 className="visually-hidden">{activeBusiness.name} overview</h1>

      <div className={showTrends ? "dash" : "dash dash--calm"}>
        <ul className="glances" aria-label="Headlines">
          {glances.map((g) => {
            const on = showTrends && (tab === g.tab || (g.tab === "money" && tab === "recurring"));
            return (
              <li key={g.tab}>
                <button
                  type="button"
                  className={on ? "glance glance--on" : "glance"}
                  aria-expanded={on}
                  aria-label={`${g.label}: ${g.value}. ${g.sub.trim()} ${on ? "Hide" : "Show"} ${TREND_LABEL[g.tab].toLowerCase()} trends.`}
                  onClick={() => toggleGlance(g.tab)}
                >
                  <span className="glance__label">{g.label}</span>
                  <span className="glance__value num">{g.value}</span>
                  <span className={g.alert ? "glance__sub glance__sub--alert" : "glance__sub"}>{g.sub}</span>
                </button>
              </li>
            );
          })}
          {hasPublishing && !hasMoney && !hasProjects && (
            <li className="glances__span-odd">
              <Link className="glance glance--link" to="/app/publishing">
                <span className="glance__label">Content</span>
                <span className="glance__value num">{repairStats ? count(repairStats.total) : "–"}</span>
                <span className="glance__sub">
                  {!repairStats
                    ? " "
                    : repairStats.published > 0
                      ? `${repairStats.published} live on site`
                      : "Tap to capture"}
                </span>
              </Link>
            </li>
          )}
        </ul>

        {showTrends && (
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
                  onClick={() => showTab(t)}
                >
                  {TREND_LABEL[t]}
                </button>
              ))}
            </div>
            <div className="dash__head-tools">
              <SegmentedControl
                label="How far back"
                value={String(period)}
                options={PERIODS.map((p) => ({ value: String(p), label: `${p}m` }))}
                onChange={(v) => setPeriod(Number(v) as Period)}
              />
              <button type="button" className="icon-btn" aria-label="Hide trends" onClick={hideTrends}>
                <Icon name="close" />
              </button>
            </div>
          </div>

          <div className="dash__split" role="tabpanel" id="trend-panel" aria-labelledby={`trend-${tab}`}>
            <div className="dash__chart">
              <dl className="figures" key={tab}>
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
            <aside className="dash__side" key={tab}>
              {trend.side}
              <Link className="link-btn dash__side-link" to={trend.link.to}>
                {trend.link.label}
              </Link>
            </aside>
          </div>
        </section>
        )}

        {nothingWaitingOrSoon ? (
          <div className="frame dash__calm-bar">
            <span className="dash__calm-status">
              <span className="analytics-live__dot" aria-hidden="true" />
              All caught up · Nothing due in the next 2 weeks
            </span>
            {hasCalendar && (
              <Link className="link-btn link-btn--sm" to="/app/calendar">
                Calendar
              </Link>
            )}
          </div>
        ) : (
        <div className="dash__rail">
        {hasWaiting && (
        <section
          className={onYou.length > 0 ? "frame frame--attention dash__waiting" : "frame dash__waiting"}
          aria-labelledby="waiting-heading"
        >
          <div className="frame__head dash__head">
            <h2 id="waiting-heading" className="frame__title">
              Waiting
            </h2>
            {hasPortal && (
              <SegmentedControl
                label="Waiting on whom"
                value={waitView}
                options={[
                  { value: "you", label: "On you", count: onYou.length },
                  { value: "customers", label: "Customers", count: onCustomers.length },
                ]}
                onChange={(v) => {
                  setWaitView(v);
                  setShowAllWaiting(false);
                }}
              />
            )}
          </div>
          {waitRows.length === 0 ? (
            <p className="dash__none dash__none--pad">
              {waitView === "you" ? "Nothing is waiting on you." : "Nothing is sitting with a customer."}
            </p>
          ) : (
            <ul className="rows rows--arrive" key={waitView}>
              {(showAllWaiting ? waitRows : waitRows.slice(0, 5)).map((r) => (
                <li key={r.key}>
                  {r.onSelect ? (
                    <button
                      type="button"
                      className="rows__link rows__link--request rows__btn"
                      onClick={r.onSelect}
                    >
                      <span className="rows__stack">
                        <span className="rows__name">{r.title}</span>
                        <span className="rows__sub">
                          {r.tag} · {r.sub}
                        </span>
                      </span>
                      <span className="rows__date num">{r.when}</span>
                      <Icon name="chevronRight" className="row-link__chev" />
                    </button>
                  ) : (
                    <Link className="rows__link rows__link--request" to={r.to!}>
                      <span className="rows__stack">
                        <span className="rows__name">{r.title}</span>
                        <span className="rows__sub">
                          {r.tag} · {r.sub}
                        </span>
                      </span>
                      <span className="rows__date num">{r.when}</span>
                      <Icon name="chevronRight" className="row-link__chev" />
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
          {waitRows.length > 5 && (
            <button
              type="button"
              className="frame__foot frame__foot--btn"
              aria-expanded={showAllWaiting}
              onClick={() => setShowAllWaiting((v) => !v)}
            >
              {showAllWaiting ? "Show fewer" : `Show ${waitRows.length - 5} more`}
            </button>
          )}
        </section>
        )}

        {hasComingUp && (
        <section className="frame dash__soon" aria-labelledby="soon-heading">
          <div className="frame__head dash__head">
            <h2 id="soon-heading" className="frame__title">
              Coming up
            </h2>
            {hasCalendar ? (
              <Link className="link-btn link-btn--sm" to="/app/calendar">
                Open calendar
              </Link>
            ) : (
              <span className="dash__head-note">Next two weeks</span>
            )}
          </div>
          {comingUp.length === 0 ? (
            <p className="dash__none dash__none--pad">Nothing has a date on it in the next two weeks.</p>
          ) : (
            <ul className="rows">
              {(showAllSoon ? comingUp : comingUp.slice(0, 5)).map((r) => {
                const rowClass = r.amount
                  ? "rows__link rows__link--soon rows__link--soon-amt"
                  : "rows__link rows__link--soon";
                const content = (
                  <>
                    <span className={r.late ? "rows__day rows__day--late num" : "rows__day num"}>
                      {r.late && <span className="rows__day-flag">Overdue</span>}
                      {r.when}
                    </span>
                    <span className="rows__stack">
                      <span className="rows__name">{r.title}</span>
                      <span className="rows__sub">
                        {r.tag} · {r.sub}
                      </span>
                    </span>
                    {r.amount && <span className="rows__amount num">{r.amount}</span>}
                    <Icon name="chevronRight" className="row-link__chev" />
                  </>
                );
                return (
                  <li key={r.key}>
                    {r.onSelect ? (
                      <button type="button" className={`${rowClass} rows__btn`} onClick={r.onSelect}>
                        {content}
                      </button>
                    ) : (
                      <Link className={rowClass} to={r.to!}>
                        {content}
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {comingUp.length > 5 && (
            <button
              type="button"
              className="frame__foot frame__foot--btn"
              aria-expanded={showAllSoon}
              onClick={() => setShowAllSoon((v) => !v)}
            >
              {showAllSoon ? "Show fewer" : `Show ${comingUp.length - 5} more`}
            </button>
          )}
        </section>
        )}
        {pairSingleRailWithRecent && recentSection}
        </div>
        )}

        {!pairSingleRailWithRecent && recentSection}

        {activeBusiness.modules.includes("crm") && (
          <WebsiteAnalyticsCard
            businessId={activeBusiness.id}
            initialData={websiteAnalytics}
          />
        )}
      </div>

      <TaskSlideOver
        task={openTask}
        onClose={() => setOpenTask(null)}
        onChanged={async (message) => {
          setOpenTask(null);
          notify(message);
          await loadTasks();
        }}
      />

      <SlideOver
        open={openMeeting !== null}
        title={openMeeting?.item.title ?? "Meeting"}
        onClose={() => setOpenMeeting(null)}
      >
        {openMeeting && (
          <div className="stack">
            <p className="panel-context">
              {longDay(openMeeting.item.day)} ·{" "}
              {timeRange(openMeeting.item.startTime, openMeeting.detail?.endTime ?? null)}
            </p>
            {openMeeting.item.customerName && openMeeting.item.clientId && (
              <p>
                Customer:{" "}
                <Link to={`/app/customers/${openMeeting.item.clientId}`}>
                  {openMeeting.item.customerName}
                </Link>
              </p>
            )}
            {openMeeting.detail?.place && (
              <p>
                {/^https?:\/\//i.test(openMeeting.detail.place) ? (
                  <a
                    className="btn btn--primary btn--sm"
                    href={openMeeting.detail.place}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Join call
                  </a>
                ) : (
                  openMeeting.detail.place
                )}
              </p>
            )}
            {openMeeting.detail?.notes && <p className="request__body">{openMeeting.detail.notes}</p>}
            <div className="form__actions">
              <Link
                className="btn btn--ghost btn--sm"
                to={`/app/calendar?month=${openMeeting.item.day.slice(0, 7)}&event=${openMeeting.item.refId}`}
              >
                Edit in Calendar
              </Link>
            </div>
          </div>
        )}
      </SlideOver>
    </PageGate>
  );
}
