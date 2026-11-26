import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Customer } from "@tavelle/contracts";
import { listCustomers } from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { Icon, PageHeader, StatusBadge, formatDate } from "./ui";

const THIRTY_DAYS = 1000 * 60 * 60 * 24 * 30;

export function OverviewPage() {
  const { activeBusiness, orgName, canManage } = useWorkspace();
  const [customers, setCustomers] = useState<Customer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasCustomers = activeBusiness.modules.includes("crm");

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

      <dl className="kpis">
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
      </dl>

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
    </>
  );
}
