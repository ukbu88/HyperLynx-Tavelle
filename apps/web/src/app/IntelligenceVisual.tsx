import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { IntelligenceVisual, IntelligenceVisualTone } from "@tavelle/contracts";

function isSafeInternalPath(href: string | undefined): href is string {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//");
}

function toneColor(tone: IntelligenceVisualTone | undefined, fallbackIdx = 0): string {
  switch (tone) {
    case "signal":
      return "var(--signal)";
    case "ok":
      return "var(--ok)";
    case "danger":
      return "var(--danger)";
    case "warn":
      return "var(--viz-3)";
    default: {
      const cycle = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)"] as const;
      return cycle[fallbackIdx % cycle.length] ?? "var(--viz-1)";
    }
  }
}

function MaybeLink({
  href,
  className,
  onNavigate,
  children,
}: {
  href?: string;
  className: string;
  onNavigate?: () => void;
  children: ReactNode;
}) {
  if (isSafeInternalPath(href)) {
    return (
      <Link to={href} className={`${className} intel-viz__link`} onClick={onNavigate}>
        {children}
      </Link>
    );
  }
  return <div className={className}>{children}</div>;
}

/**
 * Sleek frosted shimmer shown while a `tavelle-viz` block is mid-stream,
 * preventing incomplete JSON syntax from flashing in the chat bubble.
 */
export function IntelligenceVisualSkeleton() {
  return (
    <div className="intel-viz intel-viz--loading" role="status" aria-live="polite">
      <div className="intel-viz__head">
        <span className="intel-viz__title">Rendering visual…</span>
      </div>
      <div className="intel-viz__shimmer-grid">
        <span className="skeleton" style={{ width: "86%" }} />
        <span className="skeleton" style={{ width: "62%" }} />
        <span className="skeleton" style={{ width: "74%" }} />
      </div>
    </div>
  );
}

function MetricsWidget({
  visual,
  onNavigate,
}: {
  visual: Extract<IntelligenceVisual, { type: "metrics" }>;
  onNavigate?: () => void;
}) {
  return (
    <div className="intel-viz">
      {visual.title && (
        <div className="intel-viz__head">
          <span className="intel-viz__title">{visual.title}</span>
        </div>
      )}
      <div className="intel-viz__metrics">
        {visual.items.map((item, idx) => (
          <MaybeLink
            key={idx}
            href={item.href}
            className={`intel-viz__metric intel-viz__metric--${item.tone ?? "default"}`}
            onNavigate={onNavigate}
          >
            <span className="intel-viz__metric-label">{item.label}</span>
            <strong className="intel-viz__metric-val">{item.value}</strong>
            {item.sub && <span className="intel-viz__metric-sub">{item.sub}</span>}
          </MaybeLink>
        ))}
      </div>
    </div>
  );
}

function BarWidget({
  visual,
  onNavigate,
}: {
  visual: Extract<IntelligenceVisual, { type: "bar" }>;
  onNavigate?: () => void;
}) {
  const maxVal = Math.max(1, ...visual.items.map((i) => i.value));

  return (
    <div className="intel-viz">
      <div className="intel-viz__head">
        <span className="intel-viz__title">{visual.title}</span>
        {visual.subtitle && <span className="intel-viz__sub">{visual.subtitle}</span>}
      </div>
      <div className="intel-viz__bars">
        {visual.items.map((item, idx) => {
          const pct = Math.max(4, Math.round((item.value / maxVal) * 100));
          const fill = toneColor(item.tone, idx);
          return (
            <MaybeLink
              key={idx}
              href={item.href}
              className="intel-viz__bar-row"
              onNavigate={onNavigate}
            >
              <div className="intel-viz__bar-top">
                <span className="intel-viz__bar-label">
                  {item.label}
                  {item.meta ? <span className="intel-viz__bar-meta"> · {item.meta}</span> : null}
                </span>
                <strong className="intel-viz__bar-val">
                  {item.display ?? String(item.value)}
                </strong>
              </div>
              <div className="intel-viz__track">
                <div
                  className="intel-viz__fill"
                  style={{ width: `${pct}%`, background: fill }}
                />
              </div>
            </MaybeLink>
          );
        })}
      </div>
    </div>
  );
}

function LineWidget({ visual }: { visual: Extract<IntelligenceVisual, { type: "line" }> }) {
  const gradId = useId();
  const [activeIdx, setActiveIdx] = useState(visual.points.length - 1);

  const w = 340;
  const h = 132;
  const padX = 14;
  const padTop = 14;
  const padBot = 26;
  const plotW = w - padX * 2;
  const plotH = h - padTop - padBot;

  const vals = visual.points.map((p) => p.value);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const minVal = rawMin > 0 ? Math.min(0, rawMin * 0.85) : rawMin;
  const span = Math.max(1, rawMax - minVal);
  const count = Math.max(1, visual.points.length - 1);

  const coords = visual.points.map((pt, i) => {
    const x = padX + (visual.points.length === 1 ? plotW / 2 : (i / count) * plotW);
    const y = padTop + plotH - ((pt.value - minVal) / span) * plotH;
    return { x, y, pt };
  });

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const firstCoord = coords[0];
  const lastCoord = coords[coords.length - 1];
  const areaPath =
    firstCoord && lastCoord
      ? `M ${firstCoord.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords
          .map((c) => `${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
          .join(" L ")} L ${lastCoord.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : "";

  const safeIdx = Math.min(Math.max(0, activeIdx), coords.length - 1);
  const activeCoord = coords[safeIdx];
  const midIdx = Math.floor((coords.length - 1) / 2);

  return (
    <div className="intel-viz">
      <div className="intel-viz__head">
        <div>
          <span className="intel-viz__title">{visual.title}</span>
          {visual.subtitle && <span className="intel-viz__sub"> · {visual.subtitle}</span>}
        </div>
        {activeCoord && (
          <span className="intel-viz__readout">
            <strong>{activeCoord.pt.display ?? String(activeCoord.pt.value)}</strong>{" "}
            <span>{activeCoord.pt.label}</span>
          </span>
        )}
      </div>

      <svg
        className="intel-viz__line-svg"
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={visual.title}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--viz-1)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--viz-1)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        <line
          x1={padX}
          y1={padTop + plotH}
          x2={w - padX}
          y2={padTop + plotH}
          stroke="var(--line)"
          strokeWidth="1"
        />

        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}

        <polyline
          fill="none"
          stroke="var(--viz-1)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={polyline}
        />

        {coords.map((c, idx) => {
          const isActive = idx === safeIdx;
          const showLabel =
            idx === 0 || idx === coords.length - 1 || (coords.length >= 4 && idx === midIdx);
          return (
            <g key={idx}>
              {isActive && (
                <circle
                  cx={c.x}
                  cy={c.y}
                  r="7"
                  fill="var(--viz-1)"
                  fillOpacity="0.18"
                />
              )}
              <circle
                cx={c.x}
                cy={c.y}
                r={isActive ? 3.8 : 2.6}
                fill={isActive ? "var(--signal)" : "var(--viz-1)"}
                stroke="var(--surface)"
                strokeWidth="1.2"
              />
              <circle
                cx={c.x}
                cy={c.y}
                r="14"
                fill="transparent"
                className="intel-viz__hit"
                tabIndex={0}
                aria-label={`${c.pt.label}: ${c.pt.display ?? String(c.pt.value)}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onFocus={() => setActiveIdx(idx)}
                onClick={() => setActiveIdx(idx)}
              />
              {showLabel && (
                <text
                  x={c.x}
                  y={h - 6}
                  textAnchor={idx === 0 ? "start" : idx === coords.length - 1 ? "end" : "middle"}
                  className="intel-viz__axis-label"
                >
                  {c.pt.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function DonutWidget({ visual }: { visual: Extract<IntelligenceVisual, { type: "donut" }> }) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const total = visual.segments.reduce((acc, s) => acc + s.value, 0);
  const safeTotal = total > 0 ? total : 1;
  const r = 42;
  const circumference = 2 * Math.PI * r;

  let offset = 0;
  const arcs = visual.segments.map((seg, idx) => {
    const frac = seg.value / safeTotal;
    const len = frac * circumference;
    const dashOffset = -offset;
    offset += len;
    return {
      seg,
      idx,
      color: toneColor(seg.tone, idx),
      len,
      dashOffset,
    };
  });

  const focused = activeIdx !== null ? arcs[activeIdx] : undefined;
  const centerTop = focused
    ? (focused.seg.display ?? String(focused.seg.value))
    : (visual.centerLabel ?? String(total));
  const centerBot = focused ? focused.seg.label : (visual.centerSub ?? "Total");

  return (
    <div className="intel-viz">
      <div className="intel-viz__head">
        <span className="intel-viz__title">{visual.title}</span>
      </div>
      <div className="intel-viz__donut">
        <div className="intel-viz__ring-wrap">
          <svg className="intel-viz__ring" viewBox="0 0 112 112" role="img" aria-label={visual.title}>
            <circle
              cx="56"
              cy="56"
              r={r}
              fill="none"
              stroke="var(--viz-track)"
              strokeWidth="12"
            />
            {arcs.map((a) => {
              const isSelected = activeIdx === a.idx;
              return (
                <circle
                  key={a.idx}
                  cx="56"
                  cy="56"
                  r={r}
                  fill="none"
                  stroke={a.color}
                  strokeWidth={isSelected ? 14 : 12}
                  strokeDasharray={`${Math.max(0, a.len - 1.5)} ${circumference}`}
                  strokeDashoffset={a.dashOffset}
                  transform="rotate(-90 56 56)"
                  className="intel-viz__hit"
                  onMouseEnter={() => setActiveIdx(a.idx)}
                  onMouseLeave={() => setActiveIdx(null)}
                  onClick={() => setActiveIdx((prev) => (prev === a.idx ? null : a.idx))}
                />
              );
            })}
          </svg>
          <div className="intel-viz__ring-center">
            <strong>{centerTop}</strong>
            <span>{centerBot}</span>
          </div>
        </div>

        <ul className="intel-viz__legend">
          {arcs.map((a) => (
            <li key={a.idx}>
              <button
                type="button"
                className={
                  activeIdx === a.idx
                    ? "intel-viz__legend-btn intel-viz__legend-btn--on"
                    : "intel-viz__legend-btn"
                }
                onMouseEnter={() => setActiveIdx(a.idx)}
                onMouseLeave={() => setActiveIdx(null)}
                onClick={() => setActiveIdx((prev) => (prev === a.idx ? null : a.idx))}
              >
                <span className="intel-viz__dot" style={{ background: a.color }} />
                <span className="intel-viz__legend-name">{a.seg.label}</span>
                <strong className="intel-viz__legend-val">
                  {a.seg.display ?? String(a.seg.value)}
                </strong>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function TimelineWidget({
  visual,
  onNavigate,
}: {
  visual: Extract<IntelligenceVisual, { type: "timeline" }>;
  onNavigate?: () => void;
}) {
  return (
    <div className="intel-viz">
      <div className="intel-viz__head">
        <span className="intel-viz__title">{visual.title}</span>
      </div>
      <ol className="intel-viz__timeline">
        {visual.items.map((item, idx) => {
          const status = item.status ?? "upcoming";
          return (
            <li key={idx} className={`intel-viz__tl-item intel-viz__tl-item--${status}`}>
              <span className="intel-viz__tl-node" aria-hidden="true" />
              <MaybeLink href={item.href} className="intel-viz__tl-body" onNavigate={onNavigate}>
                <div className="intel-viz__tl-top">
                  <span className="intel-viz__tl-date">{item.date}</span>
                  <strong className="intel-viz__tl-title">{item.title}</strong>
                </div>
                {item.sub && <span className="intel-viz__tl-sub">{item.sub}</span>}
              </MaybeLink>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Interactive Tavelle-native generative UI card rendered from verified `tavelle-viz` blocks.
 */
export function IntelligenceVisualCard({
  visual,
  onNavigate,
}: {
  visual: IntelligenceVisual;
  onNavigate?: () => void;
}) {
  switch (visual.type) {
    case "metrics":
      return <MetricsWidget visual={visual} onNavigate={onNavigate} />;
    case "bar":
      return <BarWidget visual={visual} onNavigate={onNavigate} />;
    case "line":
      return <LineWidget visual={visual} />;
    case "donut":
      return <DonutWidget visual={visual} />;
    case "timeline":
      return <TimelineWidget visual={visual} onNavigate={onNavigate} />;
  }
}
