import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  FILE_ACCEPT,
  FREQUENCY_LABEL,
  fileKindOf,
  canBePaidByTransfer,
  clockLabel,
  formatAud,
  invoiceOverdue,
  type PaymentDetails,
  type PortalHome,
  type PortalInvoice,
} from "@tavelle/contracts";
import {
  answerPortalStep,
  completePortalStep,
  portalFileUrl,
  portalFileViewUrl,
  respondToSignoff,
  sayInvoicePaid,
  sendPortalMessage,
  uploadPortalDocument,
  uploadPortalFile,
} from "../lib/api";
import { Composer, Thread, type About } from "./Conversation";
import { QuoteLines, linkHost, quoteDay } from "./CustomerSignoffs";
import { StageTrack } from "./ProjectsPages";
import { longDay, timeRange } from "./CalendarPages";
import { formatDay, todayIso } from "./SalesPages";
import { Icon, Progress, formatBytes, formatDateTime, type IconName } from "./ui";
import { FileViewer, type Viewing } from "./DocumentsPages";

type PortalDoc = NonNullable<PortalHome["documents"]>[number];

/** Files on a project they can see sit under its name; the rest follow as "Other files". */
function docGroups(docs: PortalDoc[]) {
  const loose = docs.filter((d) => !d.projectId);
  const byProject = new Map<string, { key: string; name: string; files: PortalDoc[] }>();
  for (const d of docs) {
    if (!d.projectId) continue;
    const group = byProject.get(d.projectId) ?? { key: d.projectId, name: d.projectName ?? "", files: [] };
    group.files.push(d);
    byProject.set(d.projectId, group);
  }
  // With no projects in play, there's nothing to group: no heading at all.
  if (byProject.size === 0) return [{ key: "all", name: "", files: docs }];
  return [...byProject.values(), ...(loose.length ? [{ key: "loose", name: "Other files", files: loose }] : [])];
}

type Step = NonNullable<PortalHome["onboarding"]>["steps"][number];
type Approval = NonNullable<PortalHome["approvals"]>[number];
type Refresh = () => void | Promise<void>;

/** Home, and the three places its links lead to. */
export type PortalScreen = "home" | "messages" | "documents" | "billing" | "account";
const SCREENS: PortalScreen[] = ["home", "messages", "documents", "billing", "account"];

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

/** The words for each kind of thing a customer is asked to agree to. */
const ASK = {
  approval: { todo: "To approve", done: "Approved", did: "approved", verb: "approve" },
  signature: { todo: "To sign", done: "Signed", did: "signed", verb: "sign" },
  quote: { todo: "To accept", done: "Accepted", did: "accepted", verb: "accept" },
} as const;

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** What has happened lately, worked out from what the customer can already see. */
function recentActivity(home: PortalHome) {
  const business = home.business.name;
  const events: Array<{ key: string; at: string; text: string }> = [];
  for (const a of home.approvals ?? []) {
    events.push({
      key: `sent-${a.id}`,
      at: a.createdAt,
      text:
        a.version > 1
          ? `${business} sent version ${a.version} of “${a.title}”.`
          : a.kind === "quote"
            ? `${business} sent you a quote: “${a.title}”.`
            : `${business} sent “${a.title}” for you to ${ASK[a.kind].verb}.`,
    });
    if (a.respondedAt) {
      const who = a.respondedByName ?? "You";
      events.push({
        key: `answer-${a.id}`,
        at: a.respondedAt,
        text:
          a.status === "changes_requested"
            ? `${who} asked for changes to “${a.title}”.`
            : `${who} ${ASK[a.kind].did} ${a.kind === "quote" ? "the quote " : ""}“${a.title}”.`,
      });
    }
  }
  for (const u of home.updates ?? []) {
    events.push({ key: `update-${u.id}`, at: u.createdAt, text: `${business}: ${u.body}` });
  }
  // The conversation has its own screen; here only the changes asked for are worth a line.
  for (const m of home.messages ?? []) {
    if (m.requestStatus && m.from === "customer") {
      events.push({
        key: `change-${m.id}`,
        at: m.createdAt,
        text: `${m.authorName} asked for a change: ${m.body}`,
      });
    }
  }
  // Projects moving on, pausing and finishing.
  for (const h of home.happenings) {
    events.push({ key: `project-${h.id}`, at: h.createdAt, text: h.text });
  }
  for (const inv of home.billing?.invoices ?? []) {
    events.push({
      key: `inv-${inv.id}`,
      at: inv.addedAt,
      text: `${business} sent invoice ${inv.number} for ${formatAud(inv.amountCents)}.`,
    });
    if (inv.status === "paid" && inv.paidOn) {
      events.push({
        key: `paid-${inv.id}`,
        at: `${inv.paidOn}T00:00:01`,
        text: `Invoice ${inv.number} was paid. Thank you.`,
      });
    }
  }
  // An invoice's PDF and a handover's files are already told as the invoice and the handover.
  const told = new Set([
    ...(home.billing?.invoices ?? []).map((i) => i.file?.id),
    ...(home.projects ?? []).flatMap((p) => p.handover?.files.map((f) => f.id) ?? []),
  ]);
  for (const f of home.documents ?? []) {
    if (told.has(f.id)) continue;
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
  const [viewing, setViewing] = useState<Viewing | null>(null);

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

  const [open, setOpen] = useState<string | null>(null);

  /** Start a message that is already about something, and go to where it is written. */
  const askAbout = messages !== null
    ? (subject: About) => {
        setAbout(subject);
        go("messages");
      }
    : undefined;

  if (current === "messages") {
    return (
      <Screen title="Messages" titleRef={titleRef} onBack={() => go("home")}>
        <section className="frame chat" aria-label={`Your conversation with ${business}`}>
          <Thread
            messages={messages ?? []}
            notes={updates.map((u) => ({ ...u, label: `${business} · Update` }))}
            viewer="customer"
            staffName={business}
            fileHref={accessId ? (fileId) => portalFileUrl(accessId, fileId) : undefined}
            empty={
              <>
                <p className="thread__empty-title">Nothing said yet</p>
                <p>
                  Ask {business} a question, tell them about a change you’d like, or send them a
                  photo or file.
                </p>
              </>
            }
          />
          {messages !== null && (
            <Composer
              disabled={!live}
              placeholder={`Write to ${business}`}
              about={about}
              onClearAbout={() => setAbout(null)}
              allowRequest
              upload={
                hasFiles && accessId
                  ? async (file) => {
                      const res = await uploadPortalDocument(accessId, file);
                      return res.ok ? { id: res.data.id } : { error: res.error };
                    }
                  : undefined
              }
              onSend={async (draft) => {
                if (!accessId) return;
                const res = await sendPortalMessage(accessId, draft);
                if (!res.ok) return `Your message wasn’t sent. ${res.error}`;
                await onChanged?.();
              }}
            />
          )}
        </section>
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
              docGroups(home.documents).map((group) => (
                <div key={group.key} className="pdocs">
                  {group.name && <h3 className="pdocs__title">{group.name}</h3>}
                  <ul className="filelist filelist--rows">
                    {group.files.map((f) => (
                      <li key={f.id}>
                        {accessId && f.preview ? (
                          <button
                            type="button"
                            className="filelist__link filerow__open"
                            onClick={() =>
                              setViewing({
                                name: f.name,
                                kind: fileKindOf(f.name),
                                view: portalFileViewUrl(accessId, f.id),
                                download: portalFileUrl(accessId, f.id),
                              })
                            }
                          >
                            {f.name}
                          </button>
                        ) : accessId ? (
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
                </div>
              ))
            )}
            <FileViewer file={viewing} onClose={() => setViewing(null)} />
            <SendFile accessId={accessId} onChanged={onChanged} business={business} />
          </section>
        )}

        {(answered.length > 0 || replacedOnes.length > 0) && (
          <section className="frame" aria-labelledby="portal-answered">
            <div className="frame__head">
              <h2 id="portal-answered" className="frame__title">
                Quotes, approvals and signatures
              </h2>
            </div>
            <ul className="requests">
              {answered.map((a) => (
                <PortalApproval key={a.id} item={a} accessId={accessId} onChanged={onChanged} business={business} />
              ))}
            </ul>
            {replacedOnes.length > 0 && (
              <details className="versions versions--foot">
                <summary>
                  Earlier versions ({replacedOnes.length}), since replaced
                </summary>
                <ul className="requests">
                  {replacedOnes.map((a) => (
                    <PortalApproval key={a.id} item={a} accessId={accessId} onChanged={onChanged} business={business} />
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}
      </Screen>
    );
  }

  if (current === "billing" && billing) {
    const paid = billing.invoices.filter((i) => i.status === "paid");
    const unpaid = billing.invoices.filter((i) => i.status === "due");
    return (
      <Screen title="Billing" titleRef={titleRef} onBack={() => go("home")}>
        {billing.plan.length > 0 && (
          <section className="frame" aria-labelledby="portal-plan">
            <div className="frame__head">
              <h2 id="portal-plan" className="frame__title">
                Your plan
              </h2>
            </div>
            <ul className="plan">
              {billing.plan.map((p, i) => (
                <li key={`${p.name}-${i}`} className="plan__item">
                  <span className="plan__name">{p.name}</span>
                  <span className="plan__price num">
                    {formatAud(p.amountCents)}
                    <span className="plan__every">{FREQUENCY_LABEL[p.frequency].toLowerCase()}</span>
                  </span>
                  <span className="plan__next">Next payment {formatDay(p.nextDue)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="frame" aria-labelledby="portal-invoices">
          <div className="frame__head">
            <h2 id="portal-invoices" className="frame__title">
              Invoices
            </h2>
            {toPayCents > 0 && (
              <span className="tag signoff-status--pending">{formatAud(toPayCents)} to pay</span>
            )}
          </div>
          {billing.invoices.length === 0 ? (
            <p className="portal-home__none portal-home__none--pad">
              No invoices yet. When {business} sends one it appears here, with how to pay it.
            </p>
          ) : (
            <ul className="requests">
              {[...unpaid, ...paid].map((inv) => (
                <li key={inv.id} className="request">
                  <InvoiceDetail
                    invoice={inv}
                    heading
                    today={today}
                    accessId={accessId}
                    onChanged={onChanged}
                    business={business}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        {unpaid.length > 0 && (
          <section className="frame" aria-labelledby="portal-pay">
            <div className="frame__head">
              <h2 id="portal-pay" className="frame__title">
                How to pay
              </h2>
            </div>
            <div className="portal-home__block">
              <PayDetails payment={billing.payment} business={business} />
            </div>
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
        {hasFiles && <SendFileLink accessId={accessId} onChanged={onChanged} business={business} />}
        {has.documents && (
          <PortalLink
            icon="file"
            label="Documents"
            sub={
              [
                home.documents && home.documents.length > 0 ? plural(home.documents.length, "file") : "",
                answered.length > 0 ? `${answered.length} answered` : "",
              ]
                .filter(Boolean)
                .join(", ") || "Files and signed agreements"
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
                  ? "Nothing to pay right now"
                  : "Your plan and invoices"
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
                    className="contact__link"
                    href={p.handover.url}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <Icon name="chevronRight" />
                    Open {linkHost(p.handover.url)}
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

/** One line of the bank details, with a button that copies it. */
function PayLine({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  return (
    <div className="paydetails__row">
      <dt>{label}</dt>
      <dd className="num">{value}</dd>
      <button
        type="button"
        className="link-btn link-btn--sm"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

/** Where to send a bank transfer, and what to put as the reference. */
function PayDetails({
  payment,
  business,
  reference,
}: {
  payment: PaymentDetails;
  business: string;
  reference?: string;
}) {
  if (!canBePaidByTransfer(payment)) {
    return (
      <p className="paydetails__none">
        {business} hasn’t added their payment details here yet. Send them a message and they’ll
        tell you how to pay.
      </p>
    );
  }
  return (
    <div className="paydetails">
      <p className="paydetails__lede">Pay by bank transfer to:</p>
      <dl className="paydetails__list">
        <PayLine label="Account name" value={payment.accountName} />
        <PayLine label="BSB" value={payment.bsb} />
        <PayLine label="Account number" value={payment.accountNumber} />
        <PayLine label="PayID" value={payment.payId} />
        {reference && <PayLine label="Reference" value={reference} />}
      </dl>
      {!reference && <p className="paydetails__note">Use the invoice number as the reference.</p>}
      {payment.note && <p className="paydetails__note">{payment.note}</p>}
    </div>
  );
}

/** One invoice: what it is for, how to pay it, and telling the business it's paid. */
function InvoiceDetail({
  invoice,
  heading,
  today,
  accessId,
  onChanged,
  business,
  payment,
}: {
  invoice: PortalInvoice;
  /** Show the number, amount and status, where the row above doesn't already. */
  heading?: boolean;
  today: string;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
  /** Show where to pay, right here. */
  payment?: PaymentDetails;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const due = invoice.status === "due";
  const overdue = invoiceOverdue(invoice, today);

  async function sayPaid() {
    if (!accessId) return;
    setBusy(true);
    setError(null);
    const res = await sayInvoicePaid(accessId, invoice.id);
    setBusy(false);
    if (!res.ok) return setError(`That didn’t go through. ${res.error}`);
    await onChanged?.();
  }

  return (
    <>
      {heading && (
        <div className="request__head">
          <span className="request__who">Invoice {invoice.number}</span>
          <span className="invoice__amount num">{formatAud(invoice.amountCents)}</span>
          <span
            className={`tag request__status invoice-status--${
              overdue && !invoice.claimedPaidAt ? "overdue" : invoice.status
            }`}
          >
            {!due ? "Paid" : invoice.claimedPaidAt ? "Payment sent" : overdue ? "Overdue" : "To pay"}
          </span>
        </div>
      )}
      {invoice.title && <p className="request__body">{invoice.title}</p>}
      <p className="invoice__meta num">
        Dated {formatDay(invoice.issuedOn)} · due {formatDay(invoice.dueOn)}
        {invoice.gstCents > 0 ? ` · includes ${formatAud(invoice.gstCents)} GST` : ""}
        {invoice.paidOn ? ` · paid ${formatDay(invoice.paidOn)}` : ""}
      </p>
      {invoice.file &&
        (accessId ? (
          <a className="msg__file" href={portalFileUrl(accessId, invoice.file.id)}>
            <Icon name="file" />
            <span className="msg__file-name">Open the invoice</span>
            <span className="num">{formatBytes(invoice.file.size)}</span>
          </a>
        ) : (
          <span className="msg__file">
            <Icon name="file" />
            <span className="msg__file-name">Open the invoice</span>
          </span>
        ))}
      {due && payment && <PayDetails payment={payment} business={business} reference={invoice.number} />}
      {due &&
        (invoice.claimedPaidAt ? (
          <div className="request__reply">
            <span className="request__reply-label">
              You told {business} this was paid · {shortDate(invoice.claimedPaidAt)}
            </span>
            <p>They’ll mark it as paid once the money shows in their account.</p>
          </div>
        ) : (
          <div className="request__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              disabled={!accessId || busy}
              onClick={() => void sayPaid()}
            >
              {busy ? "Telling them…" : "I’ve paid this"}
            </button>
          </div>
        ))}
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </>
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
        accept={FILE_ACCEPT}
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
  onAsk,
}: {
  item: Approval;
  open: boolean;
  onToggle: () => void;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
  onAsk?: (subject: About) => void;
}) {
  const signing = item.kind === "signature";
  const bodyId = `need-${item.id}`;
  return (
    <li className={open ? "need need--open" : "need"}>
      <div className="need__row">
        <span className="need__stack">
          <span className="need__title">{item.title}</span>
          <span className="need__sub">
            {item.quote
              ? `Quote · ${formatAud(item.quote.totalCents)}${
                  item.quote.validUntil
                    ? item.quote.expired
                      ? " · ran out"
                      : ` · valid until ${quoteDay(item.quote.validUntil)}`
                    : ""
                }`
              : `${ASK[item.kind].todo}${item.version > 1 ? ` · version ${item.version}` : ""} · sent ${shortDate(item.createdAt)}`}
          </span>
        </span>
        <button
          type="button"
          className={open ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm"}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
        >
          {open ? "Close" : item.kind === "quote" ? "Review quote" : signing ? "Review and sign" : "Review"}
        </button>
      </div>
      {open && (
        <div className="need__body" id={bodyId}>
          <ApprovalDetail
            item={item}
            accessId={accessId}
            onChanged={onChanged}
            business={business}
            onAsk={onAsk}
          />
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
  step: Step;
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
  step: Step;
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
        {item.version > 1 && <span className="tag">Version {item.version}</span>}
        <time className="request__time num" dateTime={item.createdAt}>
          {formatDateTime(item.createdAt)}
        </time>
        <span className={`tag request__status signoff-status--${item.status}`}>
          {item.status === "pending"
            ? ASK[item.kind].todo
            : item.status === "approved"
              ? ASK[item.kind].done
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
  onAsk,
}: {
  item: Approval;
  accessId?: string;
  onChanged?: Refresh;
  business: string;
  /** Lets them ask a question about this before answering it. */
  onAsk?: (subject: About) => void;
}) {
  // A signature and a quote are both commitments: each takes a typed name and a tick.
  const signing = item.kind !== "approval";
  const quoting = item.kind === "quote";
  const expired = Boolean(item.quote?.expired);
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
      {item.quote && <QuoteLines quote={item.quote} />}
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
            {ASK[item.kind].done} by {item.respondedByName}
            {item.respondedAt ? ` · ${formatDateTime(item.respondedAt)}` : ""}
          </span>
          {signing && (
            <p>
              {quoting ? "Accepted" : "Signed"} as “{item.signedName}”
            </p>
          )}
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

      {item.status === "pending" && mode === "answer" && expired && (
        <div className="request__reply">
          <p>
            This quote has run out, so it can’t be accepted as it is. Ask {business} for a new one.
          </p>
        </div>
      )}
      {item.status === "pending" && mode === "answer" && signing && !expired && (
        <form className="signoff__sign" onSubmit={onSign}>
          <label className="field">
            <span className="field__label">
              Type your full name to {quoting ? "accept" : "sign"}
            </span>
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
            <span>
              {quoting
                ? `I accept this quote from ${business}${
                    item.quote ? ` for ${formatAud(item.quote.totalCents)}` : ""
                  }.`
                : `I have read “${item.title}” and I agree to it.`}
            </span>
          </label>
          <div className="request__actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!accessId || busy || name.trim().length < 2 || !agree}
            >
              {busy ? (quoting ? "Accepting…" : "Signing…") : quoting ? "Accept quote" : "Sign and accept"}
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
      {onAsk && item.status === "pending" && mode === "answer" && (
        <button
          type="button"
          className="link-btn link-btn--sm request__ask"
          onClick={() => onAsk({ kind: "signoff", id: item.id, label: item.title })}
        >
          Ask a question about this first
        </button>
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
        accept={FILE_ACCEPT}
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
