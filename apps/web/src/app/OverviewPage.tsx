import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Customer } from "@tavelle/contracts";
import { formatAud, type Opportunity } from "@tavelle/contracts";
import {
  listCustomers,
  listOpenRequests,
  listOpportunities,
  type OpenRequest,
} from "../lib/api";
import { todayIso } from "./SalesPages";
import { useWorkspace } from "./AppLayout";
import { Icon, PageHeader, StatusBadge, formatDate, formatDateTime } from "./ui";

const THIRTY_DAYS = 1000 * 60 * 60 * 24 * 30;

export function OverviewPage() {
  const { activeBusiness, orgName, canManage } = useWorkspace();
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasCustomers = activeBusiness.modules.includes("crm");
  const hasPortal = hasCustomers && activeBusiness.modules.includes("portal");
  const [waiting, setWaiting] = useState<OpenRequest[]>([]);
  const hasSales = hasCustomers && activeBusiness.modules.includes("sales");
  const [openOpps, setOpenOpps] = useState<Opportunity[] | null>(null);

  useEffect(() => {
    if (!hasSales) return;
    let cancelled = false;
    void listOpportunities({}).then((res) => {
      if (!cancelled && res.ok) {
        setOpenOpps(res.data.opportunities.filter((o) => o.status === "open"));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasSales]);

  const overdue = (openOpps ?? []).filter((o) => o.nextFollowUp && o.nextFollowUp <= todayIso());

  useEffect(() => {
    if (!hasPortal) return;
    let cancelled = false;
    void listOpenRequests().then((res) => {
      if (!cancelled && res.ok) setWaiting(res.data.requests);
    });
    return () => {
      cancelled = true;
    };
  }, [hasPortal]);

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
    () =>
      [...(customers ?? [])]
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
        .slice(0, 6),
    [customers],
  );

  const figure = (n: number | undefined) => (n === undefined ? "–" : String(n));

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

  return (
    <>
      <PageHeader
        title={activeBusiness.name}
        description={`Where things stand in this ${orgName} business.`}
      />

      <dl className={hasSales ? "kpis kpis--4" : "kpis"}>
        <div className="kpi">
          <dt>Customers</dt>
          <dd className="num">{figure(stats?.total)}</dd>
        </div>
        <div className="kpi">
          <dt>Active</dt>
          <dd className="num">{figure(stats?.active)}</dd>
        </div>
        <div className="kpi">
          <dt>Added in the last 30 days</dt>
          <dd className="num">{figure(stats?.recent)}</dd>
        </div>
        {hasSales && (
          <div className="kpi">
            <dt>
              Open pipeline
              {openOpps ? ` · ${openOpps.length} ${openOpps.length === 1 ? "opportunity" : "opportunities"}` : ""}
            </dt>
            <dd className="num">
              {openOpps ? formatAud(openOpps.reduce((t, o) => t + o.valueCents, 0)) : "–"}
            </dd>
          </div>
        )}
      </dl>

      <div
        className={
          overdue.length > 0 || waiting.length > 0
            ? "overview-grid overview-grid--split"
            : "overview-grid"
        }
      >
        <div className="overview-grid__main">
          <section className="frame" aria-labelledby="recent-heading">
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
        {(overdue.length > 0 || waiting.length > 0) && (
          <div className="overview-grid__aside">
            {overdue.length > 0 && (
              <section className="frame frame--attention" aria-labelledby="followups-heading">
                <div className="frame__head">
                  <h2 id="followups-heading" className="frame__title">
                    Follow-ups due
                  </h2>
                  <Link className="link-btn" to="/app/pipeline">
                    Open pipeline
                  </Link>
                </div>
                <ul className="rows">
                  {overdue.slice(0, 6).map((o) => (
                    <li key={o.id}>
                      <Link
                        className="rows__link rows__link--request"
                        to={`/app/customers/${o.clientId}?tab=sales`}
                      >
                        <span className="rows__stack">
                          <span className="rows__name">{o.title}</span>
                          <span className="rows__sub">{o.customerName}</span>
                        </span>
                        <span className="rows__date num">
                          {o.nextFollowUp === todayIso() ? "Today" : `Due ${formatDate(o.nextFollowUp!)}`}
                        </span>
                        <Icon name="chevronRight" className="row-link__chev" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {waiting.length > 0 && (
              <section className="frame frame--attention" aria-labelledby="waiting-heading">
                <div className="frame__head frame__head--plain">
                  <h2 id="waiting-heading" className="frame__title">
                    Customers waiting on a reply
                  </h2>
                </div>
                <ul className="rows">
                  {waiting.map((r) => (
                    <li key={r.id}>
                      <Link className="rows__link rows__link--request" to={`/app/customers/${r.clientId}?tab=requests`}>
                        <span className="rows__stack">
                          <span className="rows__name">{r.customerName}</span>
                          <span className="rows__sub">
                            {r.authorName}: {r.body}
                          </span>
                        </span>
                        <span className="rows__date num">{formatDateTime(r.createdAt)}</span>
                        <Icon name="chevronRight" className="row-link__chev" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </>
  );
}
