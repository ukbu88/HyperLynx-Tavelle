import { useEffect, useId, useRef, useState, type ReactNode } from "react";

/**
 * Tavelle's charts. Drawn here as plain SVG and HTML, with no chart library and
 * no outside service. Each one is sized by the space it is given, answers to
 * hover and keyboard focus, and can be read as a table instead.
 */

/** The width of an element, kept up to date as the layout changes. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next !== undefined) setWidth(Math.round(next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/**
 * Eases a grid of numbers from where it is to where it should be, so lines
 * glide to their new shape instead of jumping. Rows are lines, columns are
 * points. A line that is new starts flat on `floor`. When the number of points
 * changes, or motion is switched off, it goes straight to the new shape.
 */
function useGlide(target: number[][], floor: number, snapKey: string) {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);
  const snapRef = useRef(snapKey);
  const signature = target.map((row) => row.map((v) => Math.round(v)).join(",")).join("|");

  useEffect(() => {
    const from = shownRef.current;
    const sameShape = from.length > 0 && from[0]?.length === target[0]?.length;
    const snap =
      snapRef.current !== snapKey ||
      !sameShape ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    snapRef.current = snapKey;
    const finish = () => {
      shownRef.current = target;
      setShown(target);
    };
    if (snap) return finish();

    const duration = 420;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      const next = target.map((row, i) =>
        row.map((v, j) => {
          const a = from[i]?.[j] ?? floor;
          return a + (v - a) * eased;
        }),
      );
      shownRef.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // Frames stop while the window is in the background; make sure it still lands.
    const settle = window.setTimeout(finish, duration + 80);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature stands in for target
  }, [signature, floor, snapKey]);

  return shown;
}

/**
 * A round number at or above `max`, and the tick step that divides it cleanly.
 * `whole` keeps the step to whole numbers, for things that are counted.
 */
export function niceScale(max: number, whole = false, ticks = 4): { top: number; step: number } {
  if (max <= 0) return { top: whole ? ticks : 1, step: whole ? 1 : 0.25 };
  const rough = max / ticks;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / power;
  let step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power;
  if (whole) step = Math.max(1, Math.ceil(step));
  return { top: Math.ceil(max / step) * step, step };
}

export type LineSeries = { key: string; name: string; colour: string };
export type LinePoint = { label: string; longLabel: string; values: Record<string, number> };

/**
 * Lines over time on one shared axis. Pointing anywhere in a period, or
 * tabbing to it, shows every line's value for that period.
 */
export function LineChart({
  title,
  series,
  points,
  format,
  formatTick,
  whole,
  extraRow,
}: {
  /** What the chart shows, for screen readers. */
  title: string;
  series: LineSeries[];
  points: LinePoint[];
  format: (value: number) => string;
  formatTick: (value: number) => string;
  /** The values are counts, so the axis keeps to whole numbers. */
  whole?: boolean;
  /** One more line in the readout, worked out from the point (such as what was left). */
  extraRow?: (point: LinePoint) => { name: string; value: string };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const tipId = useId();

  const height = 264;
  const pad = { top: 12, right: 12, bottom: 26, left: 44 };
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(0, ...points.flatMap((p) => series.map((s) => p.values[s.key] ?? 0)));
  const { top, step } = niceScale(max, whole);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const y = (v: number) => pad.top + plotH - (v / top) * plotH;
  const band = points.length > 0 ? plotW / points.length : 0;
  const x = (i: number) => pad.left + band * (i + 0.5);
  const last = points.length - 1;
  // Where each line should sit, and where it is drawn right now on its way there.
  const ys = useGlide(
    series.map((s) => points.map((p) => y(p.values[s.key] ?? 0))),
    pad.top + plotH,
    String(width),
  );
  const at = (si: number, i: number) =>
    ys[si]?.[i] ?? y(points[i]?.values[series[si]!.key] ?? 0);

  const shown = active !== null ? points[active] : undefined;
  const tipLeft = active === null ? 0 : Math.min(Math.max(x(active), 96), Math.max(96, width - 96));

  return (
    <div className="chart" ref={ref}>
      {/* One line needs no legend: the tab already says what it is. */}
      {series.length > 1 && (
        <ul className="chart__legend" key={series.map((s) => s.name).join()} aria-hidden="true">
          {series.map((s) => (
            <li key={s.key}>
              <span className="chart__key" style={{ background: s.colour }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      {width > 0 && (
        <svg
          className="chart__svg"
          width={width}
          height={height}
          role="group"
          aria-label={title}
          onPointerLeave={() => setActive(null)}
        >
          {/* A new scale fades in, so the numbers on the axis don't flick. */}
          <g className="chart__ticks" key={`${top}:${step}:${formatTick(top)}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line className="chart__grid" x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} />
                <text className="chart__tick" x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                  {formatTick(t)}
                </text>
              </g>
            ))}
          </g>
          <line
            className="chart__axis"
            x1={pad.left}
            x2={width - pad.right}
            y1={pad.top + plotH}
            y2={pad.top + plotH}
          />
          {active !== null && (
            <line
              className="chart__cross"
              x1={0}
              x2={0}
              y1={pad.top}
              y2={pad.top + plotH}
              style={{ transform: `translateX(${x(active)}px)` }}
            />
          )}
          {/* Lines are keyed by their place, not their name, so switching tabs moves them. */}
          {series.map((s, si) => (
            <g key={si}>
              <polyline
                className="chart__line"
                stroke={s.colour}
                points={points.map((_, i) => `${x(i)},${at(si, i)}`).join(" ")}
              />
              {/* A dot marks the latest period, and the one being read. */}
              {points.map((_, i) =>
                i === last || i === active ? (
                  <circle
                    key={i}
                    className="chart__dot"
                    cx={x(i)}
                    cy={at(si, i)}
                    r={4.5}
                    fill={s.colour}
                  />
                ) : null,
              )}
            </g>
          ))}
          {points.map((p, i) => {
            const readout = series.map((s) => `${s.name} ${format(p.values[s.key] ?? 0)}`).join(", ");
            return (
              <g
                key={p.label + i}
                tabIndex={0}
                role="img"
                aria-label={`${p.longLabel}: ${readout}`}
                aria-describedby={active === i ? tipId : undefined}
                className="chart__group"
                onPointerEnter={() => setActive(i)}
                onPointerMove={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive((a) => (a === i ? null : a))}
              >
                {/* The whole period is the target, so the pointer never has to find a 2px line. */}
                <rect
                  className="chart__band"
                  x={pad.left + band * i}
                  y={pad.top}
                  width={band}
                  height={plotH + pad.bottom}
                />
                <text
                  className={i === last ? "chart__x chart__x--now" : "chart__x"}
                  x={x(i)}
                  y={height - 8}
                  textAnchor="middle"
                >
                  {p.label}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {shown && (
        <div className="chart__tip" id={tipId} role="status" style={{ left: tipLeft }}>
          <span className="chart__tip-title">{shown.longLabel}</span>
          {series.map((s) => (
            <span key={s.key} className="chart__tip-row">
              <span className="chart__key" style={{ background: s.colour }} />
              <strong>{format(shown.values[s.key] ?? 0)}</strong>
              <span>{s.name}</span>
            </span>
          ))}
          {extraRow && (
            <span className="chart__tip-row chart__tip-row--sum">
              <span className="chart__key chart__key--none" />
              <strong>{extraRow(shown).value}</strong>
              <span>{extraRow(shown).name}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export type BarRow = { key: string; name: string; value: number; label: string; note?: string };

/**
 * A short list of named bars on one baseline, each with its figure at the end.
 * One colour: the names tell the rows apart, the length carries the amount.
 */
export function BarList({ title, rows, colour }: { title: string; rows: BarRow[]; colour: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="barlist" aria-label={title}>
      {rows.map((r) => (
        <li key={r.key} className="barlist__row">
          <span className="barlist__name">{r.name}</span>
          <span className="barlist__track" aria-hidden="true">
            {r.value > 0 && (
              <span
                className="barlist__bar"
                style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, background: colour }}
              />
            )}
          </span>
          <span className="barlist__value num">
            {r.label}
            {r.note && <span className="barlist__note">{r.note}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A chart that can be read as a table instead: the same numbers, no hovering needed. */
export function ChartOrTable({
  chart,
  caption,
  columns,
  rows,
}: {
  chart: ReactNode;
  caption: string;
  columns: string[];
  rows: Array<Array<string>>;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <div className="chartbox">
      {asTable ? (
        <div className="frame__scroll">
          <table className="table table--plain">
            <caption className="visually-hidden">{caption}</caption>
            <thead>
              <tr>
                {columns.map((c, i) => (
                  <th key={c} scope="col" className={i === 0 ? undefined : "col-num"}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r[0]}>
                  {r.map((cell, i) =>
                    i === 0 ? (
                      <th key={i} scope="row">
                        {cell}
                      </th>
                    ) : (
                      <td key={i} className="col-num num">
                        {cell}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        chart
      )}
      <button
        type="button"
        className="link-btn link-btn--sm chartbox__toggle"
        aria-pressed={asTable}
        onClick={() => setAsTable((v) => !v)}
      >
        {asTable ? "Show as a chart" : "Show as a table"}
      </button>
    </div>
  );
}
