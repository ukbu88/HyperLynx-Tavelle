import type {
  OcpAiAgentsData,
  OcpHealthData,
  OcpHeatmapsData,
  OcpIntelligenceContextBundle,
  OcpLocationsData,
  OcpOverviewData,
} from "../../lib/api";
import { fmtMs, resolvePageTitle } from "./formatters";

export type InsightTarget =
  | { tab: "leads"; sub?: "funnels" | "attribution" }
  | { tab: "behaviour"; sub?: "pages" | "interactions" | "heatmaps" | "journeys" | "content_media" }
  | { tab: "traffic"; sub?: "locations" | "sources" | "ai_agents" }
  | { tab: "technical"; sub?: "health" | "deployments" | "blueprint" | "context" };

export interface WebsiteInsight {
  id: string;
  kind: "concern" | "opportunity" | "trend";
  headline: string;
  evidence: string;
  actionLabel: string;
  target: InsightTarget;
  priority: number;
}

export function deriveWebsiteInsights(input: {
  overview: OcpOverviewData;
  bundle: OcpIntelligenceContextBundle | null;
  locations: OcpLocationsData | null;
  aiAgents: OcpAiAgentsData | null;
  health: OcpHealthData | null;
  heatmaps: OcpHeatmapsData | null;
  titleMap: ReadonlyMap<string, string>;
}): WebsiteInsight[] {
  const { overview, bundle, locations, aiAgents, health, heatmaps, titleMap } = input;
  const insights: WebsiteInsight[] = [];

  const sessions = overview.estimated.sessions;
  const pageviews = overview.measured.pageviews;
  const intents =
    overview.measured.callClicks +
    overview.measured.whatsappClicks +
    overview.measured.bookingClicks +
    overview.measured.formStarts;
  const confirmed = overview.measured.confirmedEnquiries + overview.measured.confirmedBookings;

  // 1. Telemetry gap: activity exists (CTAs/leads/sessions) but 0 pageviews recorded.
  if (pageviews === 0 && (sessions > 0 || confirmed > 0 || intents > 0)) {
    insights.push({
      id: "telemetry-zero-pageviews",
      kind: "concern",
      headline: `0 page views recorded alongside ${sessions} session${sessions === 1 ? "" : "s"} and ${confirmed + intents} interaction${confirmed + intents === 1 ? "" : "s"}.`,
      evidence: "Check consent gating or tracker mount order before reading conversion rates.",
      actionLabel: "Check health",
      target: { tab: "technical", sub: "health" },
      priority: 100,
    });
  }

  // 2. Core Web Vitals speed alert (LCP / INP).
  if (health?.vitals.lcp.avgMs && health.vitals.lcp.avgMs >= 2500) {
    insights.push({
      id: "cwv-lcp-high",
      kind: "concern",
      headline: `Average largest paint is ${fmtMs(health.vitals.lcp.avgMs)} (target under 2.5 s) across ${health.vitals.lcp.samples} sample${health.vitals.lcp.samples === 1 ? "" : "s"}.`,
      evidence: `${health.errorTotals.jsErrors} JS errors · ${health.errorTotals.failedRequests} failed requests.`,
      actionLabel: "Inspect speed",
      target: { tab: "technical", sub: "health" },
      priority: 92,
    });
  } else if (health?.vitals.inp.avgMs && health.vitals.inp.avgMs >= 200) {
    insights.push({
      id: "cwv-inp-high",
      kind: "concern",
      headline: `Interaction responsiveness averages ${fmtMs(health.vitals.inp.avgMs)} (target under 200 ms).`,
      evidence: `Measured across ${health.vitals.inp.samples} interactions.`,
      actionLabel: "Inspect speed",
      target: { tab: "technical", sub: "health" },
      priority: 80,
    });
  }

  // 3. Click friction on key page (non-interactive or frustration clicks).
  if (heatmaps && heatmaps.semanticTargets.length > 0) {
    const totalClicks = heatmaps.semanticTargets.reduce((sum, t) => sum + t.clicks, 0);
    const nonInteractiveClicks = heatmaps.semanticTargets.reduce(
      (sum, t) => sum + t.nonInteractiveClicks,
      0,
    );
    const frustrationClicks = heatmaps.semanticTargets.reduce(
      (sum, t) => sum + t.frustrationClicks,
      0,
    );
    if (totalClicks >= 10) {
      const nonIntPct = Math.round((nonInteractiveClicks / totalClicks) * 100);
      if (nonIntPct >= 25 || frustrationClicks >= 2) {
        const pageLabel = resolvePageTitle(heatmaps.selected.path, titleMap);
        insights.push({
          id: "heatmap-friction",
          kind: "concern",
          headline: `${nonIntPct}% of clicks on ${pageLabel} (${nonInteractiveClicks}/${totalClicks}) hit non-interactive areas.`,
          evidence:
            frustrationClicks > 0
              ? `Includes ${frustrationClicks} repeated frustration click${frustrationClicks === 1 ? "" : "s"}.`
              : `Visitors expect elements on ${heatmaps.selected.path} to respond.`,
          actionLabel: "View heatmap",
          target: { tab: "behaviour", sub: "heatmaps" },
          priority: 88,
        });
      }
    }
  }

  // 4. Steepest funnel drop-off from the intelligence bundle.
  if (bundle?.funnels?.length) {
    const primary =
      bundle.funnels.find((f) => (f.steps[0]?.sessions ?? 0) >= 10) ?? bundle.funnels[0];
    if (primary && (primary.steps[0]?.sessions ?? 0) >= 10) {
      let worst: { label: string; dropPct: number; dropped: number; from: number } | null = null;
      for (let i = 1; i < primary.steps.length; i++) {
        const prev = primary.steps[i - 1]!;
        const curr = primary.steps[i]!;
        const dropPct = curr.dropOffRatePct ?? 0;
        if (prev.sessions >= 10 && dropPct >= 75) {
          if (!worst || dropPct > worst.dropPct) {
            worst = {
              label: curr.label,
              dropPct,
              dropped: curr.dropOffFromPrev,
              from: prev.sessions,
            };
          }
        }
      }
      if (worst) {
        insights.push({
          id: "funnel-dropoff",
          kind: "concern",
          headline: `${Math.round(worst.dropPct)}% of visits (${worst.dropped}/${worst.from}) drop before "${worst.label}" in ${primary.name}.`,
          evidence: "Verify both the call-to-action visibility and event tracking match.",
          actionLabel: "Open funnels",
          target: { tab: "leads", sub: "funnels" },
          priority: 85,
        });
      }
    }
  }

  // 5. Device scroll engagement divergence.
  const activeDevices = overview.devices.filter((d) => d.pageviews >= 10 && d.device !== "unknown");
  const mob = activeDevices.find((d) => d.device === "mobile");
  const desk = activeDevices.find((d) => d.device === "desktop");
  if (mob && desk && Math.abs(mob.avgMaxScrollPct - desk.avgMaxScrollPct) >= 20) {
    const deeper = mob.avgMaxScrollPct > desk.avgMaxScrollPct ? mob : desk;
    const shallower = mob.avgMaxScrollPct > desk.avgMaxScrollPct ? desk : mob;
    insights.push({
      id: "device-scroll-gap",
      kind: "trend",
      headline: `${deeper.device === "mobile" ? "Mobile" : "Desktop"} visitors scroll ${Math.round(deeper.avgMaxScrollPct / Math.max(1, shallower.avgMaxScrollPct))}× deeper (${deeper.avgMaxScrollPct}% vs ${shallower.avgMaxScrollPct}%).`,
      evidence: `${deeper.pageviews} ${deeper.device} views vs ${shallower.pageviews} ${shallower.device} views.`,
      actionLabel: "Compare pages",
      target: { tab: "behaviour", sub: "pages" },
      priority: 70,
    });
  }

  // 6. Traffic mix + AI discovery opportunity.
  const direct = overview.channels.find((c) => c.channel === "direct");
  const organic = overview.channels.find((c) => c.channel === "organic");
  if (sessions >= 10 && direct && direct.sessions / sessions >= 0.75) {
    const directPct = Math.round((direct.sessions / sessions) * 100);
    const organicCount = organic?.sessions ?? 0;
    const aiHits = aiAgents?.totals.totalHits ?? 0;
    insights.push({
      id: "channel-concentration",
      kind: "opportunity",
      headline: `${directPct}% of visits are direct (${organicCount} from search)${aiHits > 0 ? `, while AI engines crawled ${aiHits}×` : ""}.`,
      evidence:
        aiHits > 0
          ? `AI referrals are currently ${aiAgents?.totals.humanAiReferralSessions ?? 0} visits — room to convert crawler interest into discovery.`
          : "Adding search/UTM attribution unlocks clearer ROI by channel.",
      actionLabel: aiHits > 0 ? "View AI Search" : "View sources",
      target: { tab: "traffic", sub: aiHits > 0 ? "ai_agents" : "sources" },
      priority: 68,
    });
  } else if (aiAgents && aiAgents.totals.totalHits >= 15 && aiAgents.totals.humanAiReferralSessions === 0) {
    insights.push({
      id: "ai-crawl-demand",
      kind: "opportunity",
      headline: `AI engines crawled this site ${aiAgents.totals.totalHits} times across ${aiAgents.totals.uniqueAgents} agents, with 0 AI-referred human visits yet.`,
      evidence: "Strong crawler indexing ahead of measurable referral traffic.",
      actionLabel: "View AI Search",
      target: { tab: "traffic", sub: "ai_agents" },
      priority: 62,
    });
  }

  // 7. Geographic concentration (when captured).
  if (locations && locations.totals.sessionsWithGeo >= 5 && locations.byState[0]) {
    const topState = locations.byState[0];
    if (topState.sharePct >= 60) {
      insights.push({
        id: "geo-concentration",
        kind: "trend",
        headline: `${topState.sharePct}% of located visits (${topState.sessions}/${locations.totals.sessionsWithGeo}) originate from ${topState.regionName || topState.regionCode || topState.countryCode}.`,
        evidence: `${locations.totals.uniqueStates} state/region${locations.totals.uniqueStates === 1 ? "" : "s"} recorded via edge routing.`,
        actionLabel: "All locations",
        target: { tab: "traffic", sub: "locations" },
        priority: 55,
      });
    }
  }

  // 8. JS error spike check (only if errors > 0).
  if (overview.measured.jsErrors > 0 || overview.measured.failedRequests > 0) {
    insights.push({
      id: "errors-present",
      kind: "concern",
      headline: `${overview.measured.jsErrors} JS error${overview.measured.jsErrors === 1 ? "" : "s"} and ${overview.measured.failedRequests} failed request${overview.measured.failedRequests === 1 ? "" : "s"} logged.`,
      evidence: "Runtime errors can silently block enquiry submissions.",
      actionLabel: "Inspect errors",
      target: { tab: "technical", sub: "health" },
      priority: 95,
    });
  }

  return insights.sort((a, b) => b.priority - a.priority).slice(0, 4);
}

const KIND_LABELS: Record<WebsiteInsight["kind"], string> = {
  concern: "Attention",
  opportunity: "Opportunity",
  trend: "Trend",
};

export function WebsiteIntelligenceBrief({
  insights,
  onNavigate,
}: {
  insights: WebsiteInsight[];
  onNavigate: (target: InsightTarget) => void;
}) {
  if (insights.length === 0) return null;

  return (
    <section className="frame ocp-brief" aria-label="Key signals">
      <div className="frame__head">
        <h2 className="frame__title">Key signals</h2>
        <span className="field__hint" style={{ margin: 0 }}>
          Derived from live metrics
        </span>
      </div>
      <ul className="ocp-brief__list">
        {insights.map((item) => (
          <li key={item.id} className="ocp-brief__row">
            <span className={`ocp-brief__dot ocp-brief__dot--${item.kind}`} aria-hidden="true" />
            <div className="ocp-brief__body">
              <p className="ocp-brief__headline">
                <span className="ocp-brief__tag">{KIND_LABELS[item.kind]}</span>
                {item.headline}
              </p>
              <p className="ocp-brief__evidence">{item.evidence}</p>
            </div>
            <button
              type="button"
              className="ocp-brief__cta"
              onClick={() => onNavigate(item.target)}
            >
              {item.actionLabel} →
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
