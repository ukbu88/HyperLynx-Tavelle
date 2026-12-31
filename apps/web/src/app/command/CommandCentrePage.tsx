import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  getCommandCentre,
  runMonitoringSweep,
  type CommandCentreSnapshot,
  type OcpSignalRecord,
  type RunMonitoringSweepResult,
} from "../../lib/api";
import { useOrgWorkspace } from "../AppLayout";
import { fmtDateTime } from "../ocp/formatters";
import { PageGate } from "../PageGate";
import { PageHeader, SegmentedControl } from "../ui";
import { FindingsAndGroupsTab } from "./FindingsAndGroupsTab";
import { InvestigationQueueTab } from "./InvestigationQueueTab";
import { JobsAndBudgetsTab } from "./JobsAndBudgetsTab";
import { MonitoringConfigTab } from "./MonitoringConfigTab";
import { PortfolioOverviewTab } from "./PortfolioOverviewTab";
import { SignalEvidenceDrawer } from "./SignalEvidenceDrawer";
import "../ocp.css";

type CommandTab = "portfolio" | "findings" | "investigations" | "jobs" | "config";

export function CommandCentrePage() {
  const { activeOrg, canManage, openBusiness, notify } = useOrgWorkspace();
  const navigate = useNavigate();

  const [tab, setTab] = useState<CommandTab>("portfolio");
  const [data, setData] = useState<CommandCentreSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [selectedSignal, setSelectedSignal] = useState<OcpSignalRecord | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [sweeping, setSweeping] = useState(false);
  const [sweepBanner, setSweepBanner] = useState<RunMonitoringSweepResult | null>(null);
  const [sweepError, setSweepError] = useState<string | null>(null);

  const loadSnapshot = useCallback(async () => {
    setError(null);
    const res = await getCommandCentre();
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setData(res.data);
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot, activeOrg.orgId]);

  const businessNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const biz of data?.businesses ?? []) {
      map.set(biz.id, biz.name);
    }
    return map;
  }, [data?.businesses]);

  const handleOpenSignal = useCallback((sig: OcpSignalRecord) => {
    setSelectedSignal(sig);
    setDrawerOpen(true);
  }, []);

  const handleSignalUpdated = useCallback(
    (updated: OcpSignalRecord) => {
      setSelectedSignal(updated);
      setRefreshKey((k) => k + 1);
      void loadSnapshot();
    },
    [loadSnapshot],
  );

  const handleOpenBusiness = useCallback(
    async (businessId: string) => {
      if (await openBusiness(businessId)) {
        navigate("/app/website");
      }
    },
    [openBusiness, navigate],
  );

  const handleRunSweep = useCallback(async () => {
    if (!canManage || sweeping) return;
    setSweeping(true);
    setSweepError(null);
    setSweepBanner(null);
    const res = await runMonitoringSweep({ force: true });
    setSweeping(false);
    if (!res.ok) {
      setSweepError(res.error);
      notify(res.error, "error");
      return;
    }
    setSweepBanner(res.data);
    setRefreshKey((k) => k + 1);
    void loadSnapshot();
    notify(
      `Sweep finished: ${res.data.checksRun} checks, ${res.data.signalsDetected} signals detected.`,
      "ok",
    );
  }, [canManage, sweeping, notify, loadSnapshot]);

  return (
    <PageGate ready={data !== null || error !== null}>
      <div className="ocp-page cmd-page">
        <PageHeader
          title="Command Centre"
          description="Management-by-exception monitoring across your portfolio."
          meta={
            data ? (
              <span className="cmd-muted">
                Updated {fmtDateTime(data.generatedAt)} · {data.summary.totalBusinesses} businesses
              </span>
            ) : undefined
          }
          actions={
            canManage ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={sweeping}
                onClick={() => void handleRunSweep()}
              >
                {sweeping ? "Running sweep…" : "Run sweep"}
              </button>
            ) : undefined
          }
        />

        {sweepError && (
          <div className="ocp-honesty-callout cmd-flush-callout cmd-sweep-banner--err" role="alert">
            <strong>Sweep failed:</strong> {sweepError}
          </div>
        )}

        {sweepBanner && (
          <div className="cmd-sweep-banner" role="status">
            <div className="cmd-sweep-banner__main">
              <strong>Sweep {sweepBanner.status.replace(/_/g, " ")}</strong>
              <span className="num">{sweepBanner.checksRun} checks run</span>
              <span aria-hidden="true">·</span>
              <span className="num">{sweepBanner.signalsDetected} signals detected</span>
              <span aria-hidden="true">·</span>
              <span className="num">{sweepBanner.modelCalls} model calls</span>
              <span aria-hidden="true">·</span>
              <span className="num">{sweepBanner.cacheHits} cache hits</span>
              <span aria-hidden="true">·</span>
              <span className="num">{sweepBanner.deterministicSkips} deterministic skips</span>
              {sweepBanner.budgetBlockedCalls > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="num cmd-warn-text">
                    {sweepBanner.budgetBlockedCalls} budget-blocked
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              className="link-btn"
              onClick={() => setSweepBanner(null)}
              aria-label="Dismiss sweep summary"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="ocp-tabs-wrap">
          <SegmentedControl
            label="Command Centre section"
            value={tab}
            options={[
              { value: "portfolio", label: "Portfolio" },
              {
                value: "findings",
                label: "Findings & Groups",
                count: data ? data.summary.openSignalsCount : undefined,
              },
              {
                value: "investigations",
                label: "Investigation Queue",
                count: data ? data.summary.queuedInvestigationsCount : undefined,
              },
              { value: "jobs", label: "Jobs & Budgets" },
              { value: "config", label: "Configuration" },
            ]}
            onChange={(v) => setTab(v)}
          />
        </div>

        {error && (
          <div className="frame">
            <div className="frame__state">
              <p className="form__error" role="alert">
                {error}
              </p>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => void loadSnapshot()}
              >
                Try again
              </button>
            </div>
          </div>
        )}

        {!error && data && tab === "portfolio" && (
          <PortfolioOverviewTab
            data={data}
            businessNameMap={businessNameMap}
            onOpenSignal={handleOpenSignal}
            onOpenBusiness={(id) => void handleOpenBusiness(id)}
            onSwitchTab={(next) => setTab(next)}
          />
        )}

        {!error && data && tab === "findings" && (
          <FindingsAndGroupsTab
            businesses={data.businesses}
            businessNameMap={businessNameMap}
            refreshKey={refreshKey}
            onOpenSignal={handleOpenSignal}
          />
        )}

        {!error && data && tab === "investigations" && (
          <InvestigationQueueTab
            canManage={canManage}
            businessNameMap={businessNameMap}
            refreshKey={refreshKey}
            onOpenSignal={handleOpenSignal}
            onNotify={notify}
          />
        )}

        {!error && data && tab === "jobs" && (
          <JobsAndBudgetsTab
            initialDigest={data.digestPreview.daily}
            refreshKey={refreshKey}
          />
        )}

        {!error && data && tab === "config" && (
          <MonitoringConfigTab
            orgId={activeOrg.orgId}
            canManage={canManage}
            businesses={data.businesses}
            onNotify={notify}
            onConfigChanged={() => {
              setRefreshKey((k) => k + 1);
              void loadSnapshot();
            }}
          />
        )}

        <SignalEvidenceDrawer
          signal={selectedSignal}
          open={drawerOpen}
          canManage={canManage}
          businessNameMap={businessNameMap}
          onClose={() => setDrawerOpen(false)}
          onSignalUpdated={handleSignalUpdated}
          onNotify={notify}
        />
      </div>
    </PageGate>
  );
}
