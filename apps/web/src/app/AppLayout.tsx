import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Link,
  NavLink,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useOutletContext,
} from "react-router-dom";
import type { IntelligenceUiAction, MeResponse, UiContextSnapshot } from "@tavelle/contracts";

const IntelligenceDrawer = lazy(() =>
  import("./IntelligenceDrawer").then((m) => ({ default: m.IntelligenceDrawer })),
);
const RepairCaptureForm = lazy(() =>
  import("./RepairCaptureForm").then((m) => ({ default: m.RepairCaptureForm })),
);
import { preloadWorkspaceRoutes } from "../App";
import { authClient } from "../lib/auth-client";
import { clearViewCache, prefetchWorkspaceData } from "../lib/view-cache";
import {
  fetchMe,
  fetchPortalMe,
  seedHyperlynx,
  switchBusiness as apiSwitchBusiness,
  switchOrg as apiSwitchOrg,
} from "../lib/api";
import { useAmbient } from "../shell/Ambient";
import { Splash } from "../shell/Splash";
import { PageArrive } from "../shell/PageArrive";
import { focusElementByRecord, StagedDraftSlideOver } from "./IntelligenceStage";
import { NotificationsMenu } from "./NotificationsMenu";
import { Icon, monogram, SlideOver, type IconName } from "./ui";
import "./app.css";

type Business = MeResponse["businesses"][number];
type Membership = MeResponse["memberships"][number];

/** Organisation-level context: there may be no active business yet. */
export type OrgWorkspace = {
  me: MeResponse;
  activeOrg: Membership;
  orgName: string;
  activeBusiness: Business | null;
  /** Owner or admin: may create and configure businesses and manage people. */
  canManage: boolean;
  refreshMe: () => Promise<void>;
  /** Make a business the active one (server-verified) and refresh. */
  openBusiness: (businessId: string) => Promise<boolean>;
  notify: (message: string, tone?: "ok" | "error") => void;
};

/** Business-level context: pages under BusinessGate always have a business. */
export type Workspace = OrgWorkspace & { activeBusiness: Business };

export function useOrgWorkspace() {
  return useOutletContext<OrgWorkspace>();
}

export function useWorkspace() {
  const ctx = useOutletContext<OrgWorkspace>();
  if (!ctx.activeBusiness) {
    throw new Error("useWorkspace used outside a business route");
  }
  return ctx as Workspace;
}

/** Wraps business routes: with no active business, organisation management is the way in. */
export function BusinessGate() {
  const ctx = useOrgWorkspace();
  if (!ctx.activeBusiness) return <Navigate to="/app/org" replace />;
  return <Outlet context={ctx} />;
}

/** Wraps a module's routes: switched off means closed, with a way to turn it on. */
export function ModuleGate({ module, name }: { module: string; name: string }) {
  const ctx = useWorkspace();
  if (ctx.activeBusiness.modules.includes(module)) return <Outlet context={ctx} />;
  return (
    <div className="frame">
      <div className="frame__state">
        <p className="frame__state-title">
          {name} is turned off for {ctx.activeBusiness.name}
        </p>
        <p>
          Its records are kept.{" "}
          {ctx.canManage
            ? "Turn it back on in this business\u2019s settings."
            : "Ask an organisation admin to turn it back on."}
        </p>
        {ctx.canManage && (
          <Link className="btn btn--ghost" to="/app/settings#features">
            Open business settings
          </Link>
        )}
      </div>
    </div>
  );
}

type Env = "business" | "org" | "platform";
type NavItem = { to: string; label: string; shortLabel?: string; icon: IconName; end?: boolean };

const DOCK_PRIORITY = ["/app", "/app/customers", "/app/pipeline", "/app/publishing"];

function dockNavFor(env: Env, nav: NavItem[]): NavItem[] {
  if (env !== "business") return nav.slice(0, 4);
  const picked: NavItem[] = [];
  for (const target of DOCK_PRIORITY) {
    const match = nav.find((item) => item.to === target);
    if (match) picked.push(match);
  }
  for (const item of nav) {
    if (picked.length >= 4) break;
    if (picked.some((p) => p.to === item.to) || item.to === "/app/settings") continue;
    picked.push(item);
  }
  for (const item of nav) {
    if (picked.length >= 4) break;
    if (!picked.some((p) => p.to === item.to)) picked.push(item);
  }
  return picked;
}

function isNavItemActive(pathname: string, item: NavItem): boolean {
  if (pathname === "/capture" && item.to === "/app/publishing") return true;
  if (item.end) return pathname === item.to;
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

function envFor(pathname: string): Env {
  if (pathname.startsWith("/app/org")) return "org";
  if (pathname.startsWith("/app/platform")) return "platform";
  return "business";
}

function parentRouteFor(pathname: string): string {
  if (pathname === "/capture") return "/app/publishing";
  if (/^\/app\/customers\/[^/]+/.test(pathname)) return "/app/customers";
  if (/^\/app\/pages\/[^/]+/.test(pathname)) return "/app/pages";
  if (/^\/app\/org\/businesses\/[^/]+/.test(pathname)) return "/app/org/businesses";
  return "/app";
}

function navFor(env: Env, business: Business | null, canManage: boolean): NavItem[] {
  if (env === "org") {
    return [
      { to: "/app/org", label: "Overview", icon: "overview", end: true },
      { to: "/app/org/command", label: "Command Centre", icon: "spark" },
      { to: "/app/org/businesses", label: "Businesses", icon: "businesses" },
      { to: "/app/org/people", label: "People", icon: "people" },
    ];
  }
  if (env === "platform") {
    return [{ to: "/app/platform", label: "Platform tools", icon: "shield", end: true }];
  }
  const isAgency = Boolean(
    business?.modules.includes("portal") || business?.modules.includes("projects"),
  );
  return [
    { to: "/app", label: "Overview", icon: "overview", end: true },
    ...(business?.modules.includes("tasks")
      ? [{ to: "/app/tasks", label: "Tasks", icon: "tasks" as const }]
      : []),
    ...(business?.modules.includes("calendar")
      ? [{ to: "/app/calendar", label: "Calendar", icon: "calendar" as const }]
      : []),
    ...(business?.modules.includes("crm")
      ? [{ to: "/app/customers", label: "Customers", icon: "customers" as const }]
      : []),
    ...(business?.modules.includes("crm") && business.modules.includes("sales")
      ? [
          {
            to: "/app/pipeline",
            label: isAgency ? "Pipeline" : "Jobs",
            shortLabel: isAgency ? "Pipeline" : "Jobs",
            icon: "pipeline" as const,
          },
        ]
      : []),
    ...(business?.modules.includes("crm") && business.modules.includes("projects")
      ? [{ to: "/app/projects", label: "Projects", icon: "projects" as const }]
      : []),
    ...(business?.modules.includes("pages")
      ? [{ to: "/app/pages", label: "Pages", icon: "page" as const }]
      : []),
    ...(business?.modules.includes("crm") && business.modules.includes("documents")
      ? [{ to: "/app/documents", label: "Documents", icon: "documents" as const }]
      : []),
    ...(business?.modules.includes("publishing")
      ? [{ to: "/app/publishing", label: "Content", shortLabel: "Content", icon: "globe" as const }]
      : []),
    ...(business?.modules.includes("crm")
      ? [{ to: "/app/website", label: "Website", shortLabel: "Website", icon: "finance" as const }]
      : []),
    // Money is for owners and admins only.
    ...(canManage && business?.modules.includes("financials")
      ? [{ to: "/app/finance", label: "Finances", icon: "finance" as const }]
      : []),
    { to: "/app/settings", label: "Settings", icon: "settings" },
  ];
}

type Toast = { id: number; message: string; tone: "ok" | "error" };

function isDesktopViewport() {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
}

function readDockedPref(businessId: string): boolean {
  try {
    return window.localStorage.getItem(`tavelle:intel:docked:${businessId}`) === "1";
  } catch {
    return false;
  }
}

function writeDockedPref(businessId: string, open: boolean) {
  try {
    window.localStorage.setItem(`tavelle:intel:docked:${businessId}`, open ? "1" : "0");
  } catch {
    // Ignore storage failures.
  }
}

export function AppLayout() {
  const { data: session, isPending } = authClient.useSession();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [intelOpen, setIntelOpen] = useState(false);
  const [intelMounted, setIntelMounted] = useState(false);
  const [captureSheet, setCaptureSheet] = useState<{ open: boolean; customerId?: string }>({
    open: false,
  });
  // One menu in the bar is open at a time: the workspace switcher, New, alerts, or the account.
  const [menu, setMenu] = useState<"switcher" | "new" | "account" | "notifications" | null>(null);
  const [queuedPrompt, setQueuedPrompt] = useState<{ id: number; text: string } | null>(null);
  const switcherOpen = menu === "switcher";
  const setSwitcherOpen = (open: boolean) => setMenu(open ? "switcher" : null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [isCustomer, setIsCustomer] = useState(false);
  const [focusedRecord, setFocusedRecord] = useState<string | null>(null);
  const focusCleanupRef = useRef<(() => void) | null>(null);
  const historyStackRef = useRef<string[]>([]);
  const aiBtnRef = useRef<HTMLButtonElement>(null);
  const [intelOrigin, setIntelOrigin] = useState<{
    x: number;
    y: number;
    r: number;
    maxR: number;
  } | null>(null);
  const [stagedDraft, setStagedDraft] = useState<Extract<
    IntelligenceUiAction,
    { type: "stage_draft" }
  > | null>(null);

  useEffect(() => {
    return () => {
      focusCleanupRef.current?.();
    };
  }, []);
  const hasNoOrg = me !== null && me.memberships.length === 0;

  // Someone with no organisation may be a customer: their place is the portal.
  useEffect(() => {
    if (!hasNoOrg) return;
    let cancelled = false;
    void fetchPortalMe().then((res) => {
      if (!cancelled && res.ok && res.data.accounts.length > 0) setIsCustomer(true);
    });
    return () => {
      cancelled = true;
    };
  }, [hasNoOrg]);
  const barRef = useRef<HTMLElement>(null);
  const bnavRef = useRef<HTMLElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const userId = session?.user?.id;

  // The background shows only the levels you are inside: organisation, then
  // business, then the customer whose record is open.
  const customerOpen = /^\/app\/customers\/[^/?#]+/.test(location.pathname);
  const inBusiness = envFor(location.pathname) === "business" && Boolean(me?.activeBusinessId);
  useAmbient(inBusiness ? (customerOpen ? 3 : 2) : 1);

  const refreshMe = useCallback(async () => {
    const res = await fetchMe();
    if (res.ok) {
      setMe(res.data);
      setLoadError(null);
    } else {
      setLoadError(res.error);
    }
  }, []);

  const notify = useCallback(
    (message: string, tone: "ok" | "error" = "ok") => {
      setToast({ id: Date.now(), message, tone });
    },
    [],
  );

  useEffect(() => {
    if (userId) void refreshMe();
  }, [userId, refreshMe]);

  // Warm primary dock route chunks and workspace data while idle so tab switches hit Frame 0.
  useEffect(() => {
    if (!me) return;
    const biz = me.businesses.find((b) => b.id === me.activeBusinessId) ?? null;
    const warm = () => {
      preloadWorkspaceRoutes();
      if (biz) prefetchWorkspaceData(biz);
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 400 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warm, 120);
    return () => window.clearTimeout(timer);
  }, [me, me?.activeBusinessId]);

  // Track in-session route stack so the top-bar Back button uses real history cleanly.
  useEffect(() => {
    const entry = `${location.pathname}${location.search}`;
    const stack = historyStackRef.current;
    if (stack[stack.length - 1] === entry) return;
    if (stack.length >= 2 && stack[stack.length - 2] === entry) {
      stack.pop();
      return;
    }
    stack.push(entry);
    if (stack.length > 50) stack.shift();
  }, [location.pathname, location.search]);

  // Close the mobile nav and any open menu whenever the route changes.
  useEffect(() => {
    setNavOpen(false);
    setMenu(null);
  }, [location.pathname, location.search]);

  // Reset scroll cleanly when moving to a different page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // ⌘K / Ctrl+K opens or closes Tavelle Intelligence anywhere in the workspace.
  useEffect(() => {
    function onShortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIntelOpen((v) => {
          const next = !v;
          if (next) setIntelMounted(true);
          if (me?.activeBusinessId && isDesktopViewport()) {
            writeDockedPref(me.activeBusinessId, next);
          }
          return next;
        });
      }
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [me?.activeBusinessId]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), toast.tone === "error" ? 6000 : 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!menu && !navOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setMenu(null);
      setNavOpen(false);
    }
    function onPointer(e: PointerEvent) {
      const target = e.target as Element;
      // A click in the bar but outside the open menu's own wrapper also closes it.
      if (!barRef.current?.contains(target) || !target.closest("[data-menu]")) setMenu(null);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [menu, navOpen]);

  const activeOrg = useMemo(
    () => me?.memberships.find((m) => m.orgId === me.activeOrgId) ?? null,
    [me],
  );
  const activeBusiness = useMemo(
    () => me?.businesses.find((b) => b.id === me.activeBusinessId) ?? null,
    [me],
  );
  const activeBusinessId = activeBusiness?.id ?? null;
  const activeOrgId = activeOrg?.orgId ?? null;
  const activeEnv = envFor(location.pathname);

  // Measure the active dock tab and slide the shared black pill smoothly across.
  useLayoutEffect(() => {
    const navEl = bnavRef.current;
    if (!navEl) return;

    let raf = 0;
    const syncPill = () => {
      const activeEl = navEl.querySelector<HTMLElement>(".bnav__item--active");
      if (!activeEl || activeEl.offsetWidth === 0) {
        delete navEl.dataset.pill;
        return;
      }
      navEl.style.setProperty("--pill-x", `${activeEl.offsetLeft}px`);
      navEl.style.setProperty("--pill-w", `${activeEl.offsetWidth}px`);
      if (!navEl.dataset.pill) {
        navEl.dataset.pill = "ready";
        raf = requestAnimationFrame(() => {
          navEl.dataset.pill = "live";
        });
      }
    };

    syncPill();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncPill) : null;
    ro?.observe(navEl);
    window.addEventListener("resize", syncPill);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", syncPill);
    };
  }, [location.pathname, navOpen, activeEnv, activeBusinessId, activeOrgId]);

  const updateIntelOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setIntelOpen((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        if (resolved) setIntelMounted(true);
        if (activeBusinessId && isDesktopViewport()) {
          writeDockedPref(activeBusinessId, resolved);
        }
        return resolved;
      });
    },
    [activeBusinessId],
  );

  // Restore desktop docked sidecar state when the active business loads or switches.
  useEffect(() => {
    if (!activeBusinessId) {
      setIntelOpen(false);
      return;
    }
    const shouldDock = isDesktopViewport() && readDockedPref(activeBusinessId);
    setIntelOpen(shouldDock);
    if (shouldDock) setIntelMounted(true);
  }, [activeBusinessId]);

  if (isPending) return <Splash>Loading your workspace…</Splash>;
  if (!session?.user) return <Navigate to="/sign-in" replace />;

  if (loadError && !me) {
    return (
      <Splash>
        <p>Your workspace didn’t load. {loadError}</p>
        <button type="button" className="btn btn--primary" onClick={() => void refreshMe()}>
          Try again
        </button>
      </Splash>
    );
  }
  if (!me) return <Splash>Loading your workspace…</Splash>;

  async function onSeed() {
    setSeeding(true);
    const res = await seedHyperlynx();
    setSeeding(false);
    if (!res.ok) {
      notify(`HyperLynx wasn’t set up. ${res.error}`, "error");
      return;
    }
    await refreshMe();
  }

  if (!activeOrg && isCustomer) return <Navigate to="/portal" replace />;

  if (!activeOrg) {
    return (
      <>
        <Splash>
          <h1 className="splash__title">You’re not in an organisation yet</h1>
          <p>
            Tavelle is invite-only. Open the invite link you were sent to join your
            team.
          </p>
          <div className="splash__actions">
            {me.isPlatformAdmin && (
              <button
                type="button"
                className="btn btn--primary"
                disabled={seeding}
                onClick={() => void onSeed()}
              >
                {seeding ? "Setting up…" : "Set up HyperLynx"}
              </button>
            )}
            <Link className="btn btn--ghost" to="/accept-invite">
              Accept an invite
            </Link>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                clearViewCache();
                void authClient.signOut();
              }}
            >
              Sign out
            </button>
          </div>
        </Splash>
        <ToastRegion toast={toast} />
      </>
    );
  }

  const env = envFor(location.pathname);

  async function openBusiness(businessId: string) {
    if (businessId === me?.activeBusinessId) return true;
    const res = await apiSwitchBusiness(businessId);
    if (!res.ok) {
      notify(`Couldn’t open that business. ${res.error}`, "error");
      return false;
    }
    clearViewCache();
    await refreshMe();
    return true;
  }

  async function onSwitchBusiness(business: Business) {
    setSwitcherOpen(false);
    setNavOpen(false);
    const wasActive = business.id === me?.activeBusinessId;
    if (!(await openBusiness(business.id))) return;
    // Leaving organisation management, or a record that only exists in the other business.
    if (env !== "business" || /^\/app\/customers\/.+/.test(location.pathname)) {
      navigate(env === "business" ? "/app/customers" : "/app");
    }
    if (!wasActive) notify(`Now working in ${business.name}`);
  }

  async function onSwitchOrg(membership: Membership) {
    setSwitcherOpen(false);
    if (membership.orgId === me?.activeOrgId) return;
    const res = await apiSwitchOrg(membership.orgId);
    if (!res.ok) {
      notify(`Couldn’t switch organisation. ${res.error}`, "error");
      return;
    }
    clearViewCache();
    await refreshMe();
    navigate("/app");
  }

  const orgName = activeOrg.displayName ?? activeOrg.orgName;
  const canManage = activeOrg.role === "owner" || activeOrg.role === "admin";
  const workspace: OrgWorkspace = {
    me,
    activeOrg,
    orgName,
    activeBusiness,
    canManage,
    refreshMe,
    openBusiness,
    notify,
  };
  const nav = navFor(env, activeBusiness, canManage);
  const dockItems = dockNavFor(env, nav);
  const hasOverflow = env === "business" || nav.length > dockItems.length;
  const moreIsActive =
    navOpen ||
    nav.some(
      (item) =>
        !dockItems.some((d) => d.to === item.to) && isNavItemActive(location.pathname, item),
    );
  const here =
    env === "org"
      ? { name: orgName, sub: "Organisation" }
      : env === "platform"
        ? { name: "Tavelle", sub: "Platform administration" }
        : { name: activeBusiness?.name ?? orgName, sub: orgName };

  // What can be started from anywhere, limited to what this business has switched on.
  const openCustomer = /^\/app\/customers\/([^/?#]+)/.exec(location.pathname)?.[1];
  const forCustomer = openCustomer ? `&customer=${encodeURIComponent(openCustomer)}` : "";
  const modules = env === "business" ? (activeBusiness?.modules ?? []) : [];
  const isAgency = modules.includes("portal") || modules.includes("projects");
  const newItems: Array<{ label: string; to?: string; onClick?: () => void }> = [
    ...(modules.includes("publishing")
      ? [
          {
            label: "Capture repair",
            onClick: () => setCaptureSheet({ open: true, customerId: openCustomer }),
          },
        ]
      : []),
    ...(modules.includes("crm")
      ? [
          { label: "New customer", to: "/app/customers?new=1" },
          ...(modules.includes("sales")
            ? [
                {
                  label: isAgency ? "New opportunity" : "New job",
                  to: `/app/pipeline?new=1${forCustomer}`,
                },
              ]
            : []),
          ...(modules.includes("projects")
            ? [{ label: "New project", to: `/app/projects?new=1${forCustomer}` }]
            : []),
        ]
      : []),
    ...(modules.includes("tasks") ? [{ label: "New task", to: `/app/tasks?new=1${forCustomer}` }] : []),
    ...(modules.includes("calendar") ? [{ label: "New event", to: `/app/calendar?new=1${forCustomer}` }] : []),
    ...(modules.includes("pages") ? [{ label: "New page", to: `/app/pages?new=1${forCustomer}` }] : []),
    ...(modules.includes("crm") && modules.includes("documents")
      ? [{ label: "Upload files", to: `/app/documents?upload=1${forCustomer}` }]
      : []),
  ];
  if (canManage && modules.includes("financials")) {
    newItems.push({ label: "New money entry", to: "/app/finance?new=1" });
  }
  const area = env === "org" ? "Organisation" : env === "platform" ? "Platform" : null;
  const initials = monogram(me.user.name || me.user.email);
  const showBack = location.pathname !== "/app";

  function measureAiOrigin() {
    const rect = aiBtnRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const r = Math.round(rect.width / 2);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxR = Math.ceil(Math.hypot(Math.max(x, vw - x), Math.max(y, vh - y))) + 12;
    setIntelOrigin({ x, y, r, maxR });
  }

  function onBack() {
    if (historyStackRef.current.length > 1) {
      navigate(-1);
    } else {
      navigate(parentRouteFor(location.pathname));
    }
  }

  return (
    <div className={activeBusiness && intelOpen ? "app app--intel" : "app"} data-env={env}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header
        className={menu ? "appbar appbar--menu-open" : "appbar"}
        data-has-back={showBack ? "1" : undefined}
        ref={barRef}
      >
        {/* The HyperLynx menu frost: four blurs, each stronger and shorter, fading out below the bar. */}
        <div className="appbar__veil" aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
        </div>
        <div className="appbar__inner">
          <button
            type="button"
            className="icon-btn appbar__menu"
            aria-label="Open menu"
            aria-expanded={navOpen}
            aria-controls="app-drawer"
            onClick={() => setNavOpen(true)}
          >
            <Icon name="menu" />
          </button>

          {showBack && (
            <button
              type="button"
              className="appbar__back"
              aria-label="Go back"
              onClick={onBack}
            >
              <Icon name="chevronLeft" />
              <span className="appbar__back-label">Back</span>
            </button>
          )}

          <Link className="appbar__mark" to="/app" aria-label="Tavelle, go to the overview">
            <span className="tavelle-mark" aria-hidden="true" />
          </Link>

          <div className="switcher" data-menu>
            <button
              type="button"
              className="switcher__button"
              aria-haspopup="menu"
              aria-expanded={switcherOpen}
              onClick={() => setSwitcherOpen(!switcherOpen)}
            >
              <span className="switcher__name">{here.name}</span>
              {area && <span className="tag switcher__area">{area}</span>}
              <Icon name="chevronDown" className="switcher__chev" />
            </button>
            {switcherOpen && (
              <div className="switcher__menu" role="menu" aria-label="Switch workspace">
                <div className="sheet-handle" aria-hidden="true" />
                <p className="sheet-title">Switch workspace</p>
                <p className="switcher__group">Organisation</p>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={env === "org"}
                  className="switcher__item"
                  onClick={() => {
                    setMenu(null);
                    navigate("/app/org");
                  }}
                >
                  <span className="plate plate--sm plate--org" aria-hidden="true">
                    {monogram(orgName)}
                  </span>
                  <span className="switcher__item-name">{orgName}</span>
                  {env === "org" && <Icon name="check" />}
                </button>
                <p className="switcher__group">Businesses</p>
                {me.businesses.map((b) => {
                  const current = env === "business" && b.id === activeBusiness?.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={current}
                      className="switcher__item"
                      onClick={() => void onSwitchBusiness(b)}
                    >
                      <span className="plate plate--sm" aria-hidden="true">
                        {monogram(b.name)}
                      </span>
                      <span className="switcher__item-name">{b.name}</span>
                      {current && <Icon name="check" />}
                    </button>
                  );
                })}
                {canManage && (
                  <button
                    type="button"
                    role="menuitem"
                    className="switcher__item switcher__item--add"
                    onClick={() => {
                      setMenu(null);
                      navigate("/app/org/businesses?new=1");
                    }}
                  >
                    <span className="plate plate--sm plate--add" aria-hidden="true">
                      <Icon name="plus" />
                    </span>
                    <span className="switcher__item-name">New business</span>
                  </button>
                )}
                {me.memberships.length > 1 && (
                  <>
                    <p className="switcher__group">Organisations</p>
                    {me.memberships.map((m) => (
                      <button
                        key={m.orgId}
                        type="button"
                        role="menuitemradio"
                        aria-checked={m.orgId === activeOrg.orgId}
                        className="switcher__item"
                        onClick={() => void onSwitchOrg(m)}
                      >
                        <span className="switcher__item-name">
                          {m.displayName ?? m.orgName}
                        </span>
                        {m.orgId === activeOrg.orgId && <Icon name="check" />}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <nav className="topnav" aria-label="Main">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  isActive ? "topnav__link topnav__link--active" : "topnav__link"
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="appbar__end">
            {activeBusiness && (
              <NotificationsMenu
                open={menu === "notifications"}
                businessId={activeBusiness.id}
                onToggle={() => setMenu(menu === "notifications" ? null : "notifications")}
                onClose={() => setMenu(null)}
                onAskAgent={(text) => {
                  measureAiOrigin();
                  updateIntelOpen(true);
                  setQueuedPrompt({ id: Date.now(), text });
                }}
              />
            )}
            {activeBusiness && (
              <button
                type="button"
                className={
                  intelOpen
                    ? "btn btn--ghost appbar__ask appbar__ask--active"
                    : "btn btn--ghost appbar__ask"
                }
                aria-label="Toggle Tavelle Intelligence (⌘K)"
                aria-pressed={intelOpen}
                title="Tavelle Intelligence (⌘K)"
                onClick={() => updateIntelOpen((v) => !v)}
              >
                <Icon name="spark" />
                <span className="appbar__ask-label">Ask</span>
                <kbd className="appbar__kbd">⌘K</kbd>
              </button>
            )}
            {newItems.length > 0 && (
              <div className="barmenu" data-menu>
                <button
                  type="button"
                  className="btn btn--primary appbar__new"
                  aria-haspopup="menu"
                  aria-expanded={menu === "new"}
                  aria-label="New"
                  onClick={() => setMenu(menu === "new" ? null : "new")}
                >
                  <Icon name="plus" />
                  <span className="appbar__new-label">New</span>
                </button>
                {menu === "new" && (
                  <div className="switcher__menu barmenu__menu" role="menu" aria-label="New">
                    <div className="sheet-handle" aria-hidden="true" />
                    <p className="sheet-title">Create new</p>
                    {newItems.map((item) => (
                      <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        className="switcher__item"
                        onClick={() => {
                          setMenu(null);
                          if (item.onClick) item.onClick();
                          else if (item.to) navigate(item.to);
                        }}
                      >
                        <span className="switcher__item-name">{item.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="barmenu appbar__account" data-menu>
              <button
                type="button"
                className="avatar"
                aria-haspopup="menu"
                aria-expanded={menu === "account"}
                aria-label={`Account: ${me.user.email}`}
                onClick={() => setMenu(menu === "account" ? null : "account")}
              >
                {initials}
              </button>
              {menu === "account" && (
                <div className="switcher__menu barmenu__menu" role="menu" aria-label="Account">
                  <p className="barmenu__who" title={me.user.email}>
                    {me.user.email}
                  </p>
                  {activeBusiness?.modules.includes("portal") && (
                    <button
                      type="button"
                      role="menuitem"
                      className="switcher__item"
                      onClick={() => {
                        setMenu(null);
                        navigate("/portal");
                      }}
                    >
                      <Icon name="customers" />
                      <span className="switcher__item-name">Client portal preview</span>
                    </button>
                  )}
                  {me.isPlatformAdmin && env !== "platform" && (
                    <button
                      type="button"
                      role="menuitem"
                      className="switcher__item"
                      onClick={() => {
                        setMenu(null);
                        navigate("/app/platform");
                      }}
                    >
                      <Icon name="shield" />
                      <span className="switcher__item-name">Platform admin</span>
                    </button>
                  )}
                  {env === "platform" && (
                    <button
                      type="button"
                      role="menuitem"
                      className="switcher__item"
                      onClick={() => {
                        setMenu(null);
                        navigate("/app/org");
                      }}
                    >
                      <Icon name="chevronRight" style={{ transform: "rotate(180deg)" }} />
                      <span className="switcher__item-name">Back to {orgName}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="switcher__item"
                    onClick={() => {
                clearViewCache();
                void authClient.signOut();
              }}
                  >
                    <Icon name="signOut" />
                    <span className="switcher__item-name">Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <button
        type="button"
        className={navOpen || menu ? "scrim scrim--open" : "scrim"}
        aria-label="Close menu"
        aria-hidden={!(navOpen || menu)}
        tabIndex={-1}
        onClick={() => {
          setNavOpen(false);
          setMenu(null);
        }}
      />

      {/* Slide-out menu on tablet; thumb-reachable frosted bottom sheet on phones. */}
      <aside
        id="app-drawer"
        className={navOpen ? "drawer drawer--open" : "drawer"}
        aria-label="Menu"
      >
        <div className="drawer__handle" aria-hidden="true" />
        <div className="drawer__top">
          <span className="tavelle-mark" aria-hidden="true" />
          <span className="drawer__name">{here.name}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close menu"
            onClick={() => setNavOpen(false)}
          >
            <Icon name="close" />
          </button>
        </div>

        <nav className="sidenav" aria-label="Main">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                isActive ? "sidenav__link sidenav__link--active" : "sidenav__link"
              }
            >
              <Icon name={item.icon} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        {activeBusiness?.modules.includes("portal") && (
          <Link className="sidenav__link drawer__platform" to="/portal">
            <Icon name="customers" />
            Client portal preview
          </Link>
        )}
        {me.isPlatformAdmin && env !== "platform" && (
          <Link className="sidenav__link drawer__platform" to="/app/platform">
            <Icon name="shield" />
            Platform admin
          </Link>
        )}
        {env === "platform" && (
          <Link className="sidenav__link drawer__platform" to="/app/org">
            <Icon name="chevronRight" style={{ transform: "rotate(180deg)" }} />
            Back to {orgName}
          </Link>
        )}

        <div className="drawer__foot">
          <span className="drawer__user" title={me.user.email}>
            {me.user.email}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => {
              clearViewCache();
              void authClient.signOut();
            }}
          >
            <Icon name="signOut" />
          </button>
        </div>
      </aside>

      <main id="main" className="page" key={`${env}:${activeBusiness?.id ?? "none"}`}>
        {/* Each page settles cleanly without hiding behind a loading wait. */}
        <PageArrive key={location.pathname}>
          <Outlet context={workspace} />
        </PageArrive>
      </main>

      {/* Phone floating frosted dock: always visible in Safari and Home Screen PWA. */}
      {dockItems.length > 0 && (
        <>
          <div className="bnav__veil" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
          <div className={navOpen || menu ? "bnav-wrap bnav-wrap--hidden" : "bnav-wrap"}>
            <nav className="bnav" ref={bnavRef} aria-label="Quick navigation">
              <span className="bnav__pill" aria-hidden="true" />
              {dockItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    (isActive || isNavItemActive(location.pathname, item)) && !navOpen
                      ? "bnav__item bnav__item--active"
                      : "bnav__item"
                  }
                >
                  <Icon name={item.icon} />
                  <span className="bnav__label">{item.shortLabel ?? item.label}</span>
                </NavLink>
              ))}
              {hasOverflow && (
                <button
                  type="button"
                  className={moreIsActive ? "bnav__item bnav__item--active" : "bnav__item"}
                  aria-expanded={navOpen}
                  aria-controls="app-drawer"
                  onClick={() => {
                    setMenu(null);
                    setNavOpen((v) => !v);
                  }}
                >
                  <Icon name="more" />
                  <span className="bnav__label">More</span>
                </button>
              )}
            </nav>
            {activeBusiness && (
              <button
                ref={aiBtnRef}
                type="button"
                className={intelOpen ? "bnav-ai bnav-ai--active" : "bnav-ai"}
                aria-label="Open Tavelle AI chat"
                aria-pressed={intelOpen}
                onClick={() => {
                  setNavOpen(false);
                  setMenu(null);
                  measureAiOrigin();
                  updateIntelOpen((v) => !v);
                }}
              >
                <Icon name="spark" />
              </button>
            )}
          </div>
        </>
      )}

      <ToastRegion toast={toast} />
      <StagedDraftSlideOver
        draft={stagedDraft}
        onClose={() => setStagedDraft(null)}
        onSaved={(msg) => notify(msg)}
      />

      {activeBusiness && activeBusiness.modules.includes("publishing") && (
        <SlideOver
          open={captureSheet.open}
          title="Capture repair"
          onClose={() => setCaptureSheet({ open: false })}
        >
          {captureSheet.open && (
            <Suspense fallback={<div className="frame__state"><span className="skeleton" style={{ width: "52%" }} /></div>}>
              <RepairCaptureForm
                embedded
                business={activeBusiness}
                notify={notify}
                customerId={captureSheet.customerId}
                onCancel={() => setCaptureSheet({ open: false })}
              />
            </Suspense>
          )}
        </SlideOver>
      )}

      {activeBusiness && intelMounted && (
        <Suspense fallback={null}>
          <IntelligenceDrawer
            key={activeBusiness.id}
            open={intelOpen}
            origin={intelOrigin}
            onClose={() => {
              measureAiOrigin();
              updateIntelOpen(false);
            }}
            businessId={activeBusiness.id}
            businessName={activeBusiness.name}
            queuedPrompt={queuedPrompt}
            onConsumeQueuedPrompt={() => setQueuedPrompt(null)}
            uiContext={
              {
                pathname: location.pathname,
                search: location.search,
                env,
                activeTab: new URLSearchParams(location.search).get("tab") ?? undefined,
                ...(focusedRecord ? { focusedRecord } : {}),
              } satisfies UiContextSnapshot
            }
            onExecuteUiActions={async (actions: IntelligenceUiAction[]) => {
              for (const act of actions) {
                if (act.type === "navigate") {
                  navigate(act.to);
                } else if (act.type === "preview_portal") {
                  navigate(`/portal?preview=${encodeURIComponent(act.customerId)}`);
                } else if (act.type === "switch_business") {
                  await openBusiness(act.businessId);
                } else if (act.type === "focus_record") {
                  if (act.to && `${location.pathname}${location.search}` !== act.to) {
                    navigate(act.to);
                  }
                  focusCleanupRef.current?.();
                  focusCleanupRef.current = focusElementByRecord(act.kind, act.id);
                  setFocusedRecord(`${act.kind}:${act.id}`);
                } else if (act.type === "stage_draft") {
                  setStagedDraft(act);
                } else if (
                  act.type === "action_proposal" ||
                  act.type === "memory_saved" ||
                  act.type === "reminder_set"
                ) {
                  // Rendered inline inside the assistant message; never auto-executed.
                }
              }
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function ToastRegion({ toast }: { toast: Toast | null }) {
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {toast && (
        <div key={toast.id} className={`toast toast--${toast.tone}`}>
          {toast.message}
        </div>
      )}
    </div>
  );
}
