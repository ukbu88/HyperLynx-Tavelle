import { useRef, useState } from "react";
import { FILE_ACCEPT } from "@tavelle/contracts";
import { Icon, formatBytes } from "../app/ui";
import {
  answerPortalStep,
  completePortalStep,
  portalFileUrl,
  uploadPortalFile,
} from "../lib/api";
import type { PortalStepItem, Refresh } from "./shared";

/** Marking a step done, or uploading a file to it. */
function useStepActions(
  step: PortalStepItem,
  accessId: string | undefined,
  onChanged: Refresh | undefined,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function complete() {
    if (!accessId) return;
    setBusy(true);
    setError(null);
    const res = await completePortalStep(accessId, step.id);
    setBusy(false);
    if (!res.ok) return setError(`That didn’t save. ${res.error}`);
    await onChanged?.();
  }

  async function upload(file: File | undefined) {
    if (!accessId || !file) return;
    setBusy(true);
    setError(null);
    const res = await uploadPortalFile(accessId, step.id, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) return setError(`${file.name} wasn’t uploaded. ${res.error}`);
    await onChanged?.();
  }

  async function answer(text: string) {
    if (!accessId) return false;
    setBusy(true);
    setError(null);
    const res = await answerPortalStep(accessId, step.id, text);
    setBusy(false);
    if (!res.ok) {
      setError(`Your answer wasn’t sent. ${res.error}`);
      return false;
    }
    await onChanged?.();
    return true;
  }

  return { busy, error, fileRef, complete, upload, answer };
}

/** Where a customer writes their reply to a step that asks a question. */
function StepAnswerForm({
  step,
  act,
  accessId,
  onDone,
}: {
  step: PortalStepItem;
  act: ReturnType<typeof useStepActions>;
  accessId?: string;
  onDone?: () => void;
}) {
  const [text, setText] = useState(step.answer ?? "");
  return (
    <form
      className="request__form"
      onSubmit={(e) => {
        e.preventDefault();
        void act.answer(text.trim()).then((ok) => {
          if (ok) onDone?.();
        });
      }}
    >
      <label className="field">
        <span className="field__label">Your answer</span>
        <textarea
          rows={3}
          required
          maxLength={2000}
          disabled={!accessId}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="request__actions">
        <button type="submit" className="btn btn--primary" disabled={!accessId || act.busy || !text.trim()}>
          {act.busy ? "Sending…" : "Send answer"}
        </button>
      </div>
    </form>
  );
}

/** The button for a step that is the customer's: mark it done, or upload to it. */
function StepAction({
  step,
  act,
  accessId,
}: {
  step: PortalStepItem;
  act: ReturnType<typeof useStepActions>;
  accessId?: string;
}) {
  const done = step.status === "done";
  if (step.kind === "answer") return null;
  if (step.kind === "check") {
    if (done) return null;
    return (
      <button
        type="button"
        className="btn btn--primary btn--sm"
        disabled={!accessId || act.busy}
        onClick={() => void act.complete()}
      >
        {act.busy ? "Saving…" : "Mark as done"}
      </button>
    );
  }
  return (
    <>
      <input
        ref={act.fileRef}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        accept={FILE_ACCEPT}
        onChange={(e) => void act.upload(e.target.files?.[0])}
      />
      <button
        type="button"
        className={done ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm"}
        disabled={!accessId || act.busy}
        onClick={() => act.fileRef.current?.click()}
      >
        {act.busy ? "Uploading…" : done ? "Upload another file" : "Upload file"}
      </button>
    </>
  );
}

/** A setup step that is the customer's to do, with its one action. */
export function NeedStep({
  step,
  accessId,
  onChanged,
}: {
  step: PortalStepItem;
  accessId?: string;
  onChanged?: Refresh;
}) {
  const act = useStepActions(step, accessId, onChanged);
  const [answering, setAnswering] = useState(false);
  return (
    <li className={answering ? "need need--open" : "need"}>
      <div className="need__row">
        <span className="need__stack">
          <span className="need__title">{step.title}</span>
          <span className="need__sub">
            {step.description || (step.kind === "answer" ? "A question for you" : "A step in getting set up")}
          </span>
        </span>
        {step.kind === "answer" ? (
          <button
            type="button"
            className={answering ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm"}
            aria-expanded={answering}
            onClick={() => setAnswering((v) => !v)}
          >
            {answering ? "Close" : "Answer"}
          </button>
        ) : (
          <StepAction step={step} act={act} accessId={accessId} />
        )}
      </div>
      {answering && (
        <div className="need__body">
          <StepAnswerForm step={step} act={act} accessId={accessId} />
        </div>
      )}
      {act.error && (
        <p className="form__error need__error" role="alert">
          {act.error}
        </p>
      )}
    </li>
  );
}

export function PortalStep({
  step,
  accessId,
  onChanged,
  business,
}: {
  step: PortalStepItem;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  const act = useStepActions(step, accessId, onChanged);
  const done = step.status === "done";
  const mine = step.assignee === "customer";

  return (
    <li className={done ? "step step--done" : "step"}>
      <span className={done ? "step__mark step__mark--done" : "step__mark"} aria-hidden="true">
        {done && <Icon name="check" />}
      </span>
      <div className="step__main">
        <span className="step__title">{step.title}</span>
        <span className="step__meta">
          <span className="step__who">
            {done ? "Done" : mine ? "For you to do" : `${business} is doing this`}
          </span>
        </span>
        {step.description && <p className="step__desc">{step.description}</p>}
        {step.answer && <p className="step__answer">{step.answer}</p>}
        {step.kind === "answer" && mine && !done && (
          <StepAnswerForm step={step} act={act} accessId={accessId} />
        )}
        {step.files.length > 0 && (
          <ul className="filelist">
            {step.files.map((f) => (
              <li key={f.id}>
                {accessId ? (
                  <a className="filelist__link" href={portalFileUrl(accessId, f.id)}>
                    {f.name}
                  </a>
                ) : (
                  <span className="filelist__link">{f.name}</span>
                )}
                <span className="filelist__meta num">{formatBytes(f.size)}</span>
              </li>
            ))}
          </ul>
        )}
        {act.error && (
          <p className="form__error" role="alert">
            {act.error}
          </p>
        )}
      </div>
      {mine && (
        <div className="step__actions">
          <StepAction step={step} act={act} accessId={accessId} />
        </div>
      )}
    </li>
  );
}
