import { useState } from "react";
import type { OcpDataQuality, OcpDataQualityStatus, OcpMetricDefinition } from "../../lib/api";

const STATUS_META: Record<
  OcpDataQualityStatus,
  { label: string; toneClass: string; hint: string }
> = {
  sufficient: {
    label: "Sufficient sample",
    toneClass: "ocp-dq--sufficient",
    hint: "Sample meets minimum threshold for directional comparisons.",
  },
  low_sample: {
    label: "Low sample",
    toneClass: "ocp-dq--low_sample",
    hint: "Treat rates as directional until more sessions arrive.",
  },
  no_activity: {
    label: "No activity",
    toneClass: "ocp-dq--no_activity",
    hint: "Instrumented, with zero recorded events in this window.",
  },
  not_instrumented: {
    label: "Not instrumented",
    toneClass: "ocp-dq--not_instrumented",
    hint: "Required capability has not been declared by the connected site.",
  },
};

export function DataQualityStatusPill({
  status,
  labelOverride,
}: {
  status: OcpDataQualityStatus;
  labelOverride?: string;
}) {
  const meta = STATUS_META[status];
  return (
    <span className={`pill ocp-dq-pill ${meta.toneClass}`} title={meta.hint}>
      <span className="ocp-dq-dot" aria-hidden="true" />
      {labelOverride ?? meta.label}
    </span>
  );
}

export function DataQualityBadge({
  quality,
  variant = "banner",
}: {
  quality: OcpDataQuality;
  variant?: "compact" | "banner";
}) {
  const meta = STATUS_META[quality.status];
  const hasLate = quality.lateEventsCount > 0;
  const hasMissing = quality.missingCapabilities.length > 0;

  if (variant === "compact") {
    return (
      <span
        className={`ocp-dq-inline ${meta.toneClass}`}
        title={[
          meta.label,
          `n=${quality.sampleSize.toLocaleString()}`,
          `${quality.windowDays}d window`,
          hasLate ? `${quality.lateEventsCount} late` : null,
          hasMissing ? `Missing: ${quality.missingCapabilities.join(", ")}` : null,
          quality.note ?? null,
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <DataQualityStatusPill status={quality.status} />
        <span className="ocp-dq-meta">
          n={quality.sampleSize.toLocaleString()} · {quality.windowDays}d
          {hasLate ? ` · ${quality.lateEventsCount} late` : ""}
        </span>
      </span>
    );
  }

  return (
    <div className={`ocp-dq-banner ${meta.toneClass}`} role="status">
      <div className="ocp-dq-banner__main">
        <DataQualityStatusPill status={quality.status} />
        <span className="ocp-dq-meta">
          <strong>n={quality.sampleSize.toLocaleString()}</strong> · {quality.windowDays}d window
          {hasLate ? (
            <>
              {" "}
              · <span className="ocp-dq-late">{quality.lateEventsCount} late events</span>
            </>
          ) : null}
          {quality.duplicateEventsCount === null ? (
            <> · duplicate drops unavailable</>
          ) : quality.duplicateEventsCount > 0 ? (
            <> · {quality.duplicateEventsCount} duplicates dropped</>
          ) : null}
        </span>
      </div>
      {(quality.note || hasMissing) && (
        <div className="ocp-dq-banner__detail">
          {quality.note && <span>{quality.note}</span>}
          {hasMissing && (
            <span className="ocp-dq-missing">
              Missing capabilities: {quality.missingCapabilities.join(", ")}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function MetricDefinitionsDisclosure({
  definitions,
  title = "Metric definitions",
}: {
  definitions: OcpMetricDefinition[];
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  if (!definitions || definitions.length === 0) return null;

  return (
    <div className="ocp-defs">
      <button
        type="button"
        className="ocp-defs__toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{title} ({definitions.length})</span>
        <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="ocp-defs__body">
          {definitions.map((d) => (
            <div key={d.key} className="ocp-defs__item">
              <div className="ocp-defs__head">
                <strong>{d.label}</strong>
                <span className="pill">{d.unit}</span>
              </div>
              <p className="field__hint" style={{ margin: "2px 0 4px" }}>
                {d.description}
              </p>
              <code className="ocp-defs__formula">
                {d.numerator} / {d.denominator}
              </code>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function DeltaPill({
  value,
  unit = "%",
  invertGood = false,
  label,
}: {
  value: number | null | undefined;
  unit?: "%" | " pts" | " ms";
  invertGood?: boolean;
  label?: string;
}) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return (
      <span className="ocp-delta ocp-delta--flat" title="No prior-period baseline">
        {label ? `${label} ` : ""}—
      </span>
    );
  }
  const isZero = value === 0;
  const isPositive = value > 0;
  const good = isZero ? null : invertGood ? !isPositive : isPositive;
  const cls = isZero
    ? "ocp-delta--flat"
    : good
      ? "ocp-delta--good"
      : "ocp-delta--bad";
  const arrow = isZero ? "" : isPositive ? "↑ " : "↓ ";
  const formatted = `${isPositive ? "+" : ""}${value}${unit}`;
  return (
    <span className={`ocp-delta ${cls}`} title="Change vs previous equal-length period">
      {label ? `${label} ` : ""}
      {arrow}
      {formatted}
    </span>
  );
}
