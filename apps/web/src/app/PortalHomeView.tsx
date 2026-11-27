import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { PortalHome } from "@tavelle/contracts";
import {
  completePortalStep,
  createPortalRequest,
  portalFileUrl,
  respondToSignoff,
  uploadPortalDocument,
  uploadPortalFile,
} from "../lib/api";
import { linkHost } from "./CustomerSignoffs";
import { StageTrack } from "./ProjectsPages";
import { formatDay } from "./SalesPages";
import { Icon, Progress, formatBytes, formatDateTime, type IconName } from "./ui";

type Step = NonNullable<PortalHome["onboarding"]>["steps"][number];
type Approval = NonNullable<PortalHome["approvals"]>[number];
type Refresh = () => void | Promise<void>;

/** Home, and the three places its links lead to. */
export type PortalScreen = "home" | "requests" | "documents" | "account";
const SCREENS: PortalScreen[] = ["home", "requests", "documents", "account"];

export function asPortalScreen(value: string | null | undefined): PortalScreen {
  return SCREENS.includes(value as PortalScreen) ? (value as PortalScreen) : "home";
}

const SHORT_DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short" });
const SHORT_DAY_YEAR = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" });

/** "27 Nov", with the year only when it isn't this one. */
function shortDate(iso: string) {
  const d = new Date(iso);
  return (d.getFullYear() === new Date().getFullYear() ? SHORT_DAY : SHORT_DAY_YEAR).format(d);
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** What has happened lately, worked out from what the customer can already see. */
function recentActivity(home: PortalHome) {
  const business = home.business.name;
  const events: Array<{ key: string; at: string; text: string }> = [];
  for (const a of home.approvals ?? []) {
    const signing = a.kind === "signature";
    events.push({
      key: `sent-${a.id}`,
      at: a.createdAt,
      text: `${business} sent “${a.title}” for you to ${signing ? "sign" : "approve"}.`,
    });
    if (a.respondedAt) {
      const who = a.respondedByName ?? "You";
      events.push({
        key: `answer-${a.id}`,
        at: a.respondedAt,
        text:
          a.status === "changes_requested"
            ? `${who} asked for changes to “${a.title}”.`
            : `${who} ${signing ? "signed" : "approved"} “${a.title}”.`,
      });
    }
  }
  for (const u of home.updates ?? []) {
    events.push({ key: `update-${u.id}`, at: u.createdAt, text: `${business}: ${u.body}` });
  }
  for (const r of home.requests ?? []) {
    events.push({ key: `ask-${r.id}`, at: r.createdAt, text: `${r.authorName} asked: ${r.body}` });
    if (r.reply && r.repliedAt) {
      events.push({ key: `reply-${r.id}`, at: r.repliedAt, text: `${business} replied: ${r.reply}` });
    }
  }
  for (const f of home.documents ?? []) {
    events.push({
      key: `file-${f.id}`,
      at: f.createdAt,
      text: f.from === "business" ? `${business} shared ${f.name}.` : `You sent ${f.name}.`,
    });
  }
  return events.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 5);
}

/**
 * What a customer sees. Rendered by the customer portal and by the staff
 * preview from the same data, so the two cannot drift apart.
 * With no `accessId` it is a read-only preview: actions are shown but disabled.
 *
 * Home answers three questions: is anything needed from me, where is my work
 * up to, and what can I do here. Everything else is one link away.
 */
export function PortalHomeView({
  home,
  accessId,
  onChanged,
  screen,
  onScreen,
}: {
  home: PortalHome;
  accessId?: string;
  onChanged?: Refresh;
  /** Which screen to show. Left out, the view keeps track of it itself. */
  screen?: PortalScreen;
  onScreen?: (screen: PortalScreen) => void;
}) {
  const live = Boolean(accessId);
  const business = home.business.name;
  const [own, setOwn] = useState<PortalScreen>("home");
  const wanted = screen ?? own;

  const steps = home.onboarding?.steps ?? [];
  const hasSteps = steps.length > 0;
  const hasFiles = home.documents !== null;
  const hasPeople = Boolean(home.contacts && home.contacts.length > 0);
  const approvals = home.approvals ?? [];
  const pending = approvals.filter((a) => a.status === "pending");
  const answered = approvals.filter((a) => a.status !== "pending");
  const mySteps = steps.filter((s) => s.assignee === "customer" && s.status !== "done");
  const needs = pending.length + mySteps.length;
  const settingUp = Boolean(home.onboarding && home.onboarding.done < home.onboarding.total);
  const projects = home.projects ?? [];
  const requests = home.requests;
  const updates = home.updates ?? [];
  const latest = updates[0];
  const activity = recentActivity(home);

  const has: Record<PortalScreen, boolean> = {
    home: true,
    requests: requests !== null || home.updates !== null,
    documents: hasFiles || answered.length > 0,
    account: hasPeople || hasSteps,
  };
  const current = has[wanted] ? wanted : "home";
  const go = (next: PortalScreen) => {
    if (onScreen) onScreen(next);
    else setOwn(next);
  };

  // Moving to another screen puts the reader, and the keyboard, at its heading.
  const titleRef = useRef<HTMLHeadingElement>(null);
  const firstRef = useRef(true);
  useEffect(() => {
    if (firstRef.current) {
      firstRef.current = false;
      return;
    }
    titleRef.current?.focus();
  }, [current]);

  const [open, setOpen] = useState<string | null>(null);

  if (current === "requests") {
    return (
      <Screen title="Requests and updates" titleRef={titleRef} onBack={() => go("home")}>
        {requests && (
          <section className="frame" aria-labelledby="portal-ask">
            <div className="frame__head">
              <h2 id="portal-ask" className="frame__title">
                Ask {business} for something
              </h2>
            </div>
            <div className="portal-home__block">
              <RequestForm accessId={accessId} onChanged={onChanged} live={live} business={business} />
            </div>
            {requests.length > 0 && (
              <ul className="requests requests--ruled">
                {requests.map((r) => (
                  <li key={r.id} className="request">
                    <div className="request__head">
                      <span className="request__who">{r.authorName}</span>
                      <time className="request__time num" dateTime={r.createdAt}>
                        {formatDateTime(r.createdAt)}
                      </time>
                      <span className={`tag request__status request__status--${r.status}`}>
                        {r.status === "open" ? "Sent" : r.status === "answered" ? "Answered" : "Closed"}
                      </span>
                    </div>
                    <p className="request__body">{r.body}</p>
                    {r.reply && (
                      <div className="request__reply">
                        <span className="request__reply-label">
                          {business} replied
                          {r.repliedAt ? ` · ${formatDateTime(r.repliedAt)}` : ""}
                        </span>
                        <p>{r.reply}</p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {home.updates && (
          <section className="frame" aria-labelledby="portal-updates">
            <div className="frame__head">
              <h2 id="portal-updates" className="frame__title">
                Updates from {business}
              </h2>
            </div>
            {updates.length === 0 ? (
              <p className="portal-home__none portal-home__none--pad">
                No updates yet. Anything {business} posts for you appears here.
              </p>
            ) : (
              <ol className="timeline">
                {updates.map((u) => (
                  <li key={u.id} className="timeline__item">
                    <time className="timeline__time num" dateTime={u.createdAt}>
                      {formatDateTime(u.createdAt)}
                    </time>
                    <p className="timeline__body">{u.body}</p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </Screen>
    );
  }

  if (current === "documents") {
    return (
      <Screen title="Documents" titleRef={titleRef} onBack={() => go("home")}>
        {home.documents && (
          <section className="frame" aria-labelledby="portal-docs">
            <div className="frame__head">
              <h2 id="portal-docs" className="frame__title">
                Files
              </h2>
            </div>
            {home.documents.length === 0 ? (
              <p className="portal-home__none">
                Nothing here yet. Files {business} shares with you, and files you send, appear here.
              </p>
            ) : (
              <ul className="filelist filelist--rows">
                {home.documents.map((f) => (
                  <li key={f.id}>
                    {accessId ? (
                      <a className="filelist__link" href={portalFileUrl(accessId, f.id)}>
                        {f.name}
                      </a>
                    ) : (
                      <span className="filelist__link">{f.name}</span>
                    )}
                    <span className="filelist__meta num">
                      {f.from === "business" ? `From ${business}` : "Sent by you"} · {formatBytes(f.size)} ·{" "}
                      {formatDateTime(f.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <SendFile accessId={accessId} onChanged={onChanged} business={business} />
          </section>
        )}

        {answered.length > 0 && (
          <section className="frame" aria-labelledby="portal-answered">
            <div className="frame__head">
              <h2 id="portal-answered" className="frame__title">
                Approved and signed
              </h2>
            </div>
            <ul className="requests">
              {answered.map((a) => (
                <PortalApproval key={a.id} item={a} accessId={accessId} onChanged={onChanged} business={business} />
              ))}
            </ul>
          </section>
        )}
      </Screen>
    );
  }

  if (current === "account") {
    return (
      <Screen title="Your account" titleRef={titleRef} onBack={() => go("home")}>
        {hasPeople && home.contacts && (
          <section className="frame" aria-labelledby="portal-people">
            <div className="frame__head">
              <h2 id="portal-people" className="frame__title">
                People on your account
              </h2>
            </div>
            <ul className="contact-list">
              {home.contacts.map((ct, i) => (
                <li key={`${ct.name}-${i}`} className="contact">
                  <div className="contact__main">
                    <span className="contact__name">
                      {ct.name}
                      {ct.isPrimary && <span className="tag">Primary</span>}
                    </span>
                    <span className="contact__links contact__links--stacked">
                      {ct.email && (
                        <span className="contact__link">
                          <Icon name="mail" />
                          {ct.email}
                        </span>
                      )}
                      {ct.phone && (
                        <span className="contact__link">
                          <Icon name="phone" />
                          {ct.phone}
                        </span>
                      )}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {hasSteps && home.onboarding && (
          <section className="frame" aria-labelledby="portal-steps">
            <div className="frame__head">
              <h2 id="portal-steps" className="frame__title">
                Getting set up
              </h2>
            </div>
            <div className="portal-home__block">
              <Progress done={home.onboarding.done} total={home.onboarding.total} label="Progress" />
            </div>
            <ul className="steps steps--ruled">
              {steps.map((s) => (
                <PortalStep key={s.id} step={s} accessId={accessId} onChanged={onChanged} business={business} />
              ))}
            </ul>
          </section>
        )}
      </Screen>
    );
  }

  return (
    <div className="portal-home">
      <header className="portal-home__head">
        <h1 className="portal-home__title" tabIndex={-1} ref={titleRef}>
          {home.customer.name}
        </h1>
        <p className="portal-home__lede">{home.welcome || `Your account with ${business}.`}</p>
      </header>

      {/* 1. Is anything needed from me? */}
      <section
        className={needs > 0 ? "frame frame--attention" : "frame"}
        aria-labelledby="portal-needs"
      >
        {needs === 0 ? (
          <div className="need need--clear">
            <span className="step__mark step__mark--done" aria-hidden="true">
              <Icon name="check" />
            </span>
            <div className="need__stack">
              <h2 id="portal-needs" className="need__title">
                Nothing needed from you right now
              </h2>
              <p className="need__sub">
                Anything to approve, sign or send to {business} will show up here.
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="frame__head">
              <h2 id="portal-needs" className="frame__title">
                Needs you
              </h2>
              <span className="tag signoff-status--pending">{plural(needs, "thing")}</span>
            </div>
            <ul className="needs">
              {pending.map((a) => (
                <NeedApproval
                  key={a.id}
                  item={a}
                  open={open === a.id}
                  onToggle={() => setOpen(open === a.id ? null : a.id)}
                  accessId={accessId}
                  onChanged={onChanged}
                  business={business}
                />
              ))}
              {mySteps.map((s) => (
                <NeedStep key={s.id} step={s} accessId={accessId} onChanged={onChanged} />
              ))}
            </ul>
          </>
        )}
        {settingUp && home.onboarding && (
          <div className="portal-home__setup">
            <Progress done={home.onboarding.done} total={home.onboarding.total} label="Getting set up" />
            <button type="button" className="link-btn link-btn--sm" onClick={() => go("account")}>
              See all steps
            </button>
          </div>
        )}
      </section>

      {/* 2. What can I do here? */}
      <nav className="plinks" aria-label="What you can do here">
        {requests !== null && (
          <PortalLink
            icon="message"
            label="Ask for something"
            sub={
              requests.some((r) => r.status === "open")
                ? `${plural(requests.filter((r) => r.status === "open").length, "request")} with ${business}`
                : "A change, a question, an update"
            }
            onClick={() => go("requests")}
          />
        )}
        {hasFiles && <SendFileLink accessId={accessId} onChanged={onChanged} business={business} />}
        {has.documents && (
          <PortalLink
            icon="file"
            label="Documents"
            sub={
              [
                home.documents && home.documents.length > 0 ? plural(home.documents.length, "file") : "",
                answered.length > 0 ? `${answered.length} approved or signed` : "",
              ]
                .filter(Boolean)
                .join(", ") || "Files and signed agreements"
            }
            onClick={() => go("documents")}
          />
        )}
        {has.account && (
          <PortalLink
            icon="people"
            label="Your account"
            sub={hasPeople && hasSteps ? "People and setup" : hasPeople ? "People on your account" : "Setup steps"}
            onClick={() => go("account")}
          />
        )}
      </nav>

      {/* 3. Where is my work up to? */}
      {projects.map((p) => (
        <section key={p.id} className="frame" aria-label={p.name}>
          <div className="frame__head">
            <h2 className="frame__title">{p.name}</h2>
            <span className={`tag project-status--${p.status}`}>
              {p.status === "done" ? "Finished" : p.status === "on_hold" ? "On hold" : "In progress"}
            </span>
          </div>
          <div className="projectcard">
            {p.summary && <p className="projectcard__summary">{p.summary}</p>}
            <StageTrack stages={p.stages} />
            {p.dueDate && p.status !== "done" && (
              <p className="projectcard__due">Due {formatDay(p.dueDate)}</p>
            )}
          </div>
        </section>
      ))}

      {latest && (
        <section className="frame" aria-labelledby="portal-latest">
          <div className="frame__head">
            <h2 id="portal-latest" className="frame__title">
              Latest from {business}
            </h2>
            <time className="portal-home__when num" dateTime={latest.createdAt}>
              {shortDate(latest.createdAt)}
            </time>
          </div>
          <div className="portal-home__block">
            <p className="portal-home__update">{latest.body}</p>
            {updates.length > 1 && (
              <button type="button" className="link-btn link-btn--sm" onClick={() => go("requests")}>
                See all {updates.length} updates
              </button>
            )}
          </div>
        </section>
      )}

      {activity.length > 0 && (
        <section className="frame" aria-labelledby="portal-activity">
          <div className="frame__head">
            <h2 id="portal-activity" className="frame__title">
              Recent activity
            </h2>
          </div>
          <ol className="timeline timeline--brief">
            {activity.map((e) => (
              <li key={e.key} className="timeline__item">
                <time className="timeline__time num" dateTime={e.at}>
                  {shortDate(e.at)}
                </time>
                <p className="timeline__body">{e.text}</p>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

/** A screen one step from Home: a way back, a title, and its cards. */
function Screen({
  title,
  titleRef,
  onBack,
  children,
}: {
  title: string;
  titleRef: React.RefObject<HTMLHeadingElement | null>;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <div className="portal-home portal-home--screen">
      <header className="portal-home__head">
        <button type="button" className="portal-home__back" onClick={onBack}>
          <Icon name="chevronLeft" />
          Home
        </button>
        <h1 className="portal-home__title" tabIndex={-1} ref={titleRef}>
          {title}
        </h1>
      </header>
      {children}
    </div>
  );
}

/** One of the direct links on Home. */
function PortalLink({
  icon,
  label,
  sub,
  onClick,
  disabled,
  alert,
}: {
  icon: IconName;
  label: string;
  sub: string;
  onClick: () => void;
  disabled?: boolean;
  alert?: boolean;
}) {
  return (
    <button type="button" className="plink" onClick={onClick} disabled={disabled}>
      <Icon name={icon} className="plink__icon" />
      <span className="plink__label">{label}</span>
      <span className={alert ? "plink__sub plink__sub--alert" : "plink__sub"} role={alert ? "alert" : undefined}>
        {sub}
      </span>
    </button>
  );
}

/** The "Send a file" link: it opens the file picker straight away. */
function SendFileLink({
  accessId,
  onChanged,
  business,
}: {
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!accessId || !file) return;
    setBusy(true);
    setNote(null);
    const res = await uploadPortalDocument(accessId, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) return setNote({ text: `${file.name} wasn’t sent. ${res.error}`, bad: true });
    setNote({ text: `Sent ${file.name}`, bad: false });
    await onChanged?.();
  }

  return (
    <>
      <input
        ref={fileRef}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void upload(e.target.files?.[0])}
      />
      <PortalLink
        icon="upload"
        label="Send a file"
        sub={busy ? "Sending…" : (note?.text ?? `Photos, logos, anything ${business} needs`)}
        alert={note?.bad}
        disabled={!accessId || busy}
        onClick={() => fileRef.current?.click()}
      />
    </>
  );
}

/** Something to approve or sign, as one line that opens to show it in full. */
function NeedApproval({
  item,
  open,
  onToggle,
  accessId,
  onChanged,
  business,
}: {
  item: Approval;
  open: boolean;
  onToggle: () => void;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  const signing = item.kind === "signature";
  const bodyId = `need-${item.id}`;
  return (
    <li className={open ? "need need--open" : "need"}>
      <div className="need__row">
        <span className="need__stack">
          <span className="need__title">{item.title}</span>
          <span className="need__sub">
            {signing ? "To sign" : "To approve"} · sent {shortDate(item.createdAt)}
          </span>
        </span>
        <button
          type="button"
          className={open ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm"}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          {open ? "Close" : signing ? "Review and sign" : "Review"}
        </button>
      </div>
      {open && (
        <div className="need__body" id={bodyId}>
          <ApprovalDetail item={item} accessId={accessId} onChanged={onChanged} business={business} />
        </div>
      )}
    </li>
  );
}

/** A setup step that is the customer's to do, with its one action. */
function NeedStep({
  step,
  accessId,
  onChanged,
}: {
  step: Step;
  accessId?: string;
  onChanged?: Refresh;
}) {
  const act = useStepActions(step, accessId, onChanged);
  return (
    <li className="need">
      <div className="need__row">
        <span className="need__stack">
          <span className="need__title">{step.title}</span>
          <span className="need__sub">{step.description || "A step in getting set up"}</span>
        </span>
        <StepAction step={step} act={act} accessId={accessId} />
      </div>
      {act.error && (
        <p className="form__error need__error" role="alert">
          {act.error}
        </p>
      )}
    </li>
  );
}

/** Marking a step done, or uploading a file to it. */
function useStepActions(step: Step, accessId: string | undefined, onChanged: Refresh | undefined) {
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

  return { busy, error, fileRef, complete, upload };
}

/** The button for a step that is the customer's: mark it done, or upload to it. */
function StepAction({
  step,
  act,
  accessId,
}: {
  step: Step;
  act: ReturnType<typeof useStepActions>;
  accessId?: string;
}) {
  const done = step.status === "done";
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

function PortalStep({
  step,
  accessId,
  onChanged,
  business,
}: {
  step: Step;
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

function RequestForm({
  accessId,
  onChanged,
  live,
  business,
}: {
  accessId?: string;
  onChanged?: Refresh;
  live: boolean;
  business: string;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!accessId || !body.trim()) return;
    setBusy(true);
    setError(null);
    setSent(false);
    const res = await createPortalRequest(accessId, body.trim());
    setBusy(false);
    if (!res.ok) return setError(`Your request wasn’t sent. ${res.error}`);
    setBody("");
    setSent(true);
    await onChanged?.();
  }

  return (
    <form className="composer" onSubmit={(e) => void onSubmit(e)}>
      <label className="field">
        <span className="field__label">Your request</span>
        <textarea
          rows={2}
          maxLength={2000}
          value={body}
          disabled={!live}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Where are things up to? Anything you need from us?"
        />
      </label>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
      {sent && (
        <p className="form__ok" role="status">
          Request sent. {business}’s reply will appear below.
        </p>
      )}
      <div className="composer__actions">
        <button type="submit" className="btn btn--primary" disabled={!live || busy || !body.trim()}>
          {busy ? "Sending…" : "Send request"}
        </button>
      </div>
    </form>
  );
}

/** One thing to approve or sign, with the customer's answer once given. */
function PortalApproval({
  item,
  accessId,
  onChanged,
  business,
}: {
  item: Approval;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  const signing = item.kind === "signature";
  return (
    <li className="request">
      <div className="request__head">
        <span className="request__who">{item.title}</span>
        <time className="request__time num" dateTime={item.createdAt}>
          {formatDateTime(item.createdAt)}
        </time>
        <span className={`tag request__status signoff-status--${item.status}`}>
          {item.status === "pending"
            ? signing
              ? "To sign"
              : "To approve"
            : item.status === "approved"
              ? signing
                ? "Signed"
                : "Approved"
              : "Changes requested"}
        </span>
      </div>
      <ApprovalDetail item={item} accessId={accessId} onChanged={onChanged} business={business} />
    </li>
  );
}

/** What is being approved or signed, the answer once given, and the way to answer. */
function ApprovalDetail({
  item,
  accessId,
  onChanged,
  business,
}: {
  item: Approval;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  const signing = item.kind === "signature";
  const [mode, setMode] = useState<"answer" | "changes">("answer");
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(input: Parameters<typeof respondToSignoff>[2]) {
    if (!accessId) return;
    setBusy(true);
    setError(null);
    const res = await respondToSignoff(accessId, item.id, input);
    setBusy(false);
    if (!res.ok) return setError(`That didn’t go through. ${res.error}`);
    await onChanged?.();
  }

  function onSign(e: FormEvent) {
    e.preventDefault();
    void send({ decision: "approve", signedName: name.trim(), agree });
  }

  function onChanges(e: FormEvent) {
    e.preventDefault();
    void send({ decision: "changes", note: note.trim() });
  }

  return (
    <>
      {item.body && <p className="request__body">{item.body}</p>}
      {(item.linkUrl || item.file) && (
        <div className="signoff__attached">
          {item.linkUrl && (
            <a
              className="contact__link"
              href={item.linkUrl}
              target="_blank"
              rel="noreferrer noopener"
            >
              <Icon name="chevronRight" />
              Open {linkHost(item.linkUrl)}
            </a>
          )}
          {item.file &&
            (accessId ? (
              <a className="filelist__link" href={portalFileUrl(accessId, item.file.id)}>
                {item.file.name}
              </a>
            ) : (
              <span className="filelist__link">{item.file.name}</span>
            ))}
        </div>
      )}

      {item.status === "approved" && (
        <div className="request__reply">
          <span className="request__reply-label">
            {signing ? "Signed" : "Approved"} by {item.respondedByName}
            {item.respondedAt ? ` · ${formatDateTime(item.respondedAt)}` : ""}
          </span>
          {signing && <p>Signed as “{item.signedName}”</p>}
        </div>
      )}
      {item.status === "changes_requested" && (
        <div className="request__reply">
          <span className="request__reply-label">
            {item.respondedByName} asked for changes
            {item.respondedAt ? ` · ${formatDateTime(item.respondedAt)}` : ""}
          </span>
          <p>{item.responseNote}</p>
          <p className="signoff__evidence">{business} will send a new version.</p>
        </div>
      )}

      {item.status === "pending" && mode === "answer" && signing && (
        <form className="signoff__sign" onSubmit={onSign}>
          <label className="field">
            <span className="field__label">Type your full name to sign</span>
            <input
              type="text"
              required
              minLength={2}
              maxLength={200}
              autoComplete="name"
              disabled={!accessId}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              required
              disabled={!accessId}
              checked={agree}
              onChange={(e) => setAgree(e.target.checked)}
            />
            <span>I have read “{item.title}” and I agree to it.</span>
          </label>
          <div className="request__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!accessId || busy || name.trim().length < 2 || !agree}
            >
              {busy ? "Signing…" : "Sign and accept"}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={!accessId || busy}
              onClick={() => setMode("changes")}
            >
              Ask for changes
            </button>
          </div>
        </form>
      )}
      {item.status === "pending" && mode === "answer" && !signing && (
        <div className="request__actions">
          <button
            type="button"
            className="btn btn--primary"
            disabled={!accessId || busy}
            onClick={() => void send({ decision: "approve" })}
          >
            {busy ? "Approving…" : "Approve"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            disabled={!accessId || busy}
            onClick={() => setMode("changes")}
          >
            Ask for changes
          </button>
        </div>
      )}
      {item.status === "pending" && mode === "changes" && (
        <form className="request__form" onSubmit={onChanges}>
          <label className="field">
            <span className="field__label">What would you like changed?</span>
            <textarea
              rows={3}
              required
              maxLength={2000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="request__actions">
            <button type="submit" className="btn btn--primary" disabled={busy || !note.trim()}>
              {busy ? "Sending…" : "Send to " + business}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={() => setMode("answer")}
            >
              Back
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** Send the business a file at any time, outside the checklist. */
function SendFile({
  accessId,
  onChanged,
  business,
}: {
  accessId?: string;
  onChanged?: Refresh;
  business: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(file: File | undefined) {
    if (!accessId || !file) return;
    setBusy(true);
    setError(null);
    const res = await uploadPortalDocument(accessId, file);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    if (!res.ok) return setError(`${file.name} wasn’t sent. ${res.error}`);
    await onChanged?.();
  }

  return (
    <div className="portal-home__send">
      <input
        ref={fileRef}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => void upload(e.target.files?.[0])}
      />
      <button
        type="button"
        className="btn btn--ghost btn--block"
        disabled={!accessId || busy}
        onClick={() => fileRef.current?.click()}
      >
        {busy ? "Sending…" : `Send ${business} a file`}
      </button>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
