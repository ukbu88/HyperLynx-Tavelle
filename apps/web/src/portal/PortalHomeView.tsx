import { useEffect, useRef, useState } from "react";
import {
  clockLabel,
  formatAud,
  invoiceOverdue,
  type PortalHome,
} from "@tavelle/contracts";
import { longDay, timeRange, linkHost, formatDay, todayIso } from "../lib/dates";
import type { About } from "../app/Conversation";
import { StageTrack } from "../components/StageTrack";
import { Icon, Progress, formatBytes } from "../app/ui";
import { portalFileUrl } from "../lib/api";
import { PortalAccountScreen } from "./PortalAccount";
import { NeedApproval } from "./PortalApprovals";
import { InvoiceDetail, PortalBillingScreen } from "./PortalBilling";
import { PortalDocumentsScreen } from "./PortalDocuments";
import { PortalMessagesScreen } from "./PortalMessages";
import { NeedStep } from "./PortalSteps";
import {
  PortalLink,
  asPortalScreen,
  plural,
  recentActivity,
  shortDate,
  type PortalScreen,
  type Refresh,
} from "./shared";

export type PortalMobileTab = {
  key: PortalScreen;
  label: string;
  icon: "overview" | "message" | "file" | "finance" | "people";
  alert?: boolean;
};

/** Bottom-bar destinations for the mobile portal shell, matching only enabled sections. */
export function portalMobileTabs(home: PortalHome): PortalMobileTab[] {
  const steps = home.onboarding?.steps ?? [];
  const hasSteps = steps.length > 0;
  const hasFiles = home.documents !== null;
  const hasPeople = Boolean(home.contacts && home.contacts.length > 0);
  const approvals = home.approvals ?? [];
  const pending = approvals.filter((a) => a.status === "pending");
  const answered = approvals.filter((a) => a.status !== "pending" && !a.replaced);
  const replacedOnes = approvals.filter((a) => a.status !== "pending" && a.replaced);
  const mySteps = steps.filter((s) => s.assignee === "customer" && s.status !== "done");
  const billing = home.billing;
  const toPay = (billing?.invoices ?? []).filter((i) => i.status === "due" && !i.claimedPaidAt);
  const needs = pending.length + toPay.length + mySteps.length;
  const messages = home.messages;
  const openChanges = (messages ?? []).filter((m) => m.requestStatus && m.requestStatus !== "done").length;

  return [
    { key: "home", label: "Home", icon: "overview", alert: needs > 0 },
    ...(messages !== null || home.updates !== null
      ? [{ key: "messages" as const, label: "Messages", icon: "message" as const, alert: openChanges > 0 }]
      : []),
    ...(hasFiles || answered.length > 0 || replacedOnes.length > 0
      ? [{ key: "documents" as const, label: "Files", icon: "file" as const }]
      : []),
    ...(billing !== null
      ? [{ key: "billing" as const, label: "Billing", icon: "finance" as const, alert: toPay.length > 0 }]
      : []),
    ...(hasPeople || hasSteps
      ? [{ key: "account" as const, label: "Account", icon: "people" as const }]
      : []),
  ];
}

export { asPortalScreen, type PortalScreen };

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
  // What was answered and still stands, and what has since been replaced by a newer version.
  const answered = approvals.filter((a) => a.status !== "pending" && !a.replaced);
  const replacedOnes = approvals.filter((a) => a.status !== "pending" && a.replaced);
  const mySteps = steps.filter((s) => s.assignee === "customer" && s.status !== "done");
  const billing = home.billing;
  const today = todayIso();
  // An invoice they've said is paid is no longer theirs to act on, though it still shows in Billing.
  const toPay = (billing?.invoices ?? []).filter((i) => i.status === "due" && !i.claimedPaidAt);
  const toPayCents = toPay.reduce((total, i) => total + i.amountCents, 0);
  const awaitingConfirm = (billing?.invoices ?? []).some((i) => i.status === "due" && i.claimedPaidAt);
  const needs = pending.length + toPay.length + mySteps.length;
  const settingUp = Boolean(home.onboarding && home.onboarding.done < home.onboarding.total);
  const projects = home.projects ?? [];
  const messages = home.messages;
  const updates = home.updates ?? [];
  // The latest word from the business, whether it was posted as an update or said in the conversation.
  const lastSaid = [...(messages ?? [])].reverse().find((m) => m.from === "staff" && m.body);
  const latest = [
    ...(updates[0] ? [{ body: updates[0].body, createdAt: updates[0].createdAt }] : []),
    ...(lastSaid ? [{ body: lastSaid.body, createdAt: lastSaid.createdAt }] : []),
  ].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
  const openChanges = (messages ?? []).filter((m) => m.requestStatus && m.requestStatus !== "done").length;
  const activity = recentActivity(home);
  const [about, setAbout] = useState<About | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const has: Record<PortalScreen, boolean> = {
    home: true,
    messages: messages !== null || home.updates !== null,
    documents: hasFiles || answered.length > 0 || replacedOnes.length > 0,
    billing: billing !== null,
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

  /** Start a message that is already about something, and go to where it is written. */
  const askAbout = messages !== null
    ? (subject: About) => {
        setAbout(subject);
        go("messages");
      }
    : undefined;

  const tabs = portalMobileTabs(home);
  const tabBar = tabs.length > 1 ? (
    <nav className="portal-tabs" aria-label="Portal sections">
      {tabs.map((tab) => {
        const active = current === tab.key;
        const label = tab.key === "documents" ? "Documents" : tab.label;
        return (
          <button
            key={tab.key}
            type="button"
            className={active ? "portal-tabs__btn portal-tabs__btn--active" : "portal-tabs__btn"}
            aria-current={active ? "page" : undefined}
            onClick={() => go(tab.key)}
          >
            <Icon name={tab.icon} />
            <span>{label}</span>
            {tab.alert && <span className="portal-tabs__dot" aria-hidden="true" />}
          </button>
        );
      })}
    </nav>
  ) : null;

  if (current === "messages") {
    return (
      <>
        {tabBar}
        <PortalMessagesScreen
          messages={messages}
          updates={updates}
          business={business}
          live={live}
          hasFiles={hasFiles}
          accessId={accessId}
          about={about}
          onClearAbout={() => setAbout(null)}
          onChanged={onChanged}
          titleRef={titleRef}
          onBack={() => go("home")}
        />
      </>
    );
  }

  if (current === "documents") {
    return (
      <>
        {tabBar}
        <PortalDocumentsScreen
          documents={home.documents}
          answered={answered}
          replacedOnes={replacedOnes}
          business={business}
          accessId={accessId}
          onChanged={onChanged}
          titleRef={titleRef}
          onBack={() => go("home")}
        />
      </>
    );
  }

  if (current === "billing" && billing) {
    return (
      <>
        {tabBar}
        <PortalBillingScreen
          billing={billing}
          toPayCents={toPayCents}
          today={today}
          business={business}
          customerName={home.customer.name}
          accessId={accessId}
          onChanged={onChanged}
          titleRef={titleRef}
          onBack={() => go("home")}
        />
      </>
    );
  }

  if (current === "account") {
    return (
      <>
        {tabBar}
        <PortalAccountScreen
          home={home}
          business={business}
          accessId={accessId}
          onChanged={onChanged}
          titleRef={titleRef}
          onBack={() => go("home")}
        />
      </>
    );
  }

  return (
    <div className="portal-home">
      {tabBar}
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
                  onAsk={askAbout}
                />
              ))}
              {toPay.map((inv) => (
                <li key={inv.id} className={open === inv.id ? "need need--open" : "need"}>
                  <div className="need__row">
                    <span className="need__stack">
                      <span className="need__title">Invoice {inv.number}</span>
                      <span
                        className={invoiceOverdue(inv, today) ? "need__sub need__sub--late" : "need__sub"}
                      >
                        {formatAud(inv.amountCents)} ·{" "}
                        {invoiceOverdue(inv, today) ? "was due" : "due"} {formatDay(inv.dueOn)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className={open === inv.id ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm"}
                      aria-expanded={open === inv.id}
                      onClick={() => setOpen(open === inv.id ? null : inv.id)}
                    >
                      {open === inv.id ? "Close" : "How to pay"}
                    </button>
                  </div>
                  {open === inv.id && billing && (
                    <div className="need__body">
                      <InvoiceDetail
                        invoice={inv}
                        today={today}
                        accessId={accessId}
                        onChanged={onChanged}
                        business={business}
                        customerName={home.customer.name}
                        payment={billing.payment}
                      />
                    </div>
                  )}
                </li>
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

      {/* Meetings the business chose to show them. */}
      {(home.meetings ?? []).length > 0 && (
        <section className="frame" aria-labelledby="portal-meetings">
          <div className="frame__head">
            <h2 id="portal-meetings" className="frame__title">
              Booked with you
            </h2>
          </div>
          <ul className="pmeet">
            {home.meetings.map((m) => {
              const link = m.place && /^https?:\/\//i.test(m.place) ? m.place : null;
              return (
                <li key={m.id} className="pmeet__row">
                  <span className="pmeet__when">
                    <span className="pmeet__day">{m.day === today ? "Today" : longDay(m.day)}</span>
                    <span className="pmeet__time num">{timeRange(m.startTime, m.endTime)}</span>
                  </span>
                  <span className="need__stack">
                    <span className="need__title">{m.title}</span>
                    {m.place && !link && <span className="need__sub">{m.place}</span>}
                    {link && <span className="need__sub">Video call, {linkHost(link)}</span>}
                  </span>
                  {link && (
                    <a className="btn btn--ghost btn--sm" href={link} target="_blank" rel="noreferrer">
                      Join{m.startTime ? ` at ${clockLabel(m.startTime)}` : ""}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 2. What can I do here? */}
      <nav className="plinks" aria-label="What you can do here">
        {has.messages && (
          <PortalLink
            icon="message"
            label="Messages"
            sub={
              openChanges > 0
                ? `${plural(openChanges, "change")} in progress`
                : lastSaid && messages && messages[messages.length - 1] === lastSaid
                  ? `${business} replied ${shortDate(lastSaid.createdAt)}`
                  : "Ask a question or request a change"
            }
            onClick={() => go("messages")}
          />
        )}
        {has.documents && (
          <PortalLink
            icon="file"
            label="Documents"
            sub={
              [
                home.documents && home.documents.length > 0 ? plural(home.documents.length, "file") : "",
                answered.length > 0 ? `${answered.length} signed` : "",
              ]
                .filter(Boolean)
                .join(" · ") || "Files, uploads and agreements"
            }
            onClick={() => go("documents")}
          />
        )}
        {billing && (
          <PortalLink
            icon="finance"
            label="Billing"
            sub={
              toPayCents > 0
                ? `${formatAud(toPayCents)} to pay`
                : awaitingConfirm
                  ? "Payment sent, being confirmed"
                  : billing.plan.length > 0 || billing.invoices.length > 0
                    ? "Up to date"
                    : "Plan and invoices"
            }
            onClick={() => go("billing")}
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
            {p.handover && (
              <div className="handover">
                <p className="handover__title">
                  {p.handover.ending === "managed"
                    ? `Looked after by ${business}`
                    : "Handed over to you"}{" "}
                  · {shortDate(p.handover.at)}
                </p>
                {p.handover.note && <p className="handover__note">{p.handover.note}</p>}
                {p.handover.url && (
                  <a
                    className="btn btn--ghost btn--sm handover__btn"
                    href={p.handover.url}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    Open {linkHost(p.handover.url)}
                    <Icon name="chevronRight" />
                  </a>
                )}
                {p.handover.files.length > 0 && (
                  <ul className="filelist">
                    {p.handover.files.map((f) => (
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
              </div>
            )}
            {askAbout && (
              <button
                type="button"
                className="link-btn link-btn--sm projectcard__ask"
                onClick={() => askAbout({ kind: "project", id: p.id, label: p.name })}
              >
                Ask about this project
              </button>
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
            <button type="button" className="link-btn link-btn--sm" onClick={() => go("messages")}>
              Open messages
            </button>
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
