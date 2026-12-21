import { useEffect, useState, type FormEvent } from "react";
import type { IntelligenceUiAction } from "@tavelle/contracts";
import { createClientNote, createTask, sendMessage } from "../lib/api";
import { Field, Icon, SlideOver } from "./ui";

const FOCUS_RETRY_MS = 100;
const FOCUS_MAX_ATTEMPTS = 25;
const FOCUS_DURATION_MS = 3200;

function escapeSelector(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Scroll to a workspace record tagged with `data-intel-focus="<kind>:<id>"` and
 * pulse a temporary focus ring around it. Retries briefly so newly navigated
 * routes have time to fetch and render their rows.
 */
export function focusElementByRecord(kind: string, id: string): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }

  const selector = `[data-intel-focus="${escapeSelector(`${kind}:${id}`)}"]`;
  let intervalId: number | null = null;
  let timeoutId: number | null = null;
  let disposed = false;

  const highlight = (target: Element) => {
    document.querySelectorAll(".intel-focus-ring").forEach((el) => {
      el.classList.remove("intel-focus-ring");
    });

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "center",
    });

    target.classList.add("intel-focus-ring");
    timeoutId = window.setTimeout(() => {
      target.classList.remove("intel-focus-ring");
      timeoutId = null;
    }, FOCUS_DURATION_MS);
  };

  const firstMatch = document.querySelector(selector);
  if (firstMatch) {
    highlight(firstMatch);
  } else {
    let attempts = 1;
    intervalId = window.setInterval(() => {
      if (disposed) return;
      attempts += 1;
      const match = document.querySelector(selector);
      if (match) {
        if (intervalId !== null) {
          window.clearInterval(intervalId);
          intervalId = null;
        }
        highlight(match);
        return;
      }
      if (attempts >= FOCUS_MAX_ATTEMPTS && intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    }, FOCUS_RETRY_MS);
  }

  return () => {
    disposed = true;
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
      timeoutId = null;
    }
  };
}

export type StagedDraftAction = Extract<IntelligenceUiAction, { type: "stage_draft" }>;

function defaultSlideOverTitle(draft: StagedDraftAction | null): string {
  if (!draft) return "";
  if (draft.label) return draft.label;
  switch (draft.draftKind) {
    case "task":
      return "Staged task";
    case "client_note":
      return "Staged client note";
    case "client_message":
      return "Staged portal message";
  }
}

/**
 * Confirmation slide-over for drafts staged by Intelligence (tasks, client
 * notes, or customer portal messages). Nothing is persisted or sent until the
 * user reviews and submits.
 */
export function StagedDraftSlideOver({
  draft,
  onClose,
  onSaved,
}: {
  draft: StagedDraftAction | null;
  onClose: () => void;
  onSaved?: (message: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [visibility, setVisibility] = useState<"internal" | "customer">("internal");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTitle(draft?.title ?? "");
    setBody(draft?.body ?? "");
    setDueDate(draft?.dueDate ?? "");
    setVisibility(draft?.visibility ?? "internal");
    setError(null);
    setBusy(false);
  }, [draft]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!draft || busy) return;
    setError(null);

    if (draft.draftKind === "task") {
      const cleanTitle = title.trim();
      if (!cleanTitle) {
        setError("Enter what needs doing.");
        return;
      }
      setBusy(true);
      const res = await createTask({
        title: cleanTitle,
        ...(body.trim() ? { notes: body.trim() } : {}),
        dueDate: dueDate || null,
        ...(draft.customerId ? { customerId: draft.customerId } : {}),
      });
      setBusy(false);
      if (!res.ok) {
        setError(`The task wasn’t saved. ${res.error}`);
        return;
      }
      onSaved?.(`Task “${res.data.task.title}” saved`);
      onClose();
      return;
    }

    const cleanBody = body.trim();
    if (!cleanBody) {
      setError(draft.draftKind === "client_note" ? "Enter a note." : "Enter a message.");
      return;
    }
    if (!draft.customerId) {
      setError("A customer is required before saving.");
      return;
    }

    setBusy(true);
    if (draft.draftKind === "client_note") {
      const res = await createClientNote({
        clientId: draft.customerId,
        body: cleanBody,
        visibility,
      });
      setBusy(false);
      if (!res.ok) {
        setError(`The note wasn’t saved. ${res.error}`);
        return;
      }
      onSaved?.(
        draft.customerName ? `Note saved for ${draft.customerName}` : "Client note saved",
      );
      onClose();
      return;
    }

    const res = await sendMessage(draft.customerId, { body: cleanBody });
    setBusy(false);
    if (!res.ok) {
      setError(`The message wasn’t sent. ${res.error}`);
      return;
    }
    onSaved?.(
      draft.customerName
        ? `Message sent to ${draft.customerName}’s portal`
        : "Message sent to customer’s portal",
    );
    onClose();
  }

  const submitLabel =
    draft?.draftKind === "client_message"
      ? busy
        ? "Sending…"
        : "Send message"
      : draft?.draftKind === "client_note"
        ? busy
          ? "Saving…"
          : "Save note"
        : busy
          ? "Saving…"
          : "Save task";

  return (
    <SlideOver open={draft !== null} title={defaultSlideOverTitle(draft)} onClose={onClose}>
      {draft && (
        <form className="form" onSubmit={(e) => void onSubmit(e)}>
          <div className="intel__stage-banner" role="status">
            <p className="intel__stage-banner-title">
              <Icon name="spark" />
              <span>Staged by Intelligence — review and confirm before saving.</span>
            </p>
            {draft.draftKind === "client_message" && (
              <p className="intel__stage-banner-note">
                This message will be sent to the customer’s portal once you confirm.
              </p>
            )}
          </div>

          {draft.draftKind === "task" && draft.customerName && (
            <p className="panel-context">
              Customer: <span className="tag">{draft.customerName}</span>
            </p>
          )}

          {(draft.draftKind === "client_note" || draft.draftKind === "client_message") && (
            <p className="panel-context">
              Customer:{" "}
              <span className="tag">
                {draft.customerName || draft.customerId || "Not specified"}
              </span>
            </p>
          )}

          {draft.draftKind === "task" && (
            <>
              <Field label="What needs doing">
                <input
                  type="text"
                  required
                  maxLength={200}
                  autoComplete="off"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Follow up with customer"
                />
              </Field>
              <Field label="Due">
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </Field>
              <Field label="Notes" hint="Optional. Only you and your team see this.">
                <textarea
                  rows={4}
                  maxLength={4000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </Field>
            </>
          )}

          {draft.draftKind === "client_note" && (
            <>
              <Field label="Note">
                <textarea
                  rows={5}
                  required
                  maxLength={4000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write a note about this customer…"
                />
              </Field>
              <Field label="Visibility">
                <select
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as "internal" | "customer")}
                >
                  <option value="internal">Team only</option>
                  <option value="customer">Shared with customer</option>
                </select>
              </Field>
            </>
          )}

          {draft.draftKind === "client_message" && (
            <Field label="Message">
              <textarea
                rows={5}
                required
                maxLength={4000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write a message for the customer’s portal…"
              />
            </Field>
          )}

          {error && (
            <p className="form__error" role="alert">
              {error}
            </p>
          )}

          <div className="form__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={busy || (draft.draftKind === "task" ? !title.trim() : !body.trim())}
            >
              {submitLabel}
            </button>
            <button type="button" className="btn btn--ghost" disabled={busy} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </SlideOver>
  );
}
