import type { ReactNode } from "react";
import { formatAud, type PortalHome } from "@tavelle/contracts";
import { Icon, type IconName } from "../app/ui";

export type PortalDoc = NonNullable<PortalHome["documents"]>[number];
export type PortalStepItem = NonNullable<PortalHome["onboarding"]>["steps"][number];
export type PortalApprovalItem = NonNullable<PortalHome["approvals"]>[number];
export type Refresh = () => void | Promise<void>;

/** Home, and the four places its links lead to. */
export type PortalScreen = "home" | "messages" | "documents" | "billing" | "account";
const SCREENS: PortalScreen[] = ["home", "messages", "documents", "billing", "account"];

export function asPortalScreen(value: string | null | undefined): PortalScreen {
  return SCREENS.includes(value as PortalScreen) ? (value as PortalScreen) : "home";
}

const SHORT_DAY = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short" });
const SHORT_DAY_YEAR = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric" });

/** "27 Nov", with the year only when it isn't this one. */
export function shortDate(iso: string) {
  const d = new Date(iso);
  return (d.getFullYear() === new Date().getFullYear() ? SHORT_DAY : SHORT_DAY_YEAR).format(d);
}

/** The words for each kind of thing a customer is asked to agree to. */
export const ASK = {
  approval: { todo: "To approve", done: "Approved", did: "approved", verb: "approve" },
  signature: { todo: "To sign", done: "Signed", did: "signed", verb: "sign" },
  quote: { todo: "To accept", done: "Accepted", did: "accepted", verb: "accept" },
} as const;

export function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Files on a project they can see sit under its name; the rest follow as "Other files". */
export function docGroups(docs: PortalDoc[]) {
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

/** What has happened lately, worked out from what the customer can already see. */
export function recentActivity(home: PortalHome) {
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

/** A screen one step from Home: a way back, a title, and its cards. */
export function Screen({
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
export function PortalLink({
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
