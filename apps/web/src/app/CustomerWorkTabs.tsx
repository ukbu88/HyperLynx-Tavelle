import { useCallback, useEffect, useState, type FormEvent } from "react";
import type {
  CustomerRequest,
  CustomerStep,
  OnboardingTemplate,
} from "@tavelle/contracts";
import {
  applyTemplate,
  createStep,
  listOnboarding,
  listRequests,
  listTemplates,
  removeStep,
  saveTemplate,
  staffFileUrl,
  updateRequest,
  updateStep,
} from "../lib/api";
import { useWorkspace } from "./AppLayout";
import {
  ConfirmDialog,
  Field,
  Progress,
  SlideOver,
  formatBytes,
  formatDateTime,
} from "./ui";

type StepType = "us" | "us-hidden" | "customer-check" | "customer-upload";

const STEP_TYPES: Array<{ value: StepType; label: string }> = [
  { value: "us", label: "We do it (customer can see it)" },
  { value: "us-hidden", label: "We do it (internal only)" },
  { value: "customer-check", label: "Customer confirms it’s done" },
  { value: "customer-upload", label: "Customer uploads a file" },
];

function stepInput(title: string, type: StepType) {
  return {
    title,
    assignee: type.startsWith("customer") ? ("customer" as const) : ("business" as const),
    kind: type === "customer-upload" ? ("upload" as const) : ("check" as const),
    customerVisible: type !== "us-hidden",
  };
}

/* ——— Onboarding checklist ——— */

export function OnboardingTab({
  customerId,
  customerName,
  portalOn,
}: {
  customerId: string;
  customerName: string;
  portalOn: boolean;
}) {
  const { notify } = useWorkspace();
  const [steps, setSteps] = useState<CustomerStep[] | null>(null);
  const [templates, setTemplates] = useState<OnboardingTemplate[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [type, setType] = useState<StepType>("us");
  const [templateId, setTemplateId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<CustomerStep | null>(null);
  const [saving, setSaving] = useState(false);
  const [templateName, setTemplateName] = useState("");

  const load = useCallback(async () => {
    setError(null);
    const [stepsRes, templatesRes] = await Promise.all([
      listOnboarding(customerId),
      listTemplates(),
    ]);
    if (!stepsRes.ok) return setError(stepsRes.error);
    setSteps(stepsRes.data.steps);
    if (templatesRes.ok) setTemplates(templatesRes.data.templates);
  }, [customerId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy("add");
    const res = await createStep(customerId, stepInput(title.trim(), type));
    setBusy(null);
    if (!res.ok) return notify(`The step wasn’t added. ${res.error}`, "error");
    setTitle("");
    await load();
  }

  async function toggleDone(step: CustomerStep) {
    setBusy(step.id);
    const res = await updateStep(step.id, { status: step.status === "done" ? "open" : "done" });
    setBusy(null);
    if (!res.ok) return notify(`The step wasn’t changed. ${res.error}`, "error");
    await load();
  }

  async function toggleVisible(step: CustomerStep) {
    setBusy(step.id);
    const res = await updateStep(step.id, { customerVisible: !step.customerVisible });
    setBusy(null);
    if (!res.ok) return notify(`The step wasn’t changed. ${res.error}`, "error");
    await load();
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusy(removing.id);
    const res = await removeStep(removing.id);
    setBusy(null);
    setRemoving(null);
    if (!res.ok) return notify(`The step wasn’t removed. ${res.error}`, "error");
    await load();
  }

  async function onApply() {
    if (!templateId) return;
    setBusy("apply");
    const res = await applyTemplate(customerId, templateId);
    setBusy(null);
    if (!res.ok) return notify(`The template wasn’t added. ${res.error}`, "error");
    notify(`${res.data.added} ${res.data.added === 1 ? "step" : "steps"} added`);
    setTemplateId("");
    await load();
  }

  async function onSaveTemplate(e: FormEvent) {
    e.preventDefault();
    setBusy("template");
    const res = await saveTemplate(templateName.trim(), customerId);
    setBusy(null);
    if (!res.ok) return notify(`The template wasn’t saved. ${res.error}`, "error");
    notify(`Template “${res.data.template.name}” saved`);
    setSaving(false);
    setTemplateName("");
    await load();
  }

  const done = steps?.filter((s) => s.status === "done").length ?? 0;

  return (
    <div className="stack">
      <div className="section-bar">
        <p className="section-bar__text">
          The steps to get {customerName} set up.
          {portalOn
            ? " They see the visible ones in their portal, and can do the ones you assign to them."
            : " Turn on Client portal for this business to let them see and act on these."}
        </p>
        {steps && steps.length > 0 && (
          <button type="button" className="btn btn--ghost" onClick={() => setSaving(true)}>
            Save as template
          </button>
        )}
      </div>

      {steps && steps.length > 0 && (
        <Progress done={done} total={steps.length} label="Onboarding progress" />
      )}

      <section className="frame" aria-label="Onboarding steps">
        {error && (
          <div className="frame__state">
            <p>The checklist didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {steps === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {steps !== null && steps.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No steps yet</p>
            <p>
              {templates.length > 0
                ? "Start from a template below, or add steps one at a time."
                : "Add the first step below. Once the list is right, save it as a template to reuse."}
            </p>
          </div>
        )}
        {steps !== null && steps.length > 0 && (
          <ul className="steps">
            {steps.map((s) => (
              <li key={s.id} className={s.status === "done" ? "step step--done" : "step"}>
                <label className="step__check">
                  <input
                    type="checkbox"
                    checked={s.status === "done"}
                    disabled={busy === s.id}
                    onChange={() => void toggleDone(s)}
                    aria-label={`${s.title}: done`}
                  />
                </label>
                <div className="step__main">
                  <span className="step__title">{s.title}</span>
                  <span className="step__meta">
                    <span className="tag">
                      {s.assignee === "customer"
                        ? s.kind === "upload"
                          ? "Customer uploads"
                          : "Customer confirms"
                        : "We do it"}
                    </span>
                    {!s.customerVisible && <span className="tag tag--internal">Internal only</span>}
                    {s.status === "done" && s.doneByKind === "customer" && (
                      <span className="tag tag--shared">Done by customer</span>
                    )}
                  </span>
                  {s.files.length > 0 && (
                    <ul className="filelist">
                      {s.files.map((f) => (
                        <li key={f.id}>
                          <a className="filelist__link" href={staffFileUrl(f.id)}>
                            {f.name}
                          </a>
                          <span className="filelist__meta num">{formatBytes(f.size)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="step__actions">
                  {s.assignee === "business" && (
                    <button
                      type="button"
                      className="link-btn link-btn--sm"
                      disabled={busy === s.id}
                      onClick={() => void toggleVisible(s)}
                    >
                      {s.customerVisible ? "Hide from customer" : "Show to customer"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="link-btn link-btn--sm link-btn--danger"
                    onClick={() => setRemoving(s)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form className="form form--step" onSubmit={(e) => void onAdd(e)}>
        <Field label="New step">
          <input
            type="text"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Send us your logo files"
          />
        </Field>
        <Field label="Who does it">
          <select value={type} onChange={(e) => setType(e.target.value as StepType)}>
            {STEP_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="submit"
          className="btn btn--primary"
          disabled={busy === "add" || !title.trim()}
        >
          Add step
        </button>
      </form>

      {templates.length > 0 && (
        <div className="form form--step">
          <Field label="Add steps from a template">
            <select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              <option value="">Choose a template</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.steps.length} {t.steps.length === 1 ? "step" : "steps"})
                </option>
              ))}
            </select>
          </Field>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={!templateId || busy === "apply"}
            onClick={() => void onApply()}
          >
            Add template steps
          </button>
        </div>
      )}

      <ConfirmDialog
        open={removing !== null}
        title={`Remove “${removing?.title ?? ""}”?`}
        body={
          <p>
            The step leaves this checklist
            {removing && removing.files.length > 0
              ? ". Files uploaded for it stay on the customer."
              : "."}
          </p>
        }
        confirmLabel="Remove step"
        busy={busy === removing?.id}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />

      <SlideOver open={saving} title="Save as template" onClose={() => setSaving(false)}>
        <form className="form" onSubmit={(e) => void onSaveTemplate(e)}>
          <p className="form__note">
            Saves these {steps?.length ?? 0} steps, without their progress, so you can
            start other customers from the same list.
          </p>
          <Field label="Template name">
            <input
              type="text"
              required
              maxLength={120}
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="Website build onboarding"
            />
          </Field>
          <div className="form__actions">
            <button type="submit" className="btn btn--primary" disabled={busy === "template"}>
              {busy === "template" ? "Saving…" : "Save template"}
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setSaving(false)}>
              Cancel
            </button>
          </div>
        </form>
      </SlideOver>
    </div>
  );
}

/* ——— Requests from the customer ——— */

const REQUEST_STATUS: Record<CustomerRequest["status"], string> = {
  open: "Waiting on you",
  answered: "Answered",
  closed: "Closed",
};

export function RequestsTab({
  customerId,
  customerName,
  onOpenCount,
}: {
  customerId: string;
  customerName: string;
  onOpenCount: (n: number) => void;
}) {
  const { notify } = useWorkspace();
  const [requests, setRequests] = useState<CustomerRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const res = await listRequests(customerId);
    if (!res.ok) return setError(res.error);
    setRequests(res.data.requests);
    onOpenCount(res.data.requests.filter((r) => r.status === "open").length);
  }, [customerId, onOpenCount]);

  useEffect(() => {
    void load();
  }, [load]);

  async function reply(r: CustomerRequest) {
    const text = (drafts[r.id] ?? "").trim();
    if (!text) return;
    setBusyId(r.id);
    const res = await updateRequest(r.id, { reply: text });
    setBusyId(null);
    if (!res.ok) return notify(`The reply wasn’t sent. ${res.error}`, "error");
    setDrafts((d) => ({ ...d, [r.id]: "" }));
    notify(`Reply sent to ${customerName}’s portal`);
    await load();
  }

  async function setStatus(r: CustomerRequest, status: "open" | "closed") {
    setBusyId(r.id);
    const res = await updateRequest(r.id, { status });
    setBusyId(null);
    if (!res.ok) return notify(`The request wasn’t changed. ${res.error}`, "error");
    await load();
  }

  return (
    <div className="stack">
      <p className="section-bar__text">
        What {customerName} has asked for from their portal. Your reply appears there.
      </p>
      <section className="frame" aria-label="Requests">
        {error && (
          <div className="frame__state">
            <p>Requests didn’t load. {error}</p>
            <button type="button" className="btn btn--ghost" onClick={() => void load()}>
              Try again
            </button>
          </div>
        )}
        {requests === null && !error && (
          <div className="frame__state">
            <span className="skeleton" style={{ width: "45%" }} />
          </div>
        )}
        {requests !== null && requests.length === 0 && (
          <div className="frame__state">
            <p className="frame__state-title">No requests yet</p>
            <p>When {customerName} asks for an update from their portal, it shows up here.</p>
          </div>
        )}
        {requests !== null && requests.length > 0 && (
          <ul className="requests">
            {requests.map((r) => (
              <li key={r.id} className="request">
                <div className="request__head">
                  <span className="request__who">{r.authorName}</span>
                  <time className="request__time num" dateTime={r.createdAt}>
                    {formatDateTime(r.createdAt)}
                  </time>
                  <span className={`tag request__status request__status--${r.status}`}>
                    {REQUEST_STATUS[r.status]}
                  </span>
                </div>
                <p className="request__body">{r.body}</p>
                {r.reply && (
                  <div className="request__reply">
                    <span className="request__reply-label">
                      Your reply{r.repliedAt ? ` · ${formatDateTime(r.repliedAt)}` : ""}
                    </span>
                    <p>{r.reply}</p>
                  </div>
                )}
                {r.status !== "closed" && (
                  <div className="request__form">
                    <label className="field">
                      <span className="field__label">{r.reply ? "Replace reply" : "Reply"}</span>
                      <textarea
                        rows={2}
                        maxLength={4000}
                        value={drafts[r.id] ?? ""}
                        onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: e.target.value }))}
                      />
                    </label>
                    <div className="request__actions">
                      <button
                        type="button"
                        className="btn btn--primary btn--sm"
                        disabled={busyId === r.id || !(drafts[r.id] ?? "").trim()}
                        onClick={() => void reply(r)}
                      >
                        Send reply
                      </button>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled={busyId === r.id}
                        onClick={() => void setStatus(r, "closed")}
                      >
                        Close request
                      </button>
                    </div>
                  </div>
                )}
                {r.status === "closed" && (
                  <div className="request__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={busyId === r.id}
                      onClick={() => void setStatus(r, "open")}
                    >
                      Reopen
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
