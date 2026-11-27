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

/** A round number at or above `max`, and the tick step that divides it cleanly. */
export function niceScale(max: number, ticks = 4): { top: number; step: number } {
  if (max <= 0) return { top: 1, step: 1 };
  const rough = max / ticks;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / power;
  const step = (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10) * power;
  return { top: Math.ceil(max / step) * step, step };
}

/** A column with a 4px rounded top and a square foot on the baseline. */
function columnPath(x: number, y: number, w: number, h: number) {
  if (h <= 0) return "";
  const r = Math.min(4, w / 2, h);
  return `M${x} ${y + h}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h}Z`;
}

export type ColumnSeries = { key: string; name: string; colour: string };
export type ColumnGroup = { label: string; longLabel: string; values: Record<string, number> };

/**
 * Columns grouped by period, one column per series, on one shared axis.
 * Hovering or focusing a period shows every series for it.
 */
export function ColumnChart({
  title,
  series,
  groups,
  format,
  formatTick,
  extraRow,
}: {
  /** What the chart shows, for screen readers. */
  title: string;
  series: ColumnSeries[];
  groups: ColumnGroup[];
  format: (value: number) => string;
  formatTick: (value: number) => string;
  /** One more line in the readout, worked out from the group (such as what was left). */
  extraRow?: (group: ColumnGroup) => { name: string; value: string };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const tipId = useId();

  const height = 220;
  const pad = { top: 12, right: 4, bottom: 26, left: 44 };
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const max = Math.max(0, ...groups.flatMap((g) => series.map((s) => g.values[s.key] ?? 0)));
  const { top, step } = niceScale(max);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const y = (v: number) => pad.top + plotH - (v / top) * plotH;

  const band = groups.length > 0 ? plotW / groups.length : 0;
  const gap = 2;
  // Columns are capped so they never fill the band: the leftover is air.
  const colW = Math.max(3, Math.min(24, (band * 0.62 - gap * (series.length - 1)) / series.length));
  const groupW = colW * series.length + gap * (series.length - 1);

  const shown = active !== null ? groups[active] : undefined;
  const tipLeft =
    active === null ? 0 : Math.min(Math.max(pad.left + band * (active + 0.5), 96), width - 96);

  return (
    <div className="chart" ref={ref}>
      <ul className="chart__legend" aria-hidden="true">
        {series.map((s) => (
          <li key={s.key}>
            <span className="chart__swatch" style={{ background: s.colour }} />
            {s.name}
          </li>
        ))}
      </ul>
      {width > 0 && (
        <svg
          className="chart__svg"
          width={width}
          height={height}
          role="group"
          aria-label={title}
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="chart__grid" x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} />
              <text className="chart__tick" x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {formatTick(t)}
              </text>
            </g>
          ))}
          {groups.map((g, i) => {
            const x0 = pad.left + band * i + (band - groupW) / 2;
            const readout = series.map((s) => `${s.name} ${format(g.values[s.key] ?? 0)}`).join(", ");
            return (
              <g
                key={g.label + i}
                tabIndex={0}
                role="img"
                aria-label={`${g.longLabel}: ${readout}`}
                aria-describedby={active === i ? tipId : undefined}
                className="chart__group"
                onPointerEnter={() => setActive(i)}
                onPointerMove={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive((a) => (a === i ? null : a))}
              >
                {/* The whole band is the target, not just the painted columns. */}
                <rect
                  className={active === i ? "chart__band chart__band--on" : "chart__band"}
                  x={pad.left + band * i}
                  y={pad.top}
                  width={band}
                  height={plotH}
                />
                {series.map((s, j) => {
                  const v = g.values[s.key] ?? 0;
                  return (
                    <path
                      key={s.key}
                      d={columnPath(x0 + j * (colW + gap), y(v), colW, pad.top + plotH - y(v))}
                      fill={s.colour}
                    />
                  );
                })}
                <text
                  className={i === groups.length - 1 ? "chart__x chart__x--now" : "chart__x"}
                  x={pad.left + band * (i + 0.5)}
                  y={height - 8}
                  textAnchor="middle"
                >
                  {g.label}
                </text>
              </g>
            );
          })}
          <line
            className="chart__axis"
            x1={pad.left}
            x2={width - pad.right}
            y1={pad.top + plotH}
            y2={pad.top + plotH}
          />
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
