import type { StageState } from "@tavelle/contracts";

/** Project delivery progress bar shared across CRM and Client Portal. */
export function StageTrack({
  stages,
}: {
  stages: ReadonlyArray<{ name: string; state: StageState }>;
}) {
  const done = stages.filter((s) => s.state === "done").length;
  const current = stages.findIndex((s) => s.state === "current");
  const summary =
    current === -1
      ? stages.length > 0 && done === stages.length
        ? "All stages finished"
        : "Not started"
      : `Stage ${current + 1} of ${stages.length}: ${stages[current]!.name}`;
  return (
    <div className="track">
      <p className="track__summary">{summary}</p>
      <ol className="track__stages" aria-label="Stages">
        {stages.map((s, i) => (
          <li key={i} className={`track__stage track__stage--${s.state}`}>
            <span className="track__bar" aria-hidden="true" />
            <span className="track__name">{s.name}</span>
            <span className="visually-hidden">
              {s.state === "done" ? " (finished)" : s.state === "current" ? " (in progress)" : " (to come)"}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
