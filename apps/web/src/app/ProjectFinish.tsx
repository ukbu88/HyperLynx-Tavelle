import { useEffect, useState, type FormEvent } from "react";
import {
  ENDING_LABEL,
  FREQUENCY_LABEL,
  addMonths,
  formatAud,
  parseAudInput,
  type CustomerFile,
  type Frequency,
  type Project,
  type ProjectEnding,
} from "@tavelle/contracts";
import { finishProject, listCustomerFiles, staffFileUrl, uploadCustomerFile } from "../lib/api";
import { useWorkspace } from "./AppLayout";
import { linkHost } from "./CustomerSignoffs";
import { todayIso } from "./SalesPages";
import { Field, Icon, formatBytes, formatDate } from "./ui";

const FREQUENCIES: Frequency[] = ["weekly", "fortnightly", "monthly", "quarterly", "yearly"];

const ENDINGS: Array<{ key: ProjectEnding; title: string; text: string }> = [
  {
    key: "handover",
    title: "They take it from here",
    text: "You pass on what they need and step back.",
  },
  {
    key: "managed",
    title: "I keep managing it",
    text: "You look after it from here, on a plan they pay for.",
  },
];

/** The first day of next month: when a plan usually starts. */
function nextMonthStart(today: string) {
  return `${addMonths(today, 1).slice(0, 8)}01`;
}

/**
 * Finishing a project. Work with a customer ends one of two ways: they run it
 * themselves, or the business keeps managing it. Either way they are told, and
 * anything passed on shows in their portal.
 */
export function ProjectFinishForm({
  project,
  onCancel,
  onDone,
}: {
  project: Project;
  onCancel: () => void;
  onDone: (message: string) => void | Promise<void>;
}) {
  const { activeBusiness, canManage } = useWorkspace();
  const canPlan = canManage && activeBusiness.modules.includes("financials");
  const today = todayIso();
  const before = project.handover;

  const [ending, setEnding] = useState<ProjectEnding>(before?.ending ?? "handover");
  const [note, setNote] = useState(before?.note ?? "");
  const [url, setUrl] = useState(before?.url ?? "");
  const [files, setFiles] = useState<CustomerFile[]>([]);
  const [picked, setPicked] = useState<string[]>(before?.files.map((f) => f.id) ?? []);
  const [newFile, setNewFile] = useState<File | null>(null);
  // A plan is offered the first time; changing a handover later doesn't start a second one.
  const [withPlan, setWithPlan] = useState(canPlan && !before);
  const [planName, setPlanName] = useState("Care plan");
  const [planAmount, setPlanAmount] = useState("");
  const [frequency, setFrequency] = useState<Frequency>("monthly");
  const [nextDue, setNextDue] = useState(nextMonthStart(today));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listCustomerFiles(project.clientId).then((res) => {
      if (!cancelled && res.ok) setFiles(res.data.files);
    });
    return () => {
      cancelled = true;
    };
  }, [project.clientId]);

  const managed = ending === "managed";
  const wantsPlan = managed && canPlan && withPlan;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const link = url.trim();
    if (link && !/^https?:\/\//i.test(link)) return setError("The link needs to start with https://");
    let amountCents: number | null = null;
    if (wantsPlan) {
      amountCents = parseAudInput(planAmount);
      if (!amountCents) return setError("Enter what the plan costs, such as 440.");
      if (!planName.trim()) return setError("Give the plan a name.");
    }
    setSaving(true);
    const fileIds = [...picked];
    if (newFile) {
      const up = await uploadCustomerFile(project.clientId, newFile, true);
      if (!up.ok) {
        setSaving(false);
        return setError(`${newFile.name} wasn’t uploaded. ${up.error}`);
      }
      fileIds.push(up.data.file.id);
    }
    const res = await finishProject(project.id, {
      ending,
      note: note.trim(),
      url: link || null,
      fileIds,
      plan:
        wantsPlan && amountCents
          ? { name: planName.trim(), amountCents, frequency, nextDue }
          : null,
    });
    setSaving(false);
    if (!res.ok) return setError(`The project wasn’t finished. ${res.error}`);
    await onDone(
      `${project.name} finished: ${ENDING_LABEL[ending].toLowerCase()}${
        res.data.planStarted ? ", plan set up" : ""
      }`,
    );
  }

  return (
    <form className="form" onSubmit={(e) => void onSubmit(e)}>
      <fieldset className="form__group form__group--first">
        <legend>How does this end?</legend>
        <div className="endings">
          {ENDINGS.map((e) => (
            <label key={e.key} className={ending === e.key ? "ending ending--on" : "ending"}>
              <input
                type="radio"
                name="ending"
                value={e.key}
                checked={ending === e.key}
                onChange={() => setEnding(e.key)}
              />
              <span className="ending__text">
                <span className="ending__title">{e.title}</span>
                <span className="ending__desc">{e.text}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <Field
        label={managed ? "What you’ll look after" : "Handover notes"}
        hint={
          managed
            ? "Optional. What’s covered, and how to reach you when they need something."
            : "What you’ve delivered and anything they need to know to run it."
        }
      >
        <textarea rows={5} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <p className="form__note">
        Leave passwords out of the notes. A secure way to pass on logins is on the way.
      </p>
      <Field label="Link to the live site" hint="Optional.">
        <input
          type="url"
          inputMode="url"
          maxLength={500}
          autoComplete="off"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://"
        />
      </Field>

      <fieldset className="form__group">
        <legend>Files to pass on</legend>
        {files.length > 0 && (
          <ul className="picklist">
            {files.map((f) => (
              <li key={f.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={picked.includes(f.id)}
                    onChange={(e) =>
                      setPicked((list) =>
                        e.target.checked ? [...list, f.id] : list.filter((id) => id !== f.id),
                      )
                    }
                  />
                  <span>
                    {f.name} <span className="picklist__meta num">{formatBytes(f.size)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <Field
          label={files.length > 0 ? "Or upload another" : "Upload a file"}
          hint="Optional. A guide, the final designs, anything they should keep."
        >
          <input type="file" className="file-input" onChange={(e) => setNewFile(e.target.files?.[0] ?? null)} />
        </Field>
      </fieldset>

      {managed && canPlan && (
        <fieldset className="form__group">
          <legend>Their plan</legend>
          <label className="check">
            <input type="checkbox" checked={withPlan} onChange={(e) => setWithPlan(e.target.checked)} />
            <span>Set up what they pay from here on</span>
          </label>
          {withPlan && (
            <>
              <Field label="Plan name" hint="They see this under Billing in their portal.">
                <input
                  type="text"
                  maxLength={120}
                  autoComplete="off"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                />
              </Field>
              <div className="form__pair">
                <Field label="Price ($)" hint="Including GST.">
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    className="num"
                    value={planAmount}
                    onChange={(e) => setPlanAmount(e.target.value)}
                    placeholder="440"
                  />
                </Field>
                <Field label="How often">
                  <select value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
                    {FREQUENCIES.map((f) => (
                      <option key={f} value={f}>
                        {FREQUENCY_LABEL[f]}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field label="First payment due">
                <input type="date" required min={today} value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
              </Field>
              <p className="form__note">Untick this if they’re already on a plan with you.</p>
            </>
          )}
        </fieldset>
      )}

      {project.balanceCents !== null && project.balanceCents > 0 && (
        <p className="form__note">
          You’ll be reminded to raise the final invoice for the balance of{" "}
          <strong className="num">{formatAud(project.balanceCents)}</strong>.
        </p>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      <div className="form__actions">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving
            ? "Finishing…"
            : before
              ? "Save changes"
              : managed
                ? "Finish and keep managing"
                : "Finish and hand over"}
        </button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** How a finished project ended, for the business's own view. */
export function ProjectEndingSummary({ project, onChange }: { project: Project; onChange: () => void }) {
  const h = project.handover;
  if (!h) return null;
  return (
    <section className="handover" aria-label="How this ended">
      <p className="handover__title">
        {ENDING_LABEL[h.ending]} · {formatDate(h.at)}
      </p>
      {h.note && <p className="handover__note">{h.note}</p>}
      {h.url && (
        <a className="contact__link" href={h.url} target="_blank" rel="noreferrer noopener">
          <Icon name="chevronRight" />
          {linkHost(h.url)}
        </a>
      )}
      {h.files.length > 0 && (
        <ul className="filelist">
          {h.files.map((f) => (
            <li key={f.id}>
              <a className="filelist__link" href={staffFileUrl(f.id)}>
                {f.name}
              </a>
              <span className="filelist__meta num">{formatBytes(f.size)}</span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="link-btn link-btn--sm handover__change" onClick={onChange}>
        Change what was passed on
      </button>
    </section>
  );
}
